import { DocumentType } from '../reservation/status';

/**
 * PII Tier 2 (`docs/pii-tier2-plan.md`, approved D1a–D6a): retention for a
 * booking's generated documents and its proofs of transfer. Pure: the daily
 * retention scan reads the rows and applies these rules.
 */

/** The bounds of the fiscal age, in whole years (D4a); `null` is "not set". */
export const FISCAL_DOCUMENT_YEARS = { min: 3, max: 15 } as const;

export const DOCUMENT_PURGE_REASONS = [
  'traveler_anonymized',
  'supplier_erased',
  'fiscal_age',
] as const;
export type DocumentPurgeReason = (typeof DOCUMENT_PURGE_REASONS)[number];

/**
 * Trip papers (D1a): they print the traveler's and the suppliers' details and
 * play no fiscal role, so they go with the traveler's or a supplier's data.
 */
export const TRIP_DOCUMENT_TYPES: readonly DocumentType[] = [
  DocumentType.Voucher,
  DocumentType.WorkOrder,
  DocumentType.EmergencyContact,
];

/** Fiscal records (D2a): kept through the purges, deleted at the fiscal age only. */
export const FISCAL_DOCUMENT_TYPES: readonly DocumentType[] = [
  DocumentType.Invoice,
  DocumentType.Receipt,
];

/**
 * When a fiscal record issued at `issuedAt` may go: the end of its calendar
 * year (UTC) plus `years` (D2a, D3a). Issued on 2026-05-01 and kept 6 years,
 * it goes from 2033-01-01.
 */
export function fiscalRetentionEndsAt(issuedAt: Date, years: number): Date {
  return new Date(Date.UTC(issuedAt.getUTCFullYear() + 1 + years, 0, 1));
}

/** True once the fiscal age has passed; never while the age is not set (D4a). */
export function fiscalAgePassed(
  issuedAt: Date,
  years: number | null,
  now: Date,
): boolean {
  return years !== null && now >= fiscalRetentionEndsAt(issuedAt, years);
}

export interface BookingDocumentRow {
  id: string;
  type: DocumentType;
  storageKey: string;
  generatedAt: Date;
}

export interface BookingRetentionFacts {
  /** The booking traveler's `anonymizedAt`. */
  travelerAnonymizedAt: Date | null;
  /** When each erased supplier of the booking's services was erased. */
  supplierErasedAt: readonly Date[];
}

/**
 * Why the scan deletes this row now, or null to keep it. A trip paper goes
 * once the traveler is anonymized, or once a supplier it names is erased; a
 * paper rendered after that erasure prints the placeholder, so it stays. A
 * fiscal record goes when the booking's last one (a regeneration overwrites
 * the file) has passed the fiscal age.
 */
export function documentPurgeReason(
  row: BookingDocumentRow,
  facts: BookingRetentionFacts,
  latestFiscalAt: Date | null,
  fiscalYears: number | null,
  now: Date,
): DocumentPurgeReason | null {
  if (TRIP_DOCUMENT_TYPES.includes(row.type)) {
    if (facts.travelerAnonymizedAt !== null) return 'traveler_anonymized';
    if (facts.supplierErasedAt.some((erasedAt) => erasedAt > row.generatedAt)) {
      return 'supplier_erased';
    }
    return null;
  }
  if (FISCAL_DOCUMENT_TYPES.includes(row.type)) {
    return latestFiscalAt !== null && fiscalAgePassed(latestFiscalAt, fiscalYears, now)
      ? 'fiscal_age'
      : null;
  }
  return null;
}

export interface DocumentPurgePlan {
  /**
   * Files to delete: a file goes only when every row naming it is due, since
   * a regeneration writes the same name and a kept row may hold the newer one.
   */
  files: string[];
  /** The due rows, each with its reason. */
  rows: Array<BookingDocumentRow & { reason: DocumentPurgeReason }>;
}

/** What the scan deletes of one booking's documents (D1a, D2a, D6a). */
export function planBookingDocumentPurge(
  rows: readonly BookingDocumentRow[],
  facts: BookingRetentionFacts,
  fiscalYears: number | null,
  now: Date,
): DocumentPurgePlan {
  const fiscal = rows.filter((row) => FISCAL_DOCUMENT_TYPES.includes(row.type));
  const latestFiscalAt = fiscal.reduce<Date | null>(
    (latest, row) =>
      latest === null || row.generatedAt > latest ? row.generatedAt : latest,
    null,
  );
  const due = rows.flatMap((row) => {
    const reason = documentPurgeReason(row, facts, latestFiscalAt, fiscalYears, now);
    return reason === null ? [] : [{ ...row, reason }];
  });
  const dueIds = new Set(due.map((row) => row.id));
  const files = [...new Set(due.map((row) => row.storageKey))].filter((key) =>
    rows.every((row) => row.storageKey !== key || dueIds.has(row.id)),
  );
  return { files, rows: due };
}

/** True when the scan deletes a proof of transfer: every status follows the invoice (D3a). */
export function proofPurgeDue(
  proof: { createdAt: Date },
  fiscalYears: number | null,
  now: Date,
): boolean {
  return fiscalAgePassed(proof.createdAt, fiscalYears, now);
}
