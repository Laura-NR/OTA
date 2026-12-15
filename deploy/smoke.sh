#!/usr/bin/env bash
# Deploy smoke test (docs/deployment-plan.md B10). Run on the server after
# `up -d`, from the repository checkout:
#   SITE_DOMAIN=<domain> DESK_DOMAIN=desk.<domain> deploy/smoke.sh
# During the trial, also TRIAL_AUTH=<user>:<password> (the basic-auth gate).
# Rehearsal: add CURL_INSECURE=1 (Caddy's local CA), MAILPIT_URL=http://localhost:8025
# and COMPOSE='docker compose -f deploy/compose.prod.yml -f deploy/compose.rehearsal.yml'.
# Without MAILPIT_URL the sign-in links go to SMOKE_EMAIL's inbox: check that the
# storefront's starts with https://<domain>/ and the desk's with https://desk.<domain>/.
set -euo pipefail

: "${SITE_DOMAIN:?set SITE_DOMAIN}"
: "${DESK_DOMAIN:?set DESK_DOMAIN}"
COMPOSE=${COMPOSE:-docker compose -f deploy/compose.prod.yml}
SMOKE_EMAIL=${SMOKE_EMAIL:-smoke+$(date +%s)@example.test}

curl_opts=(-s -m 60)
[ -n "${CURL_INSECURE:-}" ] && curl_opts+=(-k)
auth_opts=()
[ -n "${TRIAL_AUTH:-}" ] && auth_opts=(-u "$TRIAL_AUTH")

failures=0
pass() { printf 'ok    %s\n' "$1"; }
fail() { printf 'FAIL  %s\n' "$1"; failures=$((failures + 1)); }

# expect <description> <status> <curl args...>
expect() {
  local what=$1 want=$2 got
  shift 2
  got=$(curl "${curl_opts[@]}" -o /dev/null -w '%{http_code}' "$@" || true)
  if [ "$got" = "$want" ]; then pass "$what ($got)"; else fail "$what: got $got, want $want"; fi
}

# header <description> <url> <header regex>
header() {
  if curl "${curl_opts[@]}" "${auth_opts[@]}" -o /dev/null -D - "$2" | tr -d '\r' | grep -qiE "$3"; then
    pass "$1"
  else
    fail "$1"
  fi
}

site=https://$SITE_DOMAIN
desk=https://$DESK_DOMAIN

expect 'storefront home' 200 "${auth_opts[@]}" "$site/"
expect 'desk sign-in page' 200 "${auth_opts[@]}" "$desk/login"
expect 'API readiness through the storefront' 200 "${auth_opts[@]}" "$site/api/ota/health/ready"
expect 'an unknown path is a 404' 404 "${auth_opts[@]}" "$site/no-such-page-$RANDOM"
expect 'http redirects to https' 308 "http://$SITE_DOMAIN/"
if [ -n "${TRIAL_AUTH:-}" ]; then
  expect 'the trial gate asks strangers to sign in' 401 "$site/"
  header 'the trial gate asks crawlers to keep out' "$site/" '^x-robots-tag: noindex'
fi

header 'HSTS on the storefront' "$site/" '^strict-transport-security: max-age='
header 'nosniff on the storefront' "$site/" '^x-content-type-options: nosniff'
header 'the storefront refuses frames' "$site/" '^x-frame-options: DENY'
header 'the desk frames only itself' "$desk/login" '^x-frame-options: SAMEORIGIN'

# Past 40 requests in flight Caddy answers the storefront's excess with this page.
if $COMPOSE exec -T caddy test -s /etc/caddy/errors/busy.html; then
  pass 'the busy page is in place for a shed request'
else
  fail 'the busy page is missing from Caddy (deploy/caddy/errors)'
fi
# When Caddy cannot reach the storefront (a deploy, a crash) it answers with this one.
if $COMPOSE exec -T caddy test -s /etc/caddy/errors/unavailable.html; then
  pass 'the unavailable page is in place for an unreachable storefront or desk'
else
  fail 'the unavailable page is missing from Caddy (deploy/caddy/errors)'
fi

# The worker app's host is outside the trial gate and serves nothing else (U1a).
app=https://app.$SITE_DOMAIN
expect 'worker app download page, no gate' 200 "$app/"
expect 'worker app release, no gate' 200 "$app/worker-app/latest"
expect 'the worker app host sends other paths to the site' 302 "$app/reservations"
header 'the worker app host asks crawlers to keep out' "$app/" '^x-robots-tag: noindex'

# Each site signs in on its own host (D7a).
for host in "$SITE_DOMAIN" "$DESK_DOMAIN"; do
  email=${SMOKE_EMAIL/@/-${host%%.*}@}
  expect "sign-in link requested on $host" 200 "${auth_opts[@]}" \
    -H "Origin: https://$host" -H 'Content-Type: application/json' \
    -d "{\"email\":\"$email\",\"callbackURL\":\"/\"}" \
    "https://$host/api/auth/sign-in/magic-link"
  if [ -n "${MAILPIT_URL:-}" ]; then
    sleep 2
    id=$(curl -s "$MAILPIT_URL/api/v1/search?query=to:$email" | grep -o '"ID":"[^"]*"' | head -1 | cut -d'"' -f4 || true)
    if [ -n "$id" ] && curl -s "$MAILPIT_URL/api/v1/message/$id" | grep -q "https://$host/api/auth/magic-link/verify"; then
      pass "the sign-in link for $host points at $host"
    else
      fail "the sign-in link for $host does not point at $host"
    fi
  fi
done

# The desk's live socket goes through the desk's host, for trusted origins only (D8a, B7).
expect 'socket handshake from the desk' 200 "${auth_opts[@]}" -H "Origin: $desk" \
  "$desk/socket.io/?EIO=4&transport=polling"
expect 'socket handshake from another origin is refused' 403 "${auth_opts[@]}" \
  -H 'Origin: https://smoke.invalid' "$desk/socket.io/?EIO=4&transport=polling"

# A polling socket's next request must reach the API copy that issued its
# session id, or it is refused "Session ID unknown" (docs/socket-polling-plan.md
# R1a). Caddy pins each desk to a copy with the ota_lb cookie; its absence means
# the routing is not in force, whatever the next check finds. Caddy sets it
# SameSite=None; the Caddyfile makes it Lax, like the desk's own cookies.
header 'the desk socket is pinned to one API copy (ota_lb cookie, SameSite=Lax)' \
  "$desk/socket.io/?EIO=4&transport=polling" '^set-cookie: ota_lb=.*samesite=lax'
# Sixteen new desks at once, each with its own cookie jar: a handshake, then a
# close packet ("1") on its session id, which only the issuing copy answers
# "ok". Requests in series reuse one upstream connection and never switch
# copies, so only concurrent desks can show a miss. With two copies and no
# pinning (2026-12-15, a local rig), it missed in 10 of 12 runs; the cookie
# check above failed in all 12.
sticky_dir=$(mktemp -d)
sticky_try() {
  local jar=$sticky_dir/$1.jar sid answer
  sid=$(curl "${curl_opts[@]}" "${auth_opts[@]}" -c "$jar" -b "$jar" -H "Origin: $desk" \
    "$desk/socket.io/?EIO=4&transport=polling" | grep -o '"sid":"[^"]*"' | cut -d'"' -f4 || true)
  answer=$(curl "${curl_opts[@]}" "${auth_opts[@]}" -c "$jar" -b "$jar" -H "Origin: $desk" \
    -H 'Content-Type: text/plain;charset=UTF-8' --data-raw 1 \
    "$desk/socket.io/?EIO=4&transport=polling&sid=$sid" || true)
  if [ -z "$sid" ] || [ "$answer" != ok ]; then : >"$sticky_dir/$1.miss"; fi
}
for i in $(seq 1 16); do sticky_try "$i" & done
wait
sticky_misses=$(find "$sticky_dir" -name '*.miss' | wc -l)
rm -rf "$sticky_dir"
if [ "$sticky_misses" -eq 0 ]; then
  pass 'polling sockets stay on the API copy that opened them (16 at once)'
else
  fail "$sticky_misses of 16 polling sockets lost their API copy (Session ID unknown)"
fi

# The API sees the caller's address, not one a client made up (F4, D8).
marker=smoke$RANDOM$RANDOM
curl "${curl_opts[@]}" "${auth_opts[@]}" -o /dev/null -H 'X-Forwarded-For: 203.0.113.99' \
  "$site/api/ota/tenant/config?$marker" || true
sleep 1
forwarded=$($COMPOSE logs --no-color --since 2m api 2>/dev/null | grep "$marker" | grep -o '"x-forwarded-for":"[^"]*"' | tail -1 || true)
if [ -z "$forwarded" ]; then
  fail 'forwarded address: the request did not reach the API log'
elif [[ $forwarded == *203.0.113.99* ]]; then
  fail "forwarded address: the API trusted a client's own header ($forwarded)"
else
  pass "forwarded address set by the edge ($forwarded)"
fi

if [ "$failures" -gt 0 ]; then
  printf '%d check(s) failed\n' "$failures"
  exit 1
fi
echo 'all checks passed'
