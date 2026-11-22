#!/usr/bin/env node
// Smoke load check (docs/deployment-plan.md D24). Dependency-free: Node 22's fetch only.
//
// Pages: an open-loop request rate over a weighted mix of public storefront pages.
// Requests start on schedule whether or not earlier ones have finished, so a slow
// server shows up as latency and errors, not as a lower rate.
//   node tools/load-check.mjs pages --site https://<site> [--api https://<api>] \
//     [--rate 30] [--duration 180] [--max-inflight 200] [--header 'Authorization: Basic …']
// --api (optional) lists the published package and event slugs from the public
// catalog; without it only the fixed pages are requested. Through Caddy every request
// comes from this machine, so the API's per-address limit (RATE_LIMIT_MAX) counts them
// as one visitor. --visitors N (only when --site is the storefront itself on the stack's
// internal network) stamps each request with one of N TEST-NET addresses in
// X-Forwarded-For, as Caddy would for N visitors; Caddy overwrites the header.
//
// PDFs: renders of the Reports PDF digest, `--concurrency` at a time, `--rounds` times,
// with a staff session cookie (Operations Admin, Administrative Support or Super Admin).
//   node tools/load-check.mjs pdf --api https://<api> --cookie '<name>=<value>' \
//     [--concurrency 4] [--rounds 3]
//
// Memory is not measured here: read it from the host while this runs (docker stats).
// Prints a JSON summary; exits 1 when any request failed (non-2xx/3xx or a network error).

const DESTINATIONS = ['havana', 'vinales', 'trinidad', 'cienfuegos', 'santiago', 'baracoa'];
const PROVINCES = ['CU03', 'CU01', 'CU07', 'CU13', 'CU06'];
const LOCALES = ['', '/en', '/fr'];
const QUERIES = ['playa', 'havana', 'trinidad', 'salsa', 'eco', 'tour', 'colonial'];

function parseArgs(argv) {
  const [mode, ...rest] = argv;
  const options = { mode, headers: {} };
  for (let i = 0; i < rest.length; i += 2) {
    const key = rest[i]?.replace(/^--/, '');
    const value = rest[i + 1];
    if (!key || value === undefined) throw new Error(`missing value for ${rest[i]}`);
    if (key === 'header') {
      const at = value.indexOf(':');
      if (at < 1) throw new Error(`--header must be "Name: value"`);
      options.headers[value.slice(0, at).trim()] = value.slice(at + 1).trim();
    } else {
      options[key] = value;
    }
  }
  return options;
}

const pick = (list) => list[Math.floor(Math.random() * list.length)];

function percentile(sorted, p) {
  if (sorted.length === 0) return null;
  const index = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return Math.round(sorted[Math.max(0, index)]);
}

async function listSlugs(api, path, headers) {
  if (!api) return [];
  try {
    const response = await fetch(`${api}${path}`, { headers });
    if (!response.ok) return [];
    const body = await response.json();
    const rows = Array.isArray(body) ? body : (body.items ?? body.data ?? []);
    return rows.map((row) => row.slug).filter(Boolean);
  } catch {
    return [];
  }
}

/** A weighted page mix: the catalog and package pages carry most of the traffic. */
function pageMix(packages, events) {
  const mix = [
    [20, () => pick(LOCALES) || '/'],
    [12, () => `${pick(LOCALES)}/packages`],
    [10, () => `${pick(LOCALES)}/packages?q=${pick(QUERIES)}&sort=${pick(['price-asc', 'price-desc', 'duration-asc'])}`],
    [6, () => `${pick(LOCALES)}/packages?province=${pick(PROVINCES)}&max=${500 + Math.floor(Math.random() * 3000)}`],
    [8, () => `${pick(LOCALES)}/destinations`],
    [8, () => `${pick(LOCALES)}/destinations/${pick(DESTINATIONS)}`],
    [5, () => `${pick(LOCALES)}/events`],
    [4, () => `${pick(LOCALES)}/travel-info`],
    [3, () => `${pick(LOCALES)}/about`],
    [3, () => `${pick(LOCALES)}/support`],
    [3, () => `${pick(LOCALES)}/custom`],
    [3, () => `/api/ota/catalog/packages`],
  ];
  if (packages.length > 0) {
    mix.push([12, () => `${pick(LOCALES)}/packages/${pick(packages)}`]);
    mix.push([2, () => `${pick(LOCALES)}/packages/compare?trips=${pick(packages)},${pick(packages)}`]);
  }
  if (events.length > 0) mix.push([4, () => `${pick(LOCALES)}/events/${pick(events)}`]);
  const total = mix.reduce((sum, [weight]) => sum + weight, 0);
  return () => {
    let roll = Math.random() * total;
    for (const [weight, build] of mix) {
      roll -= weight;
      if (roll <= 0) return build();
    }
    return mix[0][1]();
  };
}

function summarise(results, extra) {
  const latencies = results.map((r) => r.ms).sort((a, b) => a - b);
  const statuses = {};
  for (const r of results) statuses[r.status] = (statuses[r.status] ?? 0) + 1;
  const failed = results.filter((r) => typeof r.status !== 'number' || r.status >= 400);
  const byPath = {};
  for (const r of failed) {
    const key = `${r.status} ${r.path.split('?')[0]}`;
    byPath[key] = (byPath[key] ?? 0) + 1;
  }
  return {
    ...extra,
    requests: results.length,
    statuses,
    failed: failed.length,
    failedByPath: byPath,
    latencyMs: {
      p50: percentile(latencies, 50),
      p95: percentile(latencies, 95),
      p99: percentile(latencies, 99),
      max: latencies.length ? Math.round(latencies[latencies.length - 1]) : null,
    },
  };
}

async function timed(url, init, path) {
  const started = performance.now();
  try {
    const response = await fetch(url, { redirect: 'manual', ...init });
    await response.arrayBuffer();
    return { path, status: response.status, ms: performance.now() - started };
  } catch (error) {
    return { path, status: `error:${error.cause?.code ?? error.name}`, ms: performance.now() - started };
  }
}

async function runPages(options) {
  const site = options.site?.replace(/\/$/, '');
  if (!site) throw new Error('pages needs --site');
  const api = options.api?.replace(/\/$/, '');
  const rate = Number(options.rate ?? 30);
  const duration = Number(options.duration ?? 180);
  const maxInflight = Number(options['max-inflight'] ?? 200);
  const visitors = Math.min(254, Number(options.visitors ?? 0));
  const packages = await listSlugs(api, '/catalog/packages', options.headers);
  const events = await listSlugs(api, '/catalog/events', options.headers);
  const nextPath = pageMix(packages, events);

  const results = [];
  const pending = new Set();
  let skipped = 0;
  const startedAt = Date.now();
  const total = Math.round(rate * duration);
  for (let i = 0; i < total; i += 1) {
    const due = startedAt + (i * 1000) / rate;
    const wait = due - Date.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    if (pending.size >= maxInflight) {
      skipped += 1;
      continue;
    }
    const path = nextPath();
    const headers = visitors
      ? { ...options.headers, 'x-forwarded-for': `203.0.113.${1 + (i % visitors)}` }
      : options.headers;
    const request = timed(`${site}${path}`, { headers }, path).then((result) => {
      results.push(result);
      pending.delete(request);
    });
    pending.add(request);
  }
  await Promise.all(pending);
  return summarise(results, {
    mode: 'pages',
    rate,
    durationS: duration,
    elapsedS: Math.round((Date.now() - startedAt) / 1000),
    packageSlugs: packages.length,
    eventSlugs: events.length,
    skippedAtMaxInflight: skipped,
    visitors: visitors || 'one address',
  });
}

async function runPdf(options) {
  const api = options.api?.replace(/\/$/, '');
  if (!api || !options.cookie) throw new Error('pdf needs --api and --cookie');
  const concurrency = Number(options.concurrency ?? 4);
  const rounds = Number(options.rounds ?? 3);
  const headers = { ...options.headers, cookie: options.cookie };
  const results = [];
  for (let round = 0; round < rounds; round += 1) {
    const batch = Array.from({ length: concurrency }, () =>
      timed(`${api}/analytics/export/pdf`, { headers }, '/analytics/export/pdf'),
    );
    results.push(...(await Promise.all(batch)));
  }
  return summarise(results, { mode: 'pdf', concurrency, rounds });
}

const options = parseArgs(process.argv.slice(2));
const run = { pages: runPages, pdf: runPdf }[options.mode];
if (!run) {
  console.error('Usage: node tools/load-check.mjs pages|pdf [options] (see the header)');
  process.exit(2);
}
const summary = await run(options);
console.log(JSON.stringify(summary, null, 2));
process.exit(summary.failed > 0 ? 1 : 0);
