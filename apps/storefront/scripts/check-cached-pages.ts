/**
 * The build check of `docs/cacheable-pages-plan.md` §3.3, run by `pnpm build` after
 * `next build`. It fails the build when a public page is no longer served from the
 * page cache, which `next dev` (and so the e2e suite) cannot show.
 *
 * 1. The build's prerender manifest must list exactly the cached routes below (P8a):
 *    a missing one is rendered per request (ƒ), an extra one is cached without having
 *    been reviewed as a page that is the same for every visitor.
 * 2. `next start` against a stand-in API that answers 404 to everything (so every
 *    shared read is null and no data is needed) must answer each route twice, in every
 *    locale, the second time from the cache with the 60 s lifetime. The build alone
 *    cannot see a request-time read (a `cookies()` in the layout still builds as ●) but
 *    then every such page answers 500 in production.
 *
 * A route with a `[slug]` is asked for a slug that does not exist, so it proves the
 * layout and the page up to its read (a kept 404), not the page's rendering of a trip.
 * Every file `next start` writes under `.next` is deleted afterwards, so no page
 * rendered from the stand-in reaches an image.
 */
import { spawn } from 'node:child_process';
import { readdir, readFile, rm, rmdir, stat } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';

import { DEFAULT_LOCALE, SUPPORTED_LOCALES } from '@ota/i18n';

const CACHED_ROUTES = [
  '/[locale]',
  '/[locale]/about',
  '/[locale]/app',
  '/[locale]/blog',
  '/[locale]/blog/[slug]',
  '/[locale]/destinations',
  '/[locale]/destinations/[slug]',
  '/[locale]/events',
  '/[locale]/events/[slug]',
  '/[locale]/join',
  '/[locale]/legal/cookies',
  '/[locale]/legal/privacy',
  '/[locale]/offline',
  '/[locale]/packages',
  '/[locale]/packages/[slug]',
  '/[locale]/packages/compare',
  '/[locale]/support',
  '/[locale]/travel-info',
];
const MISSING_SLUG = 'build-check-no-such-page';
const LIFETIME = 's-maxage=60';
const CONCURRENCY = 4;

const appDir = join(import.meta.dirname, '..');
const distDir = join(appDir, '.next');

async function listFiles(dir: string): Promise<Map<string, string>> {
  const files = new Map<string, string>();
  for (const entry of await readdir(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    const info = await stat(path);
    files.set(path, `${info.size}:${info.mtimeMs}`);
  }
  return files;
}

async function listDirs(dir: string): Promise<Set<string>> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  return new Set(
    entries.filter((e) => e.isDirectory()).map((e) => join(e.parentPath, e.name)),
  );
}

async function manifestRoutes(): Promise<string[]> {
  const manifest = JSON.parse(
    await readFile(join(distDir, 'prerender-manifest.json'), 'utf8'),
  ) as { routes: object; dynamicRoutes: object };
  return [...Object.keys(manifest.dynamicRoutes), ...Object.keys(manifest.routes)].filter(
    (r) => r.startsWith('/[locale]'),
  );
}

function urlsFor(
  route: string,
): { path: string; locale: string; mayBeMissing: boolean }[] {
  const mayBeMissing = route.includes('[slug]');
  return SUPPORTED_LOCALES.map((locale) => {
    const prefix = locale === DEFAULT_LOCALE ? '' : `/${locale}`;
    const rest = route.replace('/[locale]', '').replaceAll('[slug]', MISSING_SLUG);
    return { path: `${prefix}${rest}` || '/', locale, mayBeMissing };
  });
}

function listen(server: Server, port = 0): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () =>
      resolve((server.address() as AddressInfo).port),
    );
  });
}

async function freePort(): Promise<number> {
  const probe = createServer();
  const port = await listen(probe);
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

async function waitFor(url: string, timeoutMs: number, log: () => string): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      await fetch(url, { redirect: 'manual' });
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
  throw new Error(`next start did not answer within ${timeoutMs / 1000} s:\n${log()}`);
}

async function probe(site: string, path: string, locale: string, mayBeMissing: boolean) {
  const answers = [];
  for (let i = 0; i < 2; i += 1) {
    const response = await fetch(`${site}${path}`, {
      redirect: 'manual',
      headers: { 'accept-language': locale },
    });
    await response.arrayBuffer();
    answers.push({
      status: response.status,
      cache: response.headers.get('x-nextjs-cache'),
      cacheControl: response.headers.get('cache-control') ?? '',
    });
  }
  const [, second] = answers as [unknown, (typeof answers)[number]];
  const statusOk = second.status === 200 || (mayBeMissing && second.status === 404);
  const ok = statusOk && second.cache === 'HIT' && second.cacheControl.includes(LIFETIME);
  return { path, ok, answers };
}

async function main() {
  const failures: string[] = [];

  const built = await manifestRoutes();
  for (const route of CACHED_ROUTES) {
    if (!built.includes(route))
      failures.push(`${route}: rendered per request (ƒ in the build)`);
  }
  for (const route of built) {
    if (!CACHED_ROUTES.includes(route)) {
      failures.push(`${route}: cached but not on this check's list (plan P8a)`);
    }
  }
  if (failures.length > 0) return failures;

  // Pages kept by an earlier `next start` of this build (never build output): their
  // copies would answer STALE and be rewritten under the check.
  await rm(join(distDir, 'server/route-cache'), { recursive: true, force: true });

  const before = await listFiles(distDir);
  const dirsBefore = await listDirs(distDir);
  const stub = createServer((_request, response) => {
    response.writeHead(404, { 'content-type': 'application/json' });
    response.end('{"message":"Not Found"}');
  });
  const apiPort = await listen(stub);
  const port = await freePort();
  let log = '';
  const server = spawn(
    process.execPath,
    [
      join(appDir, 'node_modules/next/dist/bin/next'),
      'start',
      '-p',
      String(port),
      '-H',
      '127.0.0.1',
    ],
    {
      cwd: appDir,
      detached: true,
      env: {
        ...process.env,
        API_URL: `http://127.0.0.1:${apiPort}`,
        NEXT_TELEMETRY_DISABLED: '1',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  server.stdout.on('data', (chunk: Buffer) => (log += chunk.toString()));
  server.stderr.on('data', (chunk: Buffer) => (log += chunk.toString()));
  const exited = new Promise((resolve) => server.once('exit', resolve));

  try {
    const site = `http://127.0.0.1:${port}`;
    await waitFor(`${site}/robots.txt`, 60_000, () => log);
    const queue = CACHED_ROUTES.flatMap(urlsFor);
    const results: Awaited<ReturnType<typeof probe>>[] = [];
    await Promise.all(
      Array.from({ length: CONCURRENCY }, async () => {
        for (let next = queue.shift(); next; next = queue.shift()) {
          results.push(await probe(site, next.path, next.locale, next.mayBeMissing));
        }
      }),
    );
    for (const result of results.sort((a, b) => a.path.localeCompare(b.path))) {
      if (result.ok) continue;
      const seen = result.answers
        .map((a) => `${a.status} ${a.cache ?? 'no x-nextjs-cache'} "${a.cacheControl}"`)
        .join(', then ');
      failures.push(`${result.path}: ${seen}`);
    }
    if (failures.length > 0) {
      failures.push(
        `next start said:\n${log.trim()}\n` +
          'DYNAMIC_SERVER_USAGE is a request-time read (cookies(), headers(), a fetch without ' +
          'revalidate); to name it, return [{ locale: "en" }] from one page\'s ' +
          'generateStaticParams for one build (docs/cacheable-pages-plan.md §6, Batch 3).',
      );
    }
    return failures;
  } finally {
    if (server.pid) process.kill(-server.pid, 'SIGTERM');
    await exited;
    await new Promise((resolve) => stub.close(resolve));
    const after = await listFiles(distDir);
    const changed: string[] = [];
    for (const [path, signature] of after) {
      if (!before.has(path)) await rm(path);
      else if (before.get(path) !== signature) changed.push(path);
    }
    const dirs = [...(await listDirs(distDir))].filter((d) => !dirsBefore.has(d));
    for (const dir of dirs.sort((a, b) => b.length - a.length)) await rmdir(dir);
    if (changed.length > 0) {
      failures.push(`next start changed files of the build:\n  ${changed.join('\n  ')}`);
    }
  }
}

const failures = await main();
if (failures.length > 0) {
  console.error(`Cached pages check failed:\n- ${failures.join('\n- ')}`);
  process.exit(1);
}
console.log(
  `Cached pages check: ${CACHED_ROUTES.length} routes x ${SUPPORTED_LOCALES.length} locales served from the cache.`,
);
