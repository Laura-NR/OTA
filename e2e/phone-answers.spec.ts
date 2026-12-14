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
const LATE_BOARD = 'E2EPHN05';
const LATE_REFUSED = 'E2EPHN06';
const LATE_LITE = 'E2EPHN07';
const STALE_NO = 'E2EPHN08';
const CODES = [
  BOARD,
  BOOKING,
  STALE,
  LITE,
  LATE_BOARD,
  LATE_REFUSED,
  LATE_LITE,
  STALE_NO,
];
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

/** What the timer does when it fires: item and ledger TIMEOUT, booking flagged. */
async function timeOut(serviceItemId: string, reservationId: string) {
  await prisma.serviceItem.update({
    where: { id: serviceItemId },
    data: { status: 'TIMEOUT' },
  });
  await prisma.dispatchOffer.updateMany({
    where: { serviceItemId, status: 'OFFERED' },
    data: { status: 'TIMEOUT' },
  });
  await prisma.reservation.update({
    where: { id: reservationId },
    data: { status: 'ACTION_REQUIRED' },
  });
}

/** A booking flagged red because its guide's offer timed out (L2a's case). */
async function timedOut(bookingCode: string) {
  const ids = await offered(bookingCode, 1.1);
  await timeOut(ids.serviceItemId, ids.reservationId);
  return ids;
}

/** Open the phone answer dialog from `button`, retrying until hydration attaches it. */
async function openDialog(
  page: Page,
  button: Locator,
  bookingCode: string,
  title = 'Answer by phone',
) {
  const dialog = page.getByRole('dialog', {
    name: `${title} · Guide · ${bookingCode}`,
  });
  await expect(async () => {
    await button.click({ timeout: 1_000 });
    await expect(dialog).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  return dialog;
}

/** Send the dialog's one button once; resolves with the API's status. */
async function send(page: Page, dialog: Locator, name: string): Promise<number> {
  const response = page.waitForResponse(
    (candidate) =>
      candidate.url().includes('/phone-answer') &&
      candidate.request().method() === 'POST',
  );
  await dialog.getByRole('button', { name }).click();
  return (await response).status();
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
  return send(page, dialog, 'Record answer');
}

const ledger = (serviceItemId: string) =>
  prisma.dispatchOffer.findMany({ where: { serviceItemId }, select: { status: true } });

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
 * on while the dialog was open is refused and nothing is written. A yes heard
 * after the timer is a late yes (docs/late-phone-yes-plan.md): the ledger keeps
 * the timeout and the flagged booking moves on.
 */
test.describe('offer answers taken by phone', () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });

  test.afterEach(async () => {
    for (const code of CODES) {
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

  test('a yes sent after the timer fired, with the dialog open, is recorded late', async ({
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
    await timeOut(serviceItemId, reservationId);

    expect(await record(page, dialog, /^Accepted by phone/)).toBe(200);

    await expect(dialog).toBeHidden();
    await expect(
      prisma.reservation.findUniqueOrThrow({ where: { id: reservationId } }),
    ).resolves.toMatchObject({ status: 'ASSEMBLY_AND_ESCALATION' });
    expect(await ledger(serviceItemId)).toEqual([{ status: 'TIMEOUT' }]);
    expect((await answers(serviceItemId))[0]?.metadata).toMatchObject({
      via: 'phone',
      late: true,
    });
  });

  test('a no sent after the timer fired is refused, and nothing is written', async ({
    page,
  }) => {
    const { reservationId, serviceItemId } = await offered(STALE_NO);
    await page.goto(`/bookings/${reservationId}`);
    const dialog = await openDialog(
      page,
      page.getByRole('button', { name: `Record the phone answer · Guide · ${STALE_NO}` }),
      STALE_NO,
    );
    await timeOut(serviceItemId, reservationId);

    expect(await record(page, dialog, /^Declined by phone/, 'Busy')).toBe(409);

    await expect(dialog.getByRole('alert')).toContainText(
      'This offer changed while the dialog was open',
    );
    expect(await answers(serviceItemId)).toEqual([]);
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toBeHidden();
    // The row re-reads: the offer timed out, so it now offers the late yes.
    await expect(
      page.getByRole('button', { name: `Record the phone answer · Guide · ${STALE_NO}` }),
    ).toHaveCount(0);
    await expect(
      page.getByRole('button', {
        name: `Record a yes given after the timer · Guide · ${STALE_NO}`,
      }),
    ).toBeVisible();
  });

  test('a late yes from the board moves the flagged booking on; the ledger keeps the timeout', async ({
    page,
  }) => {
    const { reservationId, serviceItemId } = await timedOut(LATE_BOARD);
    const since = new Date();
    await page.goto('/dashboard');
    const row = page
      .getByRole('region', { name: 'Dispatch matrix' })
      .getByRole('row')
      .filter({ hasText: LATE_BOARD });
    await expect(row.getByRole('link', { name: /^\+53/ })).toBeVisible();
    const dialog = await openDialog(
      page,
      row.getByRole('button', {
        name: `Record a yes given after the timer · Guide · ${LATE_BOARD}`,
      }),
      LATE_BOARD,
      'Late yes by phone',
    );
    await expect(
      dialog.getByText(/^The offer to Example Guide timed out at \d\d:\d\d\./),
    ).toBeVisible();
    await expect(dialog.getByRole('radio')).toHaveCount(0);

    expect(await send(page, dialog, 'Record their yes')).toBe(200);

    await expect(dialog).toBeHidden();
    await expect(
      prisma.serviceItem.findUniqueOrThrow({ where: { id: serviceItemId } }),
    ).resolves.toMatchObject({ status: 'ACCEPTED' });
    await expect(
      prisma.reservation.findUniqueOrThrow({ where: { id: reservationId } }),
    ).resolves.toMatchObject({ status: 'ASSEMBLY_AND_ESCALATION' });
    expect(await ledger(serviceItemId)).toEqual([{ status: 'TIMEOUT' }]);
    expect(await answers(serviceItemId)).toEqual([
      {
        action: 'dispatch.accept',
        metadata: {
          via: 'phone',
          supplierId: expect.any(String) as string,
          channel: 'desk',
          late: true,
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
  });

  test('a late yes for a service that has started is refused with its reason', async ({
    page,
  }) => {
    const { reservationId, serviceItemId } = await timedOut(LATE_REFUSED);
    await prisma.serviceItem.update({
      where: { id: serviceItemId },
      data: { serviceDateStart: new Date(Date.now() - 60 * MINUTE) },
    });
    await page.goto(`/bookings/${reservationId}`);
    const dialog = await openDialog(
      page,
      page.getByRole('button', {
        name: `Record a yes given after the timer · Guide · ${LATE_REFUSED}`,
      }),
      LATE_REFUSED,
      'Late yes by phone',
    );
    // The late dialog, with no choice to make, passes axe (WCAG 2.2 AA).
    const audit = await new AxeBuilder({ page })
      .include('dialog[open]')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(audit.violations.map((violation) => violation.id)).toEqual([]);

    expect(await send(page, dialog, 'Record their yes')).toBe(409);

    await expect(dialog.getByRole('alert')).toHaveText(
      'The service has already started. Nothing was recorded: re-dispatch it.',
    );
    expect(await answers(serviceItemId)).toEqual([]);
    await expect(
      prisma.reservation.findUniqueOrThrow({ where: { id: reservationId } }),
    ).resolves.toMatchObject({ status: 'ACTION_REQUIRED' });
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

    test('the red card records a late yes taken on the phone', async ({ page }) => {
      const { reservationId, serviceItemId } = await timedOut(LATE_LITE);
      await page.goto('/lite/alerts');
      await expect(
        page.getByRole('heading', { name: 'Ops Lite · Alerts' }),
      ).toBeVisible();
      const dialog = await openDialog(
        page,
        page.getByRole('button', {
          name: `Record a yes given after the timer · Guide · ${LATE_LITE}`,
        }),
        LATE_LITE,
        'Late yes by phone',
      );

      expect(await send(page, dialog, 'Record their yes')).toBe(200);

      await expect(
        prisma.reservation.findUniqueOrThrow({ where: { id: reservationId } }),
      ).resolves.toMatchObject({ status: 'ASSEMBLY_AND_ESCALATION' });
      expect((await answers(serviceItemId))[0]?.metadata).toMatchObject({
        via: 'phone',
        channel: 'ops_lite',
        late: true,
      });
    });
  });
});
