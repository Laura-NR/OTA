import AxeBuilder from '@axe-core/playwright';
import { PrismaClient } from '@ota/db';
import { expect, test, type Locator, type Page } from '@playwright/test';

import { createDispatchableReservation, deleteReservationFixture } from './fixtures';
import { signIn } from './helpers';

process.env.DATABASE_URL ??= 'postgresql://ota:ota@localhost:5432/ota_dev';
const prisma = new PrismaClient();
const STOREFRONT_URL = process.env.E2E_STOREFRONT_URL ?? 'http://localhost:3000';
const BOOKING = 'E2ETHR01';
/** Enough to overflow the tallest thread box (28 rem). */
const LINES = Array.from({ length: 16 }, (_, index) => `E2ETHR line ${index + 1}`);
const START = Date.parse('2026-12-01T09:00:00Z');

/**
 * A long message thread is scrollable by keyboard (WCAG 2.1.1): the trip
 * page's, the desk's booking messages, Ops Lite's inbox and a worker's thread
 * are each one named Tab stop before the reply field, and the keyboard moves
 * them. Chromium makes any scroller a Tab stop by itself, so the axe rule is
 * what fails here when a thread loses its own `tabIndex`.
 */
async function expectKeyboardScroll(page: Page, thread: Locator, reply: Locator) {
  await expect(thread.getByText(LINES.at(-1)!, { exact: true })).toBeVisible();
  const overflow = await thread.evaluate((box) => box.scrollHeight - box.clientHeight);
  expect(overflow, 'the fixture fills the thread past its box').toBeGreaterThan(100);

  const atNewest = () =>
    expect
      .poll(() =>
        thread.evaluate((box) =>
          Math.round(box.scrollHeight - box.clientHeight - box.scrollTop),
        ),
      )
      .toBeLessThanOrEqual(1);
  // A thread opens on its newest message, two of them with a smooth scroll
  // that a key press would cut short.
  await atNewest();

  await reply.focus();
  await page.keyboard.press('Shift+Tab');
  await expect(thread).toBeFocused();
  await page.keyboard.press('Home');
  await expect.poll(() => thread.evaluate((box) => Math.round(box.scrollTop))).toBe(0);
  await page.keyboard.press('End');
  await atNewest();

  const results = await new AxeBuilder({ page })
    .withRules(['scrollable-region-focusable'])
    .analyze();
  expect(results.violations.flatMap((violation) => violation.nodes)).toEqual([]);
}

test.describe('long message threads scroll by keyboard (WCAG 2.1.1)', () => {
  let reservationId: string;
  let supplierId: string;

  test.beforeAll(async () => {
    const { reservation } = await createDispatchableReservation(prisma, BOOKING);
    reservationId = reservation.id;
    await prisma.message.deleteMany({ where: { reservationId } });
    await prisma.message.createMany({
      data: LINES.map((body, index) => ({
        reservationId,
        sender: index % 2 ? ('OPERATIONS' as const) : ('TRAVELER' as const),
        body,
        createdAt: new Date(START + index * 60_000),
      })),
    });
    const guide = await prisma.supplierProfile.findFirstOrThrow({
      where: { user: { email: 'guide@example.test' } },
      select: { id: true },
    });
    supplierId = guide.id;
    await prisma.workerMessage.deleteMany({
      where: { supplierId, body: { startsWith: 'E2ETHR ' } },
    });
    await prisma.workerMessage.createMany({
      data: LINES.map((body, index) => ({
        supplierId,
        sender: index % 2 ? ('OPERATIONS' as const) : ('WORKER' as const),
        body,
        createdAt: new Date(START + index * 60_000),
      })),
    });
  });

  test.afterAll(async () => {
    await prisma.workerMessage.deleteMany({
      where: { supplierId, body: { startsWith: 'E2ETHR ' } },
    });
    await deleteReservationFixture(prisma, BOOKING);
    await prisma.$disconnect();
  });

  test('the traveler’s trip page', async ({ page }) => {
    await signIn(page, 'traveler@example.test', {
      origin: STOREFRONT_URL,
      callbackPath: '/en/account',
    });
    await page.goto(`${STOREFRONT_URL}/en/account/reservations/${reservationId}`);
    await expectKeyboardScroll(
      page,
      page.getByRole('region', { name: 'Conversation' }),
      page.getByRole('textbox', { name: 'Messages' }),
    );
  });

  test('the desk’s booking messages', async ({ page }) => {
    await signIn(page);
    await page.goto(`/bookings/messages?reservation=${reservationId}`);
    await expectKeyboardScroll(
      page,
      page.getByRole('region', { name: 'Conversation' }),
      page.getByRole('textbox', { name: 'Message' }),
    );
  });

  test('a worker’s thread on the supplier page', async ({ page }) => {
    await signIn(page);
    await page.goto(`/suppliers/${supplierId}`);
    await expectKeyboardScroll(
      page,
      page.getByRole('list', { name: 'Messages' }),
      page.getByRole('textbox', { name: /^Write to / }),
    );
  });

  test('a traveler’s thread in the Ops Lite inbox', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await signIn(page);
    await page.goto('/lite/inbox');
    const row = page.getByRole('button').filter({ hasText: BOOKING });
    await expect(async () => {
      await row.click({ timeout: 1_000 });
      await expect(row).toHaveAttribute('aria-pressed', 'true', { timeout: 1_000 });
    }).toPass();
    await expectKeyboardScroll(
      page,
      page.getByRole('list', { name: 'Messages' }),
      page.getByRole('textbox', { name: 'Reply' }),
    );
  });
});
