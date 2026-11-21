'use client';

import type { BusinessTermSection } from '@ota/domain';
import type { BusinessTerms, TermIssue } from '@ota/config/terms';
import { Button, Checkbox, Field, Input, Select } from '@ota/ui';
import { useLocale, useMessages, useTranslations } from 'next-intl';
import { useState, type KeyboardEvent, type ReactNode } from 'react';

type Terms = BusinessTerms;
type Builder = NonNullable<Terms['customBuilder']>;

/** Text to number; an empty or malformed entry is `NaN`, which the section check refuses. */
export function parseNumber(text: string, scale = 1): number {
  const plain = text.trim().replace(',', '.');
  if (!/^-?(\d+(\.\d*)?|\.\d+)$/.test(plain)) return Number.NaN;
  return scale === 1 ? Number(plain) : Number(plain) / scale;
}

function shownNumber(value: number, scale: number): string {
  return Number.isFinite(value) ? String(Number((value * scale).toFixed(6))) : '';
}

interface FieldBase {
  id: string;
  label: ReactNode;
  error?: string;
  hint?: string;
  className?: string;
}

/**
 * A number the person types: the text stays as typed, the section gets the
 * number (`NaN` while it is not one). `scale` shows a fraction as a percent.
 */
function NumberField({
  value,
  onChange,
  scale = 1,
  integer = false,
  ...field
}: FieldBase & {
  value: number;
  onChange: (value: number) => void;
  scale?: number;
  integer?: boolean;
}) {
  const [text, setText] = useState(() => shownNumber(value, scale));
  const [seen, setSeen] = useState(value);
  if (!Object.is(seen, value)) {
    // Changed from outside ("Back to the file", a removed row): show it.
    setSeen(value);
    if (!Object.is(parseNumber(text, scale), value)) setText(shownNumber(value, scale));
  }
  return (
    <Field {...field}>
      {(control) => (
        <Input
          {...control}
          inputMode={integer ? 'numeric' : 'decimal'}
          autoComplete="off"
          className="tabular-nums"
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            onChange(parseNumber(event.target.value, scale));
          }}
        />
      )}
    </Field>
  );
}

function TextField({
  value,
  onChange,
  type = 'text',
  maxLength,
  ...field
}: FieldBase & {
  value: string;
  onChange: (value: string) => void;
  type?: 'text' | 'tel' | 'time';
  maxLength?: number;
}) {
  return (
    <Field {...field}>
      {(control) => (
        <Input
          {...control}
          type={type}
          maxLength={maxLength}
          autoComplete="off"
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
    </Field>
  );
}

function ChoiceField({
  value,
  options,
  onChange,
  ...field
}: FieldBase & {
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
}) {
  return (
    <Field {...field}>
      {(control) => (
        <Select
          {...control}
          value={value}
          onChange={(event) => onChange(event.target.value)}
        >
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </Select>
      )}
    </Field>
  );
}

function RowError({ message }: { message?: string }) {
  return message ? (
    <p role="alert" className="text-body-sm text-error-600">
      {message}
    </p>
  ) : null;
}

/** A group of fields with its legend; a list's rows and a section's parts use it. */
function Group({
  legend,
  hint,
  children,
  boxed = false,
}: {
  legend: ReactNode;
  hint?: string;
  children: ReactNode;
  boxed?: boolean;
}) {
  return (
    <fieldset
      className={
        boxed
          ? 'flex min-w-0 flex-col gap-3 rounded-md border p-3'
          : 'flex min-w-0 flex-col gap-3'
      }
    >
      <legend
        className={
          boxed ? 'px-1 text-body-sm font-semibold' : 'pb-1 text-body-sm font-semibold'
        }
      >
        {legend}
      </legend>
      {hint ? <p className="-mt-2 text-caption text-muted">{hint}</p> : null}
      {children}
    </fieldset>
  );
}

/** Row grids from `sm` up: the fields, then the Remove button (`named`: an option's name first). */
const ROW_GRID = {
  1: 'sm:grid-cols-[minmax(0,1fr)_auto]',
  2: 'sm:grid-cols-[repeat(2,minmax(0,1fr))_auto]',
  3: 'sm:grid-cols-[repeat(3,minmax(0,1fr))_auto]',
  named: 'sm:grid-cols-[minmax(0,1fr)_minmax(0,14rem)_auto]',
} as const;

/**
 * A field's label in a row. From `sm` up the rows line up as a table, so only
 * the first row shows its labels; the others keep them for screen readers.
 */
function columnLabel(text: string, index: number): ReactNode {
  return index === 0 ? text : <span className="sm:sr-only">{text}</span>;
}

/**
 * One row of a list: a group named by its legend (shown above the row on a
 * phone, read out from `sm` up), its fields and a Remove button on one line.
 * The paddings line the button and an option's name up with the inputs under
 * the first row's labels (a 20 px label and a 6 px gap).
 */
function Row({
  legend,
  index,
  layout,
  removeLabel,
  onRemove,
  error,
  name,
  children,
}: {
  legend: string;
  index: number;
  layout: keyof typeof ROW_GRID;
  removeLabel: string;
  onRemove: () => void;
  error?: string;
  /** Shown as the row's first cell (a builder option); the legend is then for screen readers only. */
  name?: string;
  children: ReactNode;
}) {
  const t = useTranslations('backoffice.settings.terms');
  return (
    <fieldset className="min-w-0 border-b pb-3 last-of-type:border-b-0 sm:border-b-0 sm:pb-0">
      <legend className={name ? 'sr-only' : 'pb-1 text-body-sm font-semibold sm:sr-only'}>
        {legend}
      </legend>
      <div className={`grid min-w-0 gap-3 sm:items-start ${ROW_GRID[layout]}`}>
        {name ? (
          <p
            aria-hidden="true"
            className={`text-body-sm font-medium ${index === 0 ? 'sm:pt-9' : 'sm:pt-4'}`}
          >
            {name}
          </p>
        ) : null}
        {children}
        <div className={index === 0 ? 'sm:pt-[26px]' : 'sm:pt-1.5'}>
          <Button variant="tertiary" aria-label={removeLabel} onClick={onRemove}>
            {t('remove')}
          </Button>
        </div>
      </div>
      <RowError message={error} />
    </fieldset>
  );
}

/**
 * A list of like rows (bands, fees, sessions, contacts), one `Row` each, then
 * an Add button. A list that is the whole section has no legend of its own:
 * the section's names it.
 */
function RowList<T>({
  legend,
  hint,
  items,
  itemLabel,
  addLabel,
  make,
  onChange,
  layout,
  error,
  rowError,
  renderRow,
}: {
  legend?: string;
  hint?: string;
  items: T[];
  itemLabel: (n: number) => string;
  addLabel: string;
  make: () => T;
  onChange: (items: T[]) => void;
  layout: 1 | 2 | 3;
  error?: string;
  rowError?: (index: number) => string | undefined;
  renderRow: (
    item: T,
    index: number,
    update: (patch: Partial<T>) => void,
    column: (text: string) => ReactNode,
  ) => ReactNode;
}) {
  const t = useTranslations('backoffice.settings.terms');
  const rows = (
    <>
      {items.length === 0 ? <p className="text-body-sm text-muted">{t('none')}</p> : null}
      {items.map((item, index) => (
        <Row
          key={index}
          legend={itemLabel(index + 1)}
          index={index}
          layout={layout}
          removeLabel={t('removeItem', { item: itemLabel(index + 1) })}
          onRemove={() => onChange(items.filter((_, at) => at !== index))}
          error={rowError?.(index)}
        >
          {renderRow(
            item,
            index,
            (patch) =>
              onChange(
                items.map((row, at) => (at === index ? { ...row, ...patch } : row)),
              ),
            (text) => columnLabel(text, index),
          )}
        </Row>
      ))}
      <RowError message={error} />
      <div>
        <Button
          variant="secondary"
          size="sm"
          onClick={() => onChange([...items, make()])}
        >
          {addLabel}
        </Button>
      </div>
    </>
  );
  return legend ? (
    <Group legend={legend} hint={hint}>
      {rows}
    </Group>
  ) : (
    <div className="flex min-w-0 flex-col gap-3">{rows}</div>
  );
}

/** A key typed for a new deposit plan or cancellation scale; Enter adds it. */
function NewKey({
  id,
  label,
  addLabel,
  taken,
  onAdd,
}: {
  id: string;
  label: string;
  addLabel: string;
  taken: string[];
  onAdd: (key: string) => void;
}) {
  const t = useTranslations('backoffice.settings.terms');
  const why = useTranslations('backoffice.unavailable');
  const [key, setKey] = useState('');
  const trimmed = key.trim();
  const clash = taken.includes(trimmed);
  const reason =
    trimmed.length === 0
      ? why('fillIn', { field: label })
      : clash
        ? t('keyTaken')
        : undefined;
  const add = () => {
    if (reason) return;
    onAdd(trimmed);
    setKey('');
  };
  return (
    <div className="flex flex-wrap items-end gap-2">
      <Field
        id={id}
        label={label}
        hint={t('newKeyHint')}
        error={clash ? t('keyTaken') : undefined}
        className="w-full min-w-0 sm:w-auto sm:max-w-xs sm:flex-1"
      >
        {(control) => (
          <Input
            {...control}
            autoComplete="off"
            className="font-mono"
            value={key}
            onChange={(event) => setKey(event.target.value)}
            onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => {
              // Enter adds the key rather than submitting the proposal.
              if (event.key === 'Enter') {
                event.preventDefault();
                add();
              }
            }}
          />
        )}
      </Field>
      <Button variant="secondary" size="sm" unavailableReason={reason} onClick={add}>
        {addLabel}
      </Button>
    </div>
  );
}

/** A builder option (transport, stay style) to add, from those with words for travelers. */
function NewOption({
  id,
  label,
  options,
  onAdd,
}: {
  id: string;
  label: string;
  options: { value: string; label: string }[];
  onAdd: (key: string) => void;
}) {
  const t = useTranslations('backoffice.settings.terms');
  const [choice, setChoice] = useState('');
  const picked = options.some((option) => option.value === choice)
    ? choice
    : (options[0]?.value ?? '');
  if (options.length === 0) return null;
  return (
    <div className="flex flex-wrap items-end gap-2">
      <ChoiceField
        id={id}
        label={label}
        value={picked}
        options={options}
        onChange={setChoice}
        className="w-full min-w-0 sm:w-auto sm:max-w-xs sm:flex-1"
      />
      <Button variant="secondary" size="sm" onClick={() => onAdd(picked)}>
        {t('add.option')}
      </Button>
    </div>
  );
}

export interface TermSectionFormProps {
  section: BusinessTermSection;
  value: unknown;
  onChange: (value: unknown) => void;
  /** `termSectionIssues` for the value. */
  issues: TermIssue[];
  /** The deposit and cancellation keys the draft offers, for the proposal defaults. */
  policyKeys: { deposit: string[]; cancellation: string[] };
  /** The builder the switch restores when it is turned back on. */
  builderFallback: Builder;
  idPrefix: string;
}

/**
 * One business-term section as a form (`docs/schema-m9-business-terms.md`):
 * the fields the manifest's schema has, each with its error from
 * `termSectionIssues` in the desk's language.
 */
export function TermSectionForm({
  section,
  value,
  onChange,
  issues,
  policyKeys,
  builderFallback,
  idPrefix,
}: TermSectionFormProps) {
  const t = useTranslations('backoffice.settings.terms');
  const errors = useTranslations('backoffice.settings.terms.errors');
  const build = useTranslations('build');
  const messages = useMessages() as {
    build?: { transport?: { options?: object }; stays?: { styles?: object } };
  };
  const locale = useLocale();
  const numbers = new Intl.NumberFormat(locale, { maximumFractionDigits: 4 });

  const f = (key: string) => t(`fields.${key}` as 'fields.label');
  const id = (path: string) =>
    `${idPrefix}-${section}-${path.replace(/\./g, '-') || 'value'}`;
  const errorAt = (path: string, scale = 1): string | undefined => {
    const issue = issues.find((candidate) => candidate.path === path);
    if (!issue) return undefined;
    const limit =
      issue.limit === undefined
        ? ''
        : numbers.format(
            issue.kind === 'minItems' || issue.kind === 'length'
              ? issue.limit
              : issue.limit * scale,
          );
    return issue.kind === 'invalid'
      ? errors('invalid', { message: issue.message })
      : errors(issue.kind, { limit });
  };

  const weekdays = [1, 2, 3, 4, 5, 6, 7].map((day) => ({
    value: String(day),
    label: new Date(Date.UTC(2024, 0, day)).toLocaleDateString(locale, {
      weekday: 'long',
      timeZone: 'UTC',
    }),
  }));
  const statuses = ['placeholder', 'published'].map((status) => ({
    value: status,
    label: t(`statuses.${status}` as 'none'),
  }));
  const optionName = (list: 'transports' | 'stayStyles', key: string) => {
    const path =
      list === 'transports' ? `transport.options.${key}.name` : `stays.styles.${key}`;
    return build.has(path) ? build(path as 'title') : key;
  };
  const knownOptions = {
    transports: Object.keys(messages.build?.transport?.options ?? {}),
    stayStyles: Object.keys(messages.build?.stays?.styles ?? {}),
  };

  switch (section) {
    case 'cardFeePercent':
      return (
        <NumberField
          id={id('')}
          label={t('sections.cardFeePercent')}
          value={value as number}
          onChange={onChange}
          error={errorAt('')}
          className="sm:max-w-xs"
        />
      );

    case 'emergencyContacts': {
      const contacts = value as Terms['emergencyContacts'];
      return (
        <RowList
          items={contacts}
          itemLabel={(n) => t('items.emergencyContacts', { n })}
          addLabel={t('add.emergencyContacts')}
          make={() => ({ label: '', phone: '' })}
          onChange={onChange}
          layout={2}
          renderRow={(contact, index, update, column) => (
            <>
              <TextField
                id={id(`${index}.label`)}
                label={column(f('label'))}
                value={contact.label}
                onChange={(label) => update({ label })}
                error={errorAt(`${index}.label`)}
              />
              <TextField
                id={id(`${index}.phone`)}
                label={column(f('phone'))}
                type="tel"
                value={contact.phone}
                onChange={(phone) => update({ phone })}
                error={errorAt(`${index}.phone`)}
              />
            </>
          )}
        />
      );
    }

    case 'pricing': {
      const pricing = value as Terms['pricing'];
      return (
        <div className="flex flex-col gap-5">
          <RowList
            legend={f('childBands')}
            hint={t('childBandsHint')}
            items={pricing.childBands}
            itemLabel={(n) => t('items.childBands', { n })}
            addLabel={t('add.childBands')}
            make={() => ({ maxAge: Number.NaN, rate: Number.NaN })}
            onChange={(childBands) => onChange({ ...pricing, childBands })}
            layout={2}
            renderRow={(band, index, update, column) => (
              <>
                <NumberField
                  id={id(`childBands.${index}.maxAge`)}
                  label={column(f('maxAge'))}
                  integer
                  value={band.maxAge}
                  onChange={(maxAge) => update({ maxAge })}
                  error={errorAt(`childBands.${index}.maxAge`)}
                />
                <NumberField
                  id={id(`childBands.${index}.rate`)}
                  label={column(f('rate'))}
                  scale={100}
                  value={band.rate}
                  onChange={(rate) => update({ rate })}
                  error={errorAt(`childBands.${index}.rate`, 100)}
                />
              </>
            )}
          />
          <RowList
            legend={f('fees')}
            hint={t('feesHint')}
            items={pricing.fees}
            itemLabel={(n) => t('items.fees', { n })}
            addLabel={t('add.fees')}
            make={() => ({ label: '', unit: 'PER_PERSON' as const, amount: Number.NaN })}
            onChange={(fees) => onChange({ ...pricing, fees })}
            layout={3}
            renderRow={(fee, index, update, column) => (
              <>
                <TextField
                  id={id(`fees.${index}.label`)}
                  label={column(f('label'))}
                  value={fee.label}
                  onChange={(label) => update({ label })}
                  error={errorAt(`fees.${index}.label`)}
                />
                <ChoiceField
                  id={id(`fees.${index}.unit`)}
                  label={column(f('unit'))}
                  value={fee.unit}
                  options={['PER_PERSON', 'PER_BOOKING'].map((unit) => ({
                    value: unit,
                    label: t(`units.${unit}` as 'none'),
                  }))}
                  onChange={(unit) => update({ unit: unit as typeof fee.unit })}
                  error={errorAt(`fees.${index}.unit`)}
                />
                <NumberField
                  id={id(`fees.${index}.amount`)}
                  label={column(f('amount'))}
                  value={fee.amount}
                  onChange={(amount) => update({ amount })}
                  error={errorAt(`fees.${index}.amount`)}
                />
              </>
            )}
          />
        </div>
      );
    }

    case 'policies': {
      const policies = value as Terms['policies'];
      const setDeposit = (deposit: Terms['policies']['deposit']) =>
        onChange({ ...policies, deposit });
      const setCancellation = (cancellation: Terms['policies']['cancellation']) =>
        onChange({ ...policies, cancellation });
      const without = <V,>(record: Record<string, V>, key: string) =>
        Object.fromEntries(Object.entries(record).filter(([entry]) => entry !== key));
      return (
        <div className="flex flex-col gap-5">
          <Group legend={f('deposit')}>
            {Object.keys(policies.deposit).length === 0 ? (
              <p className="text-body-sm text-muted">{t('none')}</p>
            ) : null}
            {Object.entries(policies.deposit).map(([key, plan]) => {
              const at = (field: string) => `deposit.${key}.${field}`;
              const update = (patch: Partial<typeof plan>) =>
                setDeposit({ ...policies.deposit, [key]: { ...plan, ...patch } });
              return (
                <Group key={key} legend={<span className="font-mono">{key}</span>} boxed>
                  <div className="grid min-w-0 gap-3 sm:grid-cols-3">
                    <NumberField
                      id={id(at('percent'))}
                      label={f('percent')}
                      value={plan.percent}
                      onChange={(percent) => update({ percent })}
                      error={errorAt(at('percent'))}
                    />
                    <NumberField
                      id={id(at('minDaysBeforeDeparture'))}
                      label={f('minDaysBeforeDeparture')}
                      integer
                      value={plan.minDaysBeforeDeparture}
                      onChange={(minDaysBeforeDeparture) =>
                        update({ minDaysBeforeDeparture })
                      }
                      error={errorAt(at('minDaysBeforeDeparture'))}
                    />
                    <NumberField
                      id={id(at('balanceDaysBeforeDeparture'))}
                      label={f('balanceDaysBeforeDeparture')}
                      integer
                      value={plan.balanceDaysBeforeDeparture}
                      onChange={(balanceDaysBeforeDeparture) =>
                        update({ balanceDaysBeforeDeparture })
                      }
                      error={errorAt(at('balanceDaysBeforeDeparture'))}
                    />
                  </div>
                  <RowError message={errorAt(`deposit.${key}`)} />
                  <div>
                    <Button
                      variant="tertiary"
                      size="sm"
                      onClick={() => setDeposit(without(policies.deposit, key))}
                    >
                      {t('removeItem', { item: key })}
                    </Button>
                  </div>
                </Group>
              );
            })}
            <NewKey
              id={id('deposit-new')}
              label={t('newKey.deposit')}
              addLabel={t('add.deposit')}
              taken={Object.keys(policies.deposit)}
              onAdd={(key) =>
                setDeposit({
                  ...policies.deposit,
                  [key]: {
                    percent: Number.NaN,
                    minDaysBeforeDeparture: Number.NaN,
                    balanceDaysBeforeDeparture: Number.NaN,
                  },
                })
              }
            />
          </Group>
          <Group legend={f('cancellation')} hint={t('cancellationHint')}>
            {Object.keys(policies.cancellation).length === 0 ? (
              <p className="text-body-sm text-muted">{t('none')}</p>
            ) : null}
            {Object.entries(policies.cancellation).map(([key, scale]) => (
              <Group key={key} legend={<span className="font-mono">{key}</span>} boxed>
                <RowList
                  legend={f('bands')}
                  items={scale.bands}
                  itemLabel={(n) => t('items.bands', { n })}
                  addLabel={t('add.bands')}
                  make={() => ({ fromDays: Number.NaN, keepPercent: Number.NaN, fee: 0 })}
                  onChange={(bands) =>
                    setCancellation({ ...policies.cancellation, [key]: { bands } })
                  }
                  layout={3}
                  error={errorAt(`cancellation.${key}.bands`)}
                  renderRow={(band, index, update, column) => {
                    const at = (field: string) =>
                      `cancellation.${key}.bands.${index}.${field}`;
                    return (
                      <>
                        <NumberField
                          id={id(at('fromDays'))}
                          label={column(f('fromDays'))}
                          integer
                          value={band.fromDays}
                          onChange={(fromDays) => update({ fromDays })}
                          error={errorAt(at('fromDays'))}
                        />
                        <NumberField
                          id={id(at('keepPercent'))}
                          label={column(f('keepPercent'))}
                          value={band.keepPercent}
                          onChange={(keepPercent) => update({ keepPercent })}
                          error={errorAt(at('keepPercent'))}
                        />
                        <NumberField
                          id={id(at('fee'))}
                          label={column(f('fee'))}
                          value={band.fee}
                          onChange={(fee) => update({ fee })}
                          error={errorAt(at('fee'))}
                        />
                      </>
                    );
                  }}
                />
                <div>
                  <Button
                    variant="tertiary"
                    size="sm"
                    onClick={() => setCancellation(without(policies.cancellation, key))}
                  >
                    {t('removeItem', { item: key })}
                  </Button>
                </div>
              </Group>
            ))}
            <NewKey
              id={id('cancellation-new')}
              label={t('newKey.cancellation')}
              addLabel={t('add.cancellation')}
              taken={Object.keys(policies.cancellation)}
              onAdd={(key) =>
                setCancellation({
                  ...policies.cancellation,
                  [key]: { bands: [{ fromDays: 0, keepPercent: Number.NaN, fee: 0 }] },
                })
              }
            />
          </Group>
        </div>
      );
    }

    case 'proposals': {
      const proposals = value as Terms['proposals'];
      const policyChoice = (
        field: 'defaultDepositPolicy' | 'defaultCancellationPolicy',
        keys: string[],
      ) => {
        const current = proposals[field];
        const options = [
          { value: '', label: t('none') },
          ...keys.map((key) => ({ value: key, label: key })),
          ...(current !== null && !keys.includes(current)
            ? [{ value: current, label: t('removedOption', { key: current }) }]
            : []),
        ];
        return (
          <ChoiceField
            id={id(field)}
            label={f(field)}
            value={current ?? ''}
            options={options}
            onChange={(choice) => onChange({ ...proposals, [field]: choice || null })}
            error={errorAt(field)}
          />
        );
      };
      return (
        <div className="grid min-w-0 gap-3 sm:grid-cols-3">
          <NumberField
            id={id('validityDays')}
            label={f('validityDays')}
            integer
            value={proposals.validityDays}
            onChange={(validityDays) => onChange({ ...proposals, validityDays })}
            error={errorAt('validityDays')}
          />
          <NumberField
            id={id('responseHours')}
            label={f('responseHours')}
            integer
            value={proposals.responseHours}
            onChange={(responseHours) => onChange({ ...proposals, responseHours })}
            error={errorAt('responseHours')}
          />
          <NumberField
            id={id('planningFee')}
            label={f('planningFee')}
            value={proposals.planningFee}
            onChange={(planningFee) => onChange({ ...proposals, planningFee })}
            error={errorAt('planningFee')}
          />
          {policyChoice('defaultDepositPolicy', policyKeys.deposit)}
          {policyChoice('defaultCancellationPolicy', policyKeys.cancellation)}
        </div>
      );
    }

    case 'customBuilder': {
      const builder = value as Terms['customBuilder'];
      const toggle = (
        <Checkbox
          label={t('builderOn')}
          description={t('builderOnHint')}
          checked={builder !== null}
          onChange={(event) => onChange(event.target.checked ? builderFallback : null)}
        />
      );
      if (builder === null) return toggle;
      const set = (patch: Partial<Builder>) => onChange({ ...builder, ...patch });
      const money = (field: keyof Builder & string, path: string = field) => (
        <NumberField
          id={id(path)}
          label={f(path.split('.').pop()!)}
          value={valueOf(builder, path)}
          onChange={(next) =>
            path.startsWith('guiding.')
              ? set({ guiding: { ...builder.guiding, [path.split('.')[1]!]: next } })
              : set({ [field]: next } as Partial<Builder>)
          }
          error={errorAt(path)}
        />
      );
      const optionList = (list: 'transports' | 'stayStyles') => {
        const priceField = list === 'transports' ? 'pricePerPersonDay' : 'pricePerNight';
        const rows = builder[list] as { key: string; [price: string]: number | string }[];
        const used = rows.map((row) => row.key);
        return (
          <Group legend={f(list)}>
            {rows.map((row, index) => (
              <Row
                key={row.key}
                legend={optionName(list, row.key)}
                name={optionName(list, row.key)}
                index={index}
                layout="named"
                removeLabel={t('removeItem', { item: optionName(list, row.key) })}
                onRemove={() =>
                  set({
                    [list]: rows.filter((_, at) => at !== index),
                  } as Partial<Builder>)
                }
              >
                <NumberField
                  id={id(`${list}.${index}.${priceField}`)}
                  label={columnLabel(f(priceField), index)}
                  value={row[priceField] as number}
                  onChange={(price) =>
                    set({
                      [list]: rows.map((other, at) =>
                        at === index ? { ...other, [priceField]: price } : other,
                      ),
                    } as Partial<Builder>)
                  }
                  error={errorAt(`${list}.${index}.${priceField}`)}
                />
              </Row>
            ))}
            <RowError message={errorAt(list)} />
            <NewOption
              id={id(`${list}-new`)}
              label={t(`newKey.${list}`)}
              options={knownOptions[list]
                .filter((key) => !used.includes(key))
                .map((key) => ({ value: key, label: optionName(list, key) }))}
              onAdd={(key) =>
                set({
                  [list]: [...rows, { key, [priceField]: Number.NaN }],
                } as Partial<Builder>)
              }
            />
          </Group>
        );
      };
      const styleKeys = builder.stayStyles.map((style) => style.key);
      return (
        <div className="flex flex-col gap-5">
          {toggle}
          <div className="grid min-w-0 gap-3 sm:grid-cols-3">
            <ChoiceField
              id={id('status')}
              label={f('status')}
              value={builder.status}
              options={statuses}
              onChange={(status) => set({ status: status as Builder['status'] })}
              error={errorAt('status')}
            />
            <TextField
              id={id('currency')}
              label={f('currency')}
              maxLength={3}
              value={builder.currency}
              onChange={(currency) => set({ currency: currency.toUpperCase() })}
              error={errorAt('currency')}
            />
          </div>
          {optionList('transports')}
          {optionList('stayStyles')}
          <ChoiceField
            id={id('defaultStayStyle')}
            label={f('defaultStayStyle')}
            value={builder.defaultStayStyle}
            options={[
              ...styleKeys.map((key) => ({
                value: key,
                label: optionName('stayStyles', key),
              })),
              ...(styleKeys.includes(builder.defaultStayStyle)
                ? []
                : [
                    {
                      value: builder.defaultStayStyle,
                      label: t('removedOption', {
                        key: optionName('stayStyles', builder.defaultStayStyle),
                      }),
                    },
                  ]),
            ]}
            onChange={(defaultStayStyle) => set({ defaultStayStyle })}
            error={errorAt('defaultStayStyle')}
            className="sm:max-w-xs"
          />
          <Group legend={f('guiding')}>
            <div className="grid min-w-0 gap-3 sm:grid-cols-2">
              {money('guiding', 'guiding.sharedPerPersonDay')}
              {money('guiding', 'guiding.privatePerGroupDay')}
            </div>
          </Group>
          <div className="grid min-w-0 gap-3 sm:grid-cols-2">
            {money('interpreterPerGroupDay')}
            {money('offsetPerNight')}
            {money('feePercent')}
            {money('spreadPercent')}
          </div>
        </div>
      );
    }

    case 'concierge': {
      const concierge = value as Terms['concierge'];
      const set = (patch: Partial<Terms['concierge']>) =>
        onChange({ ...concierge, ...patch });
      return (
        <div className="grid min-w-0 gap-3 sm:grid-cols-3">
          <ChoiceField
            id={id('status')}
            label={f('status')}
            value={concierge.status}
            options={statuses}
            onChange={(status) => set({ status: status as typeof concierge.status })}
            error={errorAt('status')}
          />
          <TextField
            id={id('currency')}
            label={f('currency')}
            maxLength={3}
            value={concierge.currency}
            onChange={(currency) => set({ currency: currency.toUpperCase() })}
            error={errorAt('currency')}
          />
          <NumberField
            id={id('feePerSeat')}
            label={f('feePerSeat')}
            value={concierge.feePerSeat}
            onChange={(feePerSeat) => set({ feePerSeat })}
            error={errorAt('feePerSeat')}
          />
          <NumberField
            id={id('maxSeats')}
            label={f('maxSeats')}
            integer
            value={concierge.maxSeats}
            onChange={(maxSeats) => set({ maxSeats })}
            error={errorAt('maxSeats')}
          />
          <NumberField
            id={id('ticketPaymentDays')}
            label={f('ticketPaymentDays')}
            integer
            value={concierge.ticketPaymentDays}
            onChange={(ticketPaymentDays) => set({ ticketPaymentDays })}
            error={errorAt('ticketPaymentDays')}
          />
        </div>
      );
    }

    case 'workerPayouts': {
      const payouts = value as Terms['workerPayouts'];
      const set = (patch: Partial<Terms['workerPayouts']>) =>
        onChange({ ...payouts, ...patch });
      return (
        <div className="flex flex-col gap-5">
          <div className="grid min-w-0 gap-3 sm:grid-cols-2">
            <ChoiceField
              id={id('status')}
              label={f('status')}
              value={payouts.status}
              options={statuses}
              onChange={(status) => set({ status: status as typeof payouts.status })}
              error={errorAt('status')}
            />
            <TextField
              id={id('office')}
              label={f('office')}
              value={payouts.office ?? ''}
              onChange={(office) => set({ office: office.trim() === '' ? null : office })}
              error={errorAt('office')}
            />
          </div>
          <RowList
            legend={f('sessions')}
            items={payouts.sessions}
            itemLabel={(n) => t('items.sessions', { n })}
            addLabel={t('add.sessions')}
            make={() => ({ weekday: 6, from: '', to: '' })}
            onChange={(sessions) => set({ sessions })}
            layout={3}
            rowError={(index) => errorAt(`sessions.${index}`)}
            renderRow={(session, index, update, column) => (
              <>
                <ChoiceField
                  id={id(`sessions.${index}.weekday`)}
                  label={column(f('weekday'))}
                  value={String(session.weekday)}
                  options={weekdays}
                  onChange={(weekday) => update({ weekday: Number(weekday) })}
                  error={errorAt(`sessions.${index}.weekday`)}
                />
                <TextField
                  id={id(`sessions.${index}.from`)}
                  label={column(f('from'))}
                  type="time"
                  value={session.from}
                  onChange={(from) => update({ from })}
                  error={errorAt(`sessions.${index}.from`)}
                />
                <TextField
                  id={id(`sessions.${index}.to`)}
                  label={column(f('to'))}
                  type="time"
                  value={session.to}
                  onChange={(to) => update({ to })}
                  error={errorAt(`sessions.${index}.to`)}
                />
              </>
            )}
          />
        </div>
      );
    }
  }
}

function valueOf(builder: Builder, path: string): number {
  const [head, tail] = path.split('.') as [keyof Builder, string | undefined];
  const node = builder[head];
  return (tail ? (node as Record<string, number>)[tail] : node) as number;
}
