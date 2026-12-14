import { PrismaClient } from '@ota/db';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import type { AuthUser } from '../src/common/auth/auth-user';
import { NoopDispatchScheduler } from '../src/dispatch/dispatch.scheduler';
import { DispatchService } from '../src/dispatch/dispatch.service';
import type { EscalationPublisher } from '../src/escalation/escalation.publisher';
import type { PrismaService } from '../src/prisma/prisma.service';
import { ServerTelemetry } from '../src/telemetry/server-telemetry';
import { MockTelemetrySink } from '../src/telemetry/telemetry-sink';
import { fakeOperatingSettings } from './fixtures/operating-settings';

// Prisma Client auto-loads packages/db/.env, so DATABASE_URL is present; require
// an explicit opt-in so the default unit suite stays database-free.
const runIntegration = process.env.RUN_DB_INTEGRATION === '1';

const ROUNDS = 10;

/**
 * Live proof of dispatch against Postgres when two API copies act at once
 * (timeouts, answers, the booking's advance): two services, each with its own
 * connection pool, stand for the two copies. Each race runs several rounds,
 * since one round can miss it. Run with
 * `RUN_DB_INTEGRATION=1 pnpm --filter @ota/api exec vitest run
 * test/dispatch-copies.integration.test.ts` against a migrated dev database.
 */
describe.skipIf(!runIntegration)(
  'dispatch timeouts with two API copies (live Postgres)',
  () => {
    const suffix = String(Date.now()).slice(-6);
    const deadline = new Date(Date.now() - 1_000);
    const published: string[] = [];
    let clients: [PrismaClient, PrismaClient];
    let prisma: PrismaClient;
    let one: DispatchService;
    let two: DispatchService;
    let worker: AuthUser;
    let operator: AuthUser;
    let supplierId = '';
    let travelerId = '';
    let bookings = 0;

    beforeAll(async () => {
      clients = [new PrismaClient(), new PrismaClient()];
      prisma = clients[0];
      await Promise.all(clients.map((client) => client.$connect()));
      const publisher: EscalationPublisher = {
        publish: (event) => published.push(`${event.type}:${event.serviceItemId}`),
      };
      [one, two] = clients.map(
        (client) =>
          new DispatchService(
            client as unknown as PrismaService,
            new NoopDispatchScheduler(),
            publisher,
            fakeOperatingSettings(),
            new ServerTelemetry(new MockTelemetrySink()),
          ),
      ) as [DispatchService, DispatchService];

      const workerUser = await prisma.user.create({
        data: { email: `copies-worker-${suffix}@example.test`, role: 'SERVICE_WORKER' },
      });
      worker = { id: workerUser.id, email: workerUser.email, role: 'SERVICE_WORKER' };
      const opsUser = await prisma.user.create({
        data: { email: `copies-ops-${suffix}@example.test`, role: 'OPERATIONS_ADMIN' },
      });
      operator = { id: opsUser.id, email: opsUser.email, role: 'OPERATIONS_ADMIN' };
      const traveler = await prisma.user.create({
        data: { email: `copies-traveler-${suffix}@example.test`, role: 'TRAVELER' },
      });
      travelerId = traveler.id;
      const supplier = await prisma.supplierProfile.create({
        data: {
          userId: workerUser.id,
          category: 'TOUR_GUIDE',
          primaryPhone: '+53 5 241 0078',
          provincesActive: ['La Habana'],
          rtnLicenseNumber: `RTN-COPIES-${suffix}`,
          verificationStatus: 'VERIFIED',
        },
      });
      supplierId = supplier.id;
    });

    afterEach(async () => {
      const rows = await prisma.reservation.findMany({
        where: { userId: travelerId },
        include: { serviceItems: { select: { id: true } } },
      });
      const ids = rows.flatMap((row) => [
        row.id,
        ...row.serviceItems.map(({ id }) => id),
      ]);
      await prisma.auditLog.deleteMany({ where: { entityId: { in: ids } } });
      await prisma.reservation.deleteMany({ where: { userId: travelerId } });
      published.length = 0;
    });

    afterAll(async () => {
      if (supplierId) await prisma.supplierProfile.delete({ where: { id: supplierId } });
      await prisma.user.deleteMany({
        where: { email: { startsWith: 'copies-', endsWith: `${suffix}@example.test` } },
      });
      await Promise.all(clients.map((client) => client.$disconnect()));
    });

    /** A booking in dispatch whose items are all offered, with the same deadline. */
    async function offeredBooking(items: number) {
      bookings += 1;
      const reservation = await prisma.reservation.create({
        data: {
          userId: travelerId,
          bookingCode: `C${String(bookings).padStart(2, '0')}${suffix.slice(-5)}`,
          startDate: new Date(),
          endDate: new Date(),
          status: 'DISPATCH_IN_PROGRESS',
          serviceItems: {
            create: Array.from({ length: items }, () => ({
              serviceType: 'GUIDE' as const,
              province: 'La Habana',
              serviceDateStart: new Date(),
              serviceDateEnd: new Date(),
              status: 'OFFERED' as const,
              supplierId,
              offeredAt: new Date(deadline.getTime() - 60_000),
              dispatchDeadline: deadline,
              dispatchOffers: {
                create: { supplierId, status: 'OFFERED' as const, deadline },
              },
            })),
          },
        },
        include: { serviceItems: true },
      });
      return {
        id: reservation.id,
        itemIds: reservation.serviceItems.map(({ id }) => id),
      };
    }

    const audits = (action: string, entityId: string) =>
      prisma.auditLog.count({ where: { action, entityId } });

    it('flags a booking once when two of its offers time out together', async () => {
      for (let round = 0; round < ROUNDS; round += 1) {
        const booking = await offeredBooking(2);
        await Promise.all([
          one.handleTimeout(booking.itemIds[0]!, deadline),
          two.handleTimeout(booking.itemIds[1]!, deadline),
        ]);

        expect(await audits('reservation.action_required', booking.id)).toBe(1);
        for (const itemId of booking.itemIds) {
          expect(await audits('dispatch.timeout', itemId)).toBe(1);
        }
      }
    }, 60_000);

    it('times an offer out once when both copies handle the same timer', async () => {
      for (let round = 0; round < ROUNDS; round += 1) {
        const booking = await offeredBooking(1);
        const itemId = booking.itemIds[0]!;
        await Promise.all([
          one.handleTimeout(itemId, deadline),
          two.handleTimeout(itemId, deadline),
        ]);

        expect(await audits('dispatch.timeout', itemId)).toBe(1);
        expect(
          published.filter((event) => event === `dispatch.timeout:${itemId}`),
        ).toEqual([`dispatch.timeout:${itemId}`]);
      }
    }, 60_000);

    it('keeps one answer when the supplier replies as the timer fires', async () => {
      for (let round = 0; round < ROUNDS * 2; round += 1) {
        const booking = await offeredBooking(1);
        const itemId = booking.itemIds[0]!;
        const reply =
          round % 2 === 0
            ? one.accept(itemId, worker)
            : one.decline(itemId, 'unavailable', worker);
        const [answered] = await Promise.allSettled([
          reply,
          two.handleTimeout(itemId, deadline),
        ]);

        const item = await prisma.serviceItem.findUniqueOrThrow({
          where: { id: itemId },
          include: { dispatchOffers: true },
        });
        const expected =
          answered.status === 'rejected'
            ? 'TIMEOUT'
            : round % 2 === 0
              ? 'ACCEPTED'
              : 'DECLINED';
        expect([item.status, item.dispatchOffers[0]!.status]).toEqual([
          expected,
          expected,
        ]);
      }
    }, 60_000);

    it('keeps one answer when the desk records a phone answer as the worker answers or the timer fires', async () => {
      const answerAudits = (itemId: string) =>
        prisma.auditLog.findMany({
          where: {
            entityId: itemId,
            action: { in: ['dispatch.accept', 'dispatch.decline', 'dispatch.timeout'] },
          },
          select: { action: true, actorUserId: true },
        });
      for (let round = 0; round < ROUNDS * 3; round += 1) {
        const booking = await offeredBooking(1);
        const itemId = booking.itemIds[0]!;
        const read = { supplierId, deadline: deadline.toISOString() };
        const kind = round % 3;
        const desk =
          kind === 1
            ? one.recordPhoneAnswer(
                itemId,
                { answer: 'DECLINED', ...read, reason: 'Ill' },
                operator,
              )
            : one.recordPhoneAnswer(itemId, { answer: 'ACCEPTED', ...read }, operator);
        const other =
          kind === 0
            ? two.decline(itemId, 'unavailable', worker)
            : kind === 1
              ? two.accept(itemId, worker)
              : // The timer's path is shorter: let it start a little late
                // every other round, so the desk wins some races too. A yes
                // that loses takes the late path, refused here: the service
                // starts now (docs/late-phone-yes-plan.md L2a).
                new Promise<void>((resolve) =>
                  setTimeout(resolve, round % 2 ? 0 : 8),
                ).then(() => two.handleTimeout(itemId, deadline));
        const [byPhone] = await Promise.allSettled([desk, other]);

        const item = await prisma.serviceItem.findUniqueOrThrow({
          where: { id: itemId },
          include: { dispatchOffers: true },
        });
        const written = await answerAudits(itemId);
        expect(written).toHaveLength(1);
        expect(item.dispatchOffers[0]!.status).toBe(item.status);
        const deskWon = byPhone.status === 'fulfilled';
        expect(written[0]!.actorUserId === operator.id).toBe(deskWon);
        if (deskWon) {
          expect(item.status).toBe(kind === 1 ? 'DECLINED' : 'ACCEPTED');
        }
      }
    }, 90_000);

    it('records one late yes when two operators record it at once', async () => {
      const startsLater = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
      for (let round = 0; round < ROUNDS; round += 1) {
        const booking = await offeredBooking(1);
        const itemId = booking.itemIds[0]!;
        await prisma.serviceItem.update({
          where: { id: itemId },
          data: {
            status: 'TIMEOUT',
            serviceDateStart: startsLater,
            serviceDateEnd: startsLater,
          },
        });
        await prisma.dispatchOffer.updateMany({
          where: { serviceItemId: itemId },
          data: { status: 'TIMEOUT' },
        });
        await prisma.reservation.update({
          where: { id: booking.id },
          data: { status: 'ACTION_REQUIRED' },
        });
        const read = { supplierId, deadline: deadline.toISOString() };

        const results = await Promise.allSettled([
          one.recordPhoneAnswer(itemId, { answer: 'ACCEPTED', ...read }, operator),
          two.recordPhoneAnswer(itemId, { answer: 'ACCEPTED', ...read }, operator),
        ]);

        expect(results.map(({ status }) => status).sort()).toEqual([
          'fulfilled',
          'rejected',
        ]);
        const item = await prisma.serviceItem.findUniqueOrThrow({
          where: { id: itemId },
          include: { dispatchOffers: true },
        });
        expect(item.status).toBe('ACCEPTED');
        expect(item.dispatchOffers.map(({ status }) => status)).toEqual(['TIMEOUT']);
        expect(await audits('dispatch.accept', itemId)).toBe(1);
        expect(await audits('reservation.fully_accepted', booking.id)).toBe(1);
        await expect(
          prisma.reservation.findUniqueOrThrow({ where: { id: booking.id } }),
        ).resolves.toMatchObject({ status: 'ASSEMBLY_AND_ESCALATION' });
      }
    }, 60_000);

    it('lets either a late yes or a re-dispatch of the same service win, never both', async () => {
      const startsLater = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
      const wins = { lateYes: 0, redispatch: 0 };
      for (let round = 0; round < ROUNDS * 2; round += 1) {
        const booking = await offeredBooking(1);
        const itemId = booking.itemIds[0]!;
        await prisma.serviceItem.update({
          where: { id: itemId },
          data: {
            status: 'TIMEOUT',
            serviceDateStart: startsLater,
            serviceDateEnd: startsLater,
          },
        });
        const [ledger] = await prisma.dispatchOffer.findMany({
          where: { serviceItemId: itemId },
        });
        await prisma.dispatchOffer.update({
          where: { id: ledger!.id },
          data: { status: 'TIMEOUT' },
        });
        await prisma.reservation.update({
          where: { id: booking.id },
          data: { status: 'ACTION_REQUIRED' },
        });
        const read = { supplierId, deadline: deadline.toISOString() };
        // The late yes reads the worker's eligibility and calendar before it
        // writes, so it loses a fair start: hold the re-dispatch back by a
        // varying few milliseconds, so both sides win some races.
        const lateYes = one.recordPhoneAnswer(
          itemId,
          { answer: 'ACCEPTED', ...read },
          operator,
        );
        const redispatch = new Promise<void>((resolve) =>
          setTimeout(resolve, (round % 5) * 8),
        ).then(() => two.reassign(itemId, {}, operator));

        const [yes, moved] = await Promise.allSettled([lateYes, redispatch]);

        expect([yes.status, moved.status].sort()).toEqual(['fulfilled', 'rejected']);
        const item = await prisma.serviceItem.findUniqueOrThrow({
          where: { id: itemId },
        });
        await expect(
          prisma.dispatchOffer.findUniqueOrThrow({ where: { id: ledger!.id } }),
        ).resolves.toMatchObject({ status: 'TIMEOUT' });
        const accepted = await audits('dispatch.accept', itemId);
        const reassigned = await audits('dispatch.reassign', itemId);
        if (yes.status === 'fulfilled') {
          wins.lateYes += 1;
          expect(item).toMatchObject({ status: 'ACCEPTED', supplierId });
          expect([accepted, reassigned]).toEqual([1, 0]);
        } else {
          wins.redispatch += 1;
          expect(item.status).not.toBe('ACCEPTED');
          expect(item.supplierId).not.toBe(supplierId);
          expect([accepted, reassigned]).toEqual([0, 1]);
        }
      }
      expect(wins.lateYes + wins.redispatch).toBe(ROUNDS * 2);
    }, 90_000);

    it('advances a booking once when its last two items are accepted together', async () => {
      for (let round = 0; round < ROUNDS * 2; round += 1) {
        const booking = await offeredBooking(2);
        await Promise.all([
          one.accept(booking.itemIds[0]!, worker),
          two.accept(booking.itemIds[1]!, worker),
        ]);

        const reservation = await prisma.reservation.findUniqueOrThrow({
          where: { id: booking.id },
        });
        expect(reservation.status).toBe('ASSEMBLY_AND_ESCALATION');
        expect(await audits('reservation.fully_accepted', booking.id)).toBe(1);
      }
    }, 60_000);

    it('leaves a newer offer alone when an old timer runs late', async () => {
      const booking = await offeredBooking(1);
      const itemId = booking.itemIds[0]!;
      const newDeadline = new Date(Date.now() + 60 * 60_000);
      await prisma.serviceItem.update({
        where: { id: itemId },
        data: { offeredAt: new Date(), dispatchDeadline: newDeadline },
      });

      await one.handleTimeout(itemId, deadline);

      const item = await prisma.serviceItem.findUniqueOrThrow({ where: { id: itemId } });
      expect(item.status).toBe('OFFERED');
      expect(await audits('dispatch.timeout', itemId)).toBe(0);
    });
  },
);
