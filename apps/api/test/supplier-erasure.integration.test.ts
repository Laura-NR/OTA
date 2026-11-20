import { randomUUID } from 'node:crypto';

import { Prisma, PrismaClient } from '@ota/db';
import { createObjectStorage } from '@ota/storage';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { AuthUser } from '../src/common/auth/auth-user';
import type { PrismaService } from '../src/prisma/prisma.service';
import { SupplierRetentionService } from '../src/retention/supplier-retention.service';
import { SupplierOffboardingService } from '../src/suppliers/supplier-offboarding.service';

// Prisma Client auto-loads packages/db/.env; require an explicit opt-in.
const runIntegration = process.env.RUN_DB_INTEGRATION === '1';
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Live proof of PII Tier 3 off-boarding and erasure (`docs/schema-pii-tier3.md`
 * T3a–T5a) against Postgres: the desk off-boards a driver, nothing happens for
 * 30 days, then the scan's erasure step removes their personal data and keeps
 * the job, the offer and the payout. Run with `RUN_DB_INTEGRATION=1 pnpm
 * --filter @ota/api exec vitest run test/supplier-erasure.integration.test.ts`.
 */
describe.skipIf(!runIntegration)(
  'supplier off-boarding and erasure (live Postgres)',
  () => {
    const tag = randomUUID().slice(0, 8);
    const email = `erasure-${tag}@example.test`;
    const rtn = `RTN-ERASE-${tag}`;
    const storageKey = `credentials/erasure-${tag}/licence.jpg`;
    const storage = createObjectStorage({ bucket: 'erasure-test', region: 'us-east-1' });
    let prisma: PrismaClient;
    let offboarding: SupplierOffboardingService;
    let retention: SupplierRetentionService;
    let staff: AuthUser;
    let workerId = '';
    let travelerId = '';
    let supplierId = '';
    let reservationId = '';
    let serviceItemId = '';
    let incidentId = '';
    let payoutId = '';
    let applicationId = '';

    beforeAll(async () => {
      prisma = new PrismaClient();
      offboarding = new SupplierOffboardingService(prisma as unknown as PrismaService);
      retention = new SupplierRetentionService(
        prisma as unknown as PrismaService,
        storage,
      );

      const desk = await prisma.user.create({
        data: { email: `erasure-desk-${tag}@example.test`, role: 'OPERATIONS_ADMIN' },
      });
      staff = { id: desk.id, email: desk.email, role: 'OPERATIONS_ADMIN' } as AuthUser;
      const worker = await prisma.user.create({
        data: {
          email,
          role: 'SERVICE_WORKER',
          fullName: 'Erasure Test Driver',
          phone: '+53 5555 7777',
        },
      });
      workerId = worker.id;
      const supplier = await prisma.supplierProfile.create({
        data: {
          userId: workerId,
          category: 'PRIVATE_DRIVER',
          primaryPhone: '+5355557777',
          provincesActive: ['La Habana'],
          rtnLicenseNumber: rtn,
          verificationStatus: 'VERIFIED',
          payoutMethod: 'CASH_OFFICE',
          credentialExpiresAt: new Date(Date.now() + 200 * DAY_MS),
          vehicleDetails: { model: 'Lada', plate: 'P123456', seats: 4 },
        },
      });
      supplierId = supplier.id;

      await storage.put(storageKey, new Uint8Array([1, 2, 3]), 'image/jpeg');
      await prisma.supplierCredential.create({
        data: {
          supplierId,
          kind: 'TRANSPORT_LICENCE',
          status: 'VERIFIED',
          storageKey,
          number: 'LIC-998877',
          issuer: 'MITRANS',
          uploadedVia: 'WORKER_APP',
        },
      });
      await prisma.availability.create({
        data: {
          supplierId,
          date: new Date('2027-03-01T00:00:00Z'),
          isAvailable: false,
          blockReason: 'FAMILY',
        },
      });
      await prisma.workerMessage.create({
        data: { supplierId, sender: 'WORKER', body: 'My daughter is in hospital' },
      });

      const traveler = await prisma.user.create({
        data: { email: `erasure-traveler-${tag}@example.test`, role: 'TRAVELER' },
      });
      travelerId = traveler.id;
      const reservation = await prisma.reservation.create({
        data: {
          userId: travelerId,
          bookingCode: `ER${tag}`.slice(0, 10).toUpperCase(),
          startDate: new Date(Date.now() - 20 * DAY_MS),
          endDate: new Date(Date.now() - 18 * DAY_MS),
          status: 'COMPLETED',
          serviceItems: {
            create: [
              {
                serviceType: 'TRANSPORTATION',
                serviceDateStart: new Date(Date.now() - 20 * DAY_MS),
                serviceDateEnd: new Date(Date.now() - 20 * DAY_MS),
                status: 'ACCEPTED',
                supplierId,
                payoutRate: new Prisma.Decimal('45.00'),
                payoutStatus: 'SETTLED',
                declineReason: 'Earlier: car at the mechanic',
              },
            ],
          },
        },
        include: { serviceItems: true },
      });
      reservationId = reservation.id;
      serviceItemId = reservation.serviceItems[0]!.id;
      const payout = await prisma.supplierPayout.create({
        data: {
          supplierId,
          method: 'CASH_OFFICE',
          amount: new Prisma.Decimal('45.00'),
          paidAt: new Date(Date.now() - 10 * DAY_MS),
        },
      });
      payoutId = payout.id;
      await prisma.serviceItem.update({
        where: { id: serviceItemId },
        data: { payoutId },
      });
      await prisma.dispatchOffer.create({
        data: {
          serviceItemId,
          supplierId,
          status: 'DECLINED',
          deadline: new Date(Date.now() - 21 * DAY_MS),
          declineReason: 'Visiting my mother',
        },
      });
      incidentId = (
        await prisma.incident.create({
          data: {
            reservationId,
            serviceItemId,
            supplierId,
            source: 'WORKER_APP',
            category: 'VEHICLE',
            description: 'Flat tyre',
            severity: 'LOW',
            latitude: new Prisma.Decimal('23.1136'),
            longitude: new Prisma.Decimal('-82.3666'),
            locationAccuracyM: 12,
          },
        })
      ).id;
      applicationId = (
        await prisma.supplierApplication.create({
          data: {
            fullName: 'Erasure Test Driver',
            email,
            phone: '+53 5555 7777',
            category: 'PRIVATE_DRIVER',
            provincesActive: ['La Habana'],
            rtnLicenseNumber: rtn,
            status: 'APPROVED',
            reviewedAt: new Date(Date.now() - 20 * DAY_MS),
          },
        })
      ).id;
      await prisma.auditLog.createMany({
        data: [
          {
            actorUserId: workerId,
            action: 'supplier.vehicle_requested',
            entityType: 'SupplierProfile',
            entityId: supplierId,
            metadata: { requested: { plate: 'P654321' }, replaced: null },
          },
          {
            actorUserId: workerId,
            action: 'dispatch.decline',
            entityType: 'ServiceItem',
            entityId: serviceItemId,
            metadata: { reason: 'Visiting my mother' },
          },
          {
            actorUserId: staff.id,
            action: 'supplier.payout_recorded',
            entityType: 'SupplierProfile',
            entityId: supplierId,
            metadata: { payoutId, amount: '45.00' },
          },
          {
            actorUserId: staff.id,
            action: 'supplier_application.approved',
            entityType: 'SupplierApplication',
            entityId: applicationId,
            metadata: { email },
          },
        ],
      });
    });

    afterAll(async () => {
      if (!prisma) return;
      await prisma.auditLog.deleteMany({
        where: {
          OR: [
            {
              entityId: {
                in: [supplierId, serviceItemId, applicationId, workerId, incidentId],
              },
            },
            { actorUserId: { in: [workerId, staff?.id ?? ''] } },
          ],
        },
      });
      await prisma.supplierApplication.deleteMany({ where: { id: applicationId } });
      await prisma.incident.deleteMany({ where: { id: incidentId } });
      await prisma.reservation.deleteMany({ where: { id: reservationId } });
      await prisma.supplierProfile.deleteMany({ where: { id: supplierId } });
      await prisma.user.deleteMany({
        where: { id: { in: [workerId, travelerId, staff?.id ?? workerId] } },
      });
      await prisma.$disconnect();
    });

    it('off-boards at once, waits 30 days, then erases the person and keeps the records', async () => {
      expect((await offboarding.check(supplierId)).refusals).toEqual([]);
      await offboarding.offboard(supplierId, { reason: 'Moved to Spain' }, staff);

      let worker = await prisma.user.findUniqueOrThrow({ where: { id: workerId } });
      expect(worker.deactivatedAt).not.toBeNull();
      expect(
        (await prisma.supplierProfile.findUniqueOrThrow({ where: { id: supplierId } }))
          .verificationStatus,
      ).toBe('SUSPENDED');
      expect((await offboarding.check(supplierId)).refusals).toEqual([
        'ALREADY_OFFBOARDED',
      ]);

      // Not yet: the 30 days are the desk's window to cancel.
      expect(await retention.eraseDueSuppliers(new Date())).toBe(0);
      expect((await retention.listPending()).map((row) => row.supplierId)).toContain(
        supplierId,
      );

      await prisma.user.update({
        where: { id: workerId },
        data: { deactivatedAt: new Date(Date.now() - 31 * DAY_MS) },
      });
      expect(await retention.eraseDueSuppliers(new Date())).toBe(1);

      worker = await prisma.user.findUniqueOrThrow({ where: { id: workerId } });
      expect(worker).toMatchObject({
        email: `anonymized+${workerId}@anonymized.invalid`,
        fullName: null,
        phone: null,
      });
      expect(worker.anonymizedAt).not.toBeNull();
      const profile = await prisma.supplierProfile.findUniqueOrThrow({
        where: { id: supplierId },
      });
      expect(profile).toMatchObject({
        primaryPhone: '',
        rtnLicenseNumber: `erased-${supplierId}`,
        vehicleDetails: null,
        credentialExpiresAt: null,
        payoutMethod: 'CASH_OFFICE',
      });
      expect(await prisma.supplierCredential.count({ where: { supplierId } })).toBe(0);
      expect(await storage.get(storageKey)).toBeNull();
      expect(await prisma.availability.count({ where: { supplierId } })).toBe(0);
      expect(
        (await prisma.workerMessage.findFirstOrThrow({ where: { supplierId } })).body,
      ).toBe('[redacted]');
      expect(
        (await prisma.dispatchOffer.findFirstOrThrow({ where: { supplierId } }))
          .declineReason,
      ).toBeNull();
      const item = await prisma.serviceItem.findUniqueOrThrow({
        where: { id: serviceItemId },
      });
      expect(item).toMatchObject({ supplierId, declineReason: null, payoutId });
      const incident = await prisma.incident.findUniqueOrThrow({
        where: { id: incidentId },
      });
      expect(incident).toMatchObject({
        latitude: null,
        longitude: null,
        description: 'Flat tyre',
      });
      expect(await prisma.supplierPayout.count({ where: { id: payoutId } })).toBe(1);
      expect(
        await prisma.supplierApplication.count({ where: { id: applicationId } }),
      ).toBe(0);

      const audit = async (action: string) =>
        (
          await prisma.auditLog.findFirstOrThrow({
            where: {
              action,
              OR: [
                { entityId: supplierId },
                { entityId: serviceItemId },
                { entityId: applicationId },
              ],
            },
          })
        ).metadata;
      expect(await audit('supplier.vehicle_requested')).toEqual({});
      expect(await audit('dispatch.decline')).toEqual({});
      expect(await audit('supplier.offboarded')).not.toHaveProperty('reason');
      expect(await audit('supplier.payout_recorded')).toEqual({
        payoutId,
        amount: '45.00',
      });
      expect(await audit('supplier_application.approved')).toEqual({});
      expect(await audit('retention.supplier_erased')).toEqual({ documents: 1 });

      // Erased once: the scan leaves them alone, and the desk cannot undo it.
      expect(await retention.eraseDueSuppliers(new Date())).toBe(0);
      await expect(offboarding.cancel(supplierId, staff)).rejects.toThrow('erased');
    });
  },
);
