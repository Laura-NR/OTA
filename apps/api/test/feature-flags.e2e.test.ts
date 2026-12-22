import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  DEFAULT_OPERATING_THRESHOLDS,
  featureFlagsOf,
  type FeatureFlag,
  type FeatureFlagValues,
} from '@ota/domain';
import { parseBusinessTermsOverlay, termsInForce, type TenantConfig } from '@ota/config';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { AppModule } from '../src/app.module';
import { AuthService } from '../src/auth/auth.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { OperatingSettingsService } from '../src/settings/operating-settings.service';
import { TENANT_CONFIG } from '../src/tenant/tenant.tokens';
import {
  fakeOperatingSettings,
  withNoSettingsVersion,
} from './fixtures/operating-settings';

const RESERVATION_ID = '33333333-3333-4333-8333-333333333333';
const ITEM_ID = '44444444-4444-4444-8444-444444444444';

const PROPOSAL_ID = '55555555-5555-4555-8555-555555555555';

const OFF = (flag: FeatureFlag) => ({ code: 'FEATURE_OFF', feature: flag });

/** A calendar day `offset` days from today (UTC), as the builder sends it. */
const dayFromToday = (offset: number) =>
  new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

/**
 * Runtime feature flags at the API (M9 D8b): `GET /tenant/config` serves the
 * flags in force, and a switched-off flag refuses what it covers with 409
 * `FEATURE_OFF` before any work is done. The Prisma fake holds only the
 * traveler's ownership check, so a request that got past the gate would fail
 * with 500 instead. The routes' own tests run with every flag on.
 */
describe('runtime feature flags (GET /tenant/config and the gated routes)', () => {
  let app: INestApplication;
  let flags: FeatureFlagValues;
  let role: string | null;
  let terms: Record<string, unknown>;
  let tenant: TenantConfig;

  beforeAll(async () => {
    const values = () => ({ ...DEFAULT_OPERATING_THRESHOLDS, ...flags, terms });
    const settings = Object.assign(fakeOperatingSettings(), {
      thresholds: async () => values(),
      features: async () => featureFlagsOf(values()),
      tenantInForce: async () =>
        termsInForce(tenant, parseBusinessTermsOverlay(terms).overlay),
    });
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue(
        withNoSettingsVersion({
          // The traveler's own booking, checked before the payment gate.
          reservation: { findFirst: async () => ({ id: RESERVATION_ID }) },
        }),
      )
      .overrideProvider(OperatingSettingsService)
      .useValue(settings)
      .overrideProvider(AuthService)
      .useValue({
        getSession: async () =>
          role
            ? {
                user: { id: 'u-1', email: 'u@example.test', role, deactivatedAt: null },
                session: {
                  id: 's-1',
                  userId: 'u-1',
                  createdAt: new Date(),
                  signInMethod: 'passkey',
                  lastActiveAt: new Date(),
                  ownDevice: true,
                },
              }
            : null,
      })
      .compile();
    tenant = moduleRef.get<TenantConfig>(TENANT_CONFIG);
    app = moduleRef.createNestApplication();
    await app.init();
  });

  beforeEach(() => {
    flags = featureFlagsOf(DEFAULT_OPERATING_THRESHOLDS);
    terms = {};
    role = null;
  });

  afterAll(async () => {
    await app.close();
  });

  it('serves the flags in force to the public, not the manifest file', async () => {
    flags = { ...flags, recruitmentPortal: false, instantBooking: true };
    const response = await request(app.getHttpServer()).get('/tenant/config');
    expect(response.status).toBe(200);
    expect(response.body.features).toEqual(flags);
  });

  // docs/schema-m9-business-terms.md B6a
  it('serves the business terms in force to the public, without the worker pay office', async () => {
    const contacts = [{ label: 'Night line', phone: '+53 5555 0101' }];
    terms = { emergencyContacts: contacts, cardFeePercent: 1.5 };
    const response = await request(app.getHttpServer()).get('/tenant/config');
    expect(response.status).toBe(200);
    expect(response.body.terms).toMatchObject({
      emergencyContacts: contacts,
      cardFeePercent: 1.5,
      pricing: JSON.parse(JSON.stringify(tenant.pricing)),
    });
    expect(response.body.terms).not.toHaveProperty('workerPayouts');
  });

  it('refuses a public application while the recruitment portal is off', async () => {
    flags = { ...flags, recruitmentPortal: false };
    const response = await request(app.getHttpServer())
      .post('/supplier-applications')
      .send({
        fullName: 'Ana Guide',
        email: 'ana.guide@example.test',
        phone: '+53 5555 1234',
        category: 'TOUR_GUIDE',
        provincesActive: ['La Habana'],
        rtnLicenseNumber: 'RTN-ANA-001',
      });
    expect(response.status).toBe(409);
    expect(response.body).toMatchObject(OFF('recruitmentPortal'));
  });

  it('refuses a custom request and a custom itinerary while the builder is off', async () => {
    flags = { ...flags, customItineraryBuilder: false };
    role = 'TRAVELER';
    const trip = { startDate: dayFromToday(60), endDate: dayFromToday(64) };

    const requested = await request(app.getHttpServer())
      .post('/me/custom-requests')
      .send({ ...trip, adults: 2 });
    expect(requested.status).toBe(409);
    expect(requested.body).toMatchObject(OFF('customItineraryBuilder'));

    const built = await request(app.getHttpServer())
      .post('/me/reservations')
      .send({ ...trip, serviceItems: [{ inventoryItemId: ITEM_ID }] });
    expect(built.status).toBe(409);
    expect(built.body).toMatchObject(OFF('customItineraryBuilder'));
  });

  it('still validates the body first, so a bad request is not reported as switched off', async () => {
    flags = { ...flags, customItineraryBuilder: false };
    role = 'TRAVELER';
    const response = await request(app.getHttpServer())
      .post('/me/custom-requests')
      .send({ startDate: 'not a date' });
    expect(response.status).toBe(400);
  });

  // The gate answers 409 only to a body that passed validation, so 400 here
  // is the arrival rule, not the switched-off builder.
  it('refuses a custom request arriving before today, new or edited, with 400', async () => {
    flags = { ...flags, customItineraryBuilder: false };
    role = 'TRAVELER';
    const past = { startDate: dayFromToday(-2), endDate: dayFromToday(3), adults: 2 };
    const server = app.getHttpServer();

    for (const response of [
      await request(server).post('/me/custom-requests').send(past),
      await request(server).put(`/me/proposals/${PROPOSAL_ID}/request`).send(past),
    ]) {
      expect(response.status).toBe(400);
      expect(response.body.issues).toContainEqual(
        expect.objectContaining({ path: 'startDate' }),
      );
    }

    const tomorrow = { ...past, startDate: dayFromToday(1), endDate: dayFromToday(4) };
    const accepted = await request(server).post('/me/custom-requests').send(tomorrow);
    expect(accepted.status).toBe(409);
    expect(accepted.body).toMatchObject(OFF('customItineraryBuilder'));
  });

  it("refuses a traveler's transfer link while the wire rail is off", async () => {
    flags = { ...flags, directBankTransferRail: false };
    role = 'TRAVELER';
    const response = await request(app.getHttpServer())
      .post(`/me/reservations/${RESERVATION_ID}/payments`)
      .send({ rail: 'OPEN_BANKING_SEPA' });
    expect(response.status).toBe(409);
    expect(response.body).toMatchObject(OFF('directBankTransferRail'));
  });

  it("refuses the desk's card link while the card rail is off, and only that rail", async () => {
    flags = { ...flags, creditCardGatewayRail: false };
    role = 'OPERATIONS_ADMIN';
    const card = await request(app.getHttpServer())
      .post(`/reservations/${RESERVATION_ID}/payments`)
      .send({ rail: 'CARD' });
    expect(card.status).toBe(409);
    expect(card.body).toMatchObject(OFF('creditCardGatewayRail'));

    flags = { ...flags, creditCardGatewayRail: true, directBankTransferRail: false };
    const other = await request(app.getHttpServer())
      .post(`/reservations/${RESERVATION_ID}/payments`)
      .send({ rail: 'OTHER' });
    expect(other.status).toBe(409);
    expect(other.body).toMatchObject(OFF('directBankTransferRail'));
  });

  it('refuses every assistant route while the AI assistant is off', async () => {
    flags = { ...flags, aiAssistant: false };
    role = 'OPERATIONS_ADMIN';
    const server = app.getHttpServer();

    const draft = await request(server)
      .post('/assistant/draft-reply')
      .send({ reservationId: RESERVATION_ID });
    const summary = await request(server).get('/assistant/ops-summary');
    const translation = await request(server)
      .post('/assistant/translate')
      .send({ text: 'Hola', targetLocale: 'en' });

    for (const response of [draft, summary, translation]) {
      expect(response.status).toBe(409);
      expect(response.body).toMatchObject(OFF('aiAssistant'));
    }
  });
});
