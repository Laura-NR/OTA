import type { DocumentPurgeDto } from '@ota/schemas';
import { getLocale, getTranslations } from 'next-intl/server';

import { opsDate } from '@/lib/ops-format';

const KINDS = [
  'VOUCHER',
  'WORK_ORDER',
  'EMERGENCY_CONTACT',
  'INVOICE',
  'RECEIPT',
  'PAYMENT_PROOF',
] as const;

/**
 * What the retention scan removed from a booking and why (PII Tier 2,
 * `documents.purged` rows), newest first; nothing when it removed nothing.
 */
export async function DocumentPurgeNotes({ purges }: { purges: DocumentPurgeDto[] }) {
  if (purges.length === 0) return null;
  const t = await getTranslations('backoffice.documents.retention');
  const locale = await getLocale();
  return (
    <ul className="flex flex-col gap-1 text-body-sm text-secondary" data-document-purges>
      {purges.map((purge) => (
        <li key={purge.purgedAt}>
          {t('removed', {
            date: opsDate(purge.purgedAt, locale),
            list: KINDS.filter((kind) => (purge.counts[kind] ?? 0) > 0)
              .map((kind) => t(`kinds.${kind}`, { count: purge.counts[kind] ?? 0 }))
              .join(', '),
            reasons: purge.reasons.map((reason) => t(`reasons.${reason}`)).join(', '),
          })}
        </li>
      ))}
    </ul>
  );
}
