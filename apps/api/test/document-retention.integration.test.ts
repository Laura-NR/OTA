import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { ConflictException } from '@nestjs/common';
import type { TenantConfig } from '@ota/config';
import { Prisma, PrismaClient } from '@ota/db';
import { createObjectStorage } from '@ota/storage';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { AuthUser } from '../src/common/auth/auth-user';
import type { DocumentRenderer } from '../src/documents/document-renderer';
import { LocalDocumentStorage } from '../src/documents/document-storage';
import { DocumentsService } from '../src/documents/documents.service';
import type { PrismaService } from '../src/prisma/prisma.service';
import { DocumentRetentionService } from '../src/retention/document-retention.service';
import { fakeOperatingSettings } from './fixtures/operating-settings';

// Prisma Client auto-loads packages/db/.env; require an explicit opt-in.
const runIntegration = process.env.RUN_DB_INTEGRATION === '1';
const DAY_MS = 24 * 60 * 60 * 1000;
const PDF = new Uint8Array([37, 80, 68, 70]);

/**
 * Live proof of PII Tier 2 (`docs/pii-tier2-plan.md` D1a–D6a) against Postgres
 * and a folder: an anonymized traveler's trip papers go and the invoice stays;
 * a booking an erased supplier served loses the papers rendered before the
 * erasure but keeps the one regenerated after it, which shares its file name;
 * once the fiscal age is set and past, the invoice and the proof go too; and
 * regenerating for an anonymized traveler is refused. Its fixtures date from
 * 2022, so the dev data (issued since 2026) is never due. Run with
 * `RUN_DB_INTEGRATION=1 pnpm --filter @ota/api exec vitest run
 * test/document-retention.integration.test.ts`.
 */
describe.skipIf(!runIntegration)('document retention (live Postgres)', () => {
  const tag = randomUUID().slice(0, 8).toUpperCase();
  const objects = createObjectStorage({ bucket: 'tier2-test', region: 'us-east-1' });
  const proofKey = `payment-proofs/tier2-${tag}/proof.pdf`;
  const anonCode = `TA${tag}`;
  const servedCode = `TS${tag}`;
  let dir = '';
  let files: LocalDocumentStorage;
  let prisma: PrismaClient;
  const userIds: string[] = [];
  const reservationIds: string[] = [];
  let supplierId = '';
  let workerId = '';
  let anonReservationId = '';
  let servedReservationId = '';
  let newVoucherId = '';

  const issued = new Date('2022-03-01T10:00:00Z');

  async function document(
    reservationId: string,
    type: 'VOUCHER' | 'WORK_ORDER' | 'INVOICE',
    storageKey: string,
    generatedAt: Date,
  ): Promise<string> {
    await files.save(storageKey, PDF);
    return (
      await prisma.document.create({
        data: { reservationId, type, storageKey, generatedAt },
      })
    ).id;
  }

  const exists = (key: string) =>
    readFile(join(dir, key)).then(
      () => true,
      () => false,
    );

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'ota-tier2-'));
    files = new LocalDocumentStorage(dir);
    prisma = new PrismaClient();

    const worker = await prisma.user.create({
      data: { email: `tier2-worker-${tag}@example.test`, role: 'SERVICE_WORKER' },
    });
    workerId = worker.id;
    userIds.push(worker.id);
    supplierId = (
      await prisma.supplierProfile.create({
        data: {
          userId: worker.id,
          category: 'PRIVATE_DRIVER',
          primaryPhone: '+5355550000',
          provincesActive: ['La Habana'],
          rtnLicenseNumber: `RTN-TIER2-${tag}`,
          verificationStatus: 'VERIFIED',
        },
      })
    ).id;

    const anonymized = await prisma.user.create({
      data: {
        email: `anonymized+tier2-${tag}@anonymized.invalid`,
        role: 'TRAVELER',
        anonymizedAt: new Date(Date.now() - DAY_MS),
      },
    });
    const active = await prisma.user.create({
      data: { email: `tier2-traveler-${tag}@example.test`, role: 'TRAVELER' },
    });
    userIds.push(anonymized.id, active.id);

    const booking = (userId: string, bookingCode: string) =>
      prisma.reservation.create({
        data: {
          userId,
          bookingCode,
          startDate: new Date('2022-03-10T00:00:00Z'),
          endDate: new Date('2022-03-14T00:00:00Z'),
          status: 'COMPLETED',
          serviceItems: {
            create: [
              {
                serviceType: 'TRANSPORTATION',
                serviceDateStart: new Date('2022-03-10T09:00:00Z'),
                serviceDateEnd: new Date('2022-03-10T12:00:00Z'),
                status: 'ACCEPTED',
                supplierId,
                payoutRate: new Prisma.Decimal('45.00'),
              },
            ],
          },
        },
      });
    anonReservationId = (await booking(anonymized.id, anonCode)).id;
    servedReservationId = (await booking(active.id, servedCode)).id;
    reservationIds.push(anonReservationId, servedReservationId);

    await document(anonReservationId, 'VOUCHER', `${anonCode}/voucher-1.pdf`, issued);
    await document(
      anonReservationId,
      'WORK_ORDER',
      `${anonCode}/work_order-2.pdf`,
      issued,
    );
    await document(anonReservationId, 'INVOICE', `${anonCode}/invoice-3.pdf`, issued);
    const receipt = await prisma.paymentReceipt.create({
      data: {
        reservationId: anonReservationId,
        rail: 'OPEN_BANKING_SEPA',
        amount: new Prisma.Decimal('250.00'),
      },
    });
    await objects.put(proofKey, PDF, 'application/pdf');
    await prisma.paymentProof.create({
      data: { receiptId: receipt.id, storageKey: proofKey, createdAt: issued },
    });

    // The served booking: papers issued in 2022, the supplier erased in 2023,
    // then the voucher regenerated (same file name, the placeholder printed).
    await document(servedReservationId, 'VOUCHER', `${servedCode}/voucher-1.pdf`, issued);
    await document(
      servedReservationId,
      'WORK_ORDER',
      `${servedCode}/work_order-2.pdf`,
      issued,
    );
    await prisma.user.update({
      where: { id: workerId },
      data: { anonymizedAt: new Date('2023-06-01T05:00:00Z') },
    });
    newVoucherId = await document(
      servedReservationId,
      'VOUCHER',
      `${servedCode}/voucher-1.pdf`,
      new Date('2023-07-01T10:00:00Z'),
    );
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.auditLog.deleteMany({ where: { entityId: { in: reservationIds } } });
      await prisma.document.deleteMany({
        where: { reservationId: { in: reservationIds } },
      });
      await prisma.paymentReceipt.deleteMany({
        where: { reservationId: { in: reservationIds } },
      });
      await prisma.serviceItem.deleteMany({
        where: { reservationId: { in: reservationIds } },
      });
      await prisma.reservation.deleteMany({ where: { id: { in: reservationIds } } });
      if (supplierId) await prisma.supplierProfile.delete({ where: { id: supplierId } });
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
      await prisma.$disconnect();
    }
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  const service = (fiscalDocumentRetentionYears: number | null) =>
    new DocumentRetentionService(
      prisma as unknown as PrismaService,
      files,
      objects,
      fakeOperatingSettings({ fiscalDocumentRetentionYears }),
    );

  const kinds = async (reservationId: string) =>
    (
      await prisma.document.findMany({
        where: { reservationId },
        orderBy: { generatedAt: 'asc' },
      })
    ).map((row) => `${row.type}@${row.generatedAt.toISOString().slice(0, 4)}`);

  it('deletes trip papers of the anonymized traveler and of the erased supplier, keeping fiscal records', async () => {
    await expect(service(null).sweep(new Date())).resolves.toMatchObject({
      proofsDeleted: 0,
    });

    expect(await kinds(anonReservationId)).toEqual(['INVOICE@2022']);
    expect(await exists(`${anonCode}/voucher-1.pdf`)).toBe(false);
    expect(await exists(`${anonCode}/work_order-2.pdf`)).toBe(false);
    expect(await exists(`${anonCode}/invoice-3.pdf`)).toBe(true);
    expect(await prisma.paymentProof.count({ where: { storageKey: proofKey } })).toBe(1);

    // The regenerated voucher owns the shared file: its row and file stay.
    const served = await prisma.document.findMany({
      where: { reservationId: servedReservationId },
    });
    expect(served.map((row) => row.id)).toEqual([newVoucherId]);
    expect(await exists(`${servedCode}/voucher-1.pdf`)).toBe(true);
    expect(await exists(`${servedCode}/work_order-2.pdf`)).toBe(false);

    const audits = await prisma.auditLog.findMany({
      where: { action: 'documents.purged', entityId: { in: reservationIds } },
    });
    expect(Object.fromEntries(audits.map((row) => [row.entityId, row.metadata]))).toEqual(
      {
        [anonReservationId]: {
          reasons: ['traveler_anonymized'],
          counts: { VOUCHER: 1, WORK_ORDER: 1 },
        },
        [servedReservationId]: {
          reasons: ['supplier_erased'],
          counts: { VOUCHER: 1, WORK_ORDER: 1 },
        },
      },
    );
  });

  it('deletes nothing more on a second pass while the fiscal age is not set', async () => {
    await expect(service(null).sweep(new Date())).resolves.toEqual({
      documentsDeleted: 0,
      proofsDeleted: 0,
    });
  });

  it('deletes the invoice and the proof once the fiscal age has passed', async () => {
    await service(3).sweep(new Date());

    expect(await kinds(anonReservationId)).toEqual([]);
    expect(await exists(`${anonCode}/invoice-3.pdf`)).toBe(false);
    expect(await prisma.paymentProof.count({ where: { storageKey: proofKey } })).toBe(0);
    expect(await objects.get(proofKey)).toBeNull();
    const last = await prisma.auditLog.findFirst({
      where: { action: 'documents.purged', entityId: anonReservationId },
      orderBy: { createdAt: 'desc' },
    });
    expect(last?.metadata).toEqual({
      reasons: ['fiscal_age'],
      counts: { INVOICE: 1, PAYMENT_PROOF: 1 },
    });
  });

  it('refuses to issue the anonymized traveler’s documents again and says so to the desk', async () => {
    const renderer: DocumentRenderer = {
      render: async () => {
        throw new Error('nothing should be rendered');
      },
    };
    const documents = new DocumentsService(
      prisma as unknown as PrismaService,
      renderer,
      files,
      { branding: { agencyName: 'Test' } } as unknown as TenantConfig,
      fakeOperatingSettings(),
    );
    const desk = { id: workerId, email: 'desk@example.test', role: 'OPERATIONS_ADMIN' };

    await expect(
      documents.generate(anonReservationId, desk as AuthUser),
    ).rejects.toBeInstanceOf(ConflictException);
    const state = await documents.retention(anonReservationId);
    expect(state.regenerateRefused).toBe(true);
    expect(state.purges.map((purge) => purge.reasons)).toEqual([
      ['fiscal_age'],
      ['traveler_anonymized'],
    ]);
    expect((await documents.retention(servedReservationId)).regenerateRefused).toBe(
      false,
    );
  });
});
