'use client';

import type { SupplierOffboardingDto } from '@ota/schemas';
import { Alert, Button, Dialog, Field, Textarea } from '@ota/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useId, useState, type FormEvent } from 'react';

import { apiRequest } from '@/lib/client-api';
import { calendarDate } from '@/lib/ops-format';

/**
 * "Off-board…" (`docs/schema-pii-tier3.md` T3a, T4a): opening it asks the API
 * what is still open, owed or linked; with nothing in the way the desk gives a
 * reason, the worker's account closes at once and the retention scan erases
 * them 30 days later.
 */
export function SupplierOffboard({
  supplierId,
  name,
}: {
  supplierId: string;
  name: string;
}) {
  const t = useTranslations('backoffice.supplierDetail.offboarding');
  const locale = useLocale();
  const router = useRouter();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [check, setCheck] = useState<SupplierOffboardingDto | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function start() {
    setOpen(true);
    setCheck(null);
    setError(null);
    try {
      setCheck(
        await apiRequest<SupplierOffboardingDto>(`/suppliers/${supplierId}/offboarding`),
      );
    } catch (checkError) {
      setError(checkError instanceof Error ? checkError.message : t('failed'));
    }
  }

  function close() {
    setOpen(false);
    setReason('');
    setError(null);
  }

  async function offboard(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await apiRequest(`/suppliers/${supplierId}/offboard`, {
        method: 'POST',
        body: JSON.stringify({ reason }),
      });
      close();
      router.refresh();
    } catch (offboardError) {
      setError(offboardError instanceof Error ? offboardError.message : t('failed'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button
        size="sm"
        variant="secondary"
        className="self-start"
        onClick={() => void start()}
      >
        {t('open')}
      </Button>
      <Dialog
        open={open}
        onClose={close}
        title={t('dialogTitle', { name })}
        closeLabel={t('close')}
      >
        {!open ? null : !check ? (
          <div className="flex flex-col gap-4">
            {error ? (
              <Alert variant="destructive">{error}</Alert>
            ) : (
              <p>{t('checking')}</p>
            )}
          </div>
        ) : check.refusals.length > 0 ? (
          <div className="flex flex-col gap-4">
            <p>{t('blocked', { name })}</p>
            <ul
              className="list-disc space-y-1 pl-5 text-body-sm"
              data-testid="offboard-refusals"
            >
              {check.refusals.map((refusal) => (
                <li key={refusal}>{t(`refusals.${refusal}`)}</li>
              ))}
            </ul>
            <div className="flex justify-end">
              <Button type="button" onClick={close}>
                {t('close')}
              </Button>
            </div>
          </div>
        ) : (
          <form
            className="flex flex-col gap-4"
            onSubmit={(event) => void offboard(event)}
          >
            <p>{t('explain', { name, date: calendarDate(check.eraseAt, locale) })}</p>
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
            {error ? <Alert variant="destructive">{error}</Alert> : null}
            <div className="flex flex-wrap justify-end gap-2">
              <Button type="button" variant="secondary" onClick={close}>
                {t('cancel')}
              </Button>
              <Button
                type="submit"
                variant="destructive"
                disabled={busy}
                unavailableReason={reason.trim() ? undefined : t('reasonNeeded')}
              >
                {t('confirm')}
              </Button>
            </div>
          </form>
        )}
      </Dialog>
    </>
  );
}

/** "Cancel off-boarding": the account opens again; the status stays for the desk to review. */
export function CancelOffboarding({ supplierId }: { supplierId: string }) {
  const t = useTranslations('backoffice.supplierDetail.offboarding');
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function cancel() {
    setBusy(true);
    setError(null);
    try {
      await apiRequest(`/suppliers/${supplierId}/offboard`, { method: 'DELETE' });
      router.refresh();
    } catch (cancelError) {
      setError(cancelError instanceof Error ? cancelError.message : t('cancelFailed'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <Button
        size="sm"
        variant="secondary"
        className="self-start"
        disabled={busy}
        onClick={() => void cancel()}
      >
        {t('cancelOffboarding')}
      </Button>
      {error ? <Alert variant="destructive">{error}</Alert> : null}
    </div>
  );
}
