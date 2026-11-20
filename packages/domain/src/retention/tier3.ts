import { JOB_STATUSES } from '../supplier/resources';
import { isFinishedJob, workerPayoutState } from '../worker/earnings';
import { addDays, addMonths } from './retention';

/**
 * PII Tier 3 (`docs/schema-pii-tier3.md`, approved T1a–T6a): retention for
 * supplier applications, import batches and off-boarded suppliers. Pure: the
 * daily retention scan reads the rows and applies these rules. The ages are
 * fixed here (T6a) and wait on counsel like the traveler lifecycle's.
 */

/** Days after its review before an approved or rejected application is deleted (T1a). */
export const REVIEWED_APPLICATION_RETENTION_DAYS = 90;
/** Months after it arrived before an application nobody reviewed is deleted (T1a). */
export const UNREVIEWED_APPLICATION_RETENTION_MONTHS = 12;
/** Days after its last change before an import batch is deleted, whatever its status (T2a). */
export const IMPORT_BATCH_RETENTION_DAYS = 30;
/** Days between off-boarding a supplier and erasing them; off-boarding can be cancelled until then (T3a). */
export const SUPPLIER_ERASURE_GRACE_DAYS = 30;

export interface ApplicationRetentionFacts {
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  reviewedAt: Date | null;
  createdAt: Date;
}

/**
 * True when the scan should delete the application: 90 days after an approval
 * or rejection, or 12 months after arrival when nobody reviewed it.
 */
export function applicationPurgeDue(
  application: ApplicationRetentionFacts,
  now: Date,
): boolean {
  if (application.status !== 'PENDING' && application.reviewedAt) {
    return now >= addDays(application.reviewedAt, REVIEWED_APPLICATION_RETENTION_DAYS);
  }
  return now >= addMonths(application.createdAt, UNREVIEWED_APPLICATION_RETENTION_MONTHS);
}

/** True when the scan should delete the import batch (30 days after its last change). */
export function importBatchPurgeDue(batch: { updatedAt: Date }, now: Date): boolean {
  return now >= addDays(batch.updatedAt, IMPORT_BATCH_RETENTION_DAYS);
}

/** When an off-boarded supplier is erased. */
export function supplierEraseAt(offboardedAt: Date): Date {
  return addDays(offboardedAt, SUPPLIER_ERASURE_GRACE_DAYS);
}

export interface SupplierErasureFacts {
  /** The worker account's `deactivatedAt`: set by off-boarding. */
  offboardedAt: Date | null;
  /** The worker account's `anonymizedAt`: set once by erasure. */
  erasedAt: Date | null;
}

/** True when an off-boarded supplier's grace has run out and they are not erased yet. */
export function supplierErasureDue(facts: SupplierErasureFacts, now: Date): boolean {
  return (
    facts.offboardedAt !== null &&
    facts.erasedAt === null &&
    now >= supplierEraseAt(facts.offboardedAt)
  );
}

export type SupplierRetentionState = 'ACTIVE' | 'OFFBOARDED' | 'ERASED';

export function supplierRetentionState(
  facts: SupplierErasureFacts,
): SupplierRetentionState {
  if (facts.erasedAt) return 'ERASED';
  if (facts.offboardedAt) return 'OFFBOARDED';
  return 'ACTIVE';
}

/** A job of the supplier's, as off-boarding reads it. */
export interface OffboardingJob {
  status: string;
  reservationStatus: string;
  endsAt: Date;
  payoutCents: number;
  payoutStatus: string;
}

export interface OffboardingFacts extends SupplierErasureFacts {
  jobs: OffboardingJob[];
  /** Active catalog items that name the supplier. */
  activeCatalogItems: number;
}

/** Why off-boarding is refused (T4a), in the order the desk lists them. */
export const OFFBOARD_REFUSALS = [
  'ALREADY_OFFBOARDED',
  'ERASED',
  'OPEN_OFFER',
  'JOB_NOT_ENDED',
  'UNPAID_JOB',
  'ACTIVE_CATALOG_ITEM',
] as const;
export type OffboardRefusal = (typeof OFFBOARD_REFUSALS)[number];

/**
 * Every reason the supplier cannot be off-boarded now (T4a): an open offer, a
 * taken job whose service has not ended, a finished job not yet paid (owed
 * or failed), or an active catalog item naming them. Empty when they can.
 */
export function offboardRefusals(facts: OffboardingFacts, now: Date): OffboardRefusal[] {
  if (facts.erasedAt) return ['ERASED'];
  if (facts.offboardedAt) return ['ALREADY_OFFBOARDED'];
  const refusals: OffboardRefusal[] = [];
  const live = facts.jobs.filter((job) => job.reservationStatus !== 'CANCELLED');
  if (live.some((job) => job.status === 'OFFERED')) refusals.push('OPEN_OFFER');
  if (
    live.some(
      (job) =>
        (JOB_STATUSES as readonly string[]).includes(job.status) &&
        job.endsAt.getTime() > now.getTime(),
    )
  ) {
    refusals.push('JOB_NOT_ENDED');
  }
  if (
    facts.jobs.some(
      (job) =>
        isFinishedJob(job, now) &&
        job.payoutCents > 0 &&
        workerPayoutState(job.payoutStatus) !== 'PAID',
    )
  ) {
    refusals.push('UNPAID_JOB');
  }
  if (facts.activeCatalogItems > 0) refusals.push('ACTIVE_CATALOG_ITEM');
  return refusals;
}

/**
 * The audit actions that can carry a supplier's personal data, with the
 * metadata keys erasure strips from them (T5a). Erasure applies them to the
 * rows about the supplier's profile or account and the rows the worker wrote;
 * the action, actor, entity and time stay. Every audit action written about a
 * supplier or by a worker is listed, with `[]` when nothing in it is personal,
 * so a new action has to be classified here (the API test reads the source
 * for the actions; a new key on a listed action is the author's to add).
 */
export const SUPPLIER_AUDIT_PERSONAL_KEYS: Readonly<Record<string, readonly string[]>> = {
  'supplier.verification': ['reason'],
  'supplier.offboarded': ['reason'],
  'supplier.offboarding_cancelled': [],
  'supplier.payout_method_set': [],
  'supplier.payout_recorded': [],
  'supplier.resources_confirmed': [],
  'supplier.availability_set': ['reason'],
  'supplier.credential_uploaded': [],
  'supplier.credential_viewed': [],
  'supplier.credential_approved': [],
  'supplier.credential_rejected': ['reason'],
  'supplier.identity_checked': [],
  'supplier.vehicle_updated': ['previous', 'next'],
  'supplier.vehicle_requested': ['requested', 'replaced'],
  'supplier.vehicle_approved': ['previous', 'next'],
  'supplier.vehicle_rejected': ['requested', 'reason'],
  'dispatch.accept': [],
  'dispatch.decline': ['reason'],
  'dispatch.offer': [],
  'dispatch.reassign': [],
  'dispatch.timeout': [],
  'auth.worker_code_sent': [],
  'auth.worker_code_issued': [],
  'auth.worker_code_used': [],
  'auth.worker_code_voided': [],
  'auth.worker_signed_out': [],
  'incident.reported': [],
  'service_item.step_recorded': [],
  'service_item.brief_updated': [],
};

/**
 * The metadata without the action's personal keys, or undefined when there is
 * nothing to change (the caller skips the write). An action not listed keeps
 * its metadata.
 */
export function stripSupplierAuditMetadata(
  action: string,
  metadata: unknown,
): Record<string, unknown> | undefined {
  const keys = SUPPLIER_AUDIT_PERSONAL_KEYS[action];
  if (!keys || keys.length === 0) return undefined;
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata))
    return undefined;
  const entries = Object.entries(metadata as Record<string, unknown>);
  if (!entries.some(([key]) => keys.includes(key))) return undefined;
  return Object.fromEntries(entries.filter(([key]) => !keys.includes(key)));
}

/** The placeholders erasure writes into the profile's two required fields. */
export function erasedSupplierPlaceholders(profileId: string): {
  primaryPhone: string;
  rtnLicenseNumber: string;
} {
  return { primaryPhone: '', rtnLicenseNumber: `erased-${profileId}` };
}
