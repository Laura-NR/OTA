import { PrismaClient } from '@ota/db';
import { expect, test } from '@playwright/test';

import { signIn } from './helpers';

const LEAVING = {
  email: 'e2e-offboard-leaving@example.test',
  name: 'E2E Offboard Leaving',
};
const LINKED = { email: 'e2e-offboard-linked@example.test', name: 'E2E Offboard Linked' };
const WAITING = {
  email: 'e2e-offboard-waiting@example.test',
  name: 'E2E Offboard Waiting',
};
const ERASED = { email: 'e2e-offboard-erased@example.test', name: 'E2E Offboard Erased' };
const EMAILS = [LEAVING, LINKED, WAITING, ERASED].map((row) => row.email);
const STAY = 'E2E Offboard Linked Stay';
const DAY_MS = 86_400_000;

process.env.DATABASE_URL ??= 'postgresql://ota:ota@localhost:5432/ota_dev';
const prisma = new PrismaClient();

/**
 * This spec owns the four suppliers above (with their audit rows) and the
 * catalog item STAY. They stay PENDING_AUDIT in Granma, so dispatch never
 * offers them anything. Erasure itself runs in the retention scan and is
 * proven live in `apps/api/test/supplier-erasure.integration.test.ts`; here
 * the erased supplier is a fixture, so the spec never runs the scan over the
 * shared dev travelers.
 */
async function cleanup() {
  await prisma.inventoryItem.deleteMany({ where: { name: STAY } });
  const users = await prisma.user.findMany({
    where: {
      OR: [
        { email: { in: EMAILS } },
        // An erased fixture's email is the placeholder; its profile keeps the licence tag.
        { supplierProfile: { rtnLicenseNumber: { startsWith: 'RTN-E2E-OFFBOARD' } } },
      ],
    },
    select: { id: true, supplierProfile: { select: { id: true } } },
  });
  const profileIds = users.flatMap((user) =>
    user.supplierProfile ? [user.supplierProfile.id] : [],
  );
  if (profileIds.length > 0) {
    await prisma.auditLog.deleteMany({
      where: { entityType: 'SupplierProfile', entityId: { in: profileIds } },
    });
  }
  if (users.length > 0) {
    await prisma.user.deleteMany({ where: { id: { in: users.map((user) => user.id) } } });
  }
}

async function createSupplier(
  fixture: { email: string; name: string },
  tag: string,
  account: { deactivatedAt?: Date; anonymizedAt?: Date } = {},
): Promise<string> {
  const user = await prisma.user.create({
    data: {
      email: fixture.email,
      fullName: fixture.name,
      role: 'SERVICE_WORKER',
      ...account,
      supplierProfile: {
        create: {
          category: 'TOUR_GUIDE',
          primaryPhone: '+53 5555 0950',
          provincesActive: ['Granma'],
          rtnLicenseNumber: `RTN-E2E-OFFBOARD-${tag}`,
          verificationStatus: account.deactivatedAt ? 'SUSPENDED' : 'PENDING_AUDIT',
        },
      },
    },
    include: { supplierProfile: true },
  });
  return user.supplierProfile!.id;
}

test.describe('Supplier off-boarding (PII Tier 3)', () => {
  let leavingId = '';
  let linkedId = '';
  let waitingId = '';
  let erasedId = '';

  test.beforeAll(async () => {
    await cleanup();
    leavingId = await createSupplier(LEAVING, '1');
    linkedId = await createSupplier(LINKED, '2');
    waitingId = await createSupplier(WAITING, '3', {
      deactivatedAt: new Date(Date.now() - 10 * DAY_MS),
    });
    erasedId = await createSupplier(ERASED, '4', {
      deactivatedAt: new Date(Date.now() - 40 * DAY_MS),
      anonymizedAt: new Date(Date.now() - 10 * DAY_MS),
    });
    // What erasure leaves on the account and profile (T5a).
    await prisma.supplierProfile.update({
      where: { id: erasedId },
      data: { primaryPhone: '' },
    });
    await prisma.user.updateMany({
      where: { email: ERASED.email },
      data: { email: `anonymized+${erasedId}@anonymized.invalid`, fullName: null },
    });
    await prisma.inventoryItem.create({
      data: {
        type: 'ACCOMMODATION',
        name: STAY,
        province: 'Granma',
        basePrice: '60.00',
        supplierId: linkedId,
      },
    });
  });

  test.afterAll(async () => {
    await cleanup();
    await prisma.$disconnect();
  });

  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });

  test('off-boards a supplier with a reason, then cancels it', async ({ page }) => {
    await page.goto(`/suppliers/${leavingId}`);
    await expect(page.getByRole('heading', { name: LEAVING.name })).toBeVisible();
    await expect(
      page.getByRole('heading', { name: 'Leaving the network' }),
    ).toBeVisible();

    const dialog = page.getByRole('dialog', { name: `Off-board ${LEAVING.name}` });
    await expect(async () => {
      await page.getByRole('button', { name: 'Off-board…' }).click();
      await expect(dialog).toBeVisible({ timeout: 2_000 });
    }).toPass();
    await expect(dialog.getByText('You can cancel until then.')).toBeVisible();
    await dialog.getByLabel('Reason').fill('Moved abroad');
    await dialog.getByRole('button', { name: 'Off-board', exact: true }).click();

    await expect(page.getByText(/^Off-boarded on /)).toBeVisible();
    await expect(page.getByText(/Their personal data is erased on /)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Off-board…' })).toHaveCount(0);
    const user = await prisma.user.findUniqueOrThrow({ where: { email: LEAVING.email } });
    expect(user.deactivatedAt).not.toBeNull();

    await page.getByRole('button', { name: 'Cancel off-boarding' }).click();
    await expect(page.getByRole('button', { name: 'Off-board…' })).toBeVisible();
    await expect(page.getByText(/^Off-boarded on /)).toHaveCount(0);
    const restored = await prisma.user.findUniqueOrThrow({
      where: { email: LEAVING.email },
    });
    expect(restored.deactivatedAt).toBeNull();
  });

  test('lists what stands in the way instead of the form', async ({ page }) => {
    await page.goto(`/suppliers/${linkedId}`);
    const dialog = page.getByRole('dialog', { name: `Off-board ${LINKED.name}` });
    await expect(async () => {
      await page.getByRole('button', { name: 'Off-board…' }).click();
      await expect(dialog).toBeVisible({ timeout: 2_000 });
    }).toPass();

    await expect(
      dialog.getByText(`${LINKED.name} cannot be off-boarded yet:`),
    ).toBeVisible();
    await expect(dialog.getByText('An active catalog item names them.')).toBeVisible();
    await expect(dialog.getByLabel('Reason')).toHaveCount(0);
  });

  test('lists suppliers waiting for erasure on the retention page', async ({ page }) => {
    await page.goto('/customers/retention');

    await expect(page.getByRole('heading', { name: 'Suppliers to erase' })).toBeVisible();
    const row = page.getByRole('row', { name: new RegExp(WAITING.name) });
    await expect(row).toBeVisible();
    await expect(row.getByRole('link', { name: WAITING.name })).toHaveAttribute(
      'href',
      `/suppliers/${waitingId}`,
    );
    const eraseOn = new Date(Date.now() + 20 * DAY_MS).toISOString().slice(0, 10);
    await expect(row.getByRole('cell', { name: eraseOn })).toBeVisible();
    await expect(
      page.getByText(/supplier applications 90 days after their review/),
    ).toBeVisible();
  });

  test('shows an erased supplier without personal data', async ({ page }) => {
    await page.goto(`/suppliers/${erasedId}`);

    await expect(page.getByRole('heading', { name: 'Erased supplier' })).toBeVisible();
    await expect(page.getByText(/^Erased on /)).toBeVisible();
    await expect(page.getByText('anonymized.invalid')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Off-board…' })).toHaveCount(0);

    await page.goto('/suppliers?province=Granma');
    const row = page.getByRole('row', { name: /Erased supplier/ });
    await expect(row).toBeVisible();
    await expect(row.getByText('anonymized.invalid')).toHaveCount(0);
  });
});
