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
 * message, and "Load the changes" re-reads the package and terms while the form
 * keeps every answer: here in French, a price that moved after the form priced
 * it (the new total, then the review again with the boxes still ticked) and a
 * departure closed before the request was sent (step 1 with no date chosen,
 * then another date and the travelers as entered). Nothing is booked. The spec
 * owns two departures on trinidad-heritage-trail.
 */
test.describe('storefront booking refusals', () => {
  // Its own dates, apart from display-currencies' (daysFromToday(150)).
  const startDate = daysFromToday(170);
  const spareDate = daysFromToday(172);
  let departureId = '';
  let spareId = '';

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
    const spare = await prisma.packageDeparture.upsert({
      where: { packageId_startDate: { packageId: pkg.id, startDate: spareDate } },
      update: { status: 'OPEN', capacity: 8, price: '250' },
      create: { packageId: pkg.id, startDate: spareDate, capacity: 8, price: '250' },
    });
    spareId = spare.id;
  });

  test.afterAll(async () => {
    const ids = [departureId, spareId].filter(Boolean);
    if (ids.length > 0) {
      await prisma.packageDeparture.deleteMany({ where: { id: { in: ids } } });
    }
    await prisma.$disconnect();
  });

  test('says in French why it refused, and loads the changes keeping the answers', async ({
    page,
  }, testInfo) => {
    await signIn(page, TRAVELER, {
      origin: STOREFRONT_URL,
      callbackPath: '/fr/packages/trinidad-heritage-trail/book',
    });

    // Two adults (the default) on this spec's departure, the default tier, no
    // extras; a lead from Spain, so no US certification.
    const firstStep = page.getByRole('heading', {
      level: 1,
      name: 'Quand, et qui vient ?',
    });
    await expect(firstStep).toBeVisible();
    await hydrated(page, '#booking-departure');
    await page.getByLabel('Départ').selectOption(departureId);
    const toStay = page.getByRole('button', { name: "Continuer vers l'hébergement" });
    await expect(async () => {
      await toStay.click();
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
    const toReview = page.getByRole('button', { name: 'Vérifier votre demande' });
    await toReview.click();
    const review = page.getByRole('heading', {
      level: 1,
      name: 'Vérifiez et envoyez votre demande',
    });
    await expect(review).toBeVisible();
    // The tenant's legal words have no French copy yet; they fall back to English.
    const terms = page.getByRole('checkbox', { name: /read the terms/ });
    const insurance = page.getByRole('checkbox', { name: /travel insurance/ });
    await terms.check();
    await insurance.check();
    const send = page.getByRole('button', {
      name: "Envoyer la demande · rien n'est débité",
    });
    // Next's route announcer is an alert too, outside <main>: it reads the step's
    // heading after "Load the changes".
    const refusal = page.locator('main').getByRole('alert');
    const loadChanges = page.getByRole('button', { name: 'Charger les modifications' });
    const loaded = page.locator('main').getByRole('status').filter({ hasText: /\S/ });
    const summary = page.getByRole('complementary', {
      name: 'Récapitulatif de la réservation',
    });
    await expect(summary).toContainText(/630\s€/);

    // The desk raises the departure's price after the form priced it.
    await prisma.packageDeparture.update({
      where: { id: departureId },
      data: { price: '260' },
    });
    await send.click();
    // The new total: 2 × €260, plus the seeded tourist cards (2 × €25) and the €100 fee.
    await expect(refusal).toHaveText(
      /^Le prix a changé pendant votre réservation : il est maintenant de 670\s€\. Chargez les modifications pour voir le nouveau prix, puis envoyez à nouveau\.$/,
    );
    await expect(refusal).not.toContainText('The price changed');

    // Loading the changes stays on the review with the new total and the boxes ticked.
    await loadChanges.click();
    await expect(loaded).toHaveText(
      'Les prix sont à jour et vos réponses sont conservées. Vérifiez le total, puis envoyez à nouveau.',
    );
    await expect(review).toBeVisible();
    await expect(review).toBeFocused();
    await expect(summary).toContainText(/670\s€/);
    await expect(terms).toBeChecked();
    await expect(insurance).toBeChecked();
    await expect(refusal).toHaveCount(0);

    // The departure closes before the request is sent again.
    await prisma.packageDeparture.update({
      where: { id: departureId },
      data: { status: 'CLOSED' },
    });
    await send.click();
    await expect(refusal).toHaveText(
      "Ce départ n'est plus ouvert à la réservation. Chargez les modifications et choisissez une autre date.",
    );

    // The longer words and the action fit the form at phone, tablet and desktop widths.
    for (const width of [390, 1024, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await loadChanges.scrollIntoViewIfNeeded();
      await expect(refusal).toBeVisible();
      for (const element of [refusal, loadChanges]) {
        const fits = await element.evaluate(
          (node) =>
            node.scrollWidth <= node.clientWidth &&
            node.getBoundingClientRect().right <= window.innerWidth,
        );
        expect(fits, `the refusal and its action fit at ${width} px`).toBe(true);
      }
      await page.screenshot({ path: testInfo.outputPath(`refused-fr-${width}.png`) });
    }

    // Loading the changes goes back to step 1 with no date chosen; the closed
    // departure is no longer offered and the form cannot go on without one.
    await loadChanges.click();
    await expect(loaded).toHaveText(
      'Les dates sont à jour et vos autres réponses sont conservées. Choisissez un autre départ.',
    );
    await expect(firstStep).toBeFocused();
    const date = page.getByLabel('Départ');
    await expect(date).toHaveValue('');
    await expect(date.locator('option:checked')).toHaveText('Choisissez une date');
    await expect(date.locator(`option[value="${departureId}"]`)).toHaveCount(0);
    await expect(toStay).toHaveAttribute('aria-disabled', 'true');
    for (const width of [390, 1024, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      const fits = await loaded.evaluate(
        (node) =>
          node.scrollWidth <= node.clientWidth &&
          node.getBoundingClientRect().right <= window.innerWidth,
      );
      expect(fits, `the notice fits at ${width} px`).toBe(true);
      await page.screenshot({ path: testInfo.outputPath(`loaded-fr-${width}.png`) });
    }

    // Another date, and the travelers are still as entered.
    await date.selectOption(spareId);
    await toStay.click();
    await page.getByRole('button', { name: 'Continuer vers les extras' }).click();
    await page.getByRole('button', { name: 'Continuer vers les voyageurs' }).click();
    await expect(lead.getByLabel('Prénom(s)')).toHaveValue('Lucía');
    await expect(lead.getByLabel('Son téléphone')).toHaveValue('+34 600 000 001');
    await expect(second.getByLabel('Prénom(s)')).toHaveValue('Jorge');
    await toReview.click();
    await expect(review).toBeVisible();
    await expect(terms).toBeChecked();
    // 2 × €250 on the spare date, the cards and the fee.
    await expect(summary).toContainText(/650\s€/);

    expect(
      await prisma.reservation.count({
        where: { departureId: { in: [departureId, spareId] } },
      }),
    ).toBe(0);
  });
});
