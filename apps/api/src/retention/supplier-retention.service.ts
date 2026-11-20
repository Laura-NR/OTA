import { Inject, Injectable, Logger } from '@nestjs/common';
import { Prisma, Role } from '@ota/db';
import {
  applicationPurgeDue,
  erasedSupplierPlaceholders,
  importBatchPurgeDue,
  stripSupplierAuditMetadata,
  supplierEraseAt,
  supplierErasureDue,
} from '@ota/domain';
import type { RetentionPendingSupplierDto } from '@ota/schemas';
import type { ObjectStorage } from '@ota/storage';

import { PrismaService } from '../prisma/prisma.service';
import { OBJECT_STORAGE } from '../storage/storage.module';
import { workerCodeIdentifier } from '../worker/worker-codes.service';

/** Personal keys the application audit rows carry (`supplier_application.*`). */
const APPLICATION_AUDIT_KEYS = ['email', 'reason'];

/**
 * PII Tier 3 (`docs/schema-pii-tier3.md`, T1a, T2a, T5a): the retention
 * scan's steps for supplier applications, import batches and off-boarded
 * suppliers. `RetentionService.scan` calls them after the traveler lifecycle.
 */
@Injectable()
export class SupplierRetentionService {
  private readonly logger = new Logger(SupplierRetentionService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
  ) {}

  /**
   * Delete applications 90 days after their review, or 12 months after they
   * arrived when nobody reviewed them; their audit rows lose the email and
   * the reason.
   */
  async sweepApplications(now: Date): Promise<number> {
    const candidates = await this.prisma.supplierApplication.findMany({
      select: { id: true, status: true, reviewedAt: true, createdAt: true },
    });
    const due = candidates.filter((application) => applicationPurgeDue(application, now));
    if (due.length === 0) return 0;
    const ids = due.map((application) => application.id);
    await this.prisma.$transaction(async (tx) => {
      const audits = await tx.auditLog.findMany({
        where: { entityType: 'SupplierApplication', entityId: { in: ids } },
        select: { id: true, metadata: true },
      });
      for (const audit of audits) {
        const cleaned = withoutKeys(audit.metadata, APPLICATION_AUDIT_KEYS);
        if (cleaned) {
          await tx.auditLog.update({
            where: { id: audit.id },
            data: { metadata: cleaned },
          });
        }
      }
      await tx.supplierApplication.deleteMany({ where: { id: { in: ids } } });
    });
    return due.length;
  }

  /** Delete import batches 30 days after their last change, whatever their status. */
  async sweepImportBatches(now: Date): Promise<number> {
    const candidates = await this.prisma.importBatch.findMany({
      select: { id: true, updatedAt: true },
    });
    const due = candidates.filter((batch) => importBatchPurgeDue(batch, now));
    if (due.length === 0) return 0;
    const deleted = await this.prisma.importBatch.deleteMany({
      where: { id: { in: due.map((batch) => batch.id) } },
    });
    return deleted.count;
  }

  /** Erase every off-boarded supplier whose 30 days have run out. */
  async eraseDueSuppliers(now: Date): Promise<number> {
    const workers = await this.prisma.user.findMany({
      where: {
        role: Role.SERVICE_WORKER,
        anonymizedAt: null,
        deactivatedAt: { not: null },
      },
      select: {
        id: true,
        deactivatedAt: true,
        anonymizedAt: true,
        supplierProfile: { select: { id: true } },
      },
    });
    let erased = 0;
    for (const worker of workers) {
      const profile = worker.supplierProfile;
      if (
        !profile ||
        !supplierErasureDue(
          { offboardedAt: worker.deactivatedAt, erasedAt: worker.anonymizedAt },
          now,
        )
      ) {
        continue;
      }
      await this.erase(profile.id, now);
      erased += 1;
    }
    return erased;
  }

  /** The suppliers waiting for erasure, the soonest first. */
  async listPending(): Promise<RetentionPendingSupplierDto[]> {
    const workers = await this.prisma.user.findMany({
      where: {
        role: Role.SERVICE_WORKER,
        anonymizedAt: null,
        deactivatedAt: { not: null },
        supplierProfile: { isNot: null },
      },
      orderBy: { deactivatedAt: 'asc' },
      select: {
        fullName: true,
        deactivatedAt: true,
        supplierProfile: { select: { id: true, category: true } },
      },
    });
    return workers.flatMap((worker) =>
      worker.supplierProfile && worker.deactivatedAt
        ? [
            {
              supplierId: worker.supplierProfile.id,
              fullName: worker.fullName,
              category: worker.supplierProfile.category,
              offboardedAt: worker.deactivatedAt.toISOString(),
              eraseAt: supplierEraseAt(worker.deactivatedAt).toISOString(),
            },
          ]
        : [],
    );
  }

  /**
   * Erase the supplier in one transaction (T5a): their account and profile
   * lose their personal data, their documents and calendar go, their worker
   * messages, decline reasons and report positions are redacted, their
   * applications go and their audit rows lose the personal keys. Jobs,
   * offers, payouts, reviews and incidents stay with the anonymous profile.
   * The document files go after the commit, best-effort.
   */
  async erase(profileId: string, now: Date): Promise<void> {
    const storageKeys = await this.prisma.$transaction(async (tx) => {
      const profile = await tx.supplierProfile.findUniqueOrThrow({
        where: { id: profileId },
        select: {
          id: true,
          rtnLicenseNumber: true,
          user: { select: { id: true, email: true } },
        },
      });
      const userId = profile.user.id;

      const credentials = await tx.supplierCredential.findMany({
        where: { supplierId: profileId },
        select: { storageKey: true },
      });
      await tx.supplierCredential.deleteMany({ where: { supplierId: profileId } });
      await tx.availability.deleteMany({ where: { supplierId: profileId } });
      await tx.workerMessage.updateMany({
        where: { supplierId: profileId },
        data: { body: '[redacted]' },
      });
      await tx.dispatchOffer.updateMany({
        where: { supplierId: profileId },
        data: { declineReason: null },
      });
      await tx.serviceItem.updateMany({
        where: { supplierId: profileId },
        data: { declineReason: null },
      });
      await tx.incident.updateMany({
        where: { supplierId: profileId },
        data: { latitude: null, longitude: null, locationAccuracyM: null },
      });
      const applications = await tx.supplierApplication.findMany({
        where: {
          OR: [
            { email: profile.user.email },
            { rtnLicenseNumber: profile.rtnLicenseNumber },
          ],
        },
        select: { id: true },
      });
      const applicationIds = applications.map((application) => application.id);
      if (applicationIds.length > 0) {
        await tx.supplierApplication.deleteMany({
          where: { id: { in: applicationIds } },
        });
      }

      const audits = await tx.auditLog.findMany({
        where: {
          OR: [
            { entityType: 'SupplierProfile', entityId: profileId },
            { entityType: 'User', entityId: userId },
            { entityType: 'SupplierApplication', entityId: { in: applicationIds } },
            { actorUserId: userId },
          ],
        },
        select: { id: true, action: true, entityType: true, metadata: true },
      });
      for (const audit of audits) {
        const cleaned =
          audit.entityType === 'SupplierApplication'
            ? withoutKeys(audit.metadata, APPLICATION_AUDIT_KEYS)
            : stripSupplierAuditMetadata(audit.action, audit.metadata);
        if (cleaned) {
          await tx.auditLog.update({
            where: { id: audit.id },
            data: { metadata: cleaned as Prisma.InputJsonValue },
          });
        }
      }

      await tx.supplierProfile.update({
        where: { id: profileId },
        data: {
          ...erasedSupplierPlaceholders(profileId),
          vehicleDetails: Prisma.DbNull,
          credentialExpiresAt: null,
          isAvailable: false,
        },
      });
      await tx.user.update({
        where: { id: userId },
        data: {
          email: `anonymized+${userId}@anonymized.invalid`,
          fullName: null,
          phone: null,
          image: null,
          nationality: null,
          anonymizedAt: now,
        },
      });
      await tx.session.deleteMany({ where: { userId } });
      await tx.account.deleteMany({ where: { userId } });
      await tx.passkey.deleteMany({ where: { userId } });
      await tx.verification.deleteMany({
        where: {
          OR: [
            { identifier: workerCodeIdentifier(userId) },
            { identifier: { contains: profile.user.email } },
          ],
        },
      });
      await tx.auditLog.create({
        data: {
          action: 'retention.supplier_erased',
          entityType: 'SupplierProfile',
          entityId: profileId,
          metadata: { documents: credentials.length },
        },
      });
      return credentials.flatMap((credential) =>
        credential.storageKey ? [credential.storageKey] : [],
      );
    });

    for (const key of storageKeys) {
      await this.storage.delete(key).catch((error: unknown) => {
        this.logger.warn(
          `Could not delete an erased supplier's document: ${
            error instanceof Error ? error.message : 'unknown error'
          }`,
        );
      });
    }
  }
}

function withoutKeys(
  metadata: Prisma.JsonValue | null,
  keys: readonly string[],
): Prisma.JsonObject | undefined {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata))
    return undefined;
  const entries = Object.entries(metadata);
  if (!entries.some(([key]) => keys.includes(key))) return undefined;
  return Object.fromEntries(
    entries.filter(([key]) => !keys.includes(key)),
  ) as Prisma.JsonObject;
}
