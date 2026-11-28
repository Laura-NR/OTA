import { expect, test } from '@playwright/test';
import { PrismaClient } from '@ota/db';

import { deleteReservationFixture } from './fixtures';
import { signIn } from './helpers';

const prisma = new PrismaClient();
// Created in 2001 so `?year=2001` shows this booking alone, whatever the dev data holds.
const PARTY_CODE = 'E2EBNT01';
const PARTY_CREATED = new Date('2001-06-15T12:00:00Z');

test.describe('regulatory reporting', () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });

  test.afterAll(async () => {
    await deleteReservationFixture(prisma, PARTY_CODE);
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

  test('counts a bed-night for every traveler in the party', async ({ page }) => {
    const traveler = await prisma.user.findUniqueOrThrow({
      where: { email: 'traveler@example.test' },
    });
    await deleteReservationFixture(prisma, PARTY_CODE);
    const start = new Date('2001-06-15T00:00:00Z');
    const end = new Date('2001-06-17T00:00:00Z');
    await prisma.reservation.create({
      data: {
        userId: traveler.id,
        bookingCode: PARTY_CODE,
        startDate: start,
        endDate: end,
        status: 'CONFIRMED',
        totalCurrency: 'EUR',
        totalAmount: '300.00',
        partySize: 3,
        createdAt: PARTY_CREATED,
        serviceItems: {
          create: [
            {
              serviceType: 'ACCOMMODATION',
              serviceDateStart: start,
              serviceDateEnd: end,
              province: 'Sancti Spíritus',
              status: 'UNASSIGNED',
            },
            {
              serviceType: 'GUIDE',
              serviceDateStart: start,
              serviceDateEnd: end,
              province: 'Sancti Spíritus',
              status: 'UNASSIGNED',
            },
          ],
        },
      },
    });

    await page.goto('/reports?year=2001#regulatory');

    // Two nights for a party of three; the guide's days are not bed-nights.
    const card = page.getByText('Bed-nights', { exact: true }).locator('..');
    await expect(card.getByText('6', { exact: true })).toBeVisible();
    await expect(card.getByText('nights × travelers on each booking')).toBeVisible();
  });
});
