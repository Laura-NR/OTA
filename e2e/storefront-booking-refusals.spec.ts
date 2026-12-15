import { PrismaClient } from '@ota/db';
import { expect, test, type Page } from '@playwright/test';

import { daysFromToday } from './fixtures';
import { signIn } from './helpers';

const STOREFRONT_URL = process.env.E2E_STOREFRONT_URL ?? 'http://localhost:3000';
const TRAVELER = 'traveler@example.test';

process.env.DATABASE_URL ??= 'postgresql://ota:ota@localhost:5432/ota_dev';
const prisma = new PrismaClient();

async function hydrated(page: Page, selector: string): Promise<void> {
  await page.waitForFunction((target) => {
    const element = document.querySelector(target);
    return Boolean(
      element && Object.keys(element).some((key) => key.startsWith('__react')),
    );
  }, selector);
}

/**
 * The Booking form says why the API refused a request in the traveler's
 * language (es/en/fr), from the refusal's code rather than the API's English
 * message: here in French, a price that moved after the form priced it (with the
 * new total) and a departure closed before the request was sent. Nothing is
 * booked. The spec owns its departure on trinidad-heritage-trail.
 */
test.describe('storefront booking refusals', () => {
  // Its own date, apart from display-currencies' (daysFromToday(150)).
  const startDate = daysFromToday(170);
  let departureId = '';

  test.beforeAll(async () => {
    const pkg = await prisma.package.findUniqueOrThrow({
      where: { slug: 'trinidad-heritage-trail' },
    });
    const departure = await prisma.packageDeparture.upsert({
      where: { packageId_startDate: { packageId: pkg.id, startDate } },
      update: { status: 'OPEN', capacity: 8, price: '240' },
      create: { packageId: pkg.id, startDate, capacity: 8, price: '240' },
    });
    departureId = departure.id;
  });

  test.afterAll(async () => {
    if (departureId) {
      await prisma.packageDeparture.delete({ where: { id: departureId } });
    }
    await prisma.$disconnect();
  });

  test('says in French that the price moved and that the departure closed', async ({
    page,
  }, testInfo) => {
    await signIn(page, TRAVELER, {
      origin: STOREFRONT_URL,
      callbackPath: '/fr/packages/trinidad-heritage-trail/book',
    });

    // Two adults (the default) on this spec's departure, the default tier, no
    // extras; a lead from Spain, so no US certification.
    await expect(
      page.getByRole('heading', { level: 1, name: 'Quand, et qui vient ?' }),
    ).toBeVisible();
    await hydrated(page, '#booking-departure');
    await page.getByLabel('Départ').selectOption(departureId);
    await expect(async () => {
      await page.getByRole('button', { name: "Continuer vers l'hébergement" }).click();
      await expect(
        page.getByRole('heading', { level: 1, name: 'Où vous dormez' }),
      ).toBeVisible({ timeout: 2_000 });
    }).toPass();
    await page.getByRole('button', { name: 'Continuer vers les extras' }).click();
    await page.getByRole('button', { name: 'Continuer vers les voyageurs' }).click();
    const lead = page.getByRole('region', {
      name: 'Voyageur 1 · voyageur principal',
      exact: true,
    });
    await lead.getByLabel('Prénom(s)').fill('Lucía');
    await lead.getByLabel('Nom', { exact: true }).fill('Pérez');
    await lead.getByLabel('Date de naissance').fill('1985-03-09');
    await lead.getByLabel('Nationalité (passeport)').selectOption('ES');
    await lead
      .getByLabel('Mobile (avec indicatif international)')
      .fill('+34 600 000 000');
    await lead.getByLabel("Contact d'urgence dans votre pays").fill('Ana Pérez');
    await lead.getByLabel('Son téléphone').fill('+34 600 000 001');
    const second = page.getByRole('region', {
      name: 'Voyageur 2 · adulte',
      exact: true,
    });
    await second.getByLabel('Prénom(s)').fill('Jorge');
    await second.getByLabel('Nom', { exact: true }).fill('Pérez');
    await second.getByLabel('Date de naissance').fill('1983-07-21');
    await second.getByLabel('Nationalité (passeport)').selectOption('ES');
    await page.getByRole('button', { name: 'Vérifier votre demande' }).click();
    await expect(
      page.getByRole('heading', { level: 1, name: 'Vérifiez et envoyez votre demande' }),
    ).toBeVisible();
    // The tenant's legal words have no French copy yet; they fall back to English.
    await page.getByRole('checkbox', { name: /read the terms/ }).check();
    await page.getByRole('checkbox', { name: /travel insurance/ }).check();
    const send = page.getByRole('button', {
      name: "Envoyer la demande · rien n'est débité",
    });
    // Next's route announcer is an empty alert too.
    const refusal = page.getByRole('alert').filter({ hasText: /\S/ });

    // The desk raises the departure's price after the form priced it.
    await prisma.packageDeparture.update({
      where: { id: departureId },
      data: { price: '260' },
    });
    await send.click();
    // The new total: 2 × €260, plus the seeded tourist cards (2 × €25) and the €100 fee.
    await expect(refusal).toHaveText(
      /^Le prix a changé pendant votre réservation : il est maintenant de 670\s€\. Rechargez la page pour voir le nouveau prix, puis envoyez à nouveau\.$/,
    );
    await expect(refusal).not.toContainText('The price changed');

    // Back to the price shown, but the departure has closed meanwhile.
    await prisma.packageDeparture.update({
      where: { id: departureId },
      data: { price: '240', status: 'CLOSED' },
    });
    await send.click();
    await expect(refusal).toHaveText(
      "Ce départ n'est plus ouvert à la réservation. Rechargez la page et choisissez une autre date.",
    );

    // The longer words fit the form at phone, tablet and desktop widths.
    for (const width of [390, 1024, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await refusal.scrollIntoViewIfNeeded();
      await expect(refusal).toBeVisible();
      const fits = await refusal.evaluate(
        (element) =>
          element.scrollWidth <= element.clientWidth &&
          element.getBoundingClientRect().right <= window.innerWidth,
      );
      expect(fits, `the refusal fits at ${width} px`).toBe(true);
      await page.screenshot({ path: testInfo.outputPath(`refused-fr-${width}.png`) });
    }

    expect(await prisma.reservation.count({ where: { departureId } })).toBe(0);
  });
});
