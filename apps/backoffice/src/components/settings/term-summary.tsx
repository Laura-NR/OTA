import type { BusinessTermSection } from '@ota/domain';
import { useLocale, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';

type Segment = string | number;

/** Objects keyed by a policy key rather than by field names. */
const KEYED_RECORDS = new Set(['deposit', 'cancellation']);
const PERCENT_FIELDS = new Set(['percent', 'keepPercent', 'feePercent', 'spreadPercent']);

/**
 * The order fields are shown in. A stored section comes back from `jsonb`
 * with its keys reordered, so the summary never relies on the object's own
 * order; a field missing here comes last.
 */
const FIELD_ORDER = [
  'childBands',
  'fees',
  'maxAge',
  'rate',
  'label',
  'phone',
  'unit',
  'amount',
  'deposit',
  'cancellation',
  'percent',
  'minDaysBeforeDeparture',
  'balanceDaysBeforeDeparture',
  'bands',
  'fromDays',
  'keepPercent',
  'fee',
  'validityDays',
  'responseHours',
  'planningFee',
  'defaultDepositPolicy',
  'defaultCancellationPolicy',
  'status',
  'currency',
  'office',
  'feePerSeat',
  'maxSeats',
  'ticketPaymentDays',
  'defaultStayStyle',
  'interpreterPerGroupDay',
  'offsetPerNight',
  'feePercent',
  'spreadPercent',
  'transports',
  'stayStyles',
  'key',
  'pricePerPersonDay',
  'pricePerNight',
  'guiding',
  'sharedPerPersonDay',
  'privatePerGroupDay',
  'sessions',
  'weekday',
  'from',
  'to',
];

function fieldRank(field: string): number {
  const rank = FIELD_ORDER.indexOf(field);
  return rank === -1 ? FIELD_ORDER.length : rank;
}

function inFieldOrder<T>(entries: [string, T][]): [string, T][] {
  return [...entries].sort(([a], [b]) => fieldRank(a) - fieldRank(b));
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isScalar(value: unknown): boolean {
  return value === null || typeof value !== 'object';
}

function valueAt(root: unknown, path: Segment[]): unknown {
  let node = root;
  for (const segment of path) {
    if (node === null || typeof node !== 'object') return undefined;
    node = (node as Record<string, unknown>)[String(segment)];
  }
  return node;
}

export interface TermSummaryProps {
  section: BusinessTermSection;
  value: unknown;
  /**
   * Another version of the section (the file, the proposal): each value that
   * differs from it is marked as changed.
   */
  compareTo?: unknown;
}

/**
 * A business-term section as the desk reads it: labelled values, a table per
 * list, a block per deposit plan or cancellation scale, and the builder's
 * options by their names (`docs/schema-m9-business-terms.md`).
 */
export function TermSummary({ section, value, compareTo }: TermSummaryProps) {
  const t = useTranslations('backoffice.settings.terms');
  const build = useTranslations('build');
  const locale = useLocale();
  const numbers = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  const comparing = compareTo !== undefined;

  const label = (key: string) =>
    t.has(`fields.${key}`) ? t(`fields.${key}` as 'fields.label') : key;

  const optionName = (list: string, key: string) => {
    const path =
      list === 'transports' ? `transport.options.${key}.name` : `stays.styles.${key}`;
    return build.has(path) ? build(path as 'title') : key;
  };

  function text(key: string | undefined, list: string | undefined, raw: unknown): string {
    if (raw === null || raw === undefined) {
      return key === 'defaultDepositPolicy' || key === 'defaultCancellationPolicy'
        ? t('none')
        : '—';
    }
    if (typeof raw === 'number') {
      if (key === 'rate') return `${numbers.format(raw * 100)} %`;
      if (key === 'weekday') {
        // 2024-01-01 was a Monday, ISO weekday 1.
        return new Date(Date.UTC(2024, 0, raw)).toLocaleDateString(locale, {
          weekday: 'long',
          timeZone: 'UTC',
        });
      }
      if (key === undefined || (key && PERCENT_FIELDS.has(key))) {
        return `${numbers.format(raw)} %`;
      }
      return numbers.format(raw);
    }
    if (typeof raw === 'string') {
      if (key === 'unit' && t.has(`units.${raw}`)) return t(`units.${raw}` as 'none');
      if (key === 'status' && t.has(`statuses.${raw}`)) {
        return t(`statuses.${raw}` as 'none');
      }
      if (key === 'key' && (list === 'transports' || list === 'stayStyles')) {
        return optionName(list, raw);
      }
      if (key === 'defaultStayStyle') return optionName('stayStyles', raw);
      return raw;
    }
    return String(raw);
  }

  function leaf(path: Segment[], key: string | undefined, list: string | undefined) {
    const raw = valueAt(value, path);
    const shown = text(key, list, raw);
    if (!comparing || Object.is(valueAt(compareTo, path), raw)) return shown;
    return (
      <span className="rounded-sm bg-primary-100 px-1 font-semibold text-primary-700">
        {shown}
        <span className="sr-only"> {t('changedMark')}</span>
      </span>
    );
  }

  function table(rows: Record<string, unknown>[], path: Segment[], list: string) {
    const columns = [...new Set(rows.flatMap((row) => Object.keys(row)))].sort(
      (a, b) => fieldRank(a) - fieldRank(b),
    );
    return (
      <table className="w-full text-left text-body-sm">
        <thead>
          <tr className="border-b">
            {columns.map((column) => (
              <th
                key={column}
                scope="col"
                className="py-1 pr-3 font-medium text-secondary"
              >
                {label(column)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((_, index) => (
            <tr key={index} className="border-b last:border-b-0">
              {columns.map((column) => (
                <td key={column} className="py-1 pr-3 align-top tabular-nums">
                  {leaf([...path, index, column], column, list)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    );
  }

  function node(raw: unknown, path: Segment[], key: string | undefined): ReactNode {
    if (Array.isArray(raw)) {
      if (raw.length === 0) return <p className="text-body-sm text-muted">{t('none')}</p>;
      if (raw.every((row) => isObject(row) && Object.values(row).every(isScalar))) {
        return table(raw as Record<string, unknown>[], path, key ?? section);
      }
      return (
        <div className="flex flex-col gap-3">
          {raw.map((item, index) => (
            <div key={index}>{node(item, [...path, index], undefined)}</div>
          ))}
        </div>
      );
    }
    if (isObject(raw)) {
      if (key && KEYED_RECORDS.has(key)) {
        // Policy keys by name, so two versions of a section line up.
        const entries = Object.entries(raw).sort(([a], [b]) => a.localeCompare(b));
        if (entries.length === 0) {
          return <p className="text-body-sm text-muted">{t('none')}</p>;
        }
        return (
          <div className="flex flex-col gap-3">
            {entries.map(([entry, item]) => (
              <div key={entry} className="flex min-w-0 flex-col gap-1">
                <p className="font-mono text-body-sm font-semibold">{entry}</p>
                {node(item, [...path, entry], undefined)}
              </div>
            ))}
          </div>
        );
      }
      const entries = inFieldOrder(Object.entries(raw));
      const scalars = entries.filter(([, item]) => isScalar(item));
      const nested = entries.filter(([, item]) => !isScalar(item));
      return (
        <div className="flex min-w-0 flex-col gap-3">
          {scalars.length > 0 ? (
            <dl className="grid grid-cols-[minmax(0,3fr)_minmax(0,2fr)] gap-x-4 gap-y-1 sm:grid-cols-[minmax(10rem,auto)_1fr] sm:gap-x-6">
              {scalars.map(([field]) => (
                <div key={field} className="contents">
                  <dt className="text-body-sm font-medium text-secondary">
                    {label(field)}
                  </dt>
                  <dd className="text-body-sm tabular-nums">
                    {leaf([...path, field], field, key)}
                  </dd>
                </div>
              ))}
            </dl>
          ) : null}
          {nested.map(([field, item]) => (
            <div key={field} className="flex min-w-0 flex-col gap-1">
              <p className="text-body-sm font-semibold">{label(field)}</p>
              {node(item, [...path, field], field)}
            </div>
          ))}
        </div>
      );
    }
    if (section === 'customBuilder' && raw === null) {
      return <p className="text-body-sm">{t('builderOff')}</p>;
    }
    return <p className="text-body-sm tabular-nums">{leaf(path, key, undefined)}</p>;
  }

  return <div className="min-w-0">{node(value, [], undefined)}</div>;
}
