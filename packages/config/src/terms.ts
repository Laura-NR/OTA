import { z } from 'zod';

/*
 * The business terms' schemas (`docs/schema-m9-business-terms.md`): the
 * manifest sections the desk may override at runtime. This module reads no
 * files, so the desk's forms check a section in the browser with the same
 * rules as the manifest and the API (`@ota/config/terms`).
 */

/**
 * Duty-of-care contacts injected into generated vouchers and work orders
 * (spec §4.4, §8.1). Agency-specific, so they live in the tenant manifest.
 */
export const emergencyContactSchema = z.object({
  label: z.string().min(1),
  phone: z.string().min(1),
});

export type EmergencyContact = z.infer<typeof emergencyContactSchema>;

/**
 * M4 D6: the card surcharge in percent. 0 until counsel sets it: EU rules
 * restrict surcharges on consumer cards issued in the EEA (PSD2 art. 62(4)).
 */
export const cardFeePercentSchema = z.number().min(0).max(10);

/**
 * A child's rate as a fraction of the adult price, up to an inclusive age
 * (M1 decision D4: agency-wide terms live in the manifest). No band, no
 * discount: a child then pays the adult rate.
 */
export const childBandSchema = z.object({
  maxAge: z.number().int().min(0).max(17),
  rate: z.number().min(0).max(1),
});

export type ChildBandConfig = z.infer<typeof childBandSchema>;

/**
 * A fee every package booking carries (a tourist card, a service fee). The
 * label is frozen onto the booking's price lines and printed on the invoice.
 */
export const bookingFeeSchema = z.object({
  label: z.string().min(1),
  unit: z.enum(['PER_PERSON', 'PER_BOOKING']),
  amount: z.number().nonnegative(),
});

export type BookingFeeConfig = z.infer<typeof bookingFeeSchema>;

export const pricingSchema = z.object({
  childBands: z.array(childBandSchema).default([]),
  fees: z.array(bookingFeeSchema).default([]),
});

export type PricingConfig = z.infer<typeof pricingSchema>;

/**
 * A deposit plan (M4 D2): the share paid first, offered only when departure is
 * further away than `minDaysBeforeDeparture`; the balance falls due
 * `balanceDaysBeforeDeparture` days before departure.
 */
export const depositPolicySchema = z
  .object({
    percent: z.number().gt(0).lt(100),
    minDaysBeforeDeparture: z.number().int().min(0),
    balanceDaysBeforeDeparture: z.number().int().min(0),
  })
  .refine((plan) => plan.balanceDaysBeforeDeparture < plan.minDaysBeforeDeparture, {
    message: 'The balance must fall due after the deposit window',
    params: { kind: 'balanceAfterDeposit' },
  });

/** From `fromDays` before departure, the share of what was paid that is kept, plus a fixed fee. */
export const cancellationBandSchema = z.object({
  fromDays: z.number().int().min(0),
  keepPercent: z.number().min(0).max(100),
  fee: z.number().nonnegative().default(0),
});

export const cancellationScaleSchema = z.object({
  bands: z.array(cancellationBandSchema).min(1),
});

/**
 * The agency's payment terms by policy key (M1 D4, M4 D2): a package names a
 * deposit plan and a cancellation scale by key, and these keys are the known
 * ones the publish checks accept.
 */
export const policiesSchema = z.object({
  deposit: z.record(z.string(), depositPolicySchema).default({}),
  cancellation: z.record(z.string(), cancellationScaleSchema).default({}),
});

export type PoliciesConfig = z.infer<typeof policiesSchema>;

/**
 * M5: the desk's proposal terms. The planning fee is transparency copy (it is
 * never added to the amount due); validity and response time are sample
 * placeholders until the owner confirms them.
 */
export const proposalsSchema = z.object({
  validityDays: z.number().int().positive().default(21),
  responseHours: z.number().int().positive().default(4),
  planningFee: z.number().nonnegative().default(140),
  defaultDepositPolicy: z.string().min(1).nullable().default('standard'),
  defaultCancellationPolicy: z.string().min(1).nullable().default('standard'),
});

export type ProposalsConfig = z.infer<typeof proposalsSchema>;

/**
 * The custom builder's choices and the rates behind its estimate (Custom
 * board). Keys name the options (their words live in the message catalogs);
 * every price is per person unless the key says per group. The estimate is a
 * range for orientation: the desk's proposal is the price.
 */
export const customBuilderSchema = z
  .object({
    /** `placeholder` shows the sample-content notice next to the estimate. */
    status: z.enum(['placeholder', 'published']).default('placeholder'),
    currency: z.string().length(3).default('EUR'),
    transports: z
      .array(
        z.object({ key: z.string().min(1), pricePerPersonDay: z.number().nonnegative() }),
      )
      .min(1),
    stayStyles: z
      .array(
        z.object({ key: z.string().min(1), pricePerNight: z.number().nonnegative() }),
      )
      .min(1),
    defaultStayStyle: z.string().min(1),
    guiding: z.object({
      sharedPerPersonDay: z.number().nonnegative(),
      privatePerGroupDay: z.number().nonnegative(),
    }),
    interpreterPerGroupDay: z.number().nonnegative(),
    offsetPerNight: z.number().nonnegative(),
    feePercent: z.number().min(0).max(100),
    /** The estimate shows the total ± this share. */
    spreadPercent: z.number().min(0).max(50).default(6),
  })
  .refine(
    (builder) =>
      builder.stayStyles.some((style) => style.key === builder.defaultStayStyle),
    {
      message: 'defaultStayStyle must be one of stayStyles',
      path: ['defaultStayStyle'],
      params: { kind: 'defaultStayStyle' },
    },
  );

export type CustomBuilderConfig = z.infer<typeof customBuilderSchema>;

/**
 * M10 D8: the ticket concierge's terms. The fee is per ticket and frozen on a
 * request when the desk confirms its seats; the fall-through rule and the
 * confirmation wording are tenant copy (`tenant/messages`), not numbers.
 */
export const conciergeSchema = z.object({
  /** `placeholder` shows the sample-content notice next to the terms. */
  status: z.enum(['placeholder', 'published']).default('placeholder'),
  currency: z.string().length(3).default('EUR'),
  feePerSeat: z.number().nonnegative().default(0),
  /** At most 8, the database's cap on one request. */
  maxSeats: z.number().int().min(1).max(8).default(8),
  /** Days to pay seats confirmed after the price locked (D6). */
  ticketPaymentDays: z.number().int().min(1).max(60).default(7),
});

export type ConciergeConfig = z.infer<typeof conciergeSchema>;

/** One weekly window when the office pays workers, Havana time. */
export const payoutSessionSchema = z
  .object({
    /** ISO weekday: 1 is Monday, 7 is Sunday. */
    weekday: z.number().int().min(1).max(7),
    from: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    to: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  })
  .refine((session) => session.from < session.to, {
    message: 'A payout session ends after it starts',
    params: { kind: 'sessionOrder' },
  });

/**
 * W-Earnings E4 (`docs/schema-w-earnings.md`): where and when the office pays
 * workers. The business days before a job is paid are an operating threshold
 * (`payoutBusinessDays`). No sessions means the app shows no next pay day.
 */
export const workerPayoutsSchema = z.object({
  /** `placeholder` marks the hours and place as samples, not the agency's. */
  status: z.enum(['placeholder', 'published']).default('placeholder'),
  /** Where cash is collected, as the worker reads it ("oficina Vedado"). */
  office: z.string().min(1).nullable().default(null),
  sessions: z.array(payoutSessionSchema).default([]),
});

export type WorkerPayoutsConfig = z.infer<typeof workerPayoutsSchema>;

/**
 * The business terms the desk may override at runtime
 * (`docs/schema-m9-business-terms.md` B1a), each with the manifest's own
 * schema, so a desk change meets the same bounds as the file. The keys follow
 * `BUSINESS_TERM_SECTIONS` in `@ota/domain`; `cardFeePercent` is
 * `payments.cardFeePercent`.
 */
export const businessTermsSchema = z.object({
  pricing: pricingSchema,
  policies: policiesSchema,
  proposals: proposalsSchema,
  customBuilder: customBuilderSchema.nullable(),
  concierge: conciergeSchema,
  workerPayouts: workerPayoutsSchema,
  cardFeePercent: cardFeePercentSchema,
  emergencyContacts: z.array(emergencyContactSchema),
});

export type BusinessTerms = z.infer<typeof businessTermsSchema>;
export type BusinessTermsSection = keyof BusinessTerms;

/** The overridden sections only (B3a): a section left out follows the file. */
export type BusinessTermsOverlayConfig = Partial<BusinessTerms>;

/**
 * What travelers' pages read (B6a): every term but where and when the office
 * pays workers, which only workers and the desk read, signed in.
 */
export const publicBusinessTermsSchema = businessTermsSchema.omit({
  workerPayouts: true,
});
export type PublicBusinessTerms = z.infer<typeof publicBusinessTermsSchema>;

/** A section of an override that fails the manifest's schema, for the desk. */
export interface BusinessTermsIssue {
  section: string;
  /** Inside the section, `bands.0.fromDays`; empty for the section itself. */
  path: string;
  message: string;
}

/**
 * Parse a stored or proposed override section by section: the sections that
 * pass, and an issue for each one that does not (or is not editable at all),
 * so one bad section never hides the others.
 */
export function parseBusinessTermsOverlay(raw: unknown): {
  overlay: BusinessTermsOverlayConfig;
  issues: BusinessTermsIssue[];
} {
  const overlay: Record<string, unknown> = {};
  const issues: BusinessTermsIssue[] = [];
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return { overlay, issues: [{ section: '', path: '', message: 'Not an object' }] };
  }
  const shape = businessTermsSchema.shape as Record<string, z.ZodType>;
  for (const [section, value] of Object.entries(raw)) {
    const schema = shape[section];
    if (!schema) {
      issues.push({ section, path: '', message: 'Not an editable business term' });
      continue;
    }
    if (value === undefined) continue;
    const parsed = schema.safeParse(value);
    if (parsed.success) {
      overlay[section] = parsed.data;
    } else {
      issues.push(
        ...parsed.error.issues.map((issue) => ({
          section,
          path: issue.path.join('.'),
          message: issue.message,
        })),
      );
    }
  }
  return { overlay: overlay as BusinessTermsOverlayConfig, issues };
}

/** The travelers' share of the terms (B6a). */
export function publicBusinessTerms(terms: BusinessTerms): PublicBusinessTerms {
  return {
    pricing: terms.pricing,
    policies: terms.policies,
    proposals: terms.proposals,
    customBuilder: terms.customBuilder,
    concierge: terms.concierge,
    cardFeePercent: terms.cardFeePercent,
    emergencyContacts: terms.emergencyContacts,
  };
}

/**
 * Why a value fails its section's rule, as a stable kind the desk words in
 * its own language: `min`/`max` are inclusive bounds and `above`/`below`
 * exclusive ones, with the bound in `limit`; `length` is a string's exact
 * length; `format` is a pattern (the payout sessions' HH:MM). The last three
 * are the sections' own rules.
 */
export type TermIssueKind =
  | 'number'
  | 'integer'
  | 'required'
  | 'min'
  | 'above'
  | 'max'
  | 'below'
  | 'minItems'
  | 'length'
  | 'format'
  | 'choice'
  | 'balanceAfterDeposit'
  | 'defaultStayStyle'
  | 'sessionOrder'
  | 'invalid';

export interface TermIssue {
  /** Inside the section, `childBands.0.rate`; empty for the section itself. */
  path: string;
  kind: TermIssueKind;
  limit?: number;
  /** The schema's own English message, for a kind the desk does not word. */
  message: string;
}

const RULE_KINDS: readonly TermIssueKind[] = [
  'balanceAfterDeposit',
  'defaultStayStyle',
  'sessionOrder',
];

function issueKind(issue: z.core.$ZodIssue): Pick<TermIssue, 'kind' | 'limit'> {
  switch (issue.code) {
    case 'invalid_type':
      return {
        kind:
          issue.expected === 'int'
            ? 'integer'
            : issue.expected === 'number'
              ? 'number'
              : 'required',
      };
    case 'too_small':
      if (issue.origin === 'number') {
        return { kind: issue.inclusive ? 'min' : 'above', limit: Number(issue.minimum) };
      }
      if (issue.origin === 'array')
        return { kind: 'minItems', limit: Number(issue.minimum) };
      return issue.exact
        ? { kind: 'length', limit: Number(issue.minimum) }
        : { kind: 'required' };
    case 'too_big':
      if (issue.origin === 'number') {
        return { kind: issue.inclusive ? 'max' : 'below', limit: Number(issue.maximum) };
      }
      return issue.exact
        ? { kind: 'length', limit: Number(issue.maximum) }
        : { kind: 'invalid' };
    case 'invalid_format':
      return { kind: 'format' };
    case 'invalid_value':
      return { kind: 'choice' };
    case 'custom': {
      const kind = (issue.params as { kind?: unknown } | undefined)?.kind;
      return {
        kind: RULE_KINDS.includes(kind as TermIssueKind)
          ? (kind as TermIssueKind)
          : 'invalid',
      };
    }
    default:
      return { kind: 'invalid' };
  }
}

/**
 * Check one business-term section as the desk's form holds it, with the rules
 * the API applies on propose (`parseBusinessTermsOverlay`). A number field
 * the person left empty or mistyped is `NaN` and comes back as `number`.
 */
export function termSectionIssues(
  section: BusinessTermsSection,
  value: unknown,
): TermIssue[] {
  const parsed = businessTermsSchema.shape[section].safeParse(value);
  if (parsed.success) return [];
  return parsed.error.issues.map((issue) => ({
    path: issue.path.join('.'),
    ...issueKind(issue),
    message: issue.message,
  }));
}
