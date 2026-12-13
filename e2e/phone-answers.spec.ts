import AxeBuilder from '@axe-core/playwright';
import { PrismaClient } from '@ota/db';
import { expect, test, type Locator, type Page } from '@playwright/test';

import { createDispatchableReservation, deleteReservationFixture } from './fixtures';
import { signIn } from './helpers';
import { SERVER_EVENTS_HINT, serverEvents } from './telemetry';

process.env.DATABASE_URL ??= 'postgresql://ota:ota@localhost:5432/ota_dev';
const prisma = new PrismaClient();
const BOARD = 'E2EPHN01';
const BOOKING = 'E2EPHN02';
const STALE = 'E2EPHN03';
const LITE = 'E2EPHN04';
const MINUTE = 60 * 1000;

/**
 * A booking in dispatch whose guide is offered to the seeded guide, with
 * `elapsed` of a two-hour timer gone (above 75 % it is amber).
 */
async function offered(bookingCode: string, elapsed = 0.1) {
  const { reservation, serviceItem } = await createDispatchableReservation(
    prisma,
    bookingCode,
  );
  const guide = await prisma.supplierProfile.findFirstOrThrow({
    where: { user: { email: 'guide@example.test' } },
    select: { id: true },
  });
  const offeredAt = new Date(Date.now() - elapsed * 120 * MINUTE);
  const deadline = new Date(offeredAt.getTime() + 120 * MINUTE);
  await prisma.reservation.update({
    where: { id: reservation.id },
    data: { status: 'DISPATCH_IN_PROGRESS' },
  });
  await prisma.serviceItem.update({
    where: { id: serviceItem.id },
    data: {
      status: 'OFFERED',
      supplierId: guide.id,
      offeredAt,
      dispatchDeadline: deadline,
    },
  });
  await prisma.dispatchOffer.deleteMany({ where: { serviceItemId: serviceItem.id } });
  await prisma.dispatchOffer.create({
    data: {
      serviceItemId: serviceItem.id,
      supplierId: guide.id,
      status: 'OFFERED',
      offeredAt,
      deadline,
    },
  });
  return { reservationId: reservation.id, serviceItemId: serviceItem.id };
}

/** Open the phone answer dialog from `button`, retrying until hydration attaches it. */
async function openDialog(page: Page, button: Locator, bookingCode: string) {
  const dialog = page.getByRole('dialog', {
    name: `Answer by phone · Guide · ${bookingCode}`,
  });
  await expect(async () => {
    await button.click({ timeout: 1_000 });
    await expect(dialog).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  return dialog;
}

/** Choose an answer and send it once; resolves with the API's status. */
async function record(
  page: Page,
  dialog: Locator,
  answer: RegExp,
  reason?: string,
): Promise<number> {
  await dialog.getByRole('radio', { name: answer }).check();
  if (reason) {
    await dialog.getByLabel('Reason they gave').fill(reason);
  }
  const response = page.waitForResponse(
    (candidate) =>
      candidate.url().includes('/phone-answer') &&
      candidate.request().method() === 'POST',
  );
  await dialog.getByRole('button', { name: 'Record answer' }).click();
  return (await response).status();
}

const answers = (serviceItemId: string) =>
  prisma.auditLog.findMany({
    where: {
      entityType: 'ServiceItem',
      entityId: serviceItemId,
      action: { in: ['dispatch.accept', 'dispatch.decline'] },
    },
    select: { action: true, metadata: true, actor: { select: { email: true } } },
  });

/**
 * The desk's "confirmed by phone" (docs/phone-answers-plan.md): what a worker
 * says on the phone to an open offer is recorded as their answer from the
 * board, the booking page and Ops Lite, with who took it; an offer that moved
 * on while the dialog was open is refused and nothing is written.
 */
test.describe('offer answers taken by phone', () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });

  test.afterEach(async () => {
    for (const code of [BOARD, BOOKING, STALE, LITE]) {
      await deleteReservationFixture(prisma, code);
    }
  });

  test.afterAll(async () => {
    await prisma.$disconnect();
  });

  test('a yes taken on the phone from the board moves the booking on', async ({
    page,
  }) => {
    const { reservationId, serviceItemId } = await offered(BOARD);
    const since = new Date();
    await page.goto('/dashboard');
    const row = page
      .getByRole('region', { name: 'Dispatch matrix' })
      .getByRole('row')
      .filter({ hasText: BOARD });
    const dialog = await openDialog(
      page,
      row.getByRole('button', { name: `Record the phone answer · Guide · ${BOARD}` }),
      BOARD,
    );
    await expect(dialog.getByText('What did Example Guide answer?')).toBeVisible();

    expect(await record(page, dialog, /^Accepted by phone/)).toBe(200);

    await expect(dialog).toBeHidden();
    await expect(
      prisma.serviceItem.findUniqueOrThrow({ where: { id: serviceItemId } }),
    ).resolves.toMatchObject({ status: 'ACCEPTED' });
    await expect(
      prisma.reservation.findUniqueOrThrow({ where: { id: reservationId } }),
    ).resolves.toMatchObject({ status: 'ASSEMBLY_AND_ESCALATION' });
    expect(await answers(serviceItemId)).toEqual([
      {
        action: 'dispatch.accept',
        metadata: {
          via: 'phone',
          supplierId: expect.any(String) as string,
          channel: 'desk',
        },
        actor: { email: 'admin@example.test' },
      },
    ]);
    await expect
      .poll(
        async () =>
          (await serverEvents(since))
            .filter(
              (event) =>
                event.event === 'offer_accepted' &&
                event.params.service_item_id === serviceItemId,
            )
            .map((event) => event.params.via),
        { message: SERVER_EVENTS_HINT },
      )
      .toEqual(['phone']);

    // The booking's service says the answer came by phone, and who took it.
    await page.goto(`/bookings/${reservationId}`);
    await expect(
      page.getByText(
        /^Accepted by phone · recorded by Platform Super Admin · \d\d:\d\d$/,
      ),
    ).toBeVisible();
  });

  test('a no taken on the phone from the booking page turns the service red', async ({
    page,
  }) => {
    const { reservationId, serviceItemId } = await offered(BOOKING);
    await page.goto(`/bookings/${reservationId}`);
    const dialog = await openDialog(
      page,
      page.getByRole('button', { name: `Record the phone answer · Guide · ${BOOKING}` }),
      BOOKING,
    );

    // The answer needs a choice, then a reason for a decline.
    const submit = dialog.getByRole('button', { name: 'Record answer' });
    await expect(dialog.getByText('Choose their answer first.')).toBeAttached();
    await dialog.getByRole('radio', { name: /^Declined by phone/ }).check();
    await expect(dialog.getByText('Write the reason they gave.')).toBeAttached();
    await expect(submit).toHaveAttribute('aria-disabled', 'true');
    // The open dialog, with the reason field showing, passes axe (WCAG 2.2 AA).
    const audit = await new AxeBuilder({ page })
      .include('dialog[open]')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(audit.violations.map((violation) => violation.id)).toEqual([]);

    expect(await record(page, dialog, /^Declined by phone/, 'Car in the garage')).toBe(
      200,
    );

    await expect(
      page.getByText(
        /^Declined by phone · recorded by Platform Super Admin · \d\d:\d\d$/,
      ),
    ).toBeVisible();
    await expect(
      prisma.serviceItem.findUniqueOrThrow({ where: { id: serviceItemId } }),
    ).resolves.toMatchObject({ status: 'DECLINED', declineReason: 'Car in the garage' });
    await expect(
      prisma.reservation.findUniqueOrThrow({ where: { id: reservationId } }),
    ).resolves.toMatchObject({ status: 'ACTION_REQUIRED' });
    expect((await answers(serviceItemId))[0]?.metadata).toMatchObject({
      via: 'phone',
      reason: 'Car in the garage',
    });
  });

  test('an offer that times out while the dialog is open is refused, and nothing is written', async ({
    page,
  }) => {
    const { reservationId, serviceItemId } = await offered(STALE);
    await page.goto(`/bookings/${reservationId}`);
    const dialog = await openDialog(
      page,
      page.getByRole('button', { name: `Record the phone answer · Guide · ${STALE}` }),
      STALE,
    );
    // The timer fires on the server while the operator is still on the phone.
    await prisma.serviceItem.update({
      where: { id: serviceItemId },
      data: { status: 'TIMEOUT' },
    });

    expect(await record(page, dialog, /^Accepted by phone/)).toBe(409);

    await expect(dialog.getByRole('alert')).toContainText(
      'This offer changed while the dialog was open',
    );
    expect(await answers(serviceItemId)).toEqual([]);
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toBeHidden();
    await expect(
      page.getByRole('button', { name: `Record the phone answer · Guide · ${STALE}` }),
    ).toHaveCount(0);
  });

  test.describe('Ops Lite on a phone', () => {
    test.use({ viewport: { width: 390, height: 844 } });

    test('the amber card records a yes taken on the phone, logged as Ops Lite', async ({
      page,
    }) => {
      const { serviceItemId } = await offered(LITE, 0.85);
      await page.goto('/lite/alerts');
      await expect(
        page.getByRole('heading', { name: 'Ops Lite · Alerts' }),
      ).toBeVisible();
      const dialog = await openDialog(
        page,
        page.getByRole('button', { name: `Record the phone answer · Guide · ${LITE}` }),
        LITE,
      );

      expect(await record(page, dialog, /^Accepted by phone/)).toBe(200);

      expect((await answers(serviceItemId))[0]?.metadata).toMatchObject({
        via: 'phone',
        channel: 'ops_lite',
      });
    });
  });
});
