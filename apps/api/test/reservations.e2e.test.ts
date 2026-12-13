import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Prisma, type Reservation } from '@ota/db';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { AppModule } from '../src/app.module';
import { AuthService } from '../src/auth/auth.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { MockTelemetrySink } from '../src/telemetry/telemetry-sink';
import { TELEMETRY_SINK } from '../src/telemetry/telemetry.tokens';
import { withNoSettingsVersion } from './fixtures/operating-settings';

interface FakeUser {
  id: string;
  email: string;
  fullName: string | null;
  role: string;
  nationality?: string | null;
}

interface FakeAudit {
  id: string;
  actorUserId: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  metadata: unknown;
  createdAt: Date;
}

const SUPER_ADMIN: FakeUser = {
  id: '11111111-1111-4111-8111-111111111111',
  email: 'admin@example.test',
  fullName: 'Platform Super Admin',
  role: 'SUPER_ADMIN',
};
const TRAVELER: FakeUser = {
  id: '22222222-2222-4222-8222-222222222222',
  email: 'traveler@example.test',
  fullName: 'Example Traveler',
  role: 'TRAVELER',
};
const RESERVATION_ID = '33333333-3333-4333-8333-333333333333';
const OLDER_ID = '55555555-5555-4555-8555-555555555555';

function makeReservation(overrides: Partial<Reservation> = {}): Reservation {
  return {
    id: RESERVATION_ID,
    userId: TRAVELER.id,
    bookingCode: 'ABC12345',
    startDate: new Date('2026-11-01T00:00:00Z'),
    endDate: new Date('2026-11-05T00:00:00Z'),
    status: 'DRAFT',
    tourismCategory: 'GENERAL',
    totalCurrency: 'EUR',
    totalAmount: new Prisma.Decimal('250.00'),
    customItineraryPayload: null,
    createdAt: new Date('2026-09-20T10:00:00Z'),
    updatedAt: new Date('2026-09-20T10:00:00Z'),
    ...overrides,
  };
}

interface FindUniqueArgs {
  where: { id?: string; bookingCode?: string; email?: string };
  select?: unknown;
  include?: unknown;
}
interface FindManyArgs {
  where?: { status?: Reservation['status'] };
  take?: number;
  include?: unknown;
}
interface CreateArgs {
  data: {
    userId: string;
    bookingCode: string;
    startDate: Date;
    endDate: Date;
    status: Reservation['status'];
    tourismCategory?: Reservation['tourismCategory'];
    totalCurrency: string;
    totalAmount: Prisma.Decimal.Value;
    customItineraryPayload?: Prisma.InputJsonValue;
  };
}
interface AuditFindManyArgs {
  where: {
    entityType: string;
    entityId?: string | null | { in: string[] };
    action?: { in: string[] };
  };
  include?: { actor?: unknown };
  select?: { actor?: unknown };
}
interface AuditCreateArgs {
  data: {
    actorUserId: string | null;
    action: string;
    entityType: string;
    entityId: string | null;
    metadata?: Prisma.InputJsonValue;
  };
}

interface FakeServiceItem {
  reservationId: string;
  status: string;
  province: string | null;
}
interface FakePayment {
  reservationId: string;
  amount: string;
}
interface FakeTraveler {
  id: string;
  reservationId: string;
  usPerson: boolean | null;
  nationality: string | null;
}

interface FakeInstalment {
  reservationId: string;
  kind: 'DEPOSIT' | 'BALANCE' | 'FULL';
  amount: Prisma.Decimal;
  dueAt: Date;
}

function createFakePrisma(state: {
  reservations: Map<string, Reservation>;
  users: FakeUser[];
  audits: FakeAudit[];
  counter: { value: number };
  serviceItems?: FakeServiceItem[];
  payments?: FakePayment[];
  travelers?: FakeTraveler[];
  affidavits?: { reservationId: string; travelerId: string }[];
  instalments?: FakeInstalment[];
}) {
  const withRelations = (reservation: Reservation) => ({
    ...reservation,
    user: state.users.find((user) => user.id === reservation.userId) ?? null,
    serviceItems: (state.serviceItems ?? []).filter(
      (item) => item.reservationId === reservation.id,
    ),
    package: null,
    payments: (state.payments ?? []).filter(
      (payment) => payment.reservationId === reservation.id,
    ),
    travelers: (state.travelers ?? []).filter(
      (traveler) => traveler.reservationId === reservation.id,
    ),
    affidavits: (state.affidavits ?? []).filter(
      (affidavit) => affidavit.reservationId === reservation.id,
    ),
    instalments: (state.instalments ?? []).filter(
      (instalment) => instalment.reservationId === reservation.id,
    ),
  });

  const fake = {
    user: {
      findUnique: async (args: FindUniqueArgs) =>
        state.users.find((user) =>
          args.where.id ? user.id === args.where.id : user.email === args.where.email,
        ) ?? null,
      update: async (args: { where: { id: string }; data: { nationality?: string } }) => {
        const existing = state.users.find((user) => user.id === args.where.id);
        if (!existing) throw new Error(`User ${args.where.id} not found`);
        Object.assign(existing, args.data);
        return existing;
      },
    },
    reservation: {
      findUnique: async (args: FindUniqueArgs) => {
        const reservation = args.where.id
          ? state.reservations.get(args.where.id)
          : [...state.reservations.values()].find(
              (row) => row.bookingCode === args.where.bookingCode,
            );
        if (!reservation) return null;
        if (args.select) return { id: reservation.id };
        return args.include ? withRelations(reservation) : reservation;
      },
      findMany: async (args: FindManyArgs) => {
        let rows = [...state.reservations.values()];
        if (args.where?.status) {
          rows = rows.filter((row) => row.status === args.where?.status);
        }
        rows.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
        if (args.take) rows = rows.slice(0, args.take);
        return args.include ? rows.map(withRelations) : rows;
      },
      update: async (args: {
        where: { id: string };
        data: {
          status?: Reservation['status'];
          tourismCategory?: Reservation['tourismCategory'];
        };
      }) => {
        const existing = state.reservations.get(args.where.id);
        if (!existing) throw new Error(`Reservation ${args.where.id} not found`);
        const updated: Reservation = {
          ...existing,
          ...(args.data.status ? { status: args.data.status } : {}),
          ...(args.data.tourismCategory
            ? { tourismCategory: args.data.tourismCategory }
            : {}),
        };
        state.reservations.set(args.where.id, updated);
        return updated;
      },
      create: async (args: CreateArgs) => {
        state.counter.value += 1;
        const reservation: Reservation = {
          id: `99999999-9999-4999-8999-${String(state.counter.value).padStart(12, '0')}`,
          userId: args.data.userId,
          bookingCode: args.data.bookingCode,
          startDate: args.data.startDate,
          endDate: args.data.endDate,
          status: args.data.status,
          tourismCategory: args.data.tourismCategory ?? 'GENERAL',
          totalCurrency: args.data.totalCurrency,
          totalAmount: new Prisma.Decimal(args.data.totalAmount),
          customItineraryPayload: args.data.customItineraryPayload ?? null,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        state.reservations.set(reservation.id, reservation);
        return reservation;
      },
    },
    auditLog: {
      create: async (args: AuditCreateArgs) => {
        state.counter.value += 1;
        const entry: FakeAudit = {
          id: `88888888-8888-4888-8888-${String(state.counter.value).padStart(12, '0')}`,
          actorUserId: args.data.actorUserId,
          action: args.data.action,
          entityType: args.data.entityType,
          entityId: args.data.entityId,
          metadata: args.data.metadata ?? null,
          createdAt: new Date(),
        };
        state.audits.push(entry);
        return entry;
      },
      findMany: async (args: AuditFindManyArgs) => {
        const { entityId, action } = args.where;
        const rows = state.audits.filter(
          (entry) =>
            entry.entityType === args.where.entityType &&
            (entityId !== null && typeof entityId === 'object'
              ? entry.entityId !== null && entityId.in.includes(entry.entityId)
              : entry.entityId === entityId) &&
            (!action || action.in.includes(entry.action)),
        );
        return args.include?.actor || args.select?.actor
          ? rows.map((entry) => ({
              ...entry,
              actor: state.users.find((user) => user.id === entry.actorUserId) ?? null,
            }))
          : rows;
      },
    },
    eventRequest: {
      updateMany: async (args: {
        where: Record<string, unknown>;
        data: Record<string, unknown>;
      }) => {
        eventRequestUpdates.push(args);
        return { count: 1 };
      },
    },
    $transaction: async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> => fn(fake),
  };

  return fake;
}

/** M10: the event-request updates a transition made, newest last. */
const eventRequestUpdates: {
  where: Record<string, unknown>;
  data: Record<string, unknown>;
}[] = [];

// Stands in for Better Auth: maps a test header to a session, so the guard and
// RBAC can be exercised without a database or the real auth backend.
const fakeAuthService = {
  getSession: async (headers: Record<string, string | string[] | undefined>) => {
    const email = headers['x-test-user'];
    const user = [SUPER_ADMIN, TRAVELER].find((candidate) => candidate.email === email);
    if (!user) {
      return null;
    }
    return {
      user: { id: user.id, email: user.email, role: user.role },
      session: { id: 'session-1', userId: user.id, expiresAt: new Date() },
    };
  },
};

describe('reservations API', () => {
  let app: INestApplication;
  let state: {
    reservations: Map<string, Reservation>;
    users: FakeUser[];
    audits: FakeAudit[];
    counter: { value: number };
    serviceItems: FakeServiceItem[];
    payments: FakePayment[];
    travelers?: FakeTraveler[];
    affidavits?: { reservationId: string; travelerId: string }[];
    instalments?: FakeInstalment[];
  };

  let sink: MockTelemetrySink;

  beforeEach(async () => {
    sink = new MockTelemetrySink();
    state = {
      reservations: new Map([[RESERVATION_ID, makeReservation()]]),
      users: [SUPER_ADMIN, TRAVELER],
      audits: [],
      counter: { value: 0 },
      serviceItems: [],
      payments: [],
    };

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue(withNoSettingsVersion(createFakePrisma(state)))
      .overrideProvider(AuthService)
      .useValue(fakeAuthService)
      .overrideProvider(TELEMETRY_SINK)
      .useValue(sink)
      .compile();

    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  describe('POST /reservations/:id/transition', () => {
    it('applies a legal transition for an operations admin', async () => {
      const response = await request(app.getHttpServer())
        .post(`/reservations/${RESERVATION_ID}/transition`)
        .set('x-test-user', SUPER_ADMIN.email)
        .send({ to: 'ITINERARY_SUBMITTED' });

      expect(response.status).toBe(200);
      expect(response.body.status).toBe('ITINERARY_SUBMITTED');
      expect(state.reservations.get(RESERVATION_ID)?.status).toBe('ITINERARY_SUBMITTED');
    });

    it('reports the transition as a server T-Event, with the actor but no typed reason', async () => {
      await request(app.getHttpServer())
        .post(`/reservations/${RESERVATION_ID}/transition`)
        .set('x-test-user', SUPER_ADMIN.email)
        .send({ to: 'ITINERARY_SUBMITTED', reason: 'Traveler confirmed by phone' })
        .expect(200);

      expect(sink.recent()).toEqual([
        {
          event: 'booking_state_changed',
          ts: expect.any(String) as string,
          essential: true,
          context: { app: 'server', consent: 'essential', funnel_stage: null },
          params: {
            booking_code: state.reservations.get(RESERVATION_ID)!.bookingCode,
            from: 'DRAFT',
            to: 'ITINERARY_SUBMITTED',
            actor: 'super_admin',
            reason: 'manual',
          },
          userId: null,
          receivedAt: expect.any(String) as string,
        },
      ]);
      expect(JSON.stringify(sink.recent())).not.toContain('phone');
    });

    it("cancels the booking's event requests when the booking is cancelled (M10 D3)", async () => {
      eventRequestUpdates.length = 0;
      await request(app.getHttpServer())
        .post(`/reservations/${RESERVATION_ID}/transition`)
        .set('x-test-user', SUPER_ADMIN.email)
        .send({ to: 'CANCELLED' })
        .expect(200);

      expect(eventRequestUpdates).toHaveLength(1);
      expect(eventRequestUpdates[0]).toMatchObject({
        where: {
          reservationId: RESERVATION_ID,
          status: { in: ['SUBMITTED', 'REQUESTING', 'CONFIRMED'] },
        },
        data: { status: 'CANCELLED', closedReason: 'The booking was cancelled.' },
      });
    });

    it('leaves event requests alone on any other transition', async () => {
      eventRequestUpdates.length = 0;
      await request(app.getHttpServer())
        .post(`/reservations/${RESERVATION_ID}/transition`)
        .set('x-test-user', SUPER_ADMIN.email)
        .send({ to: 'ITINERARY_SUBMITTED' })
        .expect(200);
      expect(eventRequestUpdates).toHaveLength(0);
    });

    it('rejects an illegal transition with 409', async () => {
      state.reservations.set(RESERVATION_ID, makeReservation({ status: 'COMPLETED' }));

      const response = await request(app.getHttpServer())
        .post(`/reservations/${RESERVATION_ID}/transition`)
        .set('x-test-user', SUPER_ADMIN.email)
        .send({ to: 'CONFIRMED' });

      expect(response.status).toBe(409);
      expect(response.body.error).toBe('InvalidReservationTransitionError');
      expect(sink.recent()).toEqual([]);
    });

    it('returns 404 for an unknown reservation', async () => {
      const response = await request(app.getHttpServer())
        .post('/reservations/44444444-4444-4444-8444-444444444444/transition')
        .set('x-test-user', SUPER_ADMIN.email)
        .send({ to: 'ITINERARY_SUBMITTED' });

      expect(response.status).toBe(404);
    });

    it('returns 401 when unauthenticated', async () => {
      const response = await request(app.getHttpServer())
        .post(`/reservations/${RESERVATION_ID}/transition`)
        .send({ to: 'ITINERARY_SUBMITTED' });

      expect(response.status).toBe(401);
    });

    it('returns 403 for a role without permission', async () => {
      const response = await request(app.getHttpServer())
        .post(`/reservations/${RESERVATION_ID}/transition`)
        .set('x-test-user', TRAVELER.email)
        .send({ to: 'ITINERARY_SUBMITTED' });

      expect(response.status).toBe(403);
    });

    it('returns 400 for an invalid status', async () => {
      const response = await request(app.getHttpServer())
        .post(`/reservations/${RESERVATION_ID}/transition`)
        .set('x-test-user', SUPER_ADMIN.email)
        .send({ to: 'MADE_UP' });

      expect(response.status).toBe(400);
    });
  });

  describe('GET /reservations', () => {
    beforeEach(() => {
      state.reservations.set(
        OLDER_ID,
        makeReservation({
          id: OLDER_ID,
          bookingCode: 'OLD00001',
          status: 'CONFIRMED',
          createdAt: new Date('2026-09-01T10:00:00Z'),
        }),
      );
    });

    it('returns the pipeline newest-first with traveler context', async () => {
      const response = await request(app.getHttpServer())
        .get('/reservations')
        .set('x-test-user', SUPER_ADMIN.email);

      expect(response.status).toBe(200);
      expect(response.body.map((row: { id: string }) => row.id)).toEqual([
        RESERVATION_ID,
        OLDER_ID,
      ]);
      expect(response.body[0].travelerEmail).toBe(TRAVELER.email);
      expect(response.body[0].serviceItemCount).toBe(0);
    });

    it('carries the provinces, accepted services and paid amount of each booking', async () => {
      state.serviceItems = [
        { reservationId: RESERVATION_ID, status: 'ACCEPTED', province: 'Pinar del Río' },
        { reservationId: RESERVATION_ID, status: 'OFFERED', province: 'Pinar del Río' },
        { reservationId: RESERVATION_ID, status: 'FULFILLED', province: 'La Habana' },
        { reservationId: RESERVATION_ID, status: 'UNASSIGNED', province: null },
      ];
      state.payments = [
        { reservationId: RESERVATION_ID, amount: '100.10' },
        { reservationId: RESERVATION_ID, amount: '20.20' },
      ];

      const response = await request(app.getHttpServer())
        .get('/reservations')
        .set('x-test-user', SUPER_ADMIN.email);

      const row = response.body.find(
        (candidate: { id: string }) => candidate.id === RESERVATION_ID,
      );
      expect(row).toMatchObject({
        serviceItemCount: 4,
        serviceItemsAccepted: 2,
        provinces: ['Pinar del Río', 'La Habana'],
        paidAmount: '120.30',
        packageName: null,
        ofacMissing: 0,
      });
    });

    it('counts the US travelers still without an OFAC affidavit (M3)', async () => {
      state.travelers = [
        {
          id: 't-us-1',
          reservationId: RESERVATION_ID,
          usPerson: null,
          nationality: 'US',
        },
        {
          id: 't-us-2',
          reservationId: RESERVATION_ID,
          usPerson: true,
          nationality: 'MX',
        },
        { id: 't-ca', reservationId: RESERVATION_ID, usPerson: null, nationality: 'CA' },
      ];
      state.affidavits = [{ reservationId: RESERVATION_ID, travelerId: 't-us-1' }];

      const response = await request(app.getHttpServer())
        .get(`/reservations/${RESERVATION_ID}`)
        .set('x-test-user', SUPER_ADMIN.email);

      expect(response.body.ofacMissing).toBe(1);
    });

    it('carries the next instalment due, for the payment alerts (M4)', async () => {
      const before = await request(app.getHttpServer())
        .get(`/reservations/${RESERVATION_ID}`)
        .set('x-test-user', SUPER_ADMIN.email);
      expect(before.body.nextInstalment).toBeNull();

      state.instalments = [
        {
          reservationId: RESERVATION_ID,
          kind: 'BALANCE',
          amount: new Prisma.Decimal('2480'),
          dueAt: new Date('2027-01-14T00:00:00Z'),
        },
      ];
      const response = await request(app.getHttpServer())
        .get(`/reservations/${RESERVATION_ID}`)
        .set('x-test-user', SUPER_ADMIN.email);

      expect(response.body.nextInstalment).toEqual({
        kind: 'BALANCE',
        amount: '2480.00',
        dueAt: '2027-01-14T00:00:00.000Z',
      });
    });

    it('filters by status', async () => {
      const response = await request(app.getHttpServer())
        .get('/reservations?status=CONFIRMED')
        .set('x-test-user', SUPER_ADMIN.email);

      expect(response.status).toBe(200);
      expect(response.body).toHaveLength(1);
      expect(response.body[0].bookingCode).toBe('OLD00001');
    });

    it('rejects an unknown status filter with 400', async () => {
      const response = await request(app.getHttpServer())
        .get('/reservations?status=MADE_UP')
        .set('x-test-user', SUPER_ADMIN.email);

      expect(response.status).toBe(400);
    });

    it('returns 401 when unauthenticated', async () => {
      const response = await request(app.getHttpServer()).get('/reservations');

      expect(response.status).toBe(401);
    });

    it('returns 403 for a traveler', async () => {
      const response = await request(app.getHttpServer())
        .get('/reservations')
        .set('x-test-user', TRAVELER.email);

      expect(response.status).toBe(403);
    });
  });

  describe('GET /reservations/:id', () => {
    it('returns the detail with traveler and service items', async () => {
      const response = await request(app.getHttpServer())
        .get(`/reservations/${RESERVATION_ID}`)
        .set('x-test-user', SUPER_ADMIN.email);

      expect(response.status).toBe(200);
      expect(response.body.bookingCode).toBe('ABC12345');
      expect(response.body.travelerEmail).toBe(TRAVELER.email);
      expect(response.body.serviceItems).toEqual([]);
    });

    it('says which service rests on an answer the desk took by phone, and who took it', async () => {
      const PHONE_ITEM = '55555555-5555-4555-8555-000000000001';
      const APP_ITEM = '55555555-5555-4555-8555-000000000002';
      const SUPPLIER = '66666666-6666-4666-8666-000000000001';
      const service = (id: string) =>
        ({
          id,
          reservationId: RESERVATION_ID,
          status: 'ACCEPTED',
          province: 'La Habana',
          serviceType: 'GUIDE',
          serviceDateStart: new Date('2027-05-01T00:00:00Z'),
          serviceDateEnd: new Date('2027-05-02T00:00:00Z'),
          supplierId: SUPPLIER,
          supplier: { user: { fullName: 'Guide One' } },
          payoutRate: new Prisma.Decimal('80.00'),
          meetingPoint: null,
          dropOff: null,
          workerBrief: null,
          enRouteAt: null,
          arrivedAt: null,
          startedAt: null,
          finishedAt: null,
        }) as FakeServiceItem;
      state.serviceItems = [service(PHONE_ITEM), service(APP_ITEM)];
      const answeredAt = new Date('2026-12-13T12:10:00Z');
      state.audits.push(
        {
          id: '88888888-8888-4888-8888-000000000101',
          actorUserId: SUPER_ADMIN.id,
          action: 'dispatch.accept',
          entityType: 'ServiceItem',
          entityId: PHONE_ITEM,
          metadata: { via: 'phone', supplierId: SUPPLIER, channel: 'desk' },
          createdAt: answeredAt,
        },
        {
          id: '88888888-8888-4888-8888-000000000102',
          actorUserId: 'worker-user',
          action: 'dispatch.accept',
          entityType: 'ServiceItem',
          entityId: APP_ITEM,
          metadata: null,
          createdAt: answeredAt,
        },
      );

      const response = await request(app.getHttpServer())
        .get(`/reservations/${RESERVATION_ID}`)
        .set('x-test-user', SUPER_ADMIN.email);

      expect(response.status).toBe(200);
      expect(
        response.body.serviceItems.map((item: { id: string; phoneAnswer: unknown }) => [
          item.id,
          item.phoneAnswer,
        ]),
      ).toEqual([
        [
          PHONE_ITEM,
          { answer: 'ACCEPTED', at: answeredAt.toISOString(), by: SUPER_ADMIN.fullName },
        ],
        [APP_ITEM, null],
      ]);
    });

    it('returns 404 for an unknown reservation', async () => {
      const response = await request(app.getHttpServer())
        .get('/reservations/44444444-4444-4444-8444-444444444444')
        .set('x-test-user', SUPER_ADMIN.email);

      expect(response.status).toBe(404);
    });
  });

  describe('GET /reservations/:id/audit', () => {
    it('returns the audit trail with the actor email', async () => {
      await request(app.getHttpServer())
        .post(`/reservations/${RESERVATION_ID}/transition`)
        .set('x-test-user', SUPER_ADMIN.email)
        .send({ to: 'ITINERARY_SUBMITTED' });

      const response = await request(app.getHttpServer())
        .get(`/reservations/${RESERVATION_ID}/audit`)
        .set('x-test-user', SUPER_ADMIN.email);

      expect(response.status).toBe(200);
      expect(response.body).toHaveLength(1);
      expect(response.body[0].action).toBe('reservation.transition');
      expect(response.body[0].actorEmail).toBe(SUPER_ADMIN.email);
    });
  });

  describe('POST /reservations', () => {
    it('creates a DRAFT booking and records it in the audit log', async () => {
      const response = await request(app.getHttpServer())
        .post('/reservations')
        .set('x-test-user', SUPER_ADMIN.email)
        .send({
          travelerEmail: TRAVELER.email,
          startDate: '2026-12-01',
          endDate: '2026-12-07',
          totalCurrency: 'EUR',
          totalAmount: 480,
        });

      expect(response.status).toBe(201);
      expect(response.body.status).toBe('DRAFT');
      expect(response.body.bookingCode).toMatch(/^[A-Z2-9]{8}$/);

      const audit = await request(app.getHttpServer())
        .get(`/reservations/${response.body.id}/audit`)
        .set('x-test-user', SUPER_ADMIN.email);
      expect(
        audit.body.some(
          (entry: { action: string }) => entry.action === 'reservation.created',
        ),
      ).toBe(true);
    });

    it('records the traveler nationality for statutory reporting', async () => {
      const response = await request(app.getHttpServer())
        .post('/reservations')
        .set('x-test-user', SUPER_ADMIN.email)
        .send({
          travelerEmail: TRAVELER.email,
          nationality: 'gb',
          startDate: '2026-12-01',
          endDate: '2026-12-07',
          tourismCategory: 'ECOTOURISM',
        });

      expect(response.status).toBe(201);
      expect(response.body.tourismCategory).toBe('ECOTOURISM');
      expect(state.users.find((user) => user.id === TRAVELER.id)?.nationality).toBe('GB');
    });

    it('returns 404 for an unknown traveler', async () => {
      const response = await request(app.getHttpServer())
        .post('/reservations')
        .set('x-test-user', SUPER_ADMIN.email)
        .send({
          travelerEmail: 'nobody@example.test',
          startDate: '2026-12-01',
          endDate: '2026-12-07',
        });

      expect(response.status).toBe(404);
    });

    it('rejects an inverted date range with 400', async () => {
      const response = await request(app.getHttpServer())
        .post('/reservations')
        .set('x-test-user', SUPER_ADMIN.email)
        .send({
          travelerEmail: TRAVELER.email,
          startDate: '2026-12-07',
          endDate: '2026-12-01',
        });

      expect(response.status).toBe(400);
    });

    it('returns 403 for an administrative-support role', async () => {
      const response = await request(app.getHttpServer())
        .post('/reservations')
        .set('x-test-user', TRAVELER.email)
        .send({
          travelerEmail: TRAVELER.email,
          startDate: '2026-12-01',
          endDate: '2026-12-07',
        });

      expect(response.status).toBe(403);
    });
  });

  describe('PATCH /reservations/:id/tourism-category', () => {
    it('classifies a booking and records the change in the audit log', async () => {
      const response = await request(app.getHttpServer())
        .patch(`/reservations/${RESERVATION_ID}/tourism-category`)
        .set('x-test-user', SUPER_ADMIN.email)
        .send({ tourismCategory: 'ECOTOURISM' });

      expect(response.status).toBe(200);
      expect(response.body.tourismCategory).toBe('ECOTOURISM');
      expect(state.reservations.get(RESERVATION_ID)?.tourismCategory).toBe('ECOTOURISM');

      const audit = await request(app.getHttpServer())
        .get(`/reservations/${RESERVATION_ID}/audit`)
        .set('x-test-user', SUPER_ADMIN.email);
      expect(
        audit.body.some(
          (entry: { action: string }) => entry.action === 'reservation.classified',
        ),
      ).toBe(true);
    });

    it('rejects an unknown category with 400', async () => {
      const response = await request(app.getHttpServer())
        .patch(`/reservations/${RESERVATION_ID}/tourism-category`)
        .set('x-test-user', SUPER_ADMIN.email)
        .send({ tourismCategory: 'MADE_UP' });

      expect(response.status).toBe(400);
    });

    it('returns 403 for a traveler', async () => {
      const response = await request(app.getHttpServer())
        .patch(`/reservations/${RESERVATION_ID}/tourism-category`)
        .set('x-test-user', TRAVELER.email)
        .send({ tourismCategory: 'NATURE' });

      expect(response.status).toBe(403);
    });
  });
});
