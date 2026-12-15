import { Inject, Injectable, Logger } from '@nestjs/common';
import type { DocumentType as DocumentTypeValue, Prisma } from '@ota/db';
import {
  FISCAL_DOCUMENT_TYPES,
  TRIP_DOCUMENT_TYPES,
  planBookingDocumentPurge,
  proofPurgeDue,
  type DocumentPurgeReason,
} from '@ota/domain';
import type { ObjectStorage } from '@ota/storage';

import { DOCUMENT_STORAGE, type DocumentStorage } from '../documents/document-storage';
import { PrismaService } from '../prisma/prisma.service';
import { OperatingSettingsService } from '../settings/operating-settings.service';
import { OBJECT_STORAGE } from '../storage/storage.module';

/** The audit action of one booking's pass (D6a); its metadata is `{reasons, counts}`. */
export const DOCUMENTS_PURGED_ACTION = 'documents.purged';

/** The `counts` key of the proofs of transfer in a `documents.purged` row. */
export const PROOF_COUNT_KEY = 'PAYMENT_PROOF';

const TRIP_TYPES = TRIP_DOCUMENT_TYPES as DocumentTypeValue[];
const FISCAL_TYPES = FISCAL_DOCUMENT_TYPES as DocumentTypeValue[];

/**
 * PII Tier 2 (`docs/pii-tier2-plan.md`, D1a–D6a): the retention scan's last
 * step. It deletes the trip papers of anonymized travelers and of bookings a
 * supplier served before their erasure, and, once the fiscal age is set and
 * has passed, invoices and proofs of transfer. Files go first; a file that
 * cannot be deleted keeps its row for the next day's scan.
 */
@Injectable()
export class DocumentRetentionService {
  private readonly logger = new Logger(DocumentRetentionService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(DOCUMENT_STORAGE) private readonly documents: DocumentStorage,
    @Inject(OBJECT_STORAGE) private readonly objects: ObjectStorage,
    private readonly settings: OperatingSettingsService,
  ) {}

  async sweep(now: Date): Promise<{ documentsDeleted: number; proofsDeleted: number }> {
    const fiscalYears = (await this.settings.thresholds()).fiscalDocumentRetentionYears;
    // Nothing fiscal issued on or after this instant can be past the age yet.
    const fiscalCutoff =
      fiscalYears === null
        ? null
        : new Date(Date.UTC(now.getUTCFullYear() - fiscalYears, 0, 1));

    const candidates: Prisma.ReservationWhereInput[] = [
      {
        user: { anonymizedAt: { not: null } },
        documents: { some: { type: { in: TRIP_TYPES } } },
      },
      {
        serviceItems: { some: { supplier: { user: { anonymizedAt: { not: null } } } } },
        documents: { some: { type: { in: TRIP_TYPES } } },
      },
      ...(fiscalCutoff
        ? [
            {
              documents: {
                some: { type: { in: FISCAL_TYPES }, generatedAt: { lt: fiscalCutoff } },
              },
            },
            {
              payments: {
                some: { proofs: { some: { createdAt: { lt: fiscalCutoff } } } },
              },
            },
          ]
        : []),
    ];
    const bookings = await this.prisma.reservation.findMany({
      where: { OR: candidates },
      select: {
        id: true,
        user: { select: { anonymizedAt: true } },
        serviceItems: {
          select: { supplier: { select: { user: { select: { anonymizedAt: true } } } } },
        },
        documents: {
          select: { id: true, type: true, storageKey: true, generatedAt: true },
        },
        payments: {
          select: { proofs: { select: { id: true, storageKey: true, createdAt: true } } },
        },
      },
    });

    let documentsDeleted = 0;
    let proofsDeleted = 0;
    for (const booking of bookings) {
      const result = await this.purgeBooking(booking, fiscalYears, now);
      documentsDeleted += result.documents;
      proofsDeleted += result.proofs;
    }
    return { documentsDeleted, proofsDeleted };
  }

  private async purgeBooking(
    booking: {
      id: string;
      user: { anonymizedAt: Date | null };
      serviceItems: Array<{ supplier: { user: { anonymizedAt: Date | null } } | null }>;
      documents: Array<{
        id: string;
        type: DocumentTypeValue;
        storageKey: string;
        generatedAt: Date;
      }>;
      payments: Array<{
        proofs: Array<{ id: string; storageKey: string; createdAt: Date }>;
      }>;
    },
    fiscalYears: number | null,
    now: Date,
  ): Promise<{ documents: number; proofs: number }> {
    const plan = planBookingDocumentPurge(
      booking.documents,
      {
        travelerAnonymizedAt: booking.user.anonymizedAt,
        supplierErasedAt: booking.serviceItems.flatMap((item) =>
          item.supplier?.user.anonymizedAt ? [item.supplier.user.anonymizedAt] : [],
        ),
      },
      fiscalYears,
      now,
    );
    const dueProofs = booking.payments
      .flatMap((receipt) => receipt.proofs)
      .filter((proof) => proofPurgeDue(proof, fiscalYears, now));
    if (plan.rows.length === 0 && dueProofs.length === 0) {
      return { documents: 0, proofs: 0 };
    }

    const failedFiles = new Set<string>();
    for (const key of plan.files) {
      await this.documents.delete(key).catch((error: unknown) => {
        failedFiles.add(key);
        this.logFailure(`document file of booking ${booking.id}`, error);
      });
    }
    const rows = plan.rows.filter((row) => !failedFiles.has(row.storageKey));
    const proofs: typeof dueProofs = [];
    for (const proof of dueProofs) {
      await this.objects
        .delete(proof.storageKey)
        .then(() => proofs.push(proof))
        .catch((error: unknown) =>
          this.logFailure(`proof of transfer ${proof.id}`, error),
        );
    }
    if (rows.length === 0 && proofs.length === 0) {
      return { documents: 0, proofs: 0 };
    }

    const counts: Record<string, number> = {};
    for (const row of rows) counts[row.type] = (counts[row.type] ?? 0) + 1;
    if (proofs.length > 0) counts[PROOF_COUNT_KEY] = proofs.length;
    const reasons = new Set<DocumentPurgeReason>(rows.map((row) => row.reason));
    if (proofs.length > 0) reasons.add('fiscal_age');

    await this.prisma.$transaction([
      this.prisma.document.deleteMany({
        where: { id: { in: rows.map((row) => row.id) } },
      }),
      this.prisma.paymentProof.deleteMany({
        where: { id: { in: proofs.map((proof) => proof.id) } },
      }),
      this.prisma.auditLog.create({
        data: {
          action: DOCUMENTS_PURGED_ACTION,
          entityType: 'Reservation',
          entityId: booking.id,
          metadata: { reasons: [...reasons], counts },
        },
      }),
    ]);
    return { documents: rows.length, proofs: proofs.length };
  }

  private logFailure(what: string, error: unknown): void {
    this.logger.warn(
      `Retention kept the ${what} for the next scan: ${
        error instanceof Error ? error.message : 'unknown error'
      }`,
    );
  }
}
