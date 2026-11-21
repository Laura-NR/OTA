import { PrismaClient } from '@ota/db';
import {
  expect,
  test,
  type Browser,
  type BrowserContext,
  type Page,
} from '@playwright/test';

import { signIn } from './helpers';

const STOREFRONT_URL = process.env.E2E_STOREFRONT_URL ?? 'http://localhost:3000';
const FOUNDER = 'terms-e2e-founder@example.test';
const NIGHT_LINE = { label: 'E2E night line', phone: '+53 5555 0999' };

process.env.DATABASE_URL ??= 'postgresql://ota:ota@localhost:5432/ota_dev';
const prisma = new PrismaClient();

/**
 * Business terms from the desk (`docs/schema-m9-business-terms.md`), end to
 * end: a Super Admin proposes new emergency contacts on Settings › Business
 * terms, a second applies them, and the traveler's Support page and the
 * Manifest tab follow; a section the manifest refuses is not saved; "Back to
 * the file" restores the manifest's contacts. This spec owns the address above
 * and the settings versions whose reason starts with "E2E terms"; `afterAll`
 * puts the file's terms back with the same sessions.
 */
async function cleanup() {
  const users = await prisma.user.findMany({
    where: { email: FOUNDER },
    select: { id: true },
  });
  const versions = await prisma.operatingSettings.findMany({
    where: { reason: { startsWith: 'E2E terms' } },
    select: { id: true },
  });
  await prisma.auditLog.deleteMany({
    where: { entityId: { in: [...users, ...versions].map((row) => row.id) } },
  });
  await prisma.operatingSettings.deleteMany({
    where: { id: { in: versions.map((row) => row.id) } },
  });
  await prisma.user.deleteMany({ where: { email: FOUNDER } });
}

async function desk(browser: Browser, email?: string) {
  const context = await browser.newContext({ baseURL: 'http://localhost:3002' });
  const page = await context.newPage();
  await signIn(page, email, { callbackPath: '/settings?tab=terms' });
  return { context, page };
}

async function supportContacts(page: Page) {
  await page.goto(`${STOREFRONT_URL}/en/support`);
  return page.getByRole('region', { name: /emergenc/i });
}

test.describe('M9 business terms', () => {
  test.describe.configure({ mode: 'serial' });
  let proposer: { context: BrowserContext; page: Page };
  let founder: { context: BrowserContext; page: Page };
  let overridden = false;

  test.beforeAll(async ({ browser }) => {
    await cleanup();
    await prisma.user.create({
      data: { email: FOUNDER, fullName: 'E2E Terms Founder', role: 'SUPER_ADMIN' },
    });
    proposer = await desk(browser);
    founder = await desk(browser, FOUNDER);
  });

  test.afterAll(async () => {
    // Never leave the desk's contacts in force for the rest of the suite.
    if (overridden) {
      const current = await proposer.page.request.get('/api/ota/settings/operating');
      const { values } = (await current.json()) as { values: Record<string, unknown> };
      const proposed = await proposer.page.request.post(
        '/api/ota/settings/operating/versions',
        {
          data: {
            values: { ...values, terms: {} },
            reason: 'E2E terms: back to the file',
          },
        },
      );
      const { id } = (await proposed.json()) as { id: string };
      await founder.page.request.post(`/api/ota/settings/operating/versions/${id}/apply`);
    }
    await proposer?.context.close();
    await founder?.context.close();
    await cleanup();
    await prisma.$disconnect();
  });

  test('a Super Admin proposes new emergency contacts and a second applies them', async () => {
    const { page } = proposer;
    await expect(
      page.getByRole('heading', { name: 'Business terms in force' }),
    ).toBeVisible();
    const editor = page.getByLabel('Emergency contacts (JSON)');
    await expect(editor).toHaveValue(/Operations desk \(24\/7\)/);

    await expect(async () => {
      await editor.fill(JSON.stringify([NIGHT_LINE], null, 2));
      await expect(page.getByText('Sections changed: Emergency contacts.')).toBeVisible({
        timeout: 1_000,
      });
    }).toPass();
    await page.getByLabel('Why').fill('E2E terms: a night line only');
    await page
      .getByRole('button', { name: 'Propose · needs a second Super Admin' })
      .click();
    await expect(
      page.getByRole('heading', { name: /waits for a second Super Admin/ }),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Withdraw' })).toBeVisible();

    const { page: approver } = founder;
    await approver.reload();
    const pending = approver.locator('section', {
      has: approver.getByRole('heading', { name: /waits for a second Super Admin/ }),
    });
    await expect(pending.getByText('E2E night line')).toBeVisible();
    await expect(async () => {
      await pending.getByRole('button', { name: 'Apply' }).click();
      await expect(
        approver.getByRole('heading', { name: /waits for a second Super Admin/ }),
      ).toHaveCount(0, { timeout: 2_000 });
    }).toPass();
    overridden = true;

    await expect(approver.getByText('Changed on the desk', { exact: true })).toHaveCount(
      1,
    );

    // The traveler's Support page and the Manifest tab read the terms in force.
    const region = await supportContacts(approver);
    await expect(region.getByText(NIGHT_LINE.label)).toBeVisible();
    await expect(region.getByText('Operations desk (24/7)')).toHaveCount(0);
    await approver.goto('/settings?tab=manifest');
    await expect(
      approver.getByText(
        'Changed on the desk, in force over the file: Emergency contacts.',
      ),
    ).toBeVisible();
  });

  test('refuses a section the manifest refuses and says where', async () => {
    const { page } = proposer;
    await page.goto('/settings?tab=terms');
    const editor = page.getByLabel('Card surcharge (%) (JSON)');
    await expect(async () => {
      await editor.fill('25');
      await expect(page.getByText('Sections changed: Card surcharge (%).')).toBeVisible({
        timeout: 1_000,
      });
    }).toPass();
    await page.getByLabel('Why').fill('E2E terms: too much');
    await page
      .getByRole('button', { name: 'Propose · needs a second Super Admin' })
      .click();
    await expect(page.getByText(/^Not saved: Card surcharge \(%\): /)).toBeVisible();
    expect(
      await prisma.operatingSettings.count({ where: { reason: 'E2E terms: too much' } }),
    ).toBe(0);
  });

  test('"Back to the file" restores the manifest contacts once applied', async () => {
    const { page } = proposer;
    await page.goto('/settings?tab=terms');
    const contacts = page.getByRole('group', { name: 'Emergency contacts' });
    await expect(async () => {
      await contacts.getByRole('button', { name: 'Back to the file' }).click();
      await expect(page.getByLabel('Emergency contacts (JSON)')).toHaveValue(
        /Operations desk \(24\/7\)/,
        { timeout: 1_000 },
      );
    }).toPass();
    await page.getByLabel('Why').fill('E2E terms: back to the file');
    await page
      .getByRole('button', { name: 'Propose · needs a second Super Admin' })
      .click();
    await expect(
      page.getByRole('heading', { name: /waits for a second Super Admin/ }),
    ).toBeVisible();

    const { page: approver } = founder;
    await approver.goto('/settings?tab=terms');
    await expect(approver.getByText('Proposed: back to the file')).toBeVisible();
    await approver.getByRole('button', { name: 'Apply' }).click();
    await expect(
      approver.getByRole('heading', { name: /waits for a second Super Admin/ }),
    ).toHaveCount(0);
    overridden = false;
    await expect(approver.getByText('Changed on the desk', { exact: true })).toHaveCount(
      0,
    );

    const region = await supportContacts(approver);
    await expect(region.getByText('Operations desk (24/7)')).toBeVisible();
    await expect(region.getByText(NIGHT_LINE.label)).toHaveCount(0);
  });
});
