'use client';

import { termSectionIssues, type BusinessTerms, type TermIssue } from '@ota/config/terms';
import {
  BUSINESS_TERM_SECTIONS,
  changedTermSections,
  type BusinessTermSection,
  type BusinessTermsOverlay,
  type OperatingThresholds,
} from '@ota/domain';
import type { SettingsVersionDto } from '@ota/schemas';
import { Alert, Button, Field, Textarea } from '@ota/ui';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useId, useMemo, useState, type FormEvent } from 'react';

import { apiRequest } from '@/lib/client-api';
import { ApiError } from '@/lib/errors';

import { TermSectionForm } from './term-section-form';
import { TermSummary } from './term-summary';

export interface TermsProposalProps {
  /** The document in force, its `terms` the applied overrides. */
  current: OperatingThresholds;
  /** Each section as the manifest file has it. */
  file: Record<string, unknown>;
  /** Each section in force: the file, or the applied override. */
  inForce: Record<string, unknown>;
  pending: SettingsVersionDto | null;
  actorId: string;
}

type Builder = NonNullable<BusinessTerms['customBuilder']>;

/** What the builder switch turns on when neither the file nor the desk has a builder. */
const EMPTY_BUILDER: Builder = {
  status: 'placeholder',
  currency: 'EUR',
  transports: [],
  stayStyles: [],
  defaultStayStyle: '',
  guiding: { sharedPerPersonDay: Number.NaN, privatePerGroupDay: Number.NaN },
  interpreterPerGroupDay: Number.NaN,
  offsetPerNight: Number.NaN,
  feePercent: Number.NaN,
  spreadPercent: 6,
};

function same(section: BusinessTermSection, a: unknown, b: unknown): boolean {
  return changedTermSections({ [section]: a }, { [section]: b }).length === 0;
}

/**
 * A-Settings' business-terms changes (`docs/schema-m9-business-terms.md`), for
 * Super Admins. Each section is a form checked with the manifest's own rules
 * as the person types (`termSectionIssues`); a changed section replaces the
 * file's whole, and "Back to the file" drops the override (B3a). The API
 * checks every changed section again and refuses to remove a policy still in
 * use. It rides on the same proposal as the thresholds (B2a): one waits at a
 * time, a second Super Admin applies or rejects it, and its author may
 * withdraw it.
 */
export function TermsProposal({
  current,
  file,
  inForce,
  pending,
  actorId,
}: TermsProposalProps) {
  const t = useTranslations('backoffice.settings.terms');
  const th = useTranslations('backoffice.settings.thresholds');
  const why = useTranslations('backoffice.unavailable');
  const router = useRouter();
  const id = useId();
  const [overlay, setOverlay] = useState<BusinessTermsOverlay>(current.terms);
  const [drafts, setDrafts] = useState<Record<string, unknown>>(() =>
    Object.fromEntries(
      BUSINESS_TERM_SECTIONS.map((section) => [section, inForce[section]]),
    ),
  );
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const issues = useMemo(
    () =>
      Object.fromEntries(
        BUSINESS_TERM_SECTIONS.map((section) => [
          section,
          termSectionIssues(section, drafts[section]),
        ]),
      ) as Record<BusinessTermSection, TermIssue[]>,
    [drafts],
  );

  const label = (section: string) =>
    (BUSINESS_TERM_SECTIONS as readonly string[]).includes(section)
      ? t(`sections.${section as BusinessTermSection}`)
      : section;

  async function act(path: string, body?: unknown) {
    setBusy(true);
    setError(null);
    try {
      await apiRequest(path, {
        method: 'POST',
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      router.refresh();
    } catch (actionError) {
      const details =
        actionError instanceof ApiError
          ? (actionError.details as
              | {
                  issues?: unknown;
                  policies?: unknown;
                  termErrors?: { section: string; path: string; message: string }[];
                }
              | undefined)
          : undefined;
      const refusals = Array.isArray(details?.issues) ? details.issues : [];
      setError(
        refusals.includes('POLICY_IN_USE') && Array.isArray(details?.policies)
          ? t('policyInUse', { list: details.policies.join(', ') })
          : refusals.includes('TERMS_INVALID') && details?.termErrors
            ? t('refused', {
                list: details.termErrors
                  .map(
                    (issue) =>
                      `${label(issue.section)}${issue.path ? ` › ${issue.path}` : ''}: ${issue.message}`,
                  )
                  .join('; '),
              })
            : actionError instanceof Error
              ? actionError.message
              : th('failed'),
      );
    } finally {
      setBusy(false);
    }
  }

  if (pending) {
    if (pending.termChanges.length === 0) {
      return (
        <Alert>
          {t('pendingElsewhere', { version: pending.version })}{' '}
          <Link className="font-medium underline" href="/settings?tab=thresholds">
            {t('thresholdsLink')}
          </Link>
        </Alert>
      );
    }
    const mine = pending.proposedById === actorId;
    const proposed = pending.values.terms as BusinessTermsOverlay;
    return (
      <section
        aria-labelledby={`${id}-pending`}
        className="flex flex-col gap-3 rounded-lg border border-warning-500 bg-warning-100 px-5 py-4"
      >
        <h3 id={`${id}-pending`} className="text-h4">
          {th('pendingTitle', { version: pending.version })}
        </h3>
        <p className="text-body-sm">
          {th('pendingBy', {
            name: pending.proposedByName ?? '—',
            reason: pending.reason,
          })}
        </p>
        {pending.changes.length > 0 ? (
          <p className="text-body-sm">{t('alsoThresholds')}</p>
        ) : null}
        {pending.termChanges.map((section) => {
          const key = section as BusinessTermSection;
          const toFile = !(key in proposed);
          const next = toFile ? file[section] : proposed[key];
          return (
            <div key={section} className="flex min-w-0 flex-col gap-2">
              <h4 className="text-body font-semibold">{label(section)}</h4>
              <div className="grid min-w-0 gap-3 lg:grid-cols-2">
                <div className="flex min-w-0 flex-col gap-1 rounded-md bg-surface p-3">
                  <p className="text-caption font-medium text-secondary">
                    {t('inForceLabel')}
                  </p>
                  <TermSummary section={key} value={inForce[section]} compareTo={next} />
                </div>
                <div className="flex min-w-0 flex-col gap-1 rounded-md bg-surface p-3">
                  <p className="text-caption font-medium text-secondary">
                    {toFile ? t('proposedFile') : t('proposedLabel')}
                  </p>
                  <TermSummary section={key} value={next} compareTo={inForce[section]} />
                </div>
              </div>
            </div>
          );
        })}
        {error ? <Alert variant="destructive">{error}</Alert> : null}
        <div className="flex flex-wrap gap-2">
          {mine ? (
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() =>
                void act(`/settings/operating/versions/${pending.id}/withdraw`)
              }
            >
              {th('withdraw')}
            </Button>
          ) : (
            <>
              <Button
                disabled={busy}
                onClick={() =>
                  void act(`/settings/operating/versions/${pending.id}/apply`)
                }
              >
                {th('apply')}
              </Button>
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() =>
                  void act(`/settings/operating/versions/${pending.id}/reject`)
                }
              >
                {th('reject')}
              </Button>
            </>
          )}
        </div>
        <p className="text-caption text-secondary">
          {mine ? th('pendingMine') : t('pendingOther')}
        </p>
      </section>
    );
  }

  const changes = changedTermSections(current.terms, overlay);
  const firstInvalid = BUSINESS_TERM_SECTIONS.find(
    (section) => issues[section].length > 0,
  );
  const policies = drafts.policies as BusinessTerms['policies'];
  const builderFallback = (inForce.customBuilder ??
    file.customBuilder ??
    EMPTY_BUILDER) as Builder;

  function edit(section: BusinessTermSection, value: unknown) {
    setDrafts({ ...drafts, [section]: value });
    const next: Record<string, unknown> = { ...overlay };
    if (same(section, value, inForce[section])) {
      // Unchanged: keep the section as it is in force, overridden or not.
      if (section in current.terms) next[section] = current.terms[section];
      else delete next[section];
    } else {
      next[section] = value;
    }
    setOverlay(next);
  }

  function backToFile(section: BusinessTermSection) {
    const next: Record<string, unknown> = { ...overlay };
    delete next[section];
    setOverlay(next);
    setDrafts({ ...drafts, [section]: file[section] });
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void act('/settings/operating/versions', {
      values: { ...current, terms: overlay },
      reason,
    });
  }

  return (
    <form className="flex flex-col gap-5" onSubmit={submit}>
      {BUSINESS_TERM_SECTIONS.map((section) => {
        const overridden = section in overlay;
        return (
          <div key={section} className="border-t pt-4 first:border-t-0 first:pt-0">
            <fieldset className="flex min-w-0 flex-col gap-3">
              <legend className="pb-1 text-body font-semibold">{label(section)}</legend>
              <p className="-mt-2 text-caption text-muted">
                {section in current.terms ? t('overriddenHint') : t('fileHint')}
              </p>
              <TermSectionForm
                section={section}
                value={drafts[section]}
                onChange={(value) => edit(section, value)}
                issues={issues[section]}
                policyKeys={{
                  deposit: Object.keys(policies.deposit),
                  cancellation: Object.keys(policies.cancellation),
                }}
                builderFallback={builderFallback}
                idPrefix={id}
              />
              {overridden ? (
                <div>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => backToFile(section)}
                  >
                    {t('backToFile')}
                  </Button>
                </div>
              ) : null}
            </fieldset>
          </div>
        );
      })}
      <Field id={`${id}-reason`} label={th('reason')} hint={th('reasonHint')} required>
        {(control) => (
          <Textarea
            {...control}
            rows={2}
            maxLength={500}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
        )}
      </Field>
      <p className="text-caption text-secondary" aria-live="polite">
        {changes.length === 0
          ? th('noChanges')
          : t('changes', { list: changes.map(label).join(', ') })}
      </p>
      {error ? <Alert variant="destructive">{error}</Alert> : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="submit"
          disabled={busy}
          // The label is long in Spanish and French: let it wrap on a phone.
          className="h-auto min-h-10 whitespace-normal py-2 text-left"
          unavailableReason={
            firstInvalid
              ? why('termsInvalid', { section: label(firstInvalid) })
              : changes.length === 0
                ? why('termsChange')
                : reason.trim().length < 3
                  ? why('minLength', { min: 3, field: th('reason') })
                  : undefined
          }
        >
          {th('propose')}
        </Button>
      </div>
      <p className="text-caption text-muted">{t('proposeNote')}</p>
    </form>
  );
}
