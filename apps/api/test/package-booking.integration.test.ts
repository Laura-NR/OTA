import { randomBytes } from 'node:crypto';

import { ConflictException } from '@nestjs/common';
import { parseTenantConfig } from '@ota/config';
import { PrismaClient } from '@ota/db';
import { decryptPassportNumber } from '@ota/domain/passport-cipher';
import {
  bookPackageSchema,
  updateReservationPartySchema,
  type LegalContent,
} from '@ota/schemas';
import { InMemoryObjectStorage } from '@ota/storage';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import type { AuthUser } from '../src/common/auth/auth-user';
import { AffidavitsService } from '../src/compliance/affidavits.service';
import { ConsentsService } from '../src/compliance/consents.service';
import { LegalTextsService } from '../src/compliance/legal-texts.service';
import { CurrenciesService } from '../src/currencies/currencies.service';
import { MockFxRateProvider } from '../src/currencies/fx-rate.provider';
import { NoopFxRateScheduler } from '../src/currencies/fx-rate.scheduler';
import { MeService } from '../src/me/me.service';
import { PackageBookingService } from '../src/me/package-booking.service';
import type { PaymentsService } from '../src/payments/payments.service';
import type { PrismaService } from '../src/prisma/prisma.service';
import { TravelersService } from '../src/travelers/travelers.service';
import { fakeOperatingSettings } from './fixtures/operating-settings';

// Prisma Client auto-loads packages/db/.env, so require an explicit opt-in.
const runIntegration = process.env.RUN_DB_INTEGRATION === '1';

const legal: Record<string, LegalContent> = {
  en: {
    status: 'placeholder',
    ofacStatement: { version: 'ofac@it', text: 'I certify my travel category.' },
    consents: {
      TERMS: { version: 'terms@it', text: 'Terms.' },
      PRIVACY_NOTICE: { version: 'terms@it', text: 'Terms.' },
      CANCELLATION_POLICY: { version: 'terms@it', text: 'Terms.' },
      INSURANCE_ACKNOWLEDGEMENT: { version: 'insurance@it', text: 'Insurance.' },
    },
  },
};

const tenant = parseTenantConfig({
  tenantId: 'test-agency',
  branding: { agencyName: 'Test Agency', licenseNumber: 'MINTUR-TEST-1234' },
  pricing: {
    childBands: [
      { maxAge: 1, rate: 0 },
      { maxAge: 12, rate: 0.6 },
    ],
    fees: [{ label: 'Service fee', unit: 'PER_BOOKING', amount: 100 }],
  },
});

/**
 * Live proof of the Booking form's write against Postgres: one transaction
 * stores the booking, its rooms, travelers (passport as ciphertext), extras,
 * frozen price lines, the US certification and the consents, with every
 * foreign key real; a refused booking writes nothing, including one whose price
 * a save changed after the form's checks (`confirmPrice`). Run with
 * `RUN_DB_INTEGRATION=1 pnpm --filter @ota/api exec vitest run
 * test/package-booking.integration.test.ts` against a migrated dev database.
 */
describe.skipIf(!runIntegration)('Booking form write (live Postgres)', () => {
  let prisma: PrismaClient;
  let me: MeService;
  let bookings: PackageBookingService;
  let travelers: TravelersService;
  let actor: AuthUser;
  let itemId = '';
  let packageId = '';
  let departureId = '';
  let tierId = '';
  let extraId = '';
  const key = randomBytes(32);
  const stamp = Date.now();

  beforeAll(async () => {
    prisma = new PrismaClient();
    const db = prisma as unknown as PrismaService;
    const texts = new LegalTextsService(legal);
    const affidavits = new AffidavitsService(db, texts, new InMemoryObjectStorage());
    const consents = new ConsentsService(db, texts);
    bookings = new PackageBookingService(
      db,
      affidavits,
      consents,
      tenant,
      key,
      fakeOperatingSettings({}, tenant),
    );
    travelers = new TravelersService(db, tenant, key, fakeOperatingSettings({}, tenant));
    me = new MeService(
      db,
      {} as PaymentsService,
      // M9: the Booking form keeps the shown currency; E-Received reads the mock's rates.
      new CurrenciesService(
        db,
        fakeOperatingSettings(),
        new MockFxRateProvider(),
        new NoopFxRateScheduler(),
      ),
      bookings,
      { send: async () => undefined },
      tenant,
    );

    const user = await prisma.user.create({
      data: { email: `booking-it-${stamp}@example.test`, role: 'TRAVELER' },
    });
    actor = { id: user.id, email: user.email, role: 'TRAVELER' } as AuthUser;

    const item = await prisma.inventoryItem.create({
      data: {
        type: 'ACCOMMODATION',
        name: `Booking IT Casa ${stamp}`,
        province: 'Pinar del Río',
        basePrice: '90.00',
      },
    });
    itemId = item.id;

    const pkg = await prisma.package.create({
      data: {
        name: `Booking IT Trail ${stamp}`,
        slug: `booking-it-trail-${stamp}`,
        durationDays: 8,
        basePrice: '1000.00',
        status: 'PUBLISHED',
        publishedAt: new Date(),
        services: { create: [{ inventoryItemId: itemId, dayOffset: 1, position: 0 }] },
        tiers: {
          create: [
            {
              code: 'comfort',
              name: 'Comfort',
              priceDelta: '120.00',
              singleSupplement: '380.00',
              isDefault: true,
            },
          ],
        },
        departures: {
          create: [{ startDate: new Date('2027-02-13T00:00:00Z'), capacity: 4 }],
        },
        extras: {
          create: [
            {
              code: 'horse',
              name: 'Horseback ride',
              price: '35.00',
              priceUnit: 'PER_PERSON',
            },
          ],
        },
      },
      include: { tiers: true, departures: true, extras: true },
    });
    packageId = pkg.id;
    tierId = pkg.tiers[0]!.id;
    departureId = pkg.departures[0]!.id;
    extraId = pkg.extras[0]!.id;
  });

  afterAll(async () => {
    if (!prisma) return;
    const reservations = await prisma.reservation.findMany({
      where: { userId: actor?.id },
      select: { id: true },
    });
    const ids = reservations.map((row) => row.id);
    // Affidavits refuse UPDATE but allow DELETE (the retention sweep's path).
    await prisma.travelerAffidavit.deleteMany({ where: { reservationId: { in: ids } } });
    await prisma.consentRecord.deleteMany({ where: { userId: actor?.id } });
    await prisma.auditLog.deleteMany({ where: { actorUserId: actor?.id } });
    await prisma.reservation.deleteMany({ where: { id: { in: ids } } });
    await prisma.package.deleteMany({ where: { id: packageId } });
    await prisma.inventoryItem.deleteMany({ where: { id: itemId } });
    await prisma.user.deleteMany({ where: { id: actor?.id } });
    await prisma.$disconnect();
  });

  const request = (overrides: Record<string, unknown> = {}) =>
    bookPackageSchema.parse({
      packageId,
      departureId,
      tierId,
      rooming: 'SHARE',
      travelers: [
        {
          fullName: 'Margaret Anne Chen',
          dateOfBirth: '1980-04-02',
          nationality: 'US',
          passportNumber: 'AB1234567',
        },
        { fullName: 'Emma Chen', dateOfBirth: '2018-06-01', nationality: 'CA' },
      ],
      extras: [{ packageExtraId: extraId }],
      affidavits: [
        {
          traveler: 0,
          category: 'SUPPORT_FOR_THE_CUBAN_PEOPLE',
          signature: 'Margaret Anne Chen',
        },
      ],
      statementVersion: 'ofac@it',
      consents: [
        { purpose: 'TERMS', textVersion: 'terms@it' },
        { purpose: 'PRIVACY_NOTICE', textVersion: 'terms@it' },
        { purpose: 'CANCELLATION_POLICY', textVersion: 'terms@it' },
        { purpose: 'INSURANCE_ACKNOWLEDGEMENT', textVersion: 'insurance@it' },
      ],
      locale: 'en',
      ...overrides,
    });
  const client = { ipAddress: '203.0.113.7', userAgent: 'BookingIT/1.0' };

  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** Run `between` after the form's checks and before its transaction. */
  const afterPlanning = (between: () => Promise<void>) => {
    const plan = bookings.plan.bind(bookings);
    return vi.spyOn(bookings, 'plan').mockImplementation(async (input) => {
      const planned = await plan(input);
      await between();
      return planned;
    });
  };

  it('stores the booking and every record in one transaction', async () => {
    const booked = await me.bookPackage(actor, request(), client);

    const row = await prisma.reservation.findUniqueOrThrow({
      where: { id: booked.id },
      include: {
        rooms: true,
        travelers: { orderBy: { position: 'asc' } },
        extras: true,
        priceLines: { orderBy: { position: 'asc' } },
        affidavits: true,
        consents: true,
        serviceItems: true,
      },
    });

    // 1000 + 120 adult, 60 % of 1120 for the child, 2 × 35 horseback, 100 fee.
    expect(row.totalAmount.toString()).toBe('1962');
    expect(
      row.priceLines.reduce((sum, line) => sum + Number(line.amount), 0),
    ).toBeCloseTo(1962, 2);
    expect(row).toMatchObject({ partySize: 2, tierId, departureId, packageId });
    expect(row.rooms).toEqual([expect.objectContaining({ capacity: 2 })]);
    expect(row.travelers.map((traveler) => traveler.kind)).toEqual(['ADULT', 'CHILD']);
    expect(row.travelers.every((traveler) => traveler.roomId === row.rooms[0]!.id)).toBe(
      true,
    );
    expect(row.extras).toEqual([
      expect.objectContaining({ packageExtraId: extraId, quantity: 1 }),
    ]);
    expect(row.extras[0]!.amount.toString()).toBe('70');
    expect(row.serviceItems).toHaveLength(1);

    const lead = row.travelers[0]!;
    expect(lead.passportNumberEnc).not.toContain('AB1234567');
    expect(decryptPassportNumber(lead.passportNumberEnc!, key, lead.id)).toBe(
      'AB1234567',
    );

    expect(row.affidavits).toEqual([
      expect.objectContaining({
        travelerId: lead.id,
        source: 'ONLINE',
        ipAddress: '203.0.113.7',
        statementVersion: 'ofac@it',
      }),
    ]);
    expect(row.consents.map((consent) => consent.purpose).sort()).toEqual([
      'CANCELLATION_POLICY',
      'INSURANCE_ACKNOWLEDGEMENT',
      'PRIVACY_NOTICE',
      'TERMS',
    ]);
  });

  it('writes nothing when a check fails', async () => {
    const before = await prisma.reservation.count({ where: { userId: actor.id } });

    await expect(
      me.bookPackage(
        actor,
        request({ travelers: Array.from({ length: 4 }, () => request().travelers[1]) }),
        client,
      ),
    ).rejects.toBeInstanceOf(Error);
    await expect(
      me.bookPackage(
        actor,
        request({
          consents: [
            { purpose: 'TERMS', textVersion: 'terms@old' },
            ...request().consents.slice(1),
          ],
        }),
        client,
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(await prisma.reservation.count({ where: { userId: actor.id } })).toBe(before);
  });

  // docs/schema-m9-business-terms.md: the desk's applied child band, not the file's.
  it('prices a booking with the business terms in force', async () => {
    const db = prisma as unknown as PrismaService;
    const settings = fakeOperatingSettings(
      {
        terms: {
          pricing: {
            childBands: [
              { maxAge: 1, rate: 0 },
              { maxAge: 12, rate: 0.5 },
            ],
            fees: tenant.pricing.fees,
          },
        },
      },
      tenant,
    );
    const texts = new LegalTextsService(legal);
    const desked = new PackageBookingService(
      db,
      new AffidavitsService(db, texts, new InMemoryObjectStorage()),
      new ConsentsService(db, texts),
      tenant,
      key,
      settings,
    );
    const meInForce = new MeService(
      db,
      {} as PaymentsService,
      new CurrenciesService(
        db,
        fakeOperatingSettings(),
        new MockFxRateProvider(),
        new NoopFxRateScheduler(),
      ),
      desked,
      { send: async () => undefined },
      tenant,
    );
    // A date no other test here books.
    const departure = await prisma.packageDeparture.create({
      data: { packageId, startDate: new Date('2027-07-10T00:00:00Z'), capacity: 4 },
    });

    const booked = await meInForce.bookPackage(
      actor,
      request({ departureId: departure.id }),
      client,
    );

    // 1000 + 120 adult, 50 % (not the file's 60 %) of 1120 for the child, 70 horseback, 100 fee.
    const row = await prisma.reservation.findUniqueOrThrow({ where: { id: booked.id } });
    expect(row.totalAmount.toString()).toBe('1850');
  });

  describe("a departure's last places", () => {
    const addDeparture = (startDate: string, capacity: number) =>
      prisma.packageDeparture.create({
        data: { packageId, startDate: new Date(`${startDate}T00:00:00Z`), capacity },
      });
    const seatsOn = async (id: string) => {
      const booked = await prisma.reservation.aggregate({
        _sum: { partySize: true },
        where: { departureId: id, status: { not: 'CANCELLED' } },
      });
      return booked._sum.partySize ?? 0;
    };

    it('lets one of two bookings take the last places and refuses the other', async () => {
      const last = await addDeparture('2027-03-06', 2);
      // Both have finished their checks before either starts writing.
      let planned = 0;
      let bothPlanned = () => {};
      const barrier = new Promise<void>((resolve) => (bothPlanned = resolve));
      afterPlanning(async () => {
        planned += 1;
        if (planned === 2) bothPlanned();
        await barrier;
      });

      const results = await Promise.allSettled([
        me.bookPackage(actor, request({ departureId: last.id }), client),
        me.bookPackage(actor, request({ departureId: last.id }), client),
      ]);

      expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
      const refused = results.find((result) => result.status === 'rejected');
      expect(refused).toMatchObject({
        reason: { status: 409, response: { error: 'DepartureFull' } },
      });
      expect(await seatsOn(last.id)).toBe(2);
    });

    it.each([
      [
        'closed',
        (id: string) =>
          prisma.packageDeparture.update({ where: { id }, data: { status: 'CLOSED' } }),
      ],
      ['removed', (id: string) => prisma.packageDeparture.delete({ where: { id } })],
    ])('refuses a departure %s after the form was checked', async (label, change) => {
      const departure = await addDeparture(
        label === 'closed' ? '2027-03-20' : '2027-03-27',
        4,
      );
      const before = await prisma.reservation.count({ where: { userId: actor.id } });
      afterPlanning(async () => {
        await change(departure.id);
      });

      await expect(
        me.bookPackage(actor, request({ departureId: departure.id }), client),
      ).rejects.toMatchObject({ status: 409, response: { error: 'DepartureClosed' } });

      expect(await prisma.reservation.count({ where: { userId: actor.id } })).toBe(
        before,
      );
    });

    it('waits for a booking still being written before growing a party, then refuses', async () => {
      const departure = await addDeparture('2027-04-03', 4);
      const edited = await me.bookPackage(
        actor,
        request({ departureId: departure.id }),
        client,
      );
      let written = () => {};
      let release = () => {};
      const bookingWritten = new Promise<void>((resolve) => (written = resolve));
      const released = new Promise<void>((resolve) => (release = resolve));

      const booking = prisma.$transaction(async (tx) => {
        await tx.reservation.create({
          data: {
            userId: actor.id,
            bookingCode: `BI${String(stamp).slice(-6)}`,
            packageId,
            status: 'ITINERARY_SUBMITTED',
            startDate: departure.startDate,
            endDate: departure.startDate,
            totalCurrency: 'EUR',
            totalAmount: '200.00',
            partySize: 2,
            departureId: departure.id,
          },
        });
        written();
        await released;
      });
      await bookingWritten;

      const grown = updateReservationPartySchema.parse({
        tierId,
        departureId: departure.id,
        travelers: [{ fullName: 'Ana' }, { fullName: 'Bruno' }, { fullName: 'Carla' }],
      });
      const edit = travelers
        .updateParty(edited.id, grown, actor)
        .catch((error: unknown) => error);
      await new Promise((resolve) => setTimeout(resolve, 300));
      release();
      await booking;

      expect(await edit).toBeInstanceOf(ConflictException);
      expect(await seatsOn(departure.id)).toBe(4);
    });
  });

  describe('a tier or extra changed after the checks', () => {
    const addTier = (code: string) =>
      prisma.packageTier.create({
        data: { packageId, code, name: `Tier ${code}`, priceDelta: '0.00' },
      });
    const addExtra = (code: string) =>
      prisma.packageExtra.create({
        data: { packageId, code, name: `Extra ${code}`, price: '10.00' },
      });
    const bookingCount = () => prisma.reservation.count({ where: { userId: actor.id } });

    it('refuses a tier removed after the form was checked', async () => {
      const tier = await addTier(`gone-${stamp}`);
      const before = await bookingCount();
      afterPlanning(async () => {
        await prisma.packageTier.delete({ where: { id: tier.id } });
      });

      await expect(
        me.bookPackage(actor, request({ tierId: tier.id }), client),
      ).rejects.toMatchObject({ status: 409, response: { error: 'TierWithdrawn' } });
      expect(await bookingCount()).toBe(before);
    });

    it.each([
      ['removed', (id: string) => prisma.packageExtra.delete({ where: { id } })],
      [
        'withdrawn',
        (id: string) =>
          prisma.packageExtra.update({ where: { id }, data: { active: false } }),
      ],
    ])('refuses an extra %s after the form was checked', async (label, change) => {
      const extra = await addExtra(`${label}-${stamp}`);
      const before = await bookingCount();
      afterPlanning(async () => {
        await change(extra.id);
      });

      await expect(
        me.bookPackage(
          actor,
          request({ extras: [{ packageExtraId: extra.id }] }),
          client,
        ),
      ).rejects.toMatchObject({ status: 409, response: { error: 'ExtraWithdrawn' } });
      expect(await bookingCount()).toBe(before);
      await prisma.packageExtra.deleteMany({ where: { id: extra.id } });
    });

    it("refuses the desk's party edit onto a tier removed after its checks", async () => {
      const departure = await prisma.packageDeparture.create({
        data: { packageId, startDate: new Date('2027-05-01T00:00:00Z'), capacity: 4 },
      });
      const booked = await me.bookPackage(
        actor,
        request({ departureId: departure.id }),
        client,
      );
      const tier = await addTier(`desk-gone-${stamp}`);
      // The edit has loaded the package with this tier; remove it before the write.
      const transaction = prisma.$transaction.bind(prisma) as (
        ...args: unknown[]
      ) => Promise<unknown>;
      vi.spyOn(prisma, '$transaction').mockImplementationOnce((async (
        ...args: unknown[]
      ) => {
        await prisma.packageTier.delete({ where: { id: tier.id } });
        return transaction(...args);
      }) as never);

      const edit = travelers
        .updateParty(
          booked.id,
          updateReservationPartySchema.parse({
            tierId: tier.id,
            departureId: departure.id,
            travelers: [{ fullName: 'Ana' }, { fullName: 'Bruno' }],
          }),
          actor,
        )
        .catch((error: unknown) => error);

      expect(await edit).toBeInstanceOf(ConflictException);
      const row = await prisma.reservation.findUniqueOrThrow({
        where: { id: booked.id },
      });
      expect(row.tierId).toBe(tierId);
    });
  });

  describe('a price changed in place after the checks', () => {
    const bookingCount = () => prisma.reservation.count({ where: { userId: actor.id } });
    const pause = () => new Promise((resolve) => setTimeout(resolve, 300));

    it.each([
      [
        "the tier's delta",
        () =>
          prisma.packageTier.update({
            where: { id: tierId },
            data: { priceDelta: '150.00' },
          }),
        () =>
          prisma.packageTier.update({
            where: { id: tierId },
            data: { priceDelta: '120.00' },
          }),
      ],
      [
        "the extra's price",
        () =>
          prisma.packageExtra.update({
            where: { id: extraId },
            data: { price: '40.00' },
          }),
        () =>
          prisma.packageExtra.update({
            where: { id: extraId },
            data: { price: '35.00' },
          }),
      ],
      [
        "the departure's price",
        () =>
          prisma.packageDeparture.update({
            where: { id: departureId },
            data: { price: '1100.00' },
          }),
        () =>
          prisma.packageDeparture.update({
            where: { id: departureId },
            data: { price: null },
          }),
      ],
      [
        "the package's base price",
        () =>
          prisma.package.update({
            where: { id: packageId },
            data: { basePrice: '1050.00' },
          }),
        () =>
          prisma.package.update({
            where: { id: packageId },
            data: { basePrice: '1000.00' },
          }),
      ],
      [
        "the package's currency",
        () =>
          prisma.package.update({ where: { id: packageId }, data: { currency: 'USD' } }),
        () =>
          prisma.package.update({ where: { id: packageId }, data: { currency: 'EUR' } }),
      ],
    ])(
      'refuses a booking when a save changed %s after the form was checked',
      async (_, change, restore) => {
        const before = await bookingCount();
        afterPlanning(async () => {
          await change();
        });

        try {
          await expect(me.bookPackage(actor, request(), client)).rejects.toMatchObject({
            status: 409,
            response: { error: 'PriceChanged' },
          });
          expect(await bookingCount()).toBe(before);
        } finally {
          await restore();
        }
      },
    );

    it('waits for a save still holding the tier, then refuses at its new price', async () => {
      let locked = () => {};
      let release = () => {};
      const tierLocked = new Promise<void>((resolve) => (locked = resolve));
      const released = new Promise<void>((resolve) => (release = resolve));
      let save: Promise<unknown> = Promise.resolve();
      // What a package save does to a kept tier: lock the package's tiers, update in place.
      afterPlanning(async () => {
        save = prisma.$transaction(async (tx) => {
          await tx.$queryRaw`SELECT id FROM package_tiers WHERE package_id = ${packageId}::uuid FOR UPDATE`;
          await tx.packageTier.update({
            where: { id: tierId },
            data: { priceDelta: '130.00' },
          });
          locked();
          await released;
        });
        await tierLocked;
      });

      try {
        const booking = me
          .bookPackage(actor, request(), client)
          .catch((error: unknown) => error);
        await tierLocked;
        await pause();
        release();
        await save;

        expect(await booking).toMatchObject({
          status: 409,
          response: { error: 'PriceChanged' },
        });
      } finally {
        release();
        await prisma.packageTier.update({
          where: { id: tierId },
          data: { priceDelta: '120.00' },
        });
      }
    });

    it('holds the package for a booking it priced, so a base-price save waits and both land', async () => {
      const departure = await prisma.packageDeparture.create({
        data: { packageId, startDate: new Date('2027-06-05T00:00:00Z'), capacity: 4 },
      });
      let confirmed = () => {};
      let release = () => {};
      const priceConfirmed = new Promise<void>((resolve) => (confirmed = resolve));
      const released = new Promise<void>((resolve) => (release = resolve));
      let shown = 0;
      const confirm = bookings.confirmPrice.bind(bookings);
      vi.spyOn(bookings, 'confirmPrice').mockImplementation(async (tx, plan, input) => {
        await confirm(tx, plan, input);
        shown = plan.price.total;
        confirmed();
        await released;
      });

      try {
        const booking = me.bookPackage(
          actor,
          request({ departureId: departure.id }),
          client,
        );
        await priceConfirmed;
        let saveLanded = false;
        const save = prisma.package
          .update({ where: { id: packageId }, data: { basePrice: '1060.00' } })
          .finally(() => (saveLanded = true));
        await pause();
        expect(saveLanded).toBe(false);
        release();
        const [booked] = await Promise.all([booking, save]);

        const row = await prisma.reservation.findUniqueOrThrow({
          where: { id: booked.id },
        });
        expect(Number(row.totalAmount)).toBe(shown);
      } finally {
        release();
        await prisma.package.update({
          where: { id: packageId },
          data: { basePrice: '1000.00' },
        });
      }
    });
  });
});
