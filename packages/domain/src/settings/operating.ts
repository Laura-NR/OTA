import type { DispatchTimers } from '../dispatch/policy';
import {
  DEFAULT_DISPLAY_CURRENCY_SWITCHES,
  FX_SPREAD_PERCENT,
  type DisplayCurrencySwitches,
  type FxLockPoint,
} from '../money/display-currency';
import { UserRole } from '../reservation/status';
import { DEFAULT_FEATURE_FLAGS, type FeatureFlagValues } from './features';
import { STAFF_IDLE_LOCK_MINUTES } from './idle-lock';
import type { IpAllowlistEntry } from './ip-allowlist';
import { OVERRIDE_EXPIRY_HOURS } from './overrides';

/**
 * M9 operating thresholds (`docs/schema-m9-settings.md` D1–D3, Q13). The
 * numbers the desk refers to live in one document, versioned in the
 * database; the domain functions take them as parameters, and these defaults
 * are the values the code ran on before M9. The payment window, the refund
 * limits and the feature flags default to the tenant manifest instead, which
 * the API merges in.
 */

export const ADVISORY_DUAL_APPROVAL_LEVELS = ['CAUTION', 'CRITICAL'] as const;
export type AdvisoryDualApprovalLevel = (typeof ADVISORY_DUAL_APPROVAL_LEVELS)[number];

/**
 * The manifest sections the desk may override at runtime
 * (`docs/schema-m9-business-terms.md` B1a). `cardFeePercent` is the manifest's
 * `payments.cardFeePercent`; the rest are top-level sections.
 */
export const BUSINESS_TERM_SECTIONS = [
  'pricing',
  'policies',
  'proposals',
  'customBuilder',
  'concierge',
  'workerPayouts',
  'cardFeePercent',
  'emergencyContacts',
] as const;
export type BusinessTermSection = (typeof BUSINESS_TERM_SECTIONS)[number];

/**
 * The overridden sections, each replacing the manifest's whole (B3a); a
 * section left out follows the file. The API validates each section with the
 * manifest's own schema (`@ota/config`), which the domain does not import.
 */
export type BusinessTermsOverlay = Readonly<
  Partial<Record<BusinessTermSection, unknown>>
>;

export interface OperatingThresholds extends FeatureFlagValues, DisplayCurrencySwitches {
  /** Minutes a worker has to accept a standard offer. */
  dispatchTimeoutMinutes: number;
  /** Minutes for an offer when arrival is within the short-notice window. */
  shortNoticeTimeoutMinutes: number;
  /** Hours before arrival under which the short-notice timer applies. */
  shortNoticeWindowHours: number;
  /** Share of an offer's timer, in percent, at which the desk sees amber. */
  amberPercent: number;
  /** Hours to make the first payment once the link is sent (M4). */
  paymentWindowHours: number;
  /** A refund up to this amount needs one approver (M4 D7). */
  refundSingleUpTo: number;
  /** Up to this amount two approvers; above it a Super Admin. */
  refundDualUpTo: number;
  /** Days before a credential's expiry from which auto-dispatch pauses. */
  credentialExpiryWindowDays: number;
  /** The lowest advisory severity that needs two approvals (M7). */
  advisoryDualApprovalFrom: AdvisoryDualApprovalLevel;
  /** Months after the latest completion before the keep-alive notice. */
  retentionTriggerMonths: number;
  /** Days a traveler has to answer the notice before anonymization. */
  retentionGraceDays: number;
  /**
   * Years invoices and proofs of transfer are kept after the end of their
   * year (`docs/pii-tier2-plan.md` D4a); null, "not set", keeps them all.
   */
  fiscalDocumentRetentionYears: number | null;
  /** Days after which a resources confirmation is stale (M6). */
  resourcesStaleDays: number;
  /** Acceptance, in percent, below which auto-dispatch skips a supplier. */
  reliabilityFloorPercent: number;
  /** Answered offers before the floor applies. */
  reliabilityMinAnswered: number;
  /** Business days after a job ends before it is paid (`docs/schema-w-earnings.md` E4). */
  payoutBusinessDays: number;
  /** Hours the desk has to answer an event request (M10 D7). */
  conciergeAnswerHours: number;
  /** Staff must sign in with a passkey (`docs/schema-m9-passkeys.md` P1). */
  staffPasskeysRequired: boolean;
  /** Minutes with no input before a staff desk session locks (`docs/schema-m9-idle-lock.md` L6). */
  staffIdleLockMinutes: number;
  /** Email staff on a sign-in from a device not seen before (`docs/schema-m9-new-device-email.md` N5). */
  staffNewDeviceEmail: boolean;
  /** Super Admins sign in only from the list below (`docs/schema-m9-ip-allowlist.md` I5, I7). */
  superAdminIpAllowlistOn: boolean;
  /** The addresses and ranges a Super Admin may sign in from (I5). */
  superAdminIpAllowlist: IpAllowlistEntry[];
  /** Hours a permission override lasts once approved (`docs/schema-m9-permission-overrides.md` O5). */
  overrideExpiryHours: number;
  /** Percent added to the reference rate for display currencies (`docs/schema-m9-display-currencies.md` C5). */
  fxSpreadPercent: number;
  /** When a booking locks its display rate (C6). */
  fxLockAt: FxLockPoint;
  /** Business terms over the manifest; empty follows the file throughout. */
  terms: BusinessTermsOverlay;
}

/** A threshold or flag: every key of the document but the business terms. */
export type ThresholdKey = Exclude<keyof OperatingThresholds, 'terms'>;

export const DEFAULT_OPERATING_THRESHOLDS: OperatingThresholds = {
  dispatchTimeoutMinutes: 120,
  shortNoticeTimeoutMinutes: 30,
  shortNoticeWindowHours: 48,
  amberPercent: 75,
  paymentWindowHours: 48,
  refundSingleUpTo: 500,
  refundDualUpTo: 2000,
  credentialExpiryWindowDays: 30,
  advisoryDualApprovalFrom: 'CRITICAL',
  retentionTriggerMonths: 6,
  retentionGraceDays: 30,
  // Counsel names the age (D2a); until then nothing fiscal is deleted.
  fiscalDocumentRetentionYears: null,
  resourcesStaleDays: 7,
  reliabilityFloorPercent: 85,
  reliabilityMinAnswered: 5,
  // The W-Earnings board's sample, a placeholder until the owner gives the real one.
  payoutBusinessDays: 5,
  conciergeAnswerHours: 48,
  staffPasskeysRequired: false,
  staffIdleLockMinutes: STAFF_IDLE_LOCK_MINUTES,
  staffNewDeviceEmail: true,
  superAdminIpAllowlistOn: false,
  superAdminIpAllowlist: [],
  overrideExpiryHours: OVERRIDE_EXPIRY_HOURS.default,
  ...DEFAULT_DISPLAY_CURRENCY_SWITCHES,
  fxSpreadPercent: FX_SPREAD_PERCENT.default,
  fxLockAt: 'DEPOSIT',
  ...DEFAULT_FEATURE_FLAGS,
  terms: {},
};

export const OPERATING_THRESHOLD_KEYS = Object.keys(DEFAULT_OPERATING_THRESHOLDS).filter(
  (key) => key !== 'terms',
) as ThresholdKey[];

export type ThresholdsIssue =
  | 'REFUND_DUAL_BELOW_SINGLE'
  | 'SHORT_NOTICE_NOT_SHORTER'
  | 'IP_ALLOWLIST_EMPTY'
  | 'NOTHING_CHANGED';

/**
 * Why a proposed document cannot be applied, beyond each value's own bounds
 * (those are the schema's): the refund limits rise, the short-notice timer is
 * the shorter one, the IP allowlist is not on without an entry, and a
 * proposal changes something.
 */
export function thresholdsIssues(
  next: OperatingThresholds,
  current: OperatingThresholds,
): ThresholdsIssue[] {
  const issues: ThresholdsIssue[] = [];
  if (next.refundDualUpTo < next.refundSingleUpTo)
    issues.push('REFUND_DUAL_BELOW_SINGLE');
  if (next.shortNoticeTimeoutMinutes >= next.dispatchTimeoutMinutes) {
    issues.push('SHORT_NOTICE_NOT_SHORTER');
  }
  if (next.superAdminIpAllowlistOn && next.superAdminIpAllowlist.length === 0) {
    issues.push('IP_ALLOWLIST_EMPTY');
  }
  if (
    changedThresholds(current, next).length === 0 &&
    changedTermSections(current.terms, next.terms).length === 0
  ) {
    issues.push('NOTHING_CHANGED');
  }
  return issues;
}

/**
 * The thresholds and flags whose value differs between two documents, in
 * document order; the business terms are `changedTermSections`. A list (the
 * IP allowlist) differs when any entry or their order does.
 */
export function changedThresholds(
  before: OperatingThresholds,
  after: OperatingThresholds,
): ThresholdKey[] {
  return OPERATING_THRESHOLD_KEYS.filter((key) => !sameValue(before[key], after[key]));
}

/**
 * The business-term sections whose override differs, in `BUSINESS_TERM_SECTIONS`
 * order: one added, removed ("back to the file") or changed anywhere inside.
 */
export function changedTermSections(
  before: BusinessTermsOverlay,
  after: BusinessTermsOverlay,
): BusinessTermSection[] {
  return BUSINESS_TERM_SECTIONS.filter(
    (section) => canonicalJson(before[section]) !== canonicalJson(after[section]),
  );
}

/** JSON with object keys sorted, so two equal values compare equal whatever their key order. */
function canonicalJson(value: unknown): string {
  return (
    JSON.stringify(value, (_key, inner: unknown) =>
      inner && typeof inner === 'object' && !Array.isArray(inner)
        ? Object.fromEntries(
            Object.entries(inner as Record<string, unknown>).sort(([a], [b]) =>
              a < b ? -1 : a > b ? 1 : 0,
            ),
          )
        : inner,
    ) ?? 'undefined'
  );
}

function sameValue(a: unknown, b: unknown): boolean {
  if (!Array.isArray(a) || !Array.isArray(b)) return a === b;
  return a.length === b.length && a.every((item, index) => sameEntry(item, b[index]));
}

/** Entries of a list are flat objects; compared by their fields, not key order. */
function sameEntry(a: unknown, b: unknown): boolean {
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) {
    return a === b;
  }
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = Object.keys(left);
  return (
    keys.length === Object.keys(right).length &&
    keys.every((key) => left[key] === right[key])
  );
}

export const SETTINGS_VERSION_STATUSES = [
  'PROPOSED',
  'APPLIED',
  'REJECTED',
  'WITHDRAWN',
] as const;
export type SettingsVersionStatus = (typeof SETTINGS_VERSION_STATUSES)[number];

export type SettingsDecision = 'APPLY' | 'REJECT' | 'WITHDRAW';

export type SettingsDecisionRefusal =
  'NOT_PENDING' | 'ROLE' | 'OWN_PROPOSAL' | 'NOT_PROPOSER';

/**
 * Why this person cannot take this decision on a version, or null (D3). Only
 * a pending version is decided; a Super Admin other than the proposer applies
 * or rejects it; only the proposer withdraws it.
 */
export function settingsDecisionRefusal(
  version: { status: SettingsVersionStatus; proposedById: string | null },
  actor: { id: string; role: string },
  decision: SettingsDecision,
): SettingsDecisionRefusal | null {
  if (version.status !== 'PROPOSED') return 'NOT_PENDING';
  if (actor.role !== UserRole.SuperAdmin) return 'ROLE';
  if (decision === 'WITHDRAW') {
    return version.proposedById === actor.id ? null : 'NOT_PROPOSER';
  }
  return version.proposedById === actor.id ? 'OWN_PROPOSAL' : null;
}

const MINUTE_MS = 60 * 1000;

/** The dispatch timers as `resolveDispatchTimeoutMs` reads them. */
export function dispatchTimerPolicy(thresholds: OperatingThresholds): DispatchTimers {
  return {
    standardMs: thresholds.dispatchTimeoutMinutes * MINUTE_MS,
    shortNoticeMs: thresholds.shortNoticeTimeoutMinutes * MINUTE_MS,
    shortNoticeWindowMs: thresholds.shortNoticeWindowHours * 60 * MINUTE_MS,
  };
}
