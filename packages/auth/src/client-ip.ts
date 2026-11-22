/**
 * The header the API writes on every request it hands to Better Auth, from
 * Express's `req.ip` under `TRUST_PROXY` (`docs/schema-m9-ip-allowlist.md`
 * I2). Better Auth reads a session's address only from it, so an
 * `X-Forwarded-For` a client wrote itself never becomes that address.
 */
export const CLIENT_IP_HEADER = 'x-ota-client-ip';

/** Better Auth's `advanced.ipAddress` for the header above. */
export const CLIENT_IP_ADDRESS_OPTIONS = { ipAddressHeaders: [CLIENT_IP_HEADER] };

export const FORWARDED_FOR_HEADER = 'x-forwarded-for';

/**
 * The visitor's `X-Forwarded-For`, as the edge proxy (Caddy) set it, for the
 * storefront's and desk's own server-side calls to the API
 * (`docs/production-memory-check.md` L1a). Passed on unchanged, as Next's
 * `/api/ota` rewrite already does, so the API's limits and Better Auth's key
 * each visitor rather than the web server's one address. Empty without one (dev).
 */
export function forwardedForHeaders(incoming: {
  get(name: string): string | null;
}): Record<string, string> {
  const value = incoming.get(FORWARDED_FOR_HEADER)?.trim();
  return value ? { [FORWARDED_FOR_HEADER]: value } : {};
}
