'use client';

import {
  latePhoneYesRefusedSchema,
  type DeskChannel,
  type PhoneAnswerRequest,
} from '@ota/schemas';
import { Alert, Button, Dialog, Field, Radio, RadioGroup, Textarea } from '@ota/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useId, useState, type FormEvent } from 'react';

import { apiRequest } from '@/lib/client-api';
import { ApiError } from '@/lib/errors';
import { opsTime } from '@/lib/ops-format';

type Answer = PhoneAnswerRequest['answer'];

/** The offer a phone answer is for, as the row showed it. */
export interface PhoneAnswerTarget {
  serviceItemId: string;
  /** The booking the item belongs to, where the caller needs it back. */
  reservationId?: string;
  /** The worker the offer went to and its deadline: the offer the desk read. */
  supplierId: string;
  deadline: string;
  workerName: string | null;
  /** "Guide", as the row names the service. */
  service: string;
  bookingCode: string;
  /**
   * The offer timed out: only a yes can be recorded, as a late yes
   * (docs/late-phone-yes-plan.md); `deadline` is when the timer ran out.
   */
  late?: boolean;
}

/**
 * "Record answer…" on a row with an open offer, or "Record late yes…" on one
 * whose offer timed out; it opens the surface's dialog.
 */
export function PhoneAnswerButton({
  service,
  bookingCode,
  late = false,
  size = 'sm',
  onClick,
}: {
  service: string;
  bookingCode: string;
  late?: boolean;
  size?: 'sm' | 'md';
  onClick: () => void;
}) {
  const t = useTranslations('backoffice.phoneAnswer');
  return (
    <Button
      size={size}
      variant="secondary"
      aria-label={t(late ? 'openLateFor' : 'openFor', { service, code: bookingCode })}
      onClick={onClick}
    >
      {t(late ? 'openLate' : 'open')}
    </Button>
  );
}

/**
 * Why a late yes was refused, from the 409's body, or null when the offer
 * simply moved on (re-dispatched or answered: the dialog says it changed).
 */
function lateRefusal(
  details: unknown,
): 'service_started' | 'not_eligible' | 'not_free' | null {
  const refused = latePhoneYesRefusedSchema.safeParse(details);
  return refused.success && refused.data.refusal !== 'offer_changed'
    ? refused.data.refusal
    : null;
}

export interface PhoneAnswerDialogProps {
  target: PhoneAnswerTarget | null;
  channel: DeskChannel;
  onClose: () => void;
  /** Called once the answer is recorded, or on closing after the offer moved on. */
  onRecorded: () => void;
}

/**
 * The phone answer dialog (docs/phone-answers-plan.md P4a): what the worker
 * said on the phone becomes their answer to the offer the desk is looking at,
 * with the operator's name in the audit log. The request names that offer, so
 * an answer never lands on a newer one. The surface renders one dialog, not
 * one per row, so a live update to the row (the timer firing) leaves it open;
 * the API then refuses, the dialog says the offer moved on, and the surface
 * re-reads once it closes. A yes sent after the timer fired is recorded as a
 * late yes when the worker can still take the service; a late target offers
 * only that yes (docs/late-phone-yes-plan.md L4a).
 */
export function PhoneAnswerDialog({
  target,
  channel,
  onClose,
  onRecorded,
}: PhoneAnswerDialogProps) {
  const t = useTranslations('backoffice.phoneAnswer');
  const locale = useLocale();
  const id = useId();
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The offer moved on while the dialog was open: re-read once it closes, so
  // the message stays readable until then.
  const [stale, setStale] = useState(false);
  const serviceItemId = target?.serviceItemId;
  const late = target?.late === true;
  const chosen: Answer | null = late ? 'ACCEPTED' : answer;
  const worker = target?.workerName ?? t('theWorker');

  useEffect(() => {
    setAnswer(null);
    setReason('');
    setError(null);
    setStale(false);
  }, [serviceItemId]);

  function close() {
    onClose();
    if (stale) {
      onRecorded();
    }
  }

  async function record(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!target || !chosen) return;
    const read = { supplierId: target.supplierId, deadline: target.deadline };
    const body: PhoneAnswerRequest =
      chosen === 'DECLINED'
        ? { answer: chosen, ...read, reason: reason.trim() }
        : { answer: chosen, ...read };
    setBusy(true);
    setError(null);
    try {
      await apiRequest(
        `/service-items/${target.serviceItemId}/phone-answer?channel=${channel}`,
        { method: 'POST', body: JSON.stringify(body) },
      );
      onClose();
      onRecorded();
    } catch (recordError) {
      if (recordError instanceof ApiError && recordError.status === 409) {
        const refusal = lateRefusal(recordError.details);
        setError(refusal ? t(`refused.${refusal}`, { worker }) : t('changed'));
        setStale(true);
      } else {
        setError(recordError instanceof Error ? recordError.message : t('failed'));
      }
    } finally {
      setBusy(false);
    }
  }

  const missing = !chosen
    ? t('chooseFirst')
    : chosen === 'DECLINED' && !reason.trim()
      ? t('reasonNeeded')
      : undefined;

  return (
    <Dialog
      open={target !== null}
      onClose={close}
      size="sm"
      title={
        target
          ? t(late ? 'lateTitle' : 'title', {
              service: target.service,
              code: target.bookingCode,
            })
          : ''
      }
      description={
        target
          ? late
            ? t('lateDescription', { worker, time: opsTime(target.deadline, locale) })
            : t('description', { worker })
          : undefined
      }
      closeLabel={t('close')}
    >
      {target ? (
        <form className="flex flex-col gap-4" onSubmit={(event) => void record(event)}>
          {late ? null : (
            <RadioGroup legend={t('legend', { worker })} className="gap-1">
              <Radio
                name={`${id}-answer`}
                value="ACCEPTED"
                checked={answer === 'ACCEPTED'}
                onChange={() => setAnswer('ACCEPTED')}
                label={t('accepted')}
                description={t('acceptedHint')}
              />
              <Radio
                name={`${id}-answer`}
                value="DECLINED"
                checked={answer === 'DECLINED'}
                onChange={() => setAnswer('DECLINED')}
                label={t('declined')}
                description={t('declinedHint')}
              />
            </RadioGroup>
          )}
          {chosen === 'DECLINED' ? (
            <Field
              id={`${id}-reason`}
              label={t('reason')}
              hint={t('reasonHint')}
              required
            >
              {(control) => (
                <Textarea
                  {...control}
                  rows={3}
                  maxLength={500}
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                />
              )}
            </Field>
          ) : null}
          {error ? <Alert variant="destructive">{error}</Alert> : null}
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="secondary" onClick={close}>
              {t('cancel')}
            </Button>
            <Button
              type="submit"
              variant={chosen === 'DECLINED' ? 'destructive' : 'primary'}
              loading={busy}
              unavailableReason={stale ? t('closeToReread') : missing}
            >
              {busy ? t('recording') : t(late ? 'recordLate' : 'record')}
            </Button>
          </div>
        </form>
      ) : null}
    </Dialog>
  );
}
