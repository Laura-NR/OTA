import { ConflictException } from '@nestjs/common';
import type { DispatchOffer, Reservation, ServiceItem, SupplierProfile } from '@ota/db';
import {
  InvalidReservationTransitionError,
  ReservationStatus,
  ServiceItemStatus,
} from '@ota/domain';
import { beforeEach, describe, expect, it } from 'vitest';

import type { AuthUser } from '../src/common/auth/auth-user';
import type {
  EscalationEvent,
  EscalationPublisher,
} from '../src/escalation/escalation.publisher';
import type {
  DispatchScheduler,
  DispatchTimeoutHandler,
} from '../src/dispatch/dispatch.scheduler';
import { DispatchService } from '../src/dispatch/dispatch.service';
import type { PrismaService } from '../src/prisma/prisma.service';
import { ServerTelemetry } from '../src/telemetry/server-telemetry';
import { MockTelemetrySink } from '../src/telemetry/telemetry-sink';
import { fakeOperatingSettings } from './fixtures/operating-settings';

const RESERVATION_ID = 'res-1';
const ITEM_ID = 'item-1';
const GUIDE_ONE = 'sup-1';
const GUIDE_TWO = 'sup-2';
const TRAVELER_ID = 'user-traveler';
const WORKER_USER_ID = 'user-worker-1';

const OPERATOR: AuthUser = {
  id: 'user-ops',
  email: 'ops@example.test',
  role: 'OPERATIONS_ADMIN',
};

function makeReservation(overrides: Partial<Reservation> = {}): Reservation {
  return {
    id: RESERVATION_ID,
    userId: TRAVELER_ID,
    bookingCode: 'ABC12345',
    startDate: new Date('2026-11-01T00:00:00Z'),
    endDate: new Date('2026-11-05T00:00:00Z'),
    status: ReservationStatus.ItinerarySubmitted,
    totalCurrency: 'EUR',
    totalAmount: '250' as unknown as Reservation['totalAmount'],
    customItineraryPayload: null,
    createdAt: new Date('2026-09-20T10:00:00Z'),
    updatedAt: new Date('2026-09-20T10:00:00Z'),
    ...overrides,
  };
}

function makeServiceItem(overrides: Partial<ServiceItem> = {}): ServiceItem {
  return {
    id: ITEM_ID,
    reservationId: RESERVATION_ID,
    supplierId: null,
    serviceType: 'GUIDE',
    serviceDateStart: new Date('2026-11-02T09:00:00Z'),
    serviceDateEnd: new Date('2026-11-02T13:00:00Z'),
    province: null,
    status: ServiceItemStatus.Unassigned,
    dispatchDeadline: null,
    offeredAt: null,
    respondedAt: null,
    declineReason: null,
    payoutRate: '0' as unknown as ServiceItem['payoutRate'],
    payoutStatus: 'ACCRUED',
    createdAt: new Date('2026-09-20T10:00:00Z'),
    updatedAt: new Date('2026-09-20T10:00:00Z'),
    ...overrides,
  };
}

function makeSupplier(
  overrides: Partial<SupplierProfile> & { id: string },
): SupplierProfile {
  return {
    userId: WORKER_USER_ID,
    category: 'TOUR_GUIDE',
    primaryPhone: '+53 5555 0000',
    provincesActive: ['La Habana'],
    vehicleDetails: null,
    rtnLicenseNumber: `RTN-${overrides.id}`,
    credentialExpiresAt: new Date('2027-12-31T00:00:00Z'),
    verificationStatus: 'VERIFIED',
    isAvailable: true,
    createdAt: new Date('2026-09-01T10:00:00Z'),
    updatedAt: new Date('2026-09-01T10:00:00Z'),
    ...overrides,
  };
}

class FakeScheduler implements DispatchScheduler {
  handler?: DispatchTimeoutHandler;
  scheduled: { id: string; deadline: Date }[] = [];
  cancelled: { id: string; deadline: Date }[] = [];

  setTimeoutHandler(handler: DispatchTimeoutHandler): void {
    this.handler = handler;
  }

  async scheduleTimeout(serviceItemId: string, deadline: Date): Promise<void> {
    this.scheduled.push({ id: serviceItemId, deadline });
  }

  async cancelTimeout(serviceItemId: string, deadline: Date): Promise<void> {
    this.cancelled.push({ id: serviceItemId, deadline });
  }

  async close(): Promise<void> {
    // nothing to close
  }
}

class FakePublisher implements EscalationPublisher {
  events: EscalationEvent[] = [];

  publish(event: EscalationEvent): void {
    this.events.push(event);
  }
}

interface Store {
  reservations: Reservation[];
  serviceItems: ServiceItem[];
  suppliers: SupplierProfile[];
  offers: DispatchOffer[];
  audits: { action: string; metadata?: Record<string, unknown> }[];
  /** Blocked calendar days (spec §5.2), as `supplierId` + `YYYY-MM-DD`. */
  blocked?: { supplierId: string; day: string }[];
  /** The desk's red-alert acknowledgements, as the board reads them. */
  acknowledgements?: {
    entityId: string;
    metadata: { offeredAt: string | null };
    createdAt: Date;
    actor: { fullName: string | null; email: string } | null;
  }[];
}

// Minimal in-memory stand-in for the Prisma models the dispatch engine touches.
function createFakePrisma(store: Store) {
  const fake = {
    reservation: {
      findUnique: async (args: {
        where: { id: string };
        include?: { serviceItems?: boolean };
      }) => {
        const reservation = store.reservations.find((r) => r.id === args.where.id);
        if (!reservation) return null;
        if (args.include?.serviceItems) {
          return {
            ...reservation,
            serviceItems: store.serviceItems.filter(
              (item) => item.reservationId === reservation.id,
            ),
          };
        }
        return reservation;
      },
      update: async (args: { where: { id: string }; data: Partial<Reservation> }) => {
        const reservation = store.reservations.find((r) => r.id === args.where.id);
        if (!reservation) throw new Error('reservation not found');
        Object.assign(reservation, args.data);
        return reservation;
      },
      updateMany: async (args: {
        where: { id: string; status: string };
        data: Partial<Reservation>;
      }) => {
        const rows = store.reservations.filter(
          (r) => r.id === args.where.id && r.status === args.where.status,
        );
        for (const row of rows) Object.assign(row, args.data);
        return { count: rows.length };
      },
      // The dispatch board's include: the traveler, each item's worker name and
      // the item's first offer from the ledger.
      findMany: async (args: {
        where?: { status?: { in?: string[] } };
        include?: { user?: unknown; serviceItems?: unknown };
      }) => {
        let rows = [...store.reservations];
        const statuses = args.where?.status?.in;
        if (statuses) {
          rows = rows.filter((reservation) => statuses.includes(reservation.status));
        }
        return rows
          .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
          .map((reservation) => ({
            ...reservation,
            ...(args.include?.user
              ? { user: { fullName: 'Example Traveler', email: 'traveler@example.test' } }
              : {}),
            ...(args.include?.serviceItems
              ? {
                  serviceItems: store.serviceItems
                    .filter((item) => item.reservationId === reservation.id)
                    .map((item) => {
                      const supplier = store.suppliers.find(
                        (s) => s.id === item.supplierId,
                      );
                      return {
                        ...item,
                        supplier: supplier
                          ? { ...supplier, user: { fullName: `Worker ${supplier.id}` } }
                          : null,
                        dispatchOffers: store.offers
                          .filter((offer) => offer.serviceItemId === item.id)
                          .sort((a, b) => a.offeredAt.getTime() - b.offeredAt.getTime())
                          .slice(0, 1)
                          .map((offer) => ({ offeredAt: offer.offeredAt })),
                      };
                    }),
                }
              : {}),
          }));
      },
    },
    serviceItem: {
      findUnique: async (args: {
        where: { id: string };
        include?: { supplier?: boolean };
      }) => {
        const item = store.serviceItems.find((i) => i.id === args.where.id);
        if (!item) return null;
        if (args.include?.supplier) {
          return {
            ...item,
            supplier: store.suppliers.find((s) => s.id === item.supplierId) ?? null,
          };
        }
        return item;
      },
      update: async (args: { where: { id: string }; data: Partial<ServiceItem> }) => {
        const item = store.serviceItems.find((i) => i.id === args.where.id);
        if (!item) throw new Error('service item not found');
        Object.assign(item, args.data);
        return item;
      },
      updateMany: async (args: {
        where: {
          id: string;
          status: string;
          dispatchDeadline: Date | null;
          supplierId?: string | null;
        };
        data: Partial<ServiceItem>;
      }) => {
        const { where } = args;
        const rows = store.serviceItems.filter(
          (i) =>
            i.id === where.id &&
            i.status === where.status &&
            i.dispatchDeadline?.getTime() === where.dispatchDeadline?.getTime() &&
            (where.supplierId === undefined || i.supplierId === where.supplierId),
        );
        for (const row of rows) Object.assign(row, args.data);
        return { count: rows.length };
      },
    },
    supplierProfile: {
      findUnique: async (args: { where: { id: string } }) =>
        store.suppliers.find((s) => s.id === args.where.id) ?? null,
      findMany: async (args: {
        where?: {
          category?: { in?: string[] };
          isAvailable?: boolean;
          verificationStatus?: string;
        };
      }) => {
        let rows = [...store.suppliers];
        const where = args.where;
        if (where?.category?.in) {
          const list = where.category.in;
          rows = rows.filter((s) => list.includes(s.category));
        }
        if (where?.isAvailable !== undefined) {
          rows = rows.filter((s) => s.isAvailable === where.isAvailable);
        }
        if (where?.verificationStatus) {
          rows = rows.filter((s) => s.verificationStatus === where.verificationStatus);
        }
        return rows
          .map((supplier) => ({
            ...supplier,
            user: { fullName: `Worker ${supplier.id}` },
          }))
          .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
      },
    },
    availability: {
      findMany: async (args: {
        where: { supplierId: { in: string[] }; date: { in: Date[] } };
      }) => {
        const days = args.where.date.in.map((date) => date.toISOString().slice(0, 10));
        return (store.blocked ?? [])
          .filter(
            (row) =>
              args.where.supplierId.in.includes(row.supplierId) && days.includes(row.day),
          )
          .map((row) => ({
            supplierId: row.supplierId,
            date: new Date(`${row.day}T00:00:00Z`),
          }));
      },
    },
    dispatchOffer: {
      findMany: async (args: {
        where: { serviceItemId?: string; supplierId?: { in: string[] } };
      }) =>
        store.offers.filter((o) =>
          args.where.serviceItemId !== undefined
            ? o.serviceItemId === args.where.serviceItemId
            : args.where.supplierId!.in.includes(o.supplierId),
        ),
      create: async (args: { data: Partial<DispatchOffer> }) => {
        const offer = {
          id: `offer-${store.offers.length + 1}`,
          status: 'OFFERED',
          respondedAt: null,
          declineReason: null,
          createdAt: new Date(),
          updatedAt: new Date(),
          ...args.data,
        } as DispatchOffer;
        store.offers.push(offer);
        return offer;
      },
      updateMany: async (args: {
        where: { serviceItemId: string; status: string };
        data: Partial<DispatchOffer>;
      }) => {
        let count = 0;
        for (const offer of store.offers) {
          if (
            offer.serviceItemId === args.where.serviceItemId &&
            offer.status === args.where.status
          ) {
            Object.assign(offer, args.data);
            count += 1;
          }
        }
        return { count };
      },
    },
    auditLog: {
      create: async (args: {
        data: { action: string; metadata?: Record<string, unknown> };
      }) => {
        store.audits.push({ action: args.data.action, metadata: args.data.metadata });
        return args.data;
      },
      findMany: async (args: { where: { entityId: { in: string[] } } }) =>
        (store.acknowledgements ?? []).filter((row) =>
          args.where.entityId.in.includes(row.entityId),
        ),
    },
    $transaction: async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> => fn(fake),
  };

  return fake as unknown as PrismaService;
}

describe('DispatchService', () => {
  let store: Store;
  let scheduler: FakeScheduler;
  let publisher: FakePublisher;
  let sink: MockTelemetrySink;
  let service: DispatchService;

  beforeEach(() => {
    store = {
      reservations: [makeReservation()],
      serviceItems: [makeServiceItem()],
      suppliers: [makeSupplier({ id: GUIDE_ONE })],
      offers: [],
      audits: [],
    };
    scheduler = new FakeScheduler();
    publisher = new FakePublisher();
    sink = new MockTelemetrySink();
    service = new DispatchService(
      createFakePrisma(store),
      scheduler,
      publisher,
      fakeOperatingSettings(),
      new ServerTelemetry(sink),
    );
    service.onModuleInit();
  });

  it('offers an unassigned item and schedules a timeout', async () => {
    const view = await service.startDispatch(RESERVATION_ID, OPERATOR);

    expect(store.reservations[0]?.status).toBe(ReservationStatus.DispatchInProgress);
    expect(view.serviceItems[0]?.status).toBe(ServiceItemStatus.Offered);
    expect(view.serviceItems[0]?.supplierId).toBe(GUIDE_ONE);
    expect(store.offers).toHaveLength(1);
    expect(scheduler.scheduled).toEqual([
      { id: ITEM_ID, deadline: store.serviceItems[0]!.dispatchDeadline },
    ]);
  });

  it('lists only reservations in the dispatch flow for the live dashboard', async () => {
    store.reservations = [
      makeReservation({ status: ReservationStatus.DispatchInProgress }),
      makeReservation({ id: 'res-2', bookingCode: 'DONE0001', status: 'COMPLETED' }),
    ];
    store.serviceItems = [makeServiceItem()];

    const views = await service.listActive();

    expect(views).toHaveLength(1);
    expect(views[0]?.bookingCode).toBe('ABC12345');
    expect(views[0]?.reservationId).toBe(RESERVATION_ID);
    expect(views[0]?.serviceItems).toHaveLength(1);
    expect(views[0]?.travelerName).toBe('Example Traveler');
    // Nothing offered yet: the booking waits from its creation.
    expect(views[0]?.waitingSince).toBe('2026-09-20T10:00:00.000Z');
  });

  it('names the worker and keeps the first offer as the booking’s clock after a re-dispatch', async () => {
    store.suppliers = [makeSupplier({ id: GUIDE_ONE }), makeSupplier({ id: GUIDE_TWO })];
    await service.startDispatch(RESERVATION_ID, OPERATOR);
    const firstOfferAt = store.offers[0]!.offeredAt;
    store.offers[0]!.offeredAt = new Date(firstOfferAt.getTime() - 60 * 60 * 1000);

    await service.reassign(ITEM_ID, {}, OPERATOR);
    const [row] = await service.listActive();

    expect(store.offers).toHaveLength(2);
    expect(row?.serviceItems[0]?.supplierId).toBe(GUIDE_TWO);
    expect(row?.serviceItems[0]?.supplierName).toBe(`Worker ${GUIDE_TWO}`);
    expect(row?.waitingSince).toBe(store.offers[0]!.offeredAt.toISOString());
  });

  it('marks the board item whose current red alert the desk acknowledged', async () => {
    const offeredAt = new Date('2026-10-29T14:00:00Z');
    store.reservations = [makeReservation({ status: ReservationStatus.ActionRequired })];
    store.serviceItems = [
      makeServiceItem({
        status: ServiceItemStatus.Declined,
        supplierId: GUIDE_ONE,
        offeredAt,
        dispatchDeadline: new Date('2026-10-29T16:00:00Z'),
        respondedAt: new Date('2026-10-29T14:20:00Z'),
      }),
    ];
    const actor = { fullName: 'Ana Rodríguez', email: 'ana@example.test' };
    store.acknowledgements = [
      // An earlier offer's acknowledgement does not cover the current one.
      {
        entityId: ITEM_ID,
        metadata: { offeredAt: '2026-10-29T10:00:00.000Z' },
        createdAt: new Date('2026-10-29T12:00:00Z'),
        actor,
      },
    ];

    let [row] = await service.listActive();
    expect(row?.serviceItems[0]?.acknowledgement).toBeNull();
    expect(row?.serviceItems[0]?.respondedAt).toBe('2026-10-29T14:20:00.000Z');

    store.acknowledgements.push({
      entityId: ITEM_ID,
      metadata: { offeredAt: offeredAt.toISOString() },
      createdAt: new Date('2026-10-29T14:25:00Z'),
      actor,
    });
    [row] = await service.listActive();
    expect(row?.serviceItems[0]?.acknowledgement).toEqual({
      at: '2026-10-29T14:25:00.000Z',
      by: 'Ana Rodríguez',
    });
  });

  it('flags the reservation when no supplier is eligible', async () => {
    store.suppliers = [
      makeSupplier({ id: GUIDE_ONE, verificationStatus: 'PENDING_AUDIT' }),
    ];

    await service.startDispatch(RESERVATION_ID, OPERATOR);

    expect(store.reservations[0]?.status).toBe(ReservationStatus.ActionRequired);
    expect(store.serviceItems[0]?.status).toBe(ServiceItemStatus.Unassigned);
    expect(scheduler.scheduled).toHaveLength(0);
  });

  it('advances the reservation once every item is accepted', async () => {
    await service.startDispatch(RESERVATION_ID, OPERATOR);

    const worker: AuthUser = {
      id: WORKER_USER_ID,
      email: 'guide@example.test',
      role: 'SERVICE_WORKER',
    };
    await service.accept(ITEM_ID, worker);

    expect(store.serviceItems[0]?.status).toBe(ServiceItemStatus.Accepted);
    expect(store.reservations[0]?.status).toBe(ReservationStatus.AssemblyAndEscalation);
    expect(scheduler.cancelled).toEqual(scheduler.scheduled);
  });

  it('leaves a booking the desk moved while the last acceptance was being read', async () => {
    const prisma = createFakePrisma(store);
    const reservations = (
      prisma as unknown as {
        reservation: {
          findUnique: (args: {
            where: { id: string };
            include?: { serviceItems?: boolean };
          }) => Promise<unknown>;
        };
      }
    ).reservation;
    const read = reservations.findUnique;
    service = new DispatchService(
      prisma,
      scheduler,
      publisher,
      fakeOperatingSettings(),
      new ServerTelemetry(sink),
    );
    await service.startDispatch(RESERVATION_ID, OPERATOR);
    let deskMoved = false;
    reservations.findUnique = async (args) => {
      const row = await read(args);
      if (!deskMoved && args.include?.serviceItems) {
        deskMoved = true;
        store.reservations[0]!.status = ReservationStatus.Cancelled;
      }
      return row;
    };

    await service.accept(ITEM_ID, {
      id: WORKER_USER_ID,
      email: 'guide@example.test',
      role: 'SERVICE_WORKER',
    });

    expect(deskMoved).toBe(true);
    expect(store.reservations[0]?.status).toBe(ReservationStatus.Cancelled);
    expect(store.audits.map(({ action }) => action)).not.toContain(
      'reservation.fully_accepted',
    );
  });

  it('scopes a worker response to the worker own item (no peer leakage)', async () => {
    store.suppliers = [
      makeSupplier({ id: GUIDE_ONE }),
      makeSupplier({ id: GUIDE_TWO, userId: 'user-worker-2' }),
    ];
    store.serviceItems = [
      makeServiceItem({ id: ITEM_ID }),
      makeServiceItem({
        id: 'item-2',
        supplierId: GUIDE_TWO,
        status: ServiceItemStatus.Offered,
      }),
    ];

    await service.startDispatch(RESERVATION_ID, OPERATOR);

    const worker: AuthUser = {
      id: WORKER_USER_ID,
      email: 'guide@example.test',
      role: 'SERVICE_WORKER',
    };
    const view = await service.accept(ITEM_ID, worker);

    expect(view.serviceItems).toHaveLength(1);
    expect(view.serviceItems[0]?.id).toBe(ITEM_ID);
  });

  it('flags the reservation on decline and cancels the timer', async () => {
    await service.startDispatch(RESERVATION_ID, OPERATOR);

    const worker: AuthUser = {
      id: WORKER_USER_ID,
      email: 'guide@example.test',
      role: 'SERVICE_WORKER',
    };
    await service.decline(ITEM_ID, 'unavailable', worker);

    expect(store.serviceItems[0]?.status).toBe(ServiceItemStatus.Declined);
    expect(store.reservations[0]?.status).toBe(ReservationStatus.ActionRequired);
    expect(scheduler.cancelled).toEqual(scheduler.scheduled);
  });

  it('times out an unanswered offer and flags the reservation', async () => {
    await service.startDispatch(RESERVATION_ID, OPERATOR);

    await service.handleTimeout(ITEM_ID, scheduler.scheduled[0]!.deadline);

    expect(store.serviceItems[0]?.status).toBe(ServiceItemStatus.Timeout);
    expect(store.reservations[0]?.status).toBe(ReservationStatus.ActionRequired);
  });

  it('ignores the timer of an offer that was already replaced', async () => {
    store.suppliers = [
      makeSupplier({ id: GUIDE_ONE }),
      makeSupplier({ id: GUIDE_TWO, userId: 'user-worker-2' }),
    ];
    await service.startDispatch(RESERVATION_ID, OPERATOR);
    const replaced = new Date(scheduler.scheduled[0]!.deadline.getTime() - 60_000);
    store.serviceItems[0]!.dispatchDeadline = replaced;
    await service.reassign(ITEM_ID, {}, OPERATOR);

    await service.handleTimeout(ITEM_ID, replaced);

    expect(scheduler.cancelled).toEqual([{ id: ITEM_ID, deadline: replaced }]);
    expect(store.serviceItems[0]?.status).toBe(ServiceItemStatus.Offered);
    expect(store.audits.map(({ action }) => action)).not.toContain('dispatch.timeout');
  });

  it('refuses an answer when the offer timed out while it was being read', async () => {
    await service.startDispatch(RESERVATION_ID, OPERATOR);
    const worker: AuthUser = {
      id: WORKER_USER_ID,
      email: 'guide@example.test',
      role: 'SERVICE_WORKER',
    };

    const answer = service.accept(ITEM_ID, worker);
    store.serviceItems[0] = {
      ...store.serviceItems[0]!,
      status: ServiceItemStatus.Timeout,
    };

    await expect(answer).rejects.toBeInstanceOf(ConflictException);
    expect(store.serviceItems[0]?.status).toBe(ServiceItemStatus.Timeout);
    expect(store.audits.map(({ action }) => action)).not.toContain('dispatch.accept');
  });

  it('reassigns to a different eligible supplier', async () => {
    store.suppliers = [
      makeSupplier({ id: GUIDE_ONE }),
      makeSupplier({ id: GUIDE_TWO, userId: 'user-worker-2' }),
    ];
    await service.startDispatch(RESERVATION_ID, OPERATOR);

    const view = await service.reassign(ITEM_ID, {}, OPERATOR);

    expect(view.serviceItems[0]?.supplierId).toBe(GUIDE_TWO);
    expect(store.offers).toHaveLength(2);
    expect(
      store.audits.find((row) => row.action === 'dispatch.reassign')?.metadata,
    ).toEqual({ preferredSupplierId: null, channel: 'desk' });
  });

  it('records a re-dispatch from Ops Lite as such', async () => {
    store.suppliers = [
      makeSupplier({ id: GUIDE_ONE }),
      makeSupplier({ id: GUIDE_TWO, userId: 'user-worker-2' }),
    ];
    await service.startDispatch(RESERVATION_ID, OPERATOR);

    await service.reassign(ITEM_ID, { supplierId: GUIDE_TWO }, OPERATOR, 'ops_lite');

    expect(
      store.audits.find((row) => row.action === 'dispatch.reassign')?.metadata,
    ).toEqual({ preferredSupplierId: GUIDE_TWO, channel: 'ops_lite' });
  });

  describe('a re-dispatch never takes a service from its worker', () => {
    async function redispatchRefusal(redispatch: Promise<unknown>): Promise<unknown> {
      try {
        await redispatch;
      } catch (error) {
        if (error instanceof ConflictException) {
          return error.getResponse();
        }
        throw error;
      }
      throw new Error('expected the re-dispatch to be refused');
    }

    function expectNothingWritten(offersBefore: number) {
      expect(store.offers).toHaveLength(offersBefore);
      expect(store.offers.every((offer) => offer.status !== 'CANCELLED')).toBe(true);
      expect(store.audits.map(({ action }) => action)).not.toContain('dispatch.reassign');
      expect(scheduler.cancelled.slice(1)).toEqual([]);
    }

    beforeEach(() => {
      store.suppliers = [
        makeSupplier({ id: GUIDE_ONE }),
        makeSupplier({ id: GUIDE_TWO, userId: 'user-worker-2' }),
      ];
    });

    it('refuses a service the worker accepted, leaving it and the booking as they are', async () => {
      await service.startDispatch(RESERVATION_ID, OPERATOR);
      await service.accept(ITEM_ID, {
        id: WORKER_USER_ID,
        email: 'guide@example.test',
        role: 'SERVICE_WORKER',
      });
      expect(store.reservations[0]?.status).toBe(ReservationStatus.AssemblyAndEscalation);

      expect(await redispatchRefusal(service.reassign(ITEM_ID, {}, OPERATOR))).toEqual({
        error: 'RedispatchRefused',
        message: 'A worker holds this service; it cannot be re-dispatched',
        refusal: 'not_open',
      });
      expect(store.serviceItems[0]).toMatchObject({
        status: ServiceItemStatus.Accepted,
        supplierId: GUIDE_ONE,
      });
      expect(store.reservations[0]?.status).toBe(ReservationStatus.AssemblyAndEscalation);
      expectNothingWritten(1);
    });

    it('refuses a service whose job is done', async () => {
      store.serviceItems[0] = {
        ...store.serviceItems[0]!,
        status: ServiceItemStatus.Fulfilled,
        supplierId: GUIDE_ONE,
      };

      expect(
        await redispatchRefusal(service.reassign(ITEM_ID, {}, OPERATOR)),
      ).toMatchObject({ refusal: 'not_open' });
      expect(store.serviceItems[0]?.status).toBe(ServiceItemStatus.Fulfilled);
    });

    it('loses to an acceptance landing between its read and its write', async () => {
      await service.startDispatch(RESERVATION_ID, OPERATOR);

      const redispatch = service.reassign(ITEM_ID, {}, OPERATOR);
      store.serviceItems[0] = {
        ...store.serviceItems[0]!,
        status: ServiceItemStatus.Accepted,
        respondedAt: new Date(),
      };

      expect(await redispatchRefusal(redispatch)).toMatchObject({
        refusal: 'offer_changed',
      });
      expect(store.serviceItems[0]).toMatchObject({
        status: ServiceItemStatus.Accepted,
        supplierId: GUIDE_ONE,
      });
      expect(scheduler.cancelled).toEqual([]);
      expectNothingWritten(1);
    });

    it('refuses a booking that cannot go back to dispatch, before writing anything', async () => {
      await service.startDispatch(RESERVATION_ID, OPERATOR);
      store.reservations[0]!.status = ReservationStatus.Cancelled;

      await expect(service.reassign(ITEM_ID, {}, OPERATOR)).rejects.toBeInstanceOf(
        InvalidReservationTransitionError,
      );
      expect(store.serviceItems[0]).toMatchObject({
        status: ServiceItemStatus.Offered,
        supplierId: GUIDE_ONE,
      });
      expect(scheduler.cancelled).toEqual([]);
      expectNothingWritten(1);
    });
  });

  it('rejects dispatch from a terminal reservation', async () => {
    store.reservations[0]!.status = ReservationStatus.Completed;

    await expect(service.startDispatch(RESERVATION_ID, OPERATOR)).rejects.toBeInstanceOf(
      InvalidReservationTransitionError,
    );
  });

  it('only offers to suppliers covering the item province', async () => {
    store.serviceItems[0]!.province = 'Matanzas';
    store.suppliers = [
      makeSupplier({ id: GUIDE_ONE, provincesActive: ['La Habana'] }),
      makeSupplier({
        id: GUIDE_TWO,
        userId: 'user-worker-2',
        provincesActive: ['Matanzas'],
      }),
    ];

    const view = await service.startDispatch(RESERVATION_ID, OPERATOR);

    expect(view.serviceItems[0]?.supplierId).toBe(GUIDE_TWO);
  });

  it('lists fallback candidates excluding workers already offered', async () => {
    store.suppliers = [
      makeSupplier({ id: GUIDE_ONE }),
      makeSupplier({ id: GUIDE_TWO, userId: 'user-worker-2' }),
    ];
    await service.startDispatch(RESERVATION_ID, OPERATOR);

    const candidates = await service.getCandidates(ITEM_ID);

    expect(candidates.map((candidate) => candidate.supplierId)).toEqual([GUIDE_TWO]);
    expect(candidates[0]?.primaryPhone).toBe('+53 5555 0000');
  });

  describe('calendar and reliability (A-Suppliers)', () => {
    const answered = (supplierId: string, accepted: number, declined: number) => {
      for (let index = 0; index < accepted + declined; index += 1) {
        store.offers.push({
          id: `history-${supplierId}-${index}`,
          serviceItemId: 'older-item',
          supplierId,
          status: index < accepted ? 'ACCEPTED' : 'DECLINED',
          offeredAt: new Date('2026-08-01T10:00:00Z'),
          deadline: new Date('2026-08-01T12:00:00Z'),
          respondedAt: new Date('2026-08-01T10:05:00Z'),
          declineReason: null,
          createdAt: new Date('2026-08-01T10:00:00Z'),
          updatedAt: new Date('2026-08-01T10:05:00Z'),
        } as DispatchOffer);
      }
    };

    beforeEach(() => {
      store.suppliers = [
        makeSupplier({ id: GUIDE_ONE }),
        makeSupplier({ id: GUIDE_TWO, userId: 'user-worker-2' }),
      ];
    });

    it('skips a supplier who blocked a day of the service, and hides them from the desk', async () => {
      const day = store.serviceItems[0]!.serviceDateStart.toISOString().slice(0, 10);
      store.blocked = [{ supplierId: GUIDE_ONE, day }];

      const candidates = await service.getCandidates(ITEM_ID);
      expect(candidates.map((candidate) => candidate.supplierId)).toEqual([GUIDE_TWO]);

      const view = await service.startDispatch(RESERVATION_ID, OPERATOR);
      expect(view.serviceItems[0]?.supplierId).toBe(GUIDE_TWO);
    });

    it('skips a supplier below 85 % over 5 answers, but lists them flagged for the desk', async () => {
      answered(GUIDE_ONE, 3, 2);

      const candidates = await service.getCandidates(ITEM_ID);
      expect(candidates).toEqual([
        expect.objectContaining({
          supplierId: GUIDE_ONE,
          acceptanceRate: 0.6,
          belowReliabilityFloor: true,
        }),
        expect.objectContaining({
          supplierId: GUIDE_TWO,
          acceptanceRate: null,
          belowReliabilityFloor: false,
        }),
      ]);

      const view = await service.startDispatch(RESERVATION_ID, OPERATOR);
      expect(view.serviceItems[0]?.supplierId).toBe(GUIDE_TWO);
    });

    it('still offers a below-floor supplier the desk chose by hand', async () => {
      answered(GUIDE_ONE, 3, 2);
      store.suppliers = [
        makeSupplier({ id: GUIDE_TWO, userId: 'user-worker-2' }),
        makeSupplier({ id: GUIDE_ONE }),
      ];
      await service.startDispatch(RESERVATION_ID, OPERATOR);

      const view = await service.reassign(ITEM_ID, { supplierId: GUIDE_ONE }, OPERATOR);
      expect(view.serviceItems[0]?.supplierId).toBe(GUIDE_ONE);
    });

    it('applies the floor in force (M9): lowered to 50 %, a 60 % guide is offered', async () => {
      answered(GUIDE_ONE, 3, 2);
      service = new DispatchService(
        createFakePrisma(store),
        scheduler,
        publisher,
        fakeOperatingSettings({ reliabilityFloorPercent: 50 }),
        new ServerTelemetry(sink),
      );

      const view = await service.startDispatch(RESERVATION_ID, OPERATOR);
      expect(view.serviceItems[0]?.supplierId).toBe(GUIDE_ONE);
    });

    it('does not judge a supplier with fewer than 5 answers', async () => {
      answered(GUIDE_ONE, 0, 4);

      const view = await service.startDispatch(RESERVATION_ID, OPERATOR);
      expect(view.serviceItems[0]?.supplierId).toBe(GUIDE_ONE);
    });
  });

  it('publishes escalation events on offer and decline', async () => {
    await service.startDispatch(RESERVATION_ID, OPERATOR);
    expect(publisher.events.map((event) => event.type)).toContain('dispatch.offer');

    const worker: AuthUser = {
      id: WORKER_USER_ID,
      email: 'guide@example.test',
      role: 'SERVICE_WORKER',
    };
    await service.decline(ITEM_ID, 'unavailable', worker);

    const decline = publisher.events.find((event) => event.type === 'dispatch.decline');
    expect(decline?.alert).toBe('RED');
  });

  describe('answers taken by phone (docs/phone-answers-plan.md)', () => {
    const worker: AuthUser = {
      id: WORKER_USER_ID,
      email: 'guide@example.test',
      role: 'SERVICE_WORKER',
    };
    /** The open offer as the desk read it before calling the worker. */
    const readOffer = () => ({
      supplierId: store.serviceItems[0]!.supplierId!,
      deadline: store.serviceItems[0]!.dispatchDeadline!.toISOString(),
    });
    const sent = () => sink.recent().map((event) => ({ [event.event]: event.params }));

    it('records the worker’s yes by phone as their answer and moves the booking on', async () => {
      await service.startDispatch(RESERVATION_ID, OPERATOR);

      const view = await service.recordPhoneAnswer(
        ITEM_ID,
        { answer: 'ACCEPTED', ...readOffer() },
        OPERATOR,
      );

      expect(view.serviceItems[0]?.status).toBe(ServiceItemStatus.Accepted);
      expect(store.offers[0]?.status).toBe('ACCEPTED');
      expect(store.reservations[0]?.status).toBe(ReservationStatus.AssemblyAndEscalation);
      expect(scheduler.cancelled).toEqual(scheduler.scheduled);
      expect(store.audits.find((row) => row.action === 'dispatch.accept')).toEqual({
        action: 'dispatch.accept',
        metadata: { via: 'phone', supplierId: GUIDE_ONE, channel: 'desk' },
      });
      expect(sent().slice(2)).toEqual([
        {
          offer_accepted: expect.objectContaining({ via: 'phone' }) as unknown,
        },
        {
          booking_state_changed: expect.objectContaining({
            to: 'ASSEMBLY_AND_ESCALATION',
            actor: 'ops_admin',
            reason: 'all_accepted',
          }) as unknown,
        },
      ]);
      expect(publisher.events.at(-1)).toMatchObject({
        type: 'dispatch.accept',
        alert: 'NONE',
      });
    });

    it('records a no by phone with its reason, from Ops Lite, and flags the booking red', async () => {
      await service.startDispatch(RESERVATION_ID, OPERATOR);

      await service.recordPhoneAnswer(
        ITEM_ID,
        { answer: 'DECLINED', ...readOffer(), reason: 'Car in the garage' },
        OPERATOR,
        'ops_lite',
      );

      expect(store.serviceItems[0]?.status).toBe(ServiceItemStatus.Declined);
      expect(store.serviceItems[0]?.declineReason).toBe('Car in the garage');
      expect(store.offers[0]).toMatchObject({
        status: 'DECLINED',
        declineReason: 'Car in the garage',
      });
      expect(store.reservations[0]?.status).toBe(ReservationStatus.ActionRequired);
      expect(
        store.audits.find((row) => row.action === 'dispatch.decline')?.metadata,
      ).toEqual({
        via: 'phone',
        supplierId: GUIDE_ONE,
        channel: 'ops_lite',
        reason: 'Car in the garage',
      });
      expect(publisher.events.at(-1)).toMatchObject({
        type: 'dispatch.decline',
        alert: 'RED',
      });
    });

    it('refuses an answer for a worker the service was re-dispatched away from', async () => {
      store.suppliers = [
        makeSupplier({ id: GUIDE_ONE }),
        makeSupplier({ id: GUIDE_TWO, userId: 'user-worker-2' }),
      ];
      await service.startDispatch(RESERVATION_ID, OPERATOR);
      const heard = readOffer();
      await service.reassign(ITEM_ID, {}, OPERATOR);
      const before = store.audits.length;

      await expect(
        service.recordPhoneAnswer(ITEM_ID, { answer: 'ACCEPTED', ...heard }, OPERATOR),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(store.serviceItems[0]).toMatchObject({
        status: ServiceItemStatus.Offered,
        supplierId: GUIDE_TWO,
      });
      expect(store.audits).toHaveLength(before);
    });

    it('refuses an answer to an earlier offer of the same service', async () => {
      await service.startDispatch(RESERVATION_ID, OPERATOR);
      const stale = {
        ...readOffer(),
        deadline: new Date(
          store.serviceItems[0]!.dispatchDeadline!.getTime() - 60_000,
        ).toISOString(),
      };

      await expect(
        service.recordPhoneAnswer(ITEM_ID, { answer: 'ACCEPTED', ...stale }, OPERATOR),
      ).rejects.toThrow('The offer has changed since it was read');
      expect(store.serviceItems[0]?.status).toBe(ServiceItemStatus.Offered);
    });

    it('refuses a no once the offer timed out: it has already ended', async () => {
      await service.startDispatch(RESERVATION_ID, OPERATOR);
      const heard = readOffer();
      await service.handleTimeout(ITEM_ID, scheduler.scheduled[0]!.deadline);

      await expect(
        service.recordPhoneAnswer(
          ITEM_ID,
          { answer: 'DECLINED', ...heard, reason: 'Busy' },
          OPERATOR,
        ),
      ).rejects.toThrow('Service item is not open for a response');
      expect(store.serviceItems[0]?.status).toBe(ServiceItemStatus.Timeout);
      expect(store.audits.map(({ action }) => action)).not.toContain('dispatch.decline');
    });

    it('loses to the timer when it fires between the desk’s read and its write', async () => {
      await service.startDispatch(RESERVATION_ID, OPERATOR);

      const answer = service.recordPhoneAnswer(
        ITEM_ID,
        { answer: 'ACCEPTED', ...readOffer() },
        OPERATOR,
      );
      store.serviceItems[0] = {
        ...store.serviceItems[0]!,
        status: ServiceItemStatus.Timeout,
      };

      await expect(answer).rejects.toBeInstanceOf(ConflictException);
      expect(store.audits.map(({ action }) => action)).not.toContain('dispatch.accept');
    });

    it('answers the worker’s own resent yes as done, writing nothing more (P5a)', async () => {
      await service.startDispatch(RESERVATION_ID, OPERATOR);
      await service.recordPhoneAnswer(
        ITEM_ID,
        { answer: 'ACCEPTED', ...readOffer() },
        OPERATOR,
      );
      const audits = store.audits.length;
      const events = sink.recent().length;

      const view = await service.accept(ITEM_ID, worker);

      expect(view.serviceItems[0]?.status).toBe(ServiceItemStatus.Accepted);
      expect(store.audits).toHaveLength(audits);
      expect(sink.recent()).toHaveLength(events);
    });

    it('answers the worker’s own resent no as done after a phone no', async () => {
      await service.startDispatch(RESERVATION_ID, OPERATOR);
      await service.recordPhoneAnswer(
        ITEM_ID,
        { answer: 'DECLINED', ...readOffer(), reason: 'Ill' },
        OPERATOR,
      );
      const audits = store.audits.length;

      await service.decline(ITEM_ID, 'Ill', worker);

      expect(store.audits).toHaveLength(audits);
    });

    it('refuses the worker’s decline after the desk recorded their yes', async () => {
      await service.startDispatch(RESERVATION_ID, OPERATOR);
      await service.recordPhoneAnswer(
        ITEM_ID,
        { answer: 'ACCEPTED', ...readOffer() },
        OPERATOR,
      );

      await expect(service.decline(ITEM_ID, 'changed my mind', worker)).rejects.toThrow(
        'Service item is not open for a response',
      );
      expect(store.serviceItems[0]?.status).toBe(ServiceItemStatus.Accepted);
    });
  });

  describe('a late yes taken by phone (docs/late-phone-yes-plan.md)', () => {
    const DAY_MS = 24 * 60 * 60 * 1000;
    const worker: AuthUser = {
      id: WORKER_USER_ID,
      email: 'guide@example.test',
      role: 'SERVICE_WORKER',
    };
    const sent = () => sink.recent().map((event) => ({ [event.event]: event.params }));
    /** The 409's refusal code, as the desk reads it. */
    async function refusalOf(answer: Promise<unknown>): Promise<unknown> {
      try {
        await answer;
      } catch (error) {
        if (error instanceof ConflictException) {
          return (error.getResponse() as { refusal?: unknown }).refusal;
        }
        throw error;
      }
      throw new Error('expected the late yes to be refused');
    }

    let heard: { supplierId: string; deadline: string };

    beforeEach(async () => {
      const start = new Date(Date.now() + 10 * DAY_MS);
      store.serviceItems[0] = makeServiceItem({
        serviceDateStart: start,
        serviceDateEnd: new Date(start.getTime() + 4 * 60 * 60 * 1000),
      });
      await service.startDispatch(RESERVATION_ID, OPERATOR);
      heard = {
        supplierId: store.serviceItems[0]!.supplierId!,
        deadline: store.serviceItems[0]!.dispatchDeadline!.toISOString(),
      };
      await service.handleTimeout(ITEM_ID, scheduler.scheduled[0]!.deadline);
    });

    const lateYes = (channel?: 'desk' | 'ops_lite') =>
      service.recordPhoneAnswer(
        ITEM_ID,
        { answer: 'ACCEPTED', ...heard },
        OPERATOR,
        channel,
      );

    it('records the yes, keeps the ledger’s timeout, and moves the booking on', async () => {
      expect(store.reservations[0]?.status).toBe(ReservationStatus.ActionRequired);
      const before = sink.recent().length;

      const view = await lateYes('ops_lite');

      expect(view.serviceItems[0]).toMatchObject({
        status: ServiceItemStatus.Accepted,
        supplierId: GUIDE_ONE,
      });
      expect(store.offers.map((offer) => offer.status)).toEqual(['TIMEOUT']);
      expect(store.reservations[0]?.status).toBe(ReservationStatus.AssemblyAndEscalation);
      expect(store.audits.find((row) => row.action === 'dispatch.accept')).toEqual({
        action: 'dispatch.accept',
        metadata: {
          via: 'phone',
          supplierId: GUIDE_ONE,
          channel: 'ops_lite',
          late: true,
        },
      });
      expect(sent().slice(before)).toEqual([
        { offer_accepted: expect.objectContaining({ via: 'phone' }) as unknown },
        {
          booking_state_changed: expect.objectContaining({
            from: 'ACTION_REQUIRED',
            to: 'DISPATCH_IN_PROGRESS',
            reason: 'redispatch',
          }) as unknown,
        },
        {
          booking_state_changed: expect.objectContaining({
            to: 'ASSEMBLY_AND_ESCALATION',
            reason: 'all_accepted',
          }) as unknown,
        },
      ]);
      expect(publisher.events.at(-1)).toMatchObject({
        type: 'dispatch.accept',
        alert: 'NONE',
        serviceItemId: ITEM_ID,
      });
    });

    it('keeps the booking flagged while another of its services waits on the desk', async () => {
      store.serviceItems.push(
        makeServiceItem({
          id: 'item-2',
          status: ServiceItemStatus.Declined,
          supplierId: GUIDE_TWO,
        }),
      );

      await lateYes();

      expect(store.serviceItems[0]?.status).toBe(ServiceItemStatus.Accepted);
      expect(store.reservations[0]?.status).toBe(ReservationStatus.ActionRequired);
    });

    it('refuses once the service has started, writing nothing', async () => {
      store.serviceItems[0]!.serviceDateStart = new Date(Date.now() - 60_000);
      const audits = store.audits.length;

      expect(await refusalOf(lateYes())).toBe('service_started');
      expect(store.serviceItems[0]?.status).toBe(ServiceItemStatus.Timeout);
      expect(store.audits).toHaveLength(audits);
    });

    it('refuses a worker whose credentials lapsed since the offer', async () => {
      store.suppliers[0]!.credentialExpiresAt = new Date(Date.now() - DAY_MS);

      expect(await refusalOf(lateYes())).toBe('not_eligible');
      expect(store.serviceItems[0]?.status).toBe(ServiceItemStatus.Timeout);
    });

    it('refuses a worker who has blocked a day of the service since', async () => {
      store.blocked = [
        {
          supplierId: GUIDE_ONE,
          day: store.serviceItems[0]!.serviceDateStart.toISOString().slice(0, 10),
        },
      ];

      expect(await refusalOf(lateYes())).toBe('not_free');
      expect(store.serviceItems[0]?.status).toBe(ServiceItemStatus.Timeout);
    });

    it('takes a worker below the reliability floor, as the desk’s own pick would', async () => {
      store.offers.push(
        ...Array.from({ length: 6 }, (_, index) => ({
          id: `old-${index}`,
          serviceItemId: `old-item-${index}`,
          supplierId: GUIDE_ONE,
          status: 'TIMEOUT' as const,
          offeredAt: new Date('2026-10-01T10:00:00Z'),
          deadline: new Date('2026-10-01T12:00:00Z'),
          respondedAt: null,
          declineReason: null,
          createdAt: new Date('2026-10-01T10:00:00Z'),
          updatedAt: new Date('2026-10-01T10:00:00Z'),
        })),
      );

      await lateYes();

      expect(store.serviceItems[0]?.status).toBe(ServiceItemStatus.Accepted);
    });

    it('refuses a yes for an offer the desk re-dispatched since it read it', async () => {
      store.suppliers.push(makeSupplier({ id: GUIDE_TWO, userId: 'user-worker-2' }));
      await service.reassign(ITEM_ID, {}, OPERATOR);

      await expect(lateYes()).rejects.toThrow('The offer has changed since it was read');
      expect(store.serviceItems[0]).toMatchObject({
        status: ServiceItemStatus.Offered,
        supplierId: GUIDE_TWO,
      });
    });

    it('loses to a re-dispatch landing between the desk’s read and its write', async () => {
      const answer = lateYes();
      store.serviceItems[0] = {
        ...store.serviceItems[0]!,
        status: ServiceItemStatus.Unassigned,
        supplierId: null,
        dispatchDeadline: null,
      };

      expect(await refusalOf(answer)).toBe('offer_changed');
      expect(store.audits.map(({ action }) => action)).not.toContain('dispatch.accept');
    });

    it('answers the worker’s own resent yes as done afterwards (P5a)', async () => {
      await lateYes();
      const audits = store.audits.length;

      const view = await service.accept(ITEM_ID, worker);

      expect(view.serviceItems[0]?.status).toBe(ServiceItemStatus.Accepted);
      expect(store.audits).toHaveLength(audits);
    });

    it('still refuses the worker’s own accept from the app after the timer', async () => {
      await expect(service.accept(ITEM_ID, worker)).rejects.toThrow(
        'Service item is not open for a response',
      );
    });
  });

  describe('T-Events (server)', () => {
    const worker: AuthUser = {
      id: WORKER_USER_ID,
      email: 'guide@example.test',
      role: 'SERVICE_WORKER',
    };
    const sent = () => sink.recent().map((event) => ({ [event.event]: event.params }));

    it('reports the move into dispatch and the offer with its timer', async () => {
      await service.startDispatch(RESERVATION_ID, OPERATOR);

      const { offeredAt, dispatchDeadline } = store.serviceItems[0]!;
      const timerH = (dispatchDeadline!.getTime() - offeredAt!.getTime()) / 3_600_000;
      expect(sent()).toEqual([
        {
          booking_state_changed: {
            booking_code: 'ABC12345',
            from: 'ITINERARY_SUBMITTED',
            to: 'DISPATCH_IN_PROGRESS',
            actor: 'ops_admin',
            reason: 'dispatch_started',
          },
        },
        {
          offer_sent: {
            service_item_id: ITEM_ID,
            service_type: 'GUIDE',
            timer_h: Math.round(timerH * 100) / 100,
          },
        },
      ]);
      for (const event of sink.recent()) {
        expect(event).toMatchObject({
          essential: true,
          userId: null,
          context: { app: 'server', consent: 'essential' },
        });
      }
    });

    it("reports a worker's acceptance, then the booking the engine moved", async () => {
      await service.startDispatch(RESERVATION_ID, OPERATOR);
      store.serviceItems[0]!.offeredAt = new Date(Date.now() - 12 * 60_000 - 5_000);

      await service.accept(ITEM_ID, worker);

      expect(sent().slice(2)).toEqual([
        {
          offer_accepted: {
            service_item_id: ITEM_ID,
            service_type: 'GUIDE',
            minutes_to_answer: 12,
            via: 'app',
          },
        },
        {
          booking_state_changed: expect.objectContaining({
            from: 'DISPATCH_IN_PROGRESS',
            to: 'ASSEMBLY_AND_ESCALATION',
            actor: 'worker',
            reason: 'all_accepted',
          }) as unknown,
        },
      ]);
    });

    it('reports a decline by its code, never the reason the worker typed', async () => {
      await service.startDispatch(RESERVATION_ID, OPERATOR);

      await service.decline(ITEM_ID, 'my car broke down near Viñales', worker);

      expect(sent().slice(2)).toEqual([
        {
          offer_declined: expect.objectContaining({
            service_item_id: ITEM_ID,
          }) as unknown,
        },
        {
          booking_state_changed: expect.objectContaining({
            to: 'ACTION_REQUIRED',
            actor: 'worker',
            reason: 'offer_declined',
          }) as unknown,
        },
      ]);
      expect(JSON.stringify(sink.recent())).not.toContain('Viñales');
      expect(JSON.stringify(sink.recent())).not.toContain(WORKER_USER_ID);
      expect(JSON.stringify(sink.recent())).not.toContain(GUIDE_ONE);
    });

    it('reports a timeout as the system, with the timer the supplier had', async () => {
      await service.startDispatch(RESERVATION_ID, OPERATOR);
      const item = store.serviceItems[0]!;
      item.offeredAt = new Date('2026-10-25T10:00:00Z');
      item.dispatchDeadline = new Date('2026-10-25T12:30:00Z');

      await service.handleTimeout(ITEM_ID, item.dispatchDeadline);

      expect(sent().slice(2)).toEqual([
        {
          offer_timeout: {
            service_item_id: ITEM_ID,
            service_type: 'GUIDE',
            timer_h: 2.5,
          },
        },
        {
          booking_state_changed: expect.objectContaining({
            to: 'ACTION_REQUIRED',
            actor: 'system',
            reason: 'offer_timeout',
          }) as unknown,
        },
      ]);
    });

    it('reports a booking with no eligible supplier, and a re-dispatch', async () => {
      store.suppliers = [
        makeSupplier({ id: GUIDE_ONE }),
        makeSupplier({ id: GUIDE_TWO }),
      ];
      await service.startDispatch(RESERVATION_ID, OPERATOR);
      await service.decline(ITEM_ID, 'unavailable', worker);

      await service.reassign(ITEM_ID, {}, OPERATOR);

      expect(sent().slice(4)).toEqual([
        {
          booking_state_changed: expect.objectContaining({
            from: 'ACTION_REQUIRED',
            to: 'DISPATCH_IN_PROGRESS',
            actor: 'ops_admin',
            reason: 'redispatch',
          }) as unknown,
        },
        { offer_sent: expect.objectContaining({ service_item_id: ITEM_ID }) as unknown },
      ]);

      store.suppliers = [];
      store.reservations[0]!.status = ReservationStatus.ItinerarySubmitted;
      store.serviceItems = [makeServiceItem()];
      await service.startDispatch(RESERVATION_ID, OPERATOR);
      expect(sent().at(-1)).toEqual({
        booking_state_changed: expect.objectContaining({
          from: 'DISPATCH_IN_PROGRESS',
          to: 'ACTION_REQUIRED',
          reason: 'no_supplier',
        }) as unknown,
      });
    });
  });
});
