'use client';

import {
  redispatchRefusedSchema,
  type DispatchCandidateDto,
  type RedispatchRefusal,
} from '@ota/schemas';
import { Alert, Badge, Button, buttonClassName, Drawer, Icon } from '@ota/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';

import { useDeskTelemetry } from '@/components/telemetry/desk-telemetry';
import { apiRequest } from '@/lib/client-api';
import { ApiError } from '@/lib/errors';
import type { DeskClock } from '@/lib/desk-clock';

export interface RedispatchTarget {
  serviceItemId: string;
  /** The booking the item belongs to, where the caller needs it back. */
  reservationId?: string;
  /** "Guide · E2E0001 · 1–5 May 2027 · La Habana": what is being re-dispatched. */
  title: string;
  /** "2 h timer" or "30 min timer": the window a new offer gets. */
  timerLabel: string;
}

/**
 * Why the API refused a re-dispatch (a worker took the service, or it changed
 * as the offer went out), or null for any other failure.
 */
export function redispatchRefusal(error: unknown): RedispatchRefusal | null {
  if (!(error instanceof ApiError) || error.status !== 409) return null;
  const refused = redispatchRefusedSchema.safeParse(error.details);
  return refused.success ? refused.data.refusal : null;
}

export interface RedispatchPanelProps {
  target: RedispatchTarget | null;
  onClose: () => void;
  /** Called once an offer went out, so the board can refresh. */
  onOffered: () => void;
  /** The M9 thresholds the rule line states. */
  clock: DeskClock;
  /** Where the drawer was opened, for T-Events. */
  from: 'dashboard' | 'booking';
}

/**
 * A-Dashboard's re-dispatch drawer: the qualified, verified workers who are
 * free on every day of the service and were not offered it yet (the API also
 * leaves out licences within 30 days of expiry), each with their acceptance
 * rate, an offer and a call button. A worker below the reliability floor is
 * flagged: auto-dispatch skips them, but the desk may still offer the job.
 * It opens with focus on its title and gives it back to the button that
 * opened it (A-A11y 02); offer buttons carry the worker's name.
 */
export function RedispatchPanel({
  target,
  onClose,
  onOffered,
  clock,
  from,
}: RedispatchPanelProps) {
  const t = useTranslations('backoffice.dashboard.panel');
  const track = useDeskTelemetry();
  const [candidates, setCandidates] = useState<DispatchCandidateDto[] | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const serviceItemId = target?.serviceItemId;

  useEffect(() => {
    if (!serviceItemId) {
      return;
    }
    let cancelled = false;
    setCandidates(null);
    setError(null);
    apiRequest<DispatchCandidateDto[]>(`/service-items/${serviceItemId}/candidates`)
      .then((list) => {
        if (!cancelled) setCandidates(list);
      })
      .catch((loadError: unknown) => {
        if (!cancelled) {
          setError(loadError instanceof Error ? loadError.message : t('loadFailed'));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [serviceItemId, t]);

  async function offer(supplierId: string, position: number) {
    if (!serviceItemId) return;
    setBusyId(supplierId);
    setError(null);
    try {
      await apiRequest(`/service-items/${serviceItemId}/reassign`, {
        method: 'POST',
        body: JSON.stringify({ supplierId }),
      });
      track('redispatch_triggered', {
        service_item_id: serviceItemId,
        mode: 'manual',
        candidates_shown: candidates?.length ?? 0,
        position_chosen: position,
        from,
      });
      onOffered();
      onClose();
    } catch (offerError) {
      const refusal = redispatchRefusal(offerError);
      setError(
        refusal
          ? t(`refused.${refusal}`)
          : offerError instanceof Error
            ? offerError.message
            : t('offerFailed'),
      );
    } finally {
      setBusyId(null);
    }
  }

  return (
    <Drawer
      open={target !== null}
      onClose={onClose}
      focusTitle
      title={target ? t('title', { what: target.title }) : ''}
      closeLabel={t('close')}
    >
      <div className="flex flex-col gap-4">
        <p className="text-body-sm text-secondary">
          {t('rule', {
            days: clock.credentialDays,
            floor: clock.floorPercent,
            min: clock.minAnswered,
          })}
        </p>
        {error ? <Alert variant="destructive">{error}</Alert> : null}
        {candidates === null && !error ? (
          <p className="text-body-sm text-muted">{t('loading')}</p>
        ) : null}
        {candidates?.length === 0 ? (
          <p className="text-body-sm text-muted">{t('empty')}</p>
        ) : null}
        {candidates && candidates.length > 0 ? (
          <ul className="flex flex-col gap-3">
            {candidates.map((candidate, index) => (
              <li
                key={candidate.supplierId}
                className="flex flex-col gap-2 rounded-md border bg-surface p-3"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold">{candidate.fullName ?? '—'}</span>
                  <Badge variant="success">{t('verified')}</Badge>
                  {candidate.belowReliabilityFloor ? (
                    <Badge variant="attention">
                      {t('belowFloor', { floor: clock.floorPercent })}
                    </Badge>
                  ) : null}
                </div>
                <p className="text-caption text-secondary">
                  {candidate.acceptanceRate === null
                    ? t('noAnswers')
                    : t('acceptance', {
                        rate: Math.round(candidate.acceptanceRate * 100),
                      })}
                </p>
                <p className="text-caption text-secondary">
                  {t('meta', {
                    category: candidate.category.replaceAll('_', ' '),
                    provinces: candidate.provincesActive.join(', ') || '—',
                  })}
                </p>
                {candidate.credentialExpiresAt ? (
                  <p className="text-caption text-muted">
                    {t('licence', {
                      date: new Date(candidate.credentialExpiresAt).toLocaleDateString(),
                    })}
                  </p>
                ) : null}
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    loading={busyId === candidate.supplierId}
                    disabled={busyId !== null}
                    aria-label={
                      busyId === candidate.supplierId
                        ? undefined
                        : t('offerTo', {
                            offer: t('offer', { timer: target?.timerLabel ?? '' }),
                            name: candidate.fullName ?? '—',
                          })
                    }
                    onClick={() => void offer(candidate.supplierId, index + 1)}
                  >
                    {busyId === candidate.supplierId
                      ? t('offering')
                      : t('offer', { timer: target?.timerLabel ?? '' })}
                  </Button>
                  <a
                    href={`tel:${candidate.primaryPhone}`}
                    aria-label={t('callWorker', { name: candidate.fullName ?? '—' })}
                    className={buttonClassName({ variant: 'secondary', size: 'sm' })}
                  >
                    <Icon name="phone" />
                    {t('call')}
                  </a>
                </div>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </Drawer>
  );
}
