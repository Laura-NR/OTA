import { PrismaClient } from '@ota/db';
import { expect, test, type Page } from '@playwright/test';

import { createDispatchableReservation, deleteReservationFixture } from './fixtures';
import { signIn } from './helpers';
import { SERVER_EVENTS_HINT, serverEvents } from './telemetry';

process.env.DATABASE_URL ??= 'postgresql://ota:ota@localhost:5432/ota_dev';
const prisma = new PrismaClient();
const BOOKING_CODE = 'E2EDSP01';

test.describe('dispatch from the dashboard', () => {
  let serviceItemId = '';

  test.beforeEach(async ({ page }) => {
    const { serviceItem } = await createDispatchableReservation(prisma, BOOKING_CODE);
    serviceItemId = serviceItem.id;
    await signIn(page);
  });

  test.afterEach(async () => {
    await deleteReservationFixture(prisma, BOOKING_CODE);
  });

  test.afterAll(async () => {
    await prisma.$disconnect();
  });

  test('starts a submitted booking from the desk tasks and re-dispatches a decline', async ({
    page,
  }) => {
    await page.goto('/dashboard');
    const task = page
      .getByRole('listitem')
      .filter({ hasText: `Ready to dispatch · ${BOOKING_CODE}` });
    const matrix = page.getByRole('region', { name: 'Dispatch matrix' });
    const row = matrix.getByRole('row').filter({ hasText: BOOKING_CODE });
    const since = new Date();

    // Client components: retry until hydration attaches the handlers.
    await expect(async () => {
      await task.getByRole('button', { name: 'Start dispatch' }).click();
      await expect(
        row.getByRole('link', { name: BOOKING_CODE, exact: true }),
      ).toBeVisible({
        timeout: 3_000,
      });
    }).toPass({ timeout: 30_000 });

    await expect(row.getByText(/^Offered · /)).toBeVisible();
    await expect(row.getByText(/^Example Guide/)).toBeVisible();

    // T-Events: the dispatch engine reports the move and the offer itself,
    // with the offer's timer and no supplier id.
    const dispatched = async () =>
      (await serverEvents(since)).filter(
        (event) =>
          (event.event === 'booking_state_changed' &&
            event.params.booking_code === BOOKING_CODE) ||
          (event.event === 'offer_sent' &&
            event.params.service_item_id === serviceItemId),
      );
    await expect
      .poll(async () => (await dispatched()).map((event) => event.event), {
        message: SERVER_EVENTS_HINT,
      })
      .toEqual(['booking_state_changed', 'offer_sent']);
    const [moved, offered] = await dispatched();
    expect(moved!.params).toEqual({
      booking_code: BOOKING_CODE,
      from: 'ITINERARY_SUBMITTED',
      to: 'DISPATCH_IN_PROGRESS',
      actor: 'super_admin',
      reason: 'dispatch_started',
    });
    expect(offered!.params).toEqual({
      service_item_id: serviceItemId,
      service_type: 'GUIDE',
      timer_h: expect.any(Number) as number,
    });

    // The worker declines (written directly, as the worker app would): red.
    await prisma.serviceItem.update({
      where: { id: serviceItemId },
      data: { status: 'DECLINED', respondedAt: new Date() },
    });
    await page.reload();
    await expect(row.getByText('Declined', { exact: true })).toBeVisible();

    const panel = page.getByRole('dialog', {
      name: new RegExp(`^Re-dispatch Guide · ${BOOKING_CODE}`),
    });
    await expect(async () => {
      await row.getByRole('button', { name: 'Re-dispatch' }).click();
      await expect(panel).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: 20_000 });

    // The only seeded guide was already offered this service.
    await expect(
      panel.getByText('No other qualified worker is free for this service right now.'),
    ).toBeVisible();
  });

  test('refuses a re-dispatch once a worker has taken the service, and keeps them on it', async ({
    page,
  }) => {
    const guide = await prisma.supplierProfile.findFirstOrThrow({
      where: { user: { email: 'guide@example.test' } },
    });
    const item = await prisma.serviceItem.findUniqueOrThrow({
      where: { id: serviceItemId },
    });
    await prisma.reservation.update({
      where: { id: item.reservationId },
      data: { status: 'ACTION_REQUIRED' },
    });

    await page.goto('/dashboard');
    const row = page
      .getByRole('region', { name: 'Dispatch matrix' })
      .getByRole('row')
      .filter({ hasText: BOOKING_CODE });
    const panel = page.getByRole('dialog', {
      name: new RegExp(`^Re-dispatch Guide · ${BOOKING_CODE}`),
    });
    await expect(async () => {
      await row.getByRole('button', { name: 'Re-dispatch' }).click();
      await expect(panel).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: 20_000 });
    const offer = panel.getByRole('button', { name: /^Offer/ });
    await expect(offer).toBeVisible();

    // The guide takes the service while the drawer is open (an answer the
    // page has not heard of yet): the offer must not take it away.
    await prisma.serviceItem.update({
      where: { id: serviceItemId },
      data: {
        status: 'ACCEPTED',
        supplierId: guide.id,
        offeredAt: new Date(),
        respondedAt: new Date(),
      },
    });
    await offer.click();

    await expect(
      panel.getByText(
        'A worker has taken this service, so it was not re-dispatched. Close this and check the row.',
      ),
    ).toBeVisible();
    await expect(
      prisma.serviceItem.findUniqueOrThrow({ where: { id: serviceItemId } }),
    ).resolves.toMatchObject({ status: 'ACCEPTED', supplierId: guide.id });
    expect(await prisma.dispatchOffer.count({ where: { serviceItemId } })).toBe(0);
    expect(
      await prisma.auditLog.count({
        where: { entityId: serviceItemId, action: 'dispatch.reassign' },
      }),
    ).toBe(0);
  });

  test.describe('calendar and reliability', () => {
    const HISTORY_CODE = 'E2EDSP02';
    let guideId = '';

    test.beforeEach(async () => {
      const guide = await prisma.supplierProfile.findFirstOrThrow({
        where: { user: { email: 'guide@example.test' } },
      });
      guideId = guide.id;
    });

    test.afterEach(async () => {
      await prisma.availability.deleteMany({
        where: { supplierId: guideId, date: new Date('2027-05-02T00:00:00Z') },
      });
      await deleteReservationFixture(prisma, HISTORY_CODE);
    });

    /** Start dispatch from the dashboard and return the booking's matrix row. */
    async function startFromDashboard(page: Page) {
      await page.goto('/dashboard');
      const task = page
        .getByRole('listitem')
        .filter({ hasText: `Ready to dispatch · ${BOOKING_CODE}` });
      await expect(async () => {
        await task.getByRole('button', { name: 'Start dispatch' }).click();
        await expect(task).toHaveCount(0, { timeout: 3_000 });
      }).toPass({ timeout: 30_000 });
      return page
        .getByRole('region', { name: 'Dispatch matrix' })
        .getByRole('row')
        .filter({ hasText: BOOKING_CODE })
        .first();
    }

    test('skips a guide who blocked a day of the service', async ({ page }) => {
      // The service runs 1–5 May 2027; the guide blocks the 2nd.
      await prisma.availability.upsert({
        where: {
          supplierId_date: {
            supplierId: guideId,
            date: new Date('2027-05-02T00:00:00Z'),
          },
        },
        create: {
          supplierId: guideId,
          date: new Date('2027-05-02T00:00:00Z'),
          isAvailable: false,
        },
        update: { isAvailable: false },
      });

      const candidates = await page.request.get(
        `/api/ota/service-items/${serviceItemId}/candidates`,
      );
      expect(await candidates.json()).toEqual([]);

      await startFromDashboard(page);
      await expect
        .poll(
          async () =>
            (await prisma.serviceItem.findUniqueOrThrow({ where: { id: serviceItemId } }))
              .supplierId,
        )
        .toBeNull();
    });

    test('skips a guide below 85 % but lets the desk offer them by hand', async ({
      page,
    }) => {
      // Five answered offers on another booking: 3 accepted, 2 declined (60 %).
      const { serviceItem: history } = await createDispatchableReservation(
        prisma,
        HISTORY_CODE,
      );
      await prisma.dispatchOffer.createMany({
        data: [0, 1, 2, 3, 4].map((index) => ({
          serviceItemId: history.id,
          supplierId: guideId,
          status: index < 3 ? ('ACCEPTED' as const) : ('DECLINED' as const),
          offeredAt: new Date('2026-08-01T10:00:00Z'),
          deadline: new Date('2026-08-01T12:00:00Z'),
          respondedAt: new Date('2026-08-01T10:05:00Z'),
        })),
      });

      const row = await startFromDashboard(page);
      await expect
        .poll(
          async () =>
            (await prisma.serviceItem.findUniqueOrThrow({ where: { id: serviceItemId } }))
              .supplierId,
        )
        .toBeNull();

      await page.reload();
      const panel = page.getByRole('dialog', {
        name: new RegExp(`^Re-dispatch Guide · ${BOOKING_CODE}`),
      });
      await expect(async () => {
        await row.getByRole('button', { name: 'Re-dispatch' }).click();
        await expect(panel).toBeVisible({ timeout: 2_000 });
      }).toPass({ timeout: 20_000 });
      await expect(panel.getByText('Below 85 % · manual only')).toBeVisible();
      await expect(panel.getByText('60 % acceptance')).toBeVisible();

      await panel.getByRole('button', { name: /^Offer/ }).click();
      await expect
        .poll(
          async () =>
            (await prisma.serviceItem.findUniqueOrThrow({ where: { id: serviceItemId } }))
              .supplierId,
        )
        .toBe(guideId);
    });
  });
});
