import { parseTenantConfig } from '@ota/config';
import { closePdfRenderer } from '@ota/documents';
import { PrismaClient } from '@ota/db';
import { S3ObjectStorage } from '@ota/storage';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { AuthUser } from '../src/common/auth/auth-user';
import { PlaywrightDocumentRenderer } from '../src/documents/document-renderer';
import {
  DOCUMENT_OBJECT_PREFIX,
  documentStorageFromEnv,
  ObjectDocumentStorage,
} from '../src/documents/document-storage';
import { DocumentsService } from '../src/documents/documents.service';
import type { PrismaService } from '../src/prisma/prisma.service';
import { objectStorageOptionsFromEnv } from '../src/storage/storage.module';
import { fakeOperatingSettings } from './fixtures/operating-settings';

// Prisma Client auto-loads packages/db/.env, so require an explicit opt-in.
const runIntegration = process.env.RUN_DB_INTEGRATION === '1';

// The dev MinIO of docker-compose.yml unless the S3_* variables name another.
const env: NodeJS.ProcessEnv = {
  DOCUMENT_STORAGE: 's3',
  S3_ENDPOINT: process.env.S3_ENDPOINT ?? 'http://localhost:9000',
  S3_ACCESS_KEY_ID: process.env.S3_ACCESS_KEY_ID ?? 'minio',
  S3_SECRET_ACCESS_KEY: process.env.S3_SECRET_ACCESS_KEY ?? 'minio123',
  S3_BUCKET: process.env.S3_BUCKET ?? 'ota-documents',
  S3_REGION: process.env.S3_REGION,
};

const tenant = parseTenantConfig({
  tenantId: 'test-agency',
  branding: { agencyName: 'Test Agency', licenseNumber: 'MINTUR-TEST-1234' },
  supportedLocales: ['en', 'es'],
  primaryLocale: 'en',
});

/**
 * Live proof of B12 (docs/document-storage-plan.md) against Postgres and MinIO:
 * with `DOCUMENT_STORAGE=s3` a booking's documents render to real PDFs, sit in
 * the bucket under `documents/<storage_key>`, and come back through the read
 * the download route makes. Run with `RUN_DB_INTEGRATION=1` and `docker compose
 * up -d` (MinIO on :9000).
 */
describe.skipIf(!runIntegration)('DocumentsService on object storage (live)', () => {
  let prisma: PrismaClient;
  let objects: S3ObjectStorage;
  let service: DocumentsService;
  let ops: AuthUser;
  let reservationId = '';
  const userIds: string[] = [];
  const keys: string[] = [];
  const suffix = String(Date.now()).slice(-6);

  beforeAll(async () => {
    prisma = new PrismaClient();
    objects = new S3ObjectStorage(objectStorageOptionsFromEnv(env));
    const storage = documentStorageFromEnv(objects, env);
    expect(storage).toBeInstanceOf(ObjectDocumentStorage);
    service = new DocumentsService(
      prisma as unknown as PrismaService,
      new PlaywrightDocumentRenderer(),
      storage,
      tenant,
      fakeOperatingSettings({}, tenant),
    );

    const traveler = await prisma.user.create({
      data: { email: `b12-traveler-${suffix}@example.test`, fullName: 'Ana Documentos' },
    });
    const staff = await prisma.user.create({
      data: { email: `b12-ops-${suffix}@example.test`, role: 'OPERATIONS_ADMIN' },
    });
    userIds.push(traveler.id, staff.id);
    ops = { id: staff.id, email: staff.email, role: 'OPERATIONS_ADMIN' } as AuthUser;
    const start = new Date(Date.UTC(2031, 2, 10));
    const reservation = await prisma.reservation.create({
      data: {
        userId: traveler.id,
        bookingCode: `B12${suffix}`,
        startDate: start,
        endDate: new Date(start.getTime() + 5 * 86_400_000),
        status: 'CONFIRMED',
        totalAmount: '1200.00',
      },
    });
    reservationId = reservation.id;
  }, 30_000);

  afterAll(async () => {
    if (!prisma) return;
    for (const key of keys) await objects.delete(key);
    await prisma.auditLog.deleteMany({ where: { entityId: reservationId } });
    await prisma.reservation.deleteMany({ where: { id: reservationId } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.$disconnect();
    await closePdfRenderer();
  });

  it('keeps each generated PDF in the bucket under documents/ and reads it back', async () => {
    const documents = await service.generate(reservationId, ops);
    expect(documents.map((document) => document.type)).toEqual(['VOUCHER', 'INVOICE']);

    for (const document of documents) {
      const row = await prisma.document.findUniqueOrThrow({ where: { id: document.id } });
      expect(row.storageKey).toMatch(new RegExp(`^B12${suffix}/`));
      const key = `${DOCUMENT_OBJECT_PREFIX}${row.storageKey}`;
      keys.push(key);

      const object = await objects.get(key);
      expect(object?.contentType).toBe('application/pdf');
      expect(Buffer.from(object!.body).subarray(0, 5).toString()).toBe('%PDF-');

      const { data } = await service.read(document.id, ops);
      expect(Buffer.from(data).equals(Buffer.from(object!.body))).toBe(true);
    }
    expect(await objects.get(`B12${suffix}/invoice-2.pdf`)).toBeNull();
  }, 60_000);
});
