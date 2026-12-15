import { z } from 'zod';

/**
 * GDPR retention lifecycle (spec §3.5): a read model for the operations desk and
 * the result of a manual scan. The lifecycle itself is a scheduled worker.
 */
export const retentionStatusSchema = z.enum([
  'ACTIVE',
  'NOTICE_DUE',
  'GRACE_PERIOD',
  'PURGE_DUE',
  'ANONYMIZED',
]);

export type RetentionStatusDto = z.infer<typeof retentionStatusSchema>;

export const retentionPendingUserSchema = z.object({
  userId: z.string().uuid(),
  email: z.string().email().nullable(),
  fullName: z.string().nullable(),
  status: retentionStatusSchema,
  latestCompletedAt: z.string().nullable(),
  noticeSentAt: z.string().nullable(),
  consentGrantedAt: z.string().nullable(),
  /** Anonymization date: the grace deadline, or the actual anonymization date. */
  purgeAt: z.string().nullable(),
});

export type RetentionPendingUserDto = z.infer<typeof retentionPendingUserSchema>;

export const listRetentionQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(500).default(100),
});

export type ListRetentionQuery = z.infer<typeof listRetentionQuerySchema>;

export const retentionScanResultSchema = z.object({
  noticed: z.number().int(),
  /** E-Retention reminders, a week before the deadline. */
  reminded: z.number().int(),
  purged: z.number().int(),
  /** OFAC affidavits past their five years, deleted with their scans (M3, D6). */
  affidavitsDeleted: z.number().int(),
  /** Staff invitations closed for 90 days, deleted with their work email (M9). */
  invitesDeleted: z.number().int(),
  /** Event requests closed without a booking for 90 days, deleted (M10 D9). */
  eventRequestsDeleted: z.number().int(),
  /** Supplier applications past retention, deleted (PII Tier 3, T1a). */
  applicationsDeleted: z.number().int(),
  /** Import batches unchanged for 30 days, deleted (T2a). */
  importBatchesDeleted: z.number().int(),
  /** Off-boarded suppliers whose 30 days ran out, erased (T3a, T5a). */
  suppliersErased: z.number().int(),
  /**
   * Generated documents deleted (PII Tier 2, `docs/pii-tier2-plan.md`): trip
   * papers of anonymized travelers and erased suppliers, invoices past the
   * fiscal age.
   */
  documentsDeleted: z.number().int(),
  /** Proofs of transfer past the fiscal age, deleted with their files (D3a). */
  proofsDeleted: z.number().int(),
});

export type RetentionScanResultDto = z.infer<typeof retentionScanResultSchema>;

/** A supplier the desk off-boarded, waiting for erasure (`GET /retention/suppliers`). */
export const retentionPendingSupplierSchema = z.object({
  supplierId: z.string().uuid(),
  fullName: z.string().nullable(),
  category: z.string(),
  offboardedAt: z.string(),
  eraseAt: z.string(),
});

export type RetentionPendingSupplierDto = z.infer<typeof retentionPendingSupplierSchema>;
