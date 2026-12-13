import { expect, request, test, type BrowserContext, type Page } from '@playwright/test';

import { signIn } from './helpers';

const STOREFRONT_URL = process.env.E2E_STOREFRONT_URL ?? 'http://localhost:3000';
const TRAVELER = 'traveler@example.test';

/**
 * Batch 1 of `docs/cacheable-pages-plan.md`: the storefront's shared layout
 * reads nothing of the visitor's, so a page can be cached for everyone (Batch
 * 2 caches the public pages).
 * What differs per visitor is marked on `<html>` by the top-of-page script
 * before the first paint (P3a–P5a) and read by the providers in the browser.
 */

/** The page's markup without its scripts and the dev server's cache-busting stamps. */
function markup(html: string): string {
  return html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, '').replace(/\?v=\d+/g, '');
}

/** Device cookies a returning visitor carries, beside their session. */
async function addDeviceCookies(context: BrowserContext) {
  await context.addCookies(
    [
      ['ota_display', 'large-text'],
      ['ota_currency', 'USD'],
      ['ota_advisories_dismissed', '0b9f3a52-5c3e-4a8e-9a43-3f3d5f1c2e10'],
      // Same domain and path as the suite's default cookies, so these replace them.
    ].map(([name, value]) => ({ name, value, domain: 'localhost', path: '/' })),
  );
}

/** Open a page with Next's scripts refused: what shows is the HTML plus the top-of-page script. */
async function openUnhydrated(page: Page, path: string) {
  await page.route('**/_next/static/chunks/**', (route) => route.abort());
  await page.goto(`${STOREFRONT_URL}${path}`);
}

test.describe('the storefront layout is the same for every visitor', () => {
  test.describe.configure({ mode: 'serial' });
  let traveler: BrowserContext;

  test.beforeAll(async ({ browser }) => {
    // The storefront's service worker would fetch the scripts past page.route.
    traveler = await browser.newContext({ serviceWorkers: 'block' });
    const page = await traveler.newPage();
    await signIn(page, TRAVELER, { origin: STOREFRONT_URL, callbackPath: '/en/account' });
    await expect(page.getByRole('heading', { level: 1, name: /^Hola/ })).toBeVisible();
    await addDeviceCookies(traveler);
    await page.close();
  });

  test.afterAll(async () => {
    await traveler.close();
  });

  test('a signed-in visitor with every device cookie gets the markup a new visitor gets', async () => {
    // The browser confirmed the session and wrote the device hint (P3a).
    await expect
      .poll(async () =>
        (await traveler.cookies(STOREFRONT_URL)).find(
          (cookie) => cookie.name === 'ota_signed_in',
        ),
      )
      .toMatchObject({ value: '1', httpOnly: false });

    const anonymous = await request.newContext();
    try {
      // Batch 2 caches whole pages, so every page with a per-visitor part
      // the browser now applies is the same too (cacheable pages P8a).
      for (const path of [
        '/en/about',
        '/en/packages',
        '/en/travel-info',
        '/en/packages/trinidad-heritage-trail',
        '/en/packages/compare',
        '/en/destinations',
        '/en/events/havana-jazz-festival-2027',
        '/en/legal/cookies',
        '/en/app',
      ]) {
        // `next dev` streams the metadata of the first render after it compiles
        // a page (the <title> comes later), so on a cold server the first of the
        // two compared fetches would differ from the second: one throwaway first.
        await anonymous.get(`${STOREFRONT_URL}${path}`);
        const mine = await traveler.request.get(`${STOREFRONT_URL}${path}`);
        const theirs = await anonymous.get(`${STOREFRONT_URL}${path}`);
        expect(mine.status(), path).toBe(200);
        expect(markup(await mine.text()), path).toBe(markup(await theirs.text()));
      }
    } finally {
      await anonymous.dispose();
    }
  });

  test('before any of the page’s scripts run, the device’s choices already show', async () => {
    const page = await traveler.newPage();
    await openUnhydrated(page, '/en/packages');
    const root = page.locator('html');
    await expect(root).toHaveAttribute('data-text-size', 'large');
    await expect(root).toHaveAttribute('data-signed-in', 'true');
    // USD is chosen: the HTML's EUR prices keep their place but stay invisible (P4a).
    await expect(root).toHaveAttribute('data-money', 'pending');
    const price = page.getByRole('article').first().locator('[data-price]').first();
    await expect(price).toBeAttached();
    await expect(price).toHaveCSS('visibility', 'hidden');
    const header = page.getByRole('banner');
    await expect(header.getByRole('link', { name: 'My account' })).toBeVisible();
    await expect(header.getByRole('link', { name: 'Sign in' })).toBeHidden();
    // The cookie choice is made (the suite's default): no banner, not even for a frame.
    await expect(page.getByRole('region', { name: 'Cookies, your choice' })).toBeHidden();
    await page.close();
  });

  test('with the scripts running, the prices turn to the chosen currency', async ({
    browser,
  }) => {
    // A visitor without an account: the cookie decides (a traveler's saved choice outranks it).
    const context = await browser.newContext();
    await context.addCookies([
      { name: 'ota_currency', value: 'USD', domain: 'localhost', path: '/' },
    ]);
    const page = await context.newPage();
    await page.goto(`${STOREFRONT_URL}/en/packages`);
    await expect(page.locator('html')).not.toHaveAttribute('data-money', /.*/);
    const price = page.getByRole('article').first().locator('[data-price]').first();
    await expect(price).toHaveCSS('visibility', 'visible');
    await expect(price).toContainText('$');
    await expect(price).not.toContainText('€');
    await context.close();
  });

  test('a new visitor sees the cookie banner from the first paint', async ({
    browser,
  }) => {
    const context = await browser.newContext({
      storageState: { cookies: [], origins: [] },
      serviceWorkers: 'block',
    });
    const page = await context.newPage();
    await openUnhydrated(page, '/en/about');
    await expect(page.locator('html')).toHaveAttribute('data-consent', 'needed');
    await expect(
      page.getByRole('region', { name: 'Cookies, your choice' }),
    ).toBeVisible();
    const header = page.getByRole('banner');
    await expect(header.getByRole('link', { name: 'Sign in' })).toBeVisible();
    await expect(header.getByRole('link', { name: 'My account' })).toBeHidden();
    await context.close();
  });

  test('signing out drops the device hint, and the header says Sign in again', async () => {
    const page = await traveler.newPage();
    await page.goto(`${STOREFRONT_URL}/en/account`);
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(
      page.getByRole('banner').getByRole('link', { name: 'Sign in' }),
    ).toBeVisible();
    await expect(page.locator('html')).not.toHaveAttribute('data-signed-in', /.*/);
    await expect
      .poll(async () =>
        (await traveler.cookies(STOREFRONT_URL)).some(
          (cookie) => cookie.name === 'ota_signed_in',
        ),
      )
      .toBe(false);
    await page.close();
  });
});
