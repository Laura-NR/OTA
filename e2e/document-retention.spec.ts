import { PrismaClient } from '@ota/db';
import { expect, test } from '@playwright/test';

import { signIn } from './helpers';

const TRAVELER = 'e2e-tier2-anonymized@example.test';
const BOOKING_CODE = 'E2ET2DOC';

process.env.DATABASE_URL ??= 'postgresql://ota:ota@localhost:5432/ota_dev';
const prisma = new PrismaClient();

/**
 * PII Tier 2 on the desk (`docs/pii-tier2-plan.md` D5a, D6a). This spec owns
 * the anonymized traveler above, their booking, its invoice row and its
 * `documents.purged` audit row. The deletions run in the retention scan and are
 * proven live in `apps/api/test/document-retention.integration.test.ts`; here
 * the scan's result is a fixture, so the spec never sweeps the shared dev data.
 */
async function cleanup() {
  const bookings = await prisma.reservation.findMany({
    where: { bookingCode: BOOKING_CODE },
    select: { id: true },
  });
  const ids = bookings.map((booking) => booking.id);
  if (ids.length > 0) {
    await prisma.auditLog.deleteMany({ where: { entityId: { in: ids } } });
    await prisma.reservation.deleteMany({ where: { id: { in: ids } } });
  }
  await prisma.user.deleteMany({ where: { email: TRAVELER } });
}

test.describe('Document retention on the desk (PII Tier 2)', () => {
  let reservationId = '';

  test.beforeAll(async () => {
    await cleanup();
    const traveler = await prisma.user.create({
      data: { email: TRAVELER, role: 'TRAVELER', anonymizedAt: new Date() },
    });
    const booking = await prisma.reservation.create({
      data: {
        userId: traveler.id,
        bookingCode: BOOKING_CODE,
        startDate: new Date('2026-03-10T00:00:00Z'),
        endDate: new Date('2026-03-14T00:00:00Z'),
        status: 'COMPLETED',
        documents: {
          create: [{ type: 'INVOICE', storageKey: `${BOOKING_CODE}/invoice-3.pdf` }],
        },
      },
    });
    reservationId = booking.id;
    await prisma.auditLog.create({
      data: {
        action: 'documents.purged',
        entityType: 'Reservation',
        entityId: reservationId,
        metadata: {
          reasons: ['traveler_anonymized'],
          counts: { VOUCHER: 1, WORK_ORDER: 2 },
        },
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

  const removed =
    /Removed by the retention scan on .+: 1 voucher, 2 work orders \(the traveler's data was erased\)\./;

  test('says what the scan removed and refuses to issue the documents again', async ({
    page,
  }) => {
    let regenerated = false;
    page.on('request', (request) => {
      if (request.method() === 'POST' && request.url().includes('/documents')) {
        regenerated = true;
      }
    });
    await page.goto(`/bookings/documents?reservation=${reservationId}`);

    await expect(page.getByText(removed)).toBeVisible();
    const regenerate = page.getByRole('button', { name: 'Regenerate documents' });
    await expect(regenerate).toHaveAttribute('aria-disabled', 'true');
    await expect(
      page.getByText(
        "The traveler's data was erased, so this booking's documents are not issued again.",
      ),
    ).toBeVisible();
    // An aria-disabled button stays focusable; a forced click must send nothing.
    await regenerate.click({ force: true });
    expect(regenerated).toBe(false);
    // The invoice survives the purge until the fiscal age (D2a).
    await expect(page.getByRole('cell', { name: 'INVOICE' })).toBeVisible();

    await page.goto(`/bookings/${reservationId}`);
    await expect(page.getByText(removed)).toBeVisible();
  });

  test('shows the fiscal age as not set, so invoices and proofs are kept', async ({
    page,
  }) => {
    await page.goto('/customers/retention');
    await expect(
      page.getByText(
        'Invoices and proofs of transfer are kept: the fiscal age is not set (Settings › Thresholds).',
      ),
    ).toBeVisible();

    await page.goto('/settings?tab=thresholds');
    const row = page.getByRole('row', { name: /Fiscal documents kept/ });
    await expect(row.getByRole('cell', { name: 'Not set' }).first()).toBeVisible();
  });
});
