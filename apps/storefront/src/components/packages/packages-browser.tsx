'use client';

import {
  DURATION_BUCKETS,
  PACKAGE_SORTS,
  filterChanges,
  packageProvinces,
  searchPackages,
  sortChange,
  telemetryId,
  type DurationBucketId,
  type PackageSort,
} from '@ota/domain';
import type { PackageDto, PackagesContent } from '@ota/schemas';
import {
  Button,
  buttonClassName,
  cn,
  Drawer,
  FilterChip,
  Icon,
  Input,
  Select,
} from '@ota/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import { PricesSetInEur } from '@/components/currency/price';
import { PackageCard } from '@/components/package-card';
import { useTelemetry } from '@/components/telemetry/telemetry-provider';
import { Link, usePathname } from '@/i18n/navigation';
import { MAX_COMPARE, MIN_COMPARE } from '@/lib/compare-limits';
import { useCompareSelection } from '@/lib/compare-selection';
import { formatMoney } from '@/lib/format';
import {
  packageQueryString,
  parsePackageQuery,
  toCriteria,
  type PackageQuery,
} from '@/lib/package-query';
import { queryApplied, searchParamsRecord } from '@/lib/url-query';

const SORT_KEYS: Record<PackageSort, string> = {
  recommended: 'recommended',
  'price-asc': 'priceAsc',
  'price-desc': 'priceDesc',
  'duration-asc': 'durationAsc',
};

/**
 * The active filters as T-Events filter values: ids, never what was typed
 * (a text search is only "on"), province names as ids.
 */
function filterValues(query: PackageQuery): Record<string, string[]> {
  return {
    query: query.query ? ['text'] : [],
    province: query.provinces.map(telemetryId),
    duration: query.durations,
    price: [
      ...(query.minPrice !== null ? [`min-${query.minPrice}`] : []),
      ...(query.maxPrice !== null ? [`max-${query.maxPrice}`] : []),
    ],
    power: query.power ? ['on'] : [],
  };
}

const EMPTY: Omit<PackageQuery, 'sort'> = {
  query: '',
  provinces: [],
  durations: [],
  minPrice: null,
  maxPrice: null,
  power: false,
};

/**
 * Packages (Packages / M-Packages boards): filters by province, length,
 * price and backup power at every stay (M6 D6(b)), a sort, the active filters
 * as removable chips, and a Compare box on
 * every card feeding the compare tray. Filtering runs here on the live
 * catalogue and the URL keeps up, so a filtered list can be shared. The
 * board's type, sleep, pace, conditions and impact filters need the package
 * model (M1) and are not drawn.
 */
export function PackagesBrowser({
  packages,
  instant,
  custom,
}: {
  packages: readonly PackageDto[];
  instant: boolean;
  custom: PackagesContent['custom'] | null;
}) {
  const t = useTranslations('packages.browser');
  const locale = useLocale();
  const pathname = usePathname();
  const [query, setQuery] = useState<PackageQuery>(() => parsePackageQuery({}));
  // The page is the same for everyone and rendered without the address's
  // query (`docs/cacheable-pages-plan.md` P8a): the filters come from it here,
  // before the first paint, and the URL and T-Events effects wait for them.
  const [fromUrl, setFromUrl] = useState(false);
  useLayoutEffect(() => {
    setQuery(parsePackageQuery(searchParamsRecord(window.location.search)));
    setFromUrl(true);
    queryApplied();
  }, []);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const compare = useCompareSelection();
  const { track } = useTelemetry();
  const tracked = useRef<{ key: string; values: Record<string, string[]> } | null>(null);

  const shown = searchPackages(packages, toCriteria(query));
  const currency = packages[0]?.currency ?? 'EUR';
  const money = (value: number) => formatMoney(value, currency, locale);

  useEffect(() => {
    if (!fromUrl) return;
    // Keep the URL in step without a server round trip.
    const search = packageQueryString(query);
    const url = `${window.location.pathname}${search ? `?${search}` : ''}`;
    if (url !== `${window.location.pathname}${window.location.search}`) {
      window.history.replaceState(null, '', url);
    }
  }, [query, pathname, fromUrl]);

  // T-Events: each filter value added or removed, then the results it gave
  // (a zero-result set is where people leave). Sorting is not a new search.
  const resultsCount = shown.length;
  useEffect(() => {
    if (!fromUrl) return;
    const key = packageQueryString({ ...query, sort: 'recommended' });
    if (tracked.current?.key === key) {
      return;
    }
    const values = filterValues(query);
    const { applied, removed, activeCount } = filterChanges(
      tracked.current?.values ?? {},
      values,
    );
    tracked.current = { key, values };
    for (const [event, changes] of [
      ['filter_applied', applied],
      ['filter_removed', removed],
    ] as const) {
      for (const change of changes) {
        track(event, {
          filter_name: change.name,
          filter_value: change.value,
          active_filters_count: activeCount,
        });
      }
    }
    track('search_results_loaded', {
      results_count: resultsCount,
      zero_results: resultsCount === 0,
    });
  }, [query, resultsCount, track, fromUrl]);

  const provinceCounts = new Map<string, number>();
  for (const pkg of packages) {
    for (const province of packageProvinces(pkg)) {
      provinceCounts.set(province, (provinceCounts.get(province) ?? 0) + 1);
    }
  }
  const provinces = [...provinceCounts.keys()].sort((a, b) => a.localeCompare(b, locale));
  const poweredCount = packages.filter((pkg) => pkg.backupPower).length;

  const toggleIn = <T,>(values: readonly T[], value: T): T[] =>
    values.includes(value) ? values.filter((item) => item !== value) : [...values, value];

  const chips: { key: string; label: string; remove: () => void }[] = [
    ...(query.query
      ? [
          {
            key: 'q',
            label: t('queryChip', { query: query.query }),
            remove: () => setQuery({ ...query, query: '' }),
          },
        ]
      : []),
    ...query.provinces.map((province) => ({
      key: `province-${province}`,
      label: province,
      remove: () =>
        setQuery({
          ...query,
          provinces: query.provinces.filter((item) => item !== province),
        }),
    })),
    ...query.durations.map((duration) => ({
      key: `duration-${duration}`,
      label: t(`durations.${duration}`),
      remove: () =>
        setQuery({
          ...query,
          durations: query.durations.filter((item) => item !== duration),
        }),
    })),
    ...(query.minPrice !== null || query.maxPrice !== null
      ? [
          {
            key: 'price',
            label:
              query.minPrice !== null && query.maxPrice !== null
                ? `${money(query.minPrice)}–${money(query.maxPrice)}`
                : query.minPrice !== null
                  ? t('priceFrom', { price: money(query.minPrice) })
                  : t('priceTo', { price: money(query.maxPrice ?? 0) }),
            remove: () => setQuery({ ...query, minPrice: null, maxPrice: null }),
          },
        ]
      : []),
    ...(query.power
      ? [
          {
            key: 'power',
            label: t('backupPower'),
            remove: () => setQuery({ ...query, power: false }),
          },
        ]
      : []),
  ];
  const clearAll = () => setQuery({ ...EMPTY, sort: query.sort });
  const picked = packages.filter((pkg) => compare.selected.includes(pkg.slug));
  // The fixed tray's height joins the root's scroll padding (globals.css), so a
  // focused card is never scrolled under it (WCAG 2.4.11).
  const tray = useRef<HTMLElement>(null);
  const trayShown = picked.length > 0;
  useEffect(() => {
    const element = tray.current;
    if (!trayShown || !element) {
      return;
    }
    const root = document.documentElement;
    const observer = new ResizeObserver(() => {
      root.style.setProperty('--fixed-tray', `${element.offsetHeight}px`);
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
      root.style.removeProperty('--fixed-tray');
    };
  }, [trayShown]);

  // Rendered twice (the aside from `lg`, the drawer below it), so ids take a prefix.
  const filters = (prefix: string) => (
    <div className="flex flex-col divide-y">
      <div
        role="group"
        aria-labelledby={`${prefix}-where`}
        className="flex flex-col pb-4"
      >
        <p id={`${prefix}-where`} className="pb-1 text-body font-semibold text-default">
          {t('where')}
        </p>
        {provinces.map((province) => (
          <label
            key={province}
            className="flex min-h-touch cursor-pointer items-center gap-3 text-body text-default"
          >
            <input
              type="checkbox"
              className="h-5 w-5 shrink-0 accent-primary-600"
              checked={query.provinces.includes(province)}
              onChange={() =>
                setQuery({ ...query, provinces: toggleIn(query.provinces, province) })
              }
            />
            <span className="flex-1">{province}</span>
            <span className="text-caption text-muted">
              {provinceCounts.get(province)}
            </span>
          </label>
        ))}
      </div>
      <div
        role="group"
        aria-labelledby={`${prefix}-duration`}
        className="flex flex-col gap-3 py-4"
      >
        <p id={`${prefix}-duration`} className="text-body font-semibold text-default">
          {t('duration')}
        </p>
        <div className="flex flex-wrap gap-2">
          {DURATION_BUCKETS.map((bucket) => {
            const on = query.durations.includes(bucket.id);
            return (
              <button
                key={bucket.id}
                type="button"
                aria-pressed={on}
                onClick={() =>
                  setQuery({
                    ...query,
                    durations: toggleIn<DurationBucketId>(query.durations, bucket.id),
                  })
                }
                className={cn(
                  'h-10 rounded-full border px-4 text-body transition-colors',
                  on
                    ? 'border-primary-600 bg-action-primary text-on-primary'
                    : 'border-input bg-surface text-default hover:bg-neutral-100',
                )}
              >
                {t(`durations.${bucket.id}`)}
              </button>
            );
          })}
        </div>
      </div>
      <div
        role="group"
        aria-labelledby={`${prefix}-price`}
        className="flex flex-col gap-2 py-4"
      >
        <p id={`${prefix}-price`} className="text-body font-semibold text-default">
          {t('price')}
        </p>
        <div className="grid grid-cols-[1fr_auto_1fr] items-end gap-2">
          <label className="flex flex-col gap-1 text-caption text-muted">
            {t('min')}
            <Input
              type="number"
              inputMode="numeric"
              min={0}
              value={query.minPrice ?? ''}
              onChange={(event) =>
                setQuery({
                  ...query,
                  minPrice: event.target.value === '' ? null : Number(event.target.value),
                })
              }
            />
          </label>
          <span aria-hidden="true" className="pb-2 text-muted">
            –
          </span>
          <label className="flex flex-col gap-1 text-caption text-muted">
            {t('max')}
            <Input
              type="number"
              inputMode="numeric"
              min={0}
              value={query.maxPrice ?? ''}
              onChange={(event) =>
                setQuery({
                  ...query,
                  maxPrice: event.target.value === '' ? null : Number(event.target.value),
                })
              }
            />
          </label>
        </div>
        <p className="text-caption text-muted">{t('priceNote', { currency })}</p>
      </div>
      <div
        role="group"
        aria-labelledby={`${prefix}-conditions`}
        className="flex flex-col pt-4"
      >
        <p
          id={`${prefix}-conditions`}
          className="pb-1 text-body font-semibold text-default"
        >
          {t('conditions')}
        </p>
        <label className="flex min-h-touch cursor-pointer items-center gap-3 text-body text-default">
          <input
            type="checkbox"
            className="h-5 w-5 shrink-0 accent-primary-600"
            checked={query.power}
            onChange={() => setQuery({ ...query, power: !query.power })}
          />
          <span className="flex-1">{t('backupPower')}</span>
          <span className="text-caption text-muted">{poweredCount}</span>
        </label>
        <p className="text-caption text-muted">{t('backupPowerNote')}</p>
      </div>
    </div>
  );

  return (
    <div data-url-state className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button
          variant="secondary"
          className="lg:hidden"
          onClick={() => setFiltersOpen(true)}
          aria-haspopup="dialog"
        >
          <Icon name="sliders" />
          {t('filters')}
          {chips.length > 0 ? ` · ${chips.length}` : ''}
        </Button>
        <label className="ml-auto flex min-w-0 items-center gap-3 text-body-sm text-secondary">
          {t('sortBy')}
          <Select
            className="w-56 min-w-0"
            value={query.sort}
            onChange={(event) => {
              setQuery({ ...query, sort: event.target.value as PackageSort });
              track('sort_changed', sortChange(event.target.value));
            }}
          >
            {PACKAGE_SORTS.map((sort) => (
              <option key={sort} value={sort}>
                {t(`sorts.${SORT_KEYS[sort]}`)}
              </option>
            ))}
          </Select>
        </label>
      </div>

      <Drawer
        open={filtersOpen}
        onClose={() => setFiltersOpen(false)}
        title={t('filters')}
        closeLabel={t('closeFilters')}
      >
        <div className="flex flex-col gap-4">
          {filters('drawer-filter')}
          <div className="flex gap-2">
            <Button className="flex-1" onClick={() => setFiltersOpen(false)}>
              {t('show', { count: shown.length })}
            </Button>
            <Button variant="tertiary" onClick={clearAll}>
              {t('clearAll')}
            </Button>
          </div>
        </div>
      </Drawer>

      <div className="grid items-start gap-6 lg:grid-cols-[300px_minmax(0,1fr)]">
        <section
          aria-labelledby="filters-title"
          className="hidden flex-col gap-3 rounded-lg border bg-surface p-5 lg:flex"
        >
          <div className="flex items-center justify-between gap-3 border-b pb-3">
            <h2 id="filters-title" className="text-h4 text-default">
              {t('filters')}
            </h2>
            {chips.length > 0 ? (
              <Button variant="tertiary" size="sm" onClick={clearAll}>
                {t('clearAll')}
              </Button>
            ) : null}
          </div>
          {filters('filter')}
        </section>

        <section aria-labelledby="results-title" className="flex min-w-0 flex-col gap-5">
          <h2 id="results-title" className="sr-only">
            {t('results')}
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            {chips.map((chip) => (
              <FilterChip
                key={chip.key}
                onRemove={chip.remove}
                removeLabel={t('removeFilter', { label: chip.label })}
              >
                {chip.label}
              </FilterChip>
            ))}
            {chips.length > 0 ? (
              <Button variant="tertiary" size="sm" onClick={clearAll}>
                {t('clearAll')}
              </Button>
            ) : null}
            <p role="status" className="ml-auto text-body-sm text-secondary">
              {t('showing', { shown: shown.length, total: packages.length })}
            </p>
          </div>
          <PricesSetInEur className="-mt-3" />

          {shown.length === 0 ? (
            <div className="flex flex-col items-start gap-3 rounded-lg border border-dashed p-6">
              <p className="text-body text-secondary">{t('empty')}</p>
              <Button variant="secondary" onClick={clearAll}>
                {t('clearAll')}
              </Button>
            </div>
          ) : (
            <ul className="grid gap-6 xl:grid-cols-2">
              {shown.map((pkg, index) => {
                const on = compare.selected.includes(pkg.slug);
                const full = !on && compare.selected.length >= MAX_COMPARE;
                return (
                  <li key={pkg.id} className="flex min-w-0">
                    <PackageCard
                      pkg={pkg}
                      instant={instant}
                      position={index + 1}
                      compare={
                        <label
                          className={cn(
                            buttonClassName({ variant: 'secondary' }),
                            'cursor-pointer gap-2 has-[[aria-disabled=true]]:cursor-not-allowed has-[[aria-disabled=true]]:opacity-60',
                            on && 'border-primary-600 bg-primary-50',
                          )}
                          title={
                            full ? t('compareFull', { max: MAX_COMPARE }) : undefined
                          }
                        >
                          <input
                            type="checkbox"
                            className="h-5 w-5 accent-primary-600"
                            checked={on}
                            // Focusable when full, with the tray's reason (DS 05 disabled state).
                            aria-disabled={full || undefined}
                            aria-describedby={full ? 'compare-full' : undefined}
                            onChange={() => {
                              if (full) {
                                return;
                              }
                              if (!on) {
                                track('compare_added', {
                                  package_id: pkg.slug,
                                  count: compare.selected.length + 1,
                                });
                              }
                              compare.toggle(pkg.slug);
                            }}
                          />
                          {t('compare')}
                          <span className="sr-only"> {pkg.name}</span>
                        </label>
                      }
                    />
                  </li>
                );
              })}
            </ul>
          )}

          {custom ? (
            <div className="flex flex-col items-start gap-3 rounded-lg border bg-surface p-6">
              {custom.eyebrow ? (
                <p className="text-overline uppercase text-secondary-600">
                  {custom.eyebrow}
                </p>
              ) : null}
              <p className="text-h4 text-default">{custom.text}</p>
              <Link href="/custom" className={buttonClassName({ variant: 'secondary' })}>
                {custom.cta}
              </Link>
            </div>
          ) : null}
        </section>
      </div>

      {picked.length > 0 ? (
        // Room under the last card for the fixed tray.
        <div aria-hidden="true" className="h-16" />
      ) : null}
      {picked.length > 0 ? (
        <section
          ref={tray}
          aria-label={t('trayLabel')}
          className="fixed inset-x-0 bottom-16 z-20 bg-neutral-900 text-neutral-0 md:bottom-0"
        >
          <div className="mx-auto flex max-w-container flex-wrap items-center gap-x-4 gap-y-2 px-6 py-3 md:px-8 lg:px-10">
            <p className="text-body font-semibold">
              {t('trayTitle', { count: picked.length })}
            </p>
            {compare.selected.length >= MAX_COMPARE ? (
              <p id="compare-full" className="text-body-sm text-neutral-200">
                {t('compareFull', { max: MAX_COMPARE })}
              </p>
            ) : null}
            <p className="hidden min-w-0 flex-1 truncate text-body-sm text-neutral-200 md:block">
              {picked.map((pkg) => pkg.name).join(' · ')}
            </p>
            <div className="ml-auto flex items-center gap-3">
              <button
                type="button"
                onClick={compare.clear}
                className="font-semibold text-accent-500 underline-offset-[3px] hover:underline focus-visible:outline-accent-500"
              >
                {t('trayClear')}
              </button>
              {picked.length >= MIN_COMPARE ? (
                <Link
                  href={`/packages/compare?trips=${picked.map((pkg) => pkg.slug).join(',')}`}
                  className={cn(
                    buttonClassName(),
                    'bg-accent-500 text-neutral-900 hover:bg-accent-600 focus-visible:outline-accent-500',
                  )}
                >
                  {t('trayGo')}
                </Link>
              ) : (
                <span className="text-body-sm text-neutral-200">
                  {t('trayHint', { min: MIN_COMPARE })}
                </span>
              )}
            </div>
          </div>
        </section>
      ) : null}
    </div>
  );
}
