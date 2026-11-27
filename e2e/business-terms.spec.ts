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
 * end: a Super Admin proposes new emergency contacts in the section's form on
 * Settings › Business terms, a second applies them, and the traveler's Support
 * page and the Manifest tab follow; a value outside the manifest's rules is
 * marked in the form and cannot be proposed, and removing a deposit plan a
 * package still names is refused by the API; "Back to the file" restores the
 * manifest's contacts. This spec owns the address above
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

/**
 * The traveler's Support page lists `shown` and not `gone` among its emergency
 * contacts. The page and the terms it reads are kept 60 s
 * (`docs/cacheable-pages-plan.md` P2a), so a change shows within a minute.
 */
async function expectSupportContacts(page: Page, shown: string, gone: string) {
  await expect(async () => {
    await page.goto(`${STOREFRONT_URL}/en/support`);
    const region = page.getByRole('region', { name: /emergenc/i });
    await expect(region.getByText(shown)).toBeVisible({ timeout: 2_000 });
    await expect(region.getByText(gone)).toHaveCount(0, { timeout: 2_000 });
  }).toPass({ timeout: 90_000, intervals: [5_000] });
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
    // The Support page can take a minute to follow (expectSupportContacts).
    test.setTimeout(180_000);
    const { page } = proposer;
    await expect(
      page.getByRole('heading', { name: 'Business terms in force' }),
    ).toBeVisible();
    const contacts = page.getByRole('group', { name: 'Emergency contacts' });
    const first = contacts.getByRole('group', { name: 'Contact 1' });
    await expect(first.getByLabel('Name')).toHaveValue('Operations desk (24/7)');

    await expect(async () => {
      await first.getByLabel('Name').fill(NIGHT_LINE.label);
      await expect(page.getByText('Sections changed: Emergency contacts.')).toBeVisible({
        timeout: 1_000,
      });
    }).toPass();
    await first.getByLabel('Phone').fill(NIGHT_LINE.phone);
    for (const n of [4, 3, 2]) {
      await contacts.getByRole('button', { name: `Remove Contact ${n}` }).click();
    }
    await expect(contacts.getByRole('group', { name: /^Contact \d+$/ })).toHaveCount(1);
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
    await expectSupportContacts(approver, NIGHT_LINE.label, 'Operations desk (24/7)');
    await approver.goto('/settings?tab=manifest');
    await expect(
      approver.getByText(
        'Changed on the desk, in force over the file: Emergency contacts.',
      ),
    ).toBeVisible();
  });

  test('marks a value outside the rules, and the API refuses a plan in use', async () => {
    const { page } = proposer;
    await page.goto('/settings?tab=terms');
    const surcharge = page.getByLabel('Card surcharge (%)');
    await expect(async () => {
      await surcharge.fill('25');
      await expect(page.getByText('Enter 10 or less.')).toBeVisible({ timeout: 1_000 });
    }).toPass();
    await page.getByLabel('Why').fill('E2E terms: too much');
    const propose = page.getByRole('button', {
      name: 'Propose · needs a second Super Admin',
    });
    await expect(propose).toHaveAttribute('aria-disabled', 'true');
    await expect(
      page.getByText('Fix the marked fields in Card surcharge (%) first.'),
    ).toBeVisible();
    await surcharge.fill('0');
    await expect(page.getByText('Nothing changed yet.')).toBeVisible();

    // The form cannot know which packages name a plan; the API refuses it.
    await page
      .getByRole('group', { name: 'Deposit plans' })
      .getByRole('button', { name: 'Remove standard' })
      .click();
    await expect(
      page.getByText('Sections changed: Deposit and cancellation policies.'),
    ).toBeVisible();
    await expect(
      page.getByLabel('Default deposit plan').locator('option:checked'),
    ).toHaveText('standard (removed)');
    await propose.click();
    await expect(
      page.getByText(
        'Not saved: a package or the proposal defaults still name these policies: standard.',
      ),
    ).toBeVisible();
    expect(
      await prisma.operatingSettings.count({
        where: { reason: { startsWith: 'E2E terms: too much' } },
      }),
    ).toBe(0);
  });

  test('"Back to the file" restores the manifest contacts once applied', async () => {
    // The Support page can take a minute to follow (expectSupportContacts).
    test.setTimeout(180_000);
    const { page } = proposer;
    await page.goto('/settings?tab=terms');
    const contacts = page.getByRole('group', { name: 'Emergency contacts' });
    await expect(async () => {
      await contacts.getByRole('button', { name: 'Back to the file' }).click();
      await expect(
        contacts.getByRole('group', { name: 'Contact 1' }).getByLabel('Name'),
      ).toHaveValue('Operations desk (24/7)', { timeout: 1_000 });
    }).toPass();
    await expect(contacts.getByRole('group', { name: /^Contact \d+$/ })).toHaveCount(4);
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

    await expectSupportContacts(approver, 'Operations desk (24/7)', NIGHT_LINE.label);
  });
});
