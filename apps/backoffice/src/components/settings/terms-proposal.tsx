'use client';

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
import { useId, useState, type FormEvent } from 'react';

import { apiRequest } from '@/lib/client-api';
import { ApiError } from '@/lib/errors';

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

function pretty(value: unknown): string {
  return JSON.stringify(value ?? null, null, 2);
}

function same(section: BusinessTermSection, a: unknown, b: unknown): boolean {
  return changedTermSections({ [section]: a }, { [section]: b }).length === 0;
}

/**
 * A-Settings' business-terms changes (`docs/schema-m9-business-terms.md`), for
 * Super Admins. Each section is edited as the manifest's JSON; a changed
 * section replaces the file's whole, and "Back to the file" drops the
 * override (B3a). The API checks every changed section against the manifest's
 * rules and refuses to remove a policy still in use. It rides on the same
 * proposal as the thresholds (B2a): one waits at a time, a second Super Admin
 * applies or rejects it, and its author may withdraw it.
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
  const [drafts, setDrafts] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      BUSINESS_TERM_SECTIONS.map((section) => [section, pretty(inForce[section])]),
    ),
  );
  const [invalid, setInvalid] = useState<Partial<Record<BusinessTermSection, string>>>(
    {},
  );
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
      const issues = Array.isArray(details?.issues) ? details.issues : [];
      setError(
        issues.includes('POLICY_IN_USE') && Array.isArray(details?.policies)
          ? t('policyInUse', { list: details.policies.join(', ') })
          : issues.includes('TERMS_INVALID') && details?.termErrors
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
          return (
            <div key={section} className="flex min-w-0 flex-col gap-2">
              <h4 className="text-body font-semibold">{label(section)}</h4>
              <div className="grid min-w-0 gap-3 lg:grid-cols-2">
                <div className="min-w-0">
                  <p className="text-caption font-medium text-secondary">
                    {t('inForceLabel')}
                  </p>
                  <pre
                    className="max-h-72 overflow-auto rounded-md bg-surface p-3 font-mono text-caption"
                    role="region"
                    aria-label={`${label(section)} · ${t('inForceLabel')}`}
                    tabIndex={0}
                  >
                    {pretty(inForce[section])}
                  </pre>
                </div>
                <div className="min-w-0">
                  <p className="text-caption font-medium text-secondary">
                    {toFile ? t('proposedFile') : t('proposedLabel')}
                  </p>
                  <pre
                    className="max-h-72 overflow-auto rounded-md bg-surface p-3 font-mono text-caption"
                    role="region"
                    aria-label={`${label(section)} · ${toFile ? t('proposedFile') : t('proposedLabel')}`}
                    tabIndex={0}
                  >
                    {pretty(toFile ? file[section] : proposed[key])}
                  </pre>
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
  const firstInvalid = BUSINESS_TERM_SECTIONS.find((section) => invalid[section]);

  function edit(section: BusinessTermSection, text: string) {
    setDrafts({ ...drafts, [section]: text });
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch (parseError) {
      setInvalid({
        ...invalid,
        [section]: parseError instanceof Error ? parseError.message : String(parseError),
      });
      return;
    }
    setInvalid({ ...invalid, [section]: undefined });
    const next: Record<string, unknown> = { ...overlay };
    if (same(section, parsed, inForce[section])) {
      // Unchanged: keep the section as it is in force, overridden or not.
      if (section in current.terms) next[section] = current.terms[section];
      else delete next[section];
    } else {
      next[section] = parsed;
    }
    setOverlay(next);
  }

  function backToFile(section: BusinessTermSection) {
    const next: Record<string, unknown> = { ...overlay };
    delete next[section];
    setOverlay(next);
    setDrafts({ ...drafts, [section]: pretty(file[section]) });
    setInvalid({ ...invalid, [section]: undefined });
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
          <fieldset key={section} className="flex min-w-0 flex-col gap-2">
            <legend className="pb-1 text-body font-semibold">{label(section)}</legend>
            <Field
              id={`${id}-${section}`}
              label={t('json', { section: label(section) })}
              hint={overridden ? t('overriddenHint') : t('fileHint')}
              error={
                invalid[section]
                  ? t('invalidJson', { error: invalid[section]! })
                  : undefined
              }
            >
              {(control) => (
                <Textarea
                  {...control}
                  rows={Math.min(14, Math.max(3, drafts[section]!.split('\n').length))}
                  spellCheck={false}
                  className="font-mono text-caption"
                  value={drafts[section]}
                  onChange={(event) => edit(section, event.target.value)}
                />
              )}
            </Field>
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
          unavailableReason={
            firstInvalid
              ? why('termsJson', { section: label(firstInvalid) })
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
