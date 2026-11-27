import { expect, test, type Browser, type Page } from '@playwright/test';

const STOREFRONT_URL = process.env.E2E_STOREFRONT_URL ?? 'http://localhost:3000';
const TRIP = 'trinidad-heritage-trail';

/**
 * Batch 2 of `docs/cacheable-pages-plan.md`: a public page is the same for
 * everyone and kept 60 s, so what depends on the visitor or on the address's
 * query is applied in the browser (P8a). `next dev` renders per request, so
 * these specs prove the browser paths; the production build's cache is proved
 * on the rig (plan §3.5).
 */

/** A device with Next's scripts refused: what shows is the HTML plus the top-of-page script. */
async function unhydrated(browser: Browser, cookies: Record<string, string> = {}) {
  // The storefront's service worker would fetch the scripts past page.route.
  const context = await browser.newContext({ serviceWorkers: 'block' });
  await context.addCookies(
    Object.entries(cookies).map(([name, value]) => ({
      name,
      value,
      domain: 'localhost',
      path: '/',
    })),
  );
  const page = await context.newPage();
  await page.route('**/_next/static/chunks/**', (route) => route.abort());
  return { context, page };
}

function visibility(page: Page, selector: string) {
  return page
    .locator(selector)
    .first()
    .evaluate((element) => getComputedStyle(element).visibility);
}

test.describe('cached public pages apply the visitor and the address in the browser', () => {
  test('a filtered Packages link is held back until the filters are applied', async ({
    browser,
    page,
  }) => {
    const before = await unhydrated(browser);
    try {
      await before.page.goto(`${STOREFRONT_URL}/en/packages?q=no-such-trip`);
      await expect(before.page.locator('html')).toHaveAttribute('data-query', 'pending');
      expect(await visibility(before.page, '[data-url-state]')).toBe('hidden');
      // Without a query nothing waits.
      await before.page.goto(`${STOREFRONT_URL}/en/packages`);
      await expect(before.page.locator('html')).not.toHaveAttribute('data-query', /.*/);
      expect(await visibility(before.page, '[data-url-state]')).toBe('visible');
    } finally {
      await before.context.close();
    }

    const trip = page.locator(`main a[href$="/packages/${TRIP}"]`);
    await page.goto(`${STOREFRONT_URL}/en/packages?q=no-such-trip`);
    await expect(page.locator('html')).not.toHaveAttribute('data-query', /.*/);
    await expect(trip).toHaveCount(0);
    expect(page.url()).toContain('q=no-such-trip');

    await page.goto(`${STOREFRONT_URL}/en/packages?q=trinidad`);
    await expect(trip.first()).toBeVisible();
  });

  test('Compare shows the trips in the address and follows a removal', async ({
    page,
  }) => {
    await page.goto(`${STOREFRONT_URL}/en/packages/compare?trips=${TRIP}`);
    const table = page.getByRole('table');
    await expect(table).toBeVisible();
    await expect(table.getByRole('row', { name: /^Price/ })).toContainText('From €240');
    await table.getByRole('button', { name: /^Remove/ }).click();
    await expect(page).toHaveURL(/\/packages\/compare$/);
    await expect(page.getByRole('table')).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Browse trips' })).toBeVisible();
  });

  test('Destinations opens the province the address names', async ({ page }) => {
    await page.goto(`${STOREFRONT_URL}/en/destinations?province=CU07`);
    await expect(page.locator('html')).not.toHaveAttribute('data-query', /.*/);
    await expect(
      page.getByRole('button', { name: /Sancti Spíritus/, pressed: true }).first(),
    ).toBeVisible();
  });

  test('a package page shows the booking action from the session hint and prices in the visitor’s currency', async ({
    browser,
  }) => {
    const signedOut = await unhydrated(browser, { ota_currency: 'EUR' });
    const hinted = await unhydrated(browser, { ota_currency: 'EUR', ota_signed_in: '1' });
    try {
      for (const { page } of [signedOut, hinted]) {
        await page.goto(`${STOREFRONT_URL}/en/packages/${TRIP}`);
      }
      const card = (page: Page) => page.getByRole('complementary', { name: /book/i });
      await expect(
        card(signedOut.page).getByRole('link', { name: 'Sign in' }),
      ).toBeVisible();
      await expect(
        card(signedOut.page).getByRole('link', { name: 'Check availability & request' }),
      ).toBeHidden();
      await expect(
        card(hinted.page).getByRole('link', { name: 'Check availability & request' }),
      ).toBeVisible();
      await expect(card(hinted.page).getByRole('link', { name: 'Sign in' })).toBeHidden();
    } finally {
      await signedOut.context.close();
      await hinted.context.close();
    }

    const context = await browser.newContext();
    await context.addCookies([
      { name: 'ota_currency', value: 'USD', domain: 'localhost', path: '/' },
    ]);
    const page = await context.newPage();
    try {
      await page.goto(`${STOREFRONT_URL}/en/packages/${TRIP}`);
      await expect(page.locator('html')).not.toHaveAttribute('data-money', /.*/);
      await expect(
        page
          .getByRole('complementary', { name: /book/i })
          .locator('[data-price]')
          .first(),
      ).toHaveText(/^\$\d/);
    } finally {
      await context.close();
    }
  });
});
