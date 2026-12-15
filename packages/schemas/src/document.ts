import { DOCUMENT_PURGE_REASONS, DocumentType } from '@ota/domain';
import { z } from 'zod';

export const documentTypeSchema = z.enum([
  DocumentType.Voucher,
  DocumentType.WorkOrder,
  DocumentType.Invoice,
  DocumentType.Receipt,
  DocumentType.EmergencyContact,
]);

export const documentSchema = z.object({
  id: z.string().uuid(),
  type: documentTypeSchema,
  storageKey: z.string(),
  generatedAt: z.string(),
});

export type DocumentDto = z.infer<typeof documentSchema>;

/** The 409 body of a refused regeneration: the booking's traveler is anonymized (PII Tier 2 D5a). */
export const documentsRetiredSchema = z.object({
  error: z.literal('DocumentsRetired'),
  message: z.string(),
});

export const documentPurgeReasonSchema = z.enum(DOCUMENT_PURGE_REASONS);

/** One pass of the retention scan over a booking's documents (`documents.purged`). */
export const documentPurgeSchema = z.object({
  purgedAt: z.string(),
  reasons: z.array(documentPurgeReasonSchema),
  /** Rows deleted by kind; `PAYMENT_PROOF` counts the proofs of transfer. */
  counts: z.record(z.string(), z.number().int()),
});

/**
 * `GET /reservations/:id/documents/retention`: whether the desk may regenerate
 * the booking's documents, and when and why the scan removed some, newest first.
 */
export const reservationDocumentsRetentionSchema = z.object({
  regenerateRefused: z.boolean(),
  purges: z.array(documentPurgeSchema),
});

export type DocumentPurgeDto = z.infer<typeof documentPurgeSchema>;
export type ReservationDocumentsRetentionDto = z.infer<
  typeof reservationDocumentsRetentionSchema
>;
