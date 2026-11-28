import { expect, test } from '@playwright/test';
import { PrismaClient } from '@ota/db';

import { deleteReservationFixture } from './fixtures';
import { signIn } from './helpers';

const prisma = new PrismaClient();
// Trips in 2001-2002 so `?year=2001` and `?year=2002` show these alone, whatever the
// dev data holds.
const PARTY_CODE = 'E2EBNT01';
const CANCELLED_CODE = 'E2EBNT02';

test.describe('regulatory reporting', () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });

  test.afterAll(async () => {
    await deleteReservationFixture(prisma, PARTY_CODE);
    await deleteReservationFixture(prisma, CANCELLED_CODE);
    await prisma.$disconnect();
  });

  test('renders the MINTUR summary and the fiscal export on Reports', async ({
    page,
  }) => {
    await page.goto('/reports/regulatory');
    await expect(page).toHaveURL(/\/reports#regulatory$/);

    await expect(
      page.getByRole('heading', { name: 'Regulatory & tax compliance' }),
    ).toBeVisible();
    await expect(page.getByText('Specialised ratio', { exact: true })).toBeVisible();
    await expect(
      page.getByRole('heading', { name: 'Tourism classification' }),
    ).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Nationalities' })).toBeVisible();
    await expect(
      page.getByRole('heading', { name: 'Geographic circuits' }),
    ).toBeVisible();
    await expect(page.getByRole('cell', { name: 'ECOTOURISM' })).toBeVisible();
    await expect(
      page.getByRole('link', { name: 'Download fiscal ledger (CSV)' }),
    ).toBeVisible();
  });

  test('classifies a booking from the operator workbench', async ({ page }) => {
    await page.goto('/bookings');
    const card = page.getByRole('link', { name: /E2E0001/ });
    await expect(card).toBeVisible();
    await card.click();

    await page.getByLabel('Tourism classification').selectOption('ECOTOURISM');
    await page.getByRole('button', { name: 'Save', exact: true }).click();

    await expect(page.getByText('reservation.classified').first()).toBeVisible();
  });

  test('counts confirmed trips by arrival, each night where it is spent, each traveler', async ({
    page,
  }) => {
    test.setTimeout(60_000);
    const traveler = await prisma.user.findUniqueOrThrow({
      where: { email: 'traveler@example.test' },
    });
    await deleteReservationFixture(prisma, PARTY_CODE);
    await deleteReservationFixture(prisma, CANCELLED_CODE);

    // A party of three across the year end, two of them on the party list.
    const arrival = new Date('2001-12-30T00:00:00Z');
    const departure = new Date('2002-01-02T00:00:00Z');
    await prisma.reservation.create({
      data: {
        userId: traveler.id,
        bookingCode: PARTY_CODE,
        startDate: arrival,
        endDate: departure,
        status: 'CONFIRMED',
        totalCurrency: 'EUR',
        totalAmount: '300.00',
        partySize: 3,
        travelers: {
          create: [
            { position: 0, isLead: true, fullName: 'E2E Lead', nationality: 'ES' },
            { position: 1, fullName: 'E2E Companion', nationality: 'FR' },
          ],
        },
        serviceItems: {
          create: [
            {
              serviceType: 'ACCOMMODATION',
              serviceDateStart: arrival,
              serviceDateEnd: departure,
              province: 'Sancti Spíritus',
              status: 'UNASSIGNED',
            },
            {
              serviceType: 'GUIDE',
              serviceDateStart: arrival,
              serviceDateEnd: departure,
              province: 'Sancti Spíritus',
              status: 'UNASSIGNED',
            },
          ],
        },
      },
    });
    // A cancelled trip in the same year counts for nothing.
    await prisma.reservation.create({
      data: {
        userId: traveler.id,
        bookingCode: CANCELLED_CODE,
        startDate: new Date('2001-06-15T00:00:00Z'),
        endDate: new Date('2001-06-17T00:00:00Z'),
        status: 'CANCELLED',
        totalCurrency: 'EUR',
        totalAmount: '200.00',
        partySize: 4,
        serviceItems: {
          create: [
            {
              serviceType: 'ACCOMMODATION',
              serviceDateStart: new Date('2001-06-15T00:00:00Z'),
              serviceDateEnd: new Date('2001-06-17T00:00:00Z'),
              province: 'Holguín',
              status: 'UNASSIGNED',
            },
          ],
        },
      },
    });

    const figure = (name: string) =>
      page.locator('#regulatory').getByText(name, { exact: true }).locator('..');

    await page.goto('/reports?year=2001#regulatory');
    // The year it arrives: one trip, three people, the two nights of 2001.
    await expect(figure('Bookings').getByText('1', { exact: true })).toBeVisible();
    await expect(
      figure('Bookings').getByText('confirmed trips arriving in the period'),
    ).toBeVisible();
    await expect(figure('Travelers').getByText('3', { exact: true })).toBeVisible();
    await expect(figure('Travelers').getByText('people on those trips')).toBeVisible();
    await expect(figure('Bed-nights').getByText('6', { exact: true })).toBeVisible();
    await expect(
      figure('Bed-nights').getByText('nights in the period × travelers'),
    ).toBeVisible();
    await expect(page.getByText('Travelers by nationality')).toBeVisible();
    await expect(
      page.getByRole('list', { name: 'Nationalities' }).getByRole('listitem'),
    ).toHaveText([/^ES\s*1$/, /^FR\s*1$/, /^Unspecified\s*1$/]);
    await expect(
      page.getByRole('list', { name: 'Geographic circuits' }).getByRole('listitem'),
    ).toHaveText([/^Sancti Spíritus\s*2$/]);

    await page.goto('/reports?year=2002#regulatory');
    // The next year: no arrival, but its night of 1 January for three people.
    await expect(figure('Bookings').getByText('0', { exact: true })).toBeVisible();
    await expect(figure('Travelers').getByText('0', { exact: true })).toBeVisible();
    await expect(figure('Bed-nights').getByText('3', { exact: true })).toBeVisible();
  });
});
