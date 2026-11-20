import {
  SupplierCategory,
  UserRole,
  VerificationStatus,
  canAutoDispatch,
  isCredentialExpiringSoon,
  meetsReliabilityFloor,
} from '@ota/domain';
import type {
  SupplierCredentialsDto,
  SupplierDetailDto,
  SupplierPayoutLedgerDto,
  SupplierReliabilityDto,
} from '@ota/schemas';
import { Alert, Badge, ResponsiveTable, buttonClassName, cn } from '@ota/ui';
import { getLocale, getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';

import { OverrideNotice } from '@/components/override-notice';
import { deskAccess } from '@/lib/overrides';
import { AvailabilityCalendar } from '@/components/availability-calendar';
import { SupplierCredentials } from '@/components/supplier-credentials';
import { CancelOffboarding, SupplierOffboard } from '@/components/supplier-offboarding';
import { SupplierPayoutMethod } from '@/components/supplier-payout-method';
import { SupplierPayoutRecord } from '@/components/supplier-payout-record';
import { SupplierResourcesForm } from '@/components/supplier-resources-form';
import { SupplierVehicleForm } from '@/components/supplier-vehicle-form';
import { SupplierVehicleRequest } from '@/components/supplier-vehicle-request';
import { VerificationActions } from '@/components/verification-actions';
import { WorkerSignInCode } from '@/components/worker-sign-in-code';
import { WorkerSignOut } from '@/components/worker-sign-out';
import { WorkerThread } from '@/components/worker-thread';
import { getThresholds } from '@/lib/operating';
import { apiFetch, getServerSession } from '@/lib/api';
import { ApiError } from '@/lib/errors';
import { calendarDate, moneyExact, opsDate, opsTime, percent } from '@/lib/ops-format';
import { lastJobLabel } from '@/lib/suppliers';

const EDIT_ROLES: readonly string[] = [
  UserRole.OperationsAdmin,
  UserRole.AdministrativeSupport,
  UserRole.SuperAdmin,
];

/** Who may issue a worker sign-in code or sign a worker out; no permission override reaches them (W1). */
const SIGN_IN_CODE_ROLES: readonly string[] = [
  UserRole.OperationsAdmin,
  UserRole.SuperAdmin,
];

/** Who may write to a worker; the support role reads (worker messages M6). */
const WORKER_MESSAGE_ROLES: readonly string[] = [
  UserRole.OperationsAdmin,
  UserRole.SuperAdmin,
];

const DAY_MS = 24 * 60 * 60 * 1000;

type ExpiryBadge = {
  label: string;
  variant: 'success' | 'destructive' | 'warning' | 'outline';
};

function Panel({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section className="flex min-w-0 flex-col gap-3 rounded-lg border bg-surface px-5 py-4">
      <div className="flex flex-col gap-0.5">
        <h2 className="text-h4">{title}</h2>
        {description ? <p className="text-caption text-muted">{description}</p> : null}
      </div>
      {children}
    </section>
  );
}

/**
 * The supplier inspector (A-Suppliers): the worker's profile, the credential
 * inspector (spec §4.5), the auto-dispatch state, reliability and job history,
 * a casa's backup power or a driver's vehicle and fuel reserve (M6), the
 * worker app sign-in code (`docs/worker-app-plan.md` W1), the worker's thread
 * with the desk (`docs/schema-w-messages.md` M6), the payouts the
 * worker sees in the app with their method, pay day, payments, receipts and
 * "Record payout…" (W-Earnings, `docs/schema-w-earnings.md`), the
 * availability calendar and "Off-board…" (`docs/schema-pii-tier3.md`; an
 * erased supplier's page shows no personal data). Guide specialities wait
 * (M6 D7).
 */
export default async function SupplierDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const t = await getTranslations('backoffice.supplierDetail');
  const credentialsT = await getTranslations('backoffice.credentials');
  const serviceTypeT = await getTranslations('status.serviceType');
  const locale = await getLocale();
  const session = await getServerSession();
  const role = session?.user.role ?? '';
  const access = await deskAccess(role, 'suppliers');
  const canVerify = access.canManage;
  const canEdit = EDIT_ROLES.includes(role);
  const canIssueSignInCode = SIGN_IN_CODE_ROLES.includes(role);
  const canMessageWorker = WORKER_MESSAGE_ROLES.includes(role);

  const supplier = await apiFetch<SupplierDetailDto>(`/suppliers/${id}`).catch(
    (error: unknown) => {
      if (error instanceof ApiError && error.status === 404) {
        notFound();
      }
      throw error;
    },
  );
  const offboardingT = await getTranslations('backoffice.supplierDetail.offboarding');
  if (supplier.erasedAt) {
    // PII Tier 3 T5a: an erased supplier's page shows no personal data.
    return (
      <div className="flex flex-col gap-6">
        <div className="flex flex-col gap-2">
          <Link href="/suppliers" className="text-body-sm text-muted hover:text-default">
            {t('back')}
          </Link>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="font-display text-h3">{offboardingT('erasedTitle')}</h1>
            <Badge variant="outline">{offboardingT('erasedBadge')}</Badge>
          </div>
          <p className="text-caption text-muted">
            {supplier.category.replaceAll('_', ' ')} ·{' '}
            {supplier.provincesActive.join(', ') || '—'}
          </p>
        </div>
        <Alert variant="info">
          {offboardingT('erased', { date: calendarDate(supplier.erasedAt, locale) })}
        </Alert>
      </div>
    );
  }
  const ledger = await apiFetch<SupplierPayoutLedgerDto>(`/suppliers/${id}/payouts`);
  const credentials = await apiFetch<SupplierCredentialsDto>(
    `/suppliers/${id}/credentials`,
  );
  const reliability = await apiFetch<SupplierReliabilityDto[]>(
    '/quality/supplier-reliability',
  )
    .then((rows) => rows.find((row) => row.supplierId === id) ?? null)
    .catch(() => null);

  const now = new Date();
  const thresholds = await getThresholds();
  const windowDays = thresholds.credentialExpiryWindowDays;
  const expiresAt = supplier.credentialExpiresAt;
  const expiryDays = expiresAt
    ? Math.ceil((new Date(expiresAt).getTime() - now.getTime()) / DAY_MS)
    : null;
  const expiry: ExpiryBadge = !expiresAt
    ? { label: t('noExpiry'), variant: 'outline' }
    : expiryDays! < 0
      ? { label: t('expired', { days: Math.abs(expiryDays!) }), variant: 'destructive' }
      : expiryDays! <= windowDays
        ? { label: t('expiresIn', { days: expiryDays! }), variant: 'warning' }
        : { label: new Date(expiresAt).toLocaleDateString(locale), variant: 'success' };

  const eligible = canAutoDispatch(
    {
      verificationStatus: supplier.verificationStatus,
      isAvailable: supplier.isAvailable,
      credentialExpiresAt: expiresAt ? new Date(expiresAt) : null,
    },
    now,
    windowDays,
  );
  const paused =
    supplier.verificationStatus === VerificationStatus.Verified &&
    expiresAt !== null &&
    isCredentialExpiringSoon(new Date(expiresAt), now, windowDays);
  const auto =
    eligible &&
    !meetsReliabilityFloor(
      reliability,
      thresholds.reliabilityFloorPercent / 100,
      thresholds.reliabilityMinAnswered,
    )
      ? {
          label: t('autoReliability'),
          variant: 'warning' as const,
          why: t('autoWhyReliability', {
            floor: thresholds.reliabilityFloorPercent,
            min: thresholds.reliabilityMinAnswered,
          }),
        }
      : eligible
        ? {
            label: t('autoOn'),
            variant: 'success' as const,
            why: t('autoWhyOn', { days: windowDays }),
          }
        : paused
          ? {
              label: t('autoPaused'),
              variant: 'warning' as const,
              why: t('autoWhyPaused', { days: windowDays }),
            }
          : supplier.verificationStatus !== VerificationStatus.Verified
            ? { label: t('autoOff'), variant: 'outline' as const, why: t('autoWhyOff') }
            : {
                label: t('autoUnavailable'),
                variant: 'outline' as const,
                why: t('autoWhyUnavailable'),
              };

  const phone = supplier.primaryPhone.replace(/[^+\d]/g, '');
  const resourcesKind =
    supplier.category === SupplierCategory.HomestayHost
      ? 'casa'
      : supplier.category === SupplierCategory.PrivateDriver
        ? 'driver'
        : null;
  const resources = supplier.resources;
  // The vehicle's insurance date is the verified insurance document's (X3a).
  const insuranceDays = supplier.vehicle?.insuranceUntil
    ? Math.ceil(
        (new Date(supplier.vehicle.insuranceUntil).getTime() - now.getTime()) / DAY_MS,
      )
    : null;
  const insurance: ExpiryBadge | null =
    insuranceDays === null
      ? null
      : insuranceDays < 0
        ? { label: t('vehicle.insuranceExpired'), variant: 'destructive' }
        : insuranceDays <= windowDays
          ? {
              label: t('vehicle.insuranceEnds', { days: insuranceDays }),
              variant: 'warning',
            }
          : null;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <Link href="/suppliers" className="text-body-sm text-muted hover:text-default">
          {t('back')}
        </Link>
        <div className="flex flex-wrap items-start gap-3">
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="font-display text-h3">
                {supplier.fullName ?? supplier.email}
              </h1>
              <Badge
                variant={
                  supplier.verificationStatus === VerificationStatus.Verified
                    ? 'success'
                    : supplier.verificationStatus === VerificationStatus.Rejected ||
                        supplier.verificationStatus === VerificationStatus.Suspended
                      ? 'destructive'
                      : 'secondary'
                }
              >
                {supplier.verificationStatus.replaceAll('_', ' ')}
              </Badge>
            </div>
            <p className="text-caption text-muted">
              {supplier.category.replaceAll('_', ' ')} ·{' '}
              {supplier.provincesActive.join(', ') || '—'}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <a
              href={`tel:${phone}`}
              className={buttonClassName({ variant: 'secondary', size: 'sm' })}
            >
              {supplier.primaryPhone}
            </a>
            <a
              href={`https://wa.me/${phone.replace(/^\+/, '')}`}
              target="_blank"
              rel="noreferrer"
              className={buttonClassName({ variant: 'secondary', size: 'sm' })}
            >
              WhatsApp
            </a>
            <a
              href="#worker-thread"
              className={buttonClassName({ variant: 'secondary', size: 'sm' })}
            >
              {t('workerThread.open')}
            </a>
            <a
              href={`mailto:${supplier.email}`}
              className={buttonClassName({ variant: 'secondary', size: 'sm' })}
            >
              {supplier.email}
            </a>
          </div>
        </div>
      </div>

      <OverrideNotice capability="suppliers" overrides={access.overrides} />

      {supplier.offboardedAt && supplier.eraseAt ? (
        <Alert
          variant="warning"
          title={offboardingT('bannerTitle', {
            date: calendarDate(supplier.offboardedAt, locale),
          })}
        >
          <div className="flex flex-col gap-3">
            <p>
              {offboardingT('banner', {
                name: supplier.fullName ?? supplier.email,
                eraseDate: calendarDate(supplier.eraseAt, locale),
              })}
            </p>
            {canVerify ? <CancelOffboarding supplierId={supplier.id} /> : null}
          </div>
        </Alert>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title={t('profile')} description={supplier.category.replaceAll('_', ' ')}>
          <dl className="grid grid-cols-2 gap-4 text-body-sm">
            <div>
              <dt className="text-caption uppercase text-muted">{t('provinces')}</dt>
              <dd className="mt-1">{supplier.provincesActive.join(', ') || '—'}</dd>
            </div>
            <div>
              <dt className="text-caption uppercase text-muted">{t('rtnLicence')}</dt>
              <dd className="mt-1 font-mono">{supplier.rtnLicenseNumber}</dd>
            </div>
            <div>
              <dt className="text-caption uppercase text-muted">
                {t('credentialExpiry')}
              </dt>
              <dd className="mt-1">
                <Badge variant={expiry.variant}>{expiry.label}</Badge>
              </dd>
            </div>
            <div>
              <dt className="text-caption uppercase text-muted">{t('dispatchLabel')}</dt>
              <dd className="mt-1">{supplier.isAvailable ? t('yes') : t('no')}</dd>
            </div>
          </dl>
          {canVerify &&
          supplier.verificationStatus !== 'VERIFIED' &&
          credentials.missing.length > 0 ? (
            <p className="text-body-sm text-secondary">
              {t('approvalBlocked', {
                documents: credentials.missing
                  .map((kind) => credentialsT(`kinds.${kind}`))
                  .join(', '),
              })}
            </p>
          ) : null}
          <VerificationActions
            supplierId={supplier.id}
            status={supplier.verificationStatus}
            canVerify={canVerify && !supplier.offboardedAt}
          />
        </Panel>

        <Panel title={t('autoTitle')}>
          <Badge variant={auto.variant} className="self-start">
            {auto.label}
          </Badge>
          <p className="text-body-sm text-secondary">{auto.why}</p>
        </Panel>
      </div>

      {canIssueSignInCode ? (
        <Panel title={t('signInCode.title')} description={t('signInCode.description')}>
          <div className="flex flex-wrap gap-2">
            <WorkerSignInCode
              supplierId={supplier.id}
              name={supplier.fullName ?? supplier.email}
            />
            <WorkerSignOut
              supplierId={supplier.id}
              name={supplier.fullName ?? supplier.email}
            />
          </div>
        </Panel>
      ) : null}

      <div id="worker-thread" className="scroll-mt-4">
        <Panel
          title={t('workerThread.title')}
          description={t('workerThread.description')}
        >
          <WorkerThread
            supplierId={supplier.id}
            workerName={supplier.fullName ?? supplier.email}
            phone={supplier.primaryPhone}
            subtitle={supplier.category.replaceAll('_', ' ')}
            serviceItemId={null}
            canWrite={canMessageWorker}
            headingId="worker-thread-name"
            nameAsHeading={false}
          />
        </Panel>
      </div>

      <Panel title={t('reliabilityTitle')} description={t('reliabilityDescription')}>
        {!reliability || reliability.offers === 0 ? (
          <p className="text-body-sm text-muted">{t('noReliability')}</p>
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            <Stat label={t('accepted')} value={String(reliability.accepted)} />
            <Stat label={t('declined')} value={String(reliability.declined)} />
            <Stat label={t('timedOut')} value={String(reliability.timedOut)} />
            <Stat
              label={t('response')}
              value={t('minutes', { minutes: reliability.averageResponseMinutes })}
            />
            <Stat
              label={t('acceptance')}
              value={percent(reliability.acceptanceRate, locale)}
            />
          </div>
        )}
        <div className="grid gap-3 sm:grid-cols-[minmax(0,10rem)_minmax(0,1fr)]">
          <Stat label={t('jobs12m')} value={String(supplier.jobs12m)} />
          <Stat
            mono={false}
            label={t('lastJob')}
            value={
              supplier.lastJob
                ? lastJobLabel(supplier.lastJob, locale, serviceTypeT)
                : t('noJob')
            }
          />
        </div>
      </Panel>

      <Panel title={t('payouts.title')} description={t('payouts.description')}>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {(
            [
              ['pending', t('payouts.pending'), supplier.payouts.pending],
              ['thisMonth', t('payouts.thisMonth'), supplier.payouts.thisMonth],
              [
                'paidThisYear',
                t('payouts.paidYear', { year: supplier.payouts.year }),
                supplier.payouts.paidThisYear,
              ],
              ['issue', t('payouts.issue'), supplier.payouts.issue],
            ] as const
          ).map(([key, label, total]) => (
            <Stat
              key={key}
              label={label}
              value={moneyExact(Number(total.amount), supplier.payouts.currency, locale)}
              note={t('payouts.jobs', { count: total.jobs })}
            />
          ))}
        </div>
        <p className="text-body-sm text-secondary">
          {[
            supplier.payouts.method
              ? t(`payouts.methods.${supplier.payouts.method}`) +
                (supplier.payouts.method === 'CASH_OFFICE' && supplier.payouts.office
                  ? ` · ${supplier.payouts.office}`
                  : '')
              : t('payouts.methodNotSet'),
            supplier.payouts.nextPayDay
              ? t('payouts.nextPayDay', {
                  day: calendarDate(supplier.payouts.nextPayDay.day, locale),
                  from: supplier.payouts.nextPayDay.from,
                  to: supplier.payouts.nextPayDay.to,
                })
              : null,
            t('payouts.rule', { days: supplier.payouts.businessDays }),
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
        <SupplierPayoutMethod
          key={supplier.payouts.method ?? 'none'}
          supplierId={supplier.id}
          method={supplier.payouts.method}
          canEdit={canVerify}
        />
        {canVerify ? (
          <div className="border-t pt-4">
            <SupplierPayoutRecord
              key={ledger.payable.map((job) => job.serviceItemId).join()}
              supplierId={supplier.id}
              currency={ledger.currency}
              locale={locale}
              payable={ledger.payable}
              method={supplier.payouts.method}
            />
          </div>
        ) : null}
        <div className="flex flex-col gap-2 border-t pt-4">
          <h3 className="text-body font-semibold">{t('payouts.payments')}</h3>
          {ledger.payments.length === 0 ? (
            <p className="text-body-sm text-muted">{t('payouts.noPayments')}</p>
          ) : (
            <ResponsiveTable
              scrollRegionLabel={t('payouts.payments')}
              columns={[
                { label: t('payouts.paidOn') },
                { label: t('payouts.amount'), cellClassName: 'font-mono' },
                { label: t('payouts.paidWith') },
                { label: t('payouts.jobsColumn') },
                { label: t('payouts.recordedBy') },
                { label: t('payouts.receipt') },
              ]}
              rows={ledger.payments.map((payment) => ({
                key: payment.id,
                cells: [
                  calendarDate(payment.paidAt, locale),
                  moneyExact(Number(payment.amount), payment.currency, locale),
                  t(`payouts.methods.${payment.method}`),
                  String(payment.jobs),
                  payment.recordedBy ?? '—',
                  <a
                    key="receipt"
                    href={`/api/ota/suppliers/${supplier.id}/payouts/${payment.id}/receipt`}
                    target="_blank"
                    rel="noreferrer"
                    className="text-body-sm font-semibold text-primary-600 underline underline-offset-[3px]"
                  >
                    {t('payouts.receiptPdf')}
                  </a>,
                ],
              }))}
            />
          )}
        </div>
      </Panel>

      {resourcesKind ? (
        <Panel
          title={t(`resources.${resourcesKind}Title`)}
          description={t(`resources.${resourcesKind}Description`)}
        >
          {resourcesKind === 'driver' ? (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-body font-semibold">{t('vehicle.title')}</h3>
                {insurance ? (
                  <Badge variant={insurance.variant}>{insurance.label}</Badge>
                ) : null}
              </div>
              {supplier.pendingVehicle ? (
                <SupplierVehicleRequest
                  key={supplier.pendingVehicle.requestedAt}
                  supplierId={supplier.id}
                  currentPlate={supplier.vehicle?.plate ?? null}
                  request={supplier.pendingVehicle}
                  canDecide={canVerify}
                />
              ) : null}
              <SupplierVehicleForm
                key={JSON.stringify(supplier.vehicle)}
                supplierId={supplier.id}
                vehicle={supplier.vehicle}
                canEdit={canVerify}
              />
              <h3 className="border-t pt-4 text-body font-semibold">
                {t('vehicle.fuelTitle')}
              </h3>
            </>
          ) : null}
          <SupplierResourcesForm
            key={resources?.confirmedAt ?? 'never'}
            supplierId={supplier.id}
            kind={resourcesKind}
            resources={resources}
            confirmedWhen={
              resources
                ? `${opsDate(resources.confirmedAt, locale)} ${opsTime(resources.confirmedAt, locale)}`
                : null
            }
            staleDays={thresholds.resourcesStaleDays}
            canEdit={canVerify}
          />
        </Panel>
      ) : null}

      <Panel title={t('credentialDocument')} description={t('credentialDescription')}>
        <SupplierCredentials
          supplierId={supplier.id}
          credentials={credentials}
          canUpload={canEdit}
          canReview={canVerify}
        />
      </Panel>

      <Panel title={t('availability')} description={t('availabilityDescription')}>
        <div className="space-y-3">
          {supplier.longBlock ? (
            <Alert
              variant="warning"
              title={t('longBlockTitle', { days: supplier.longBlock.days })}
            >
              {t('longBlock', {
                from: calendarDate(supplier.longBlock.from, locale),
                to: calendarDate(supplier.longBlock.to, locale),
              })}
            </Alert>
          ) : null}
          <AvailabilityCalendar supplierId={supplier.id} canEdit={canVerify} />
        </div>
      </Panel>

      {canVerify && !supplier.offboardedAt ? (
        <Panel title={offboardingT('title')} description={offboardingT('description')}>
          <SupplierOffboard
            supplierId={supplier.id}
            name={supplier.fullName ?? supplier.email}
          />
        </Panel>
      ) : null}
    </div>
  );
}

function Stat({
  label,
  value,
  mono = true,
  note,
}: {
  label: string;
  value: string;
  /** Figures are set in mono; a sentence such as the last job is not. */
  mono?: boolean;
  /** A line under the figure, such as how many jobs a sum covers. */
  note?: string;
}) {
  return (
    <div className="flex flex-col gap-0.5 rounded-md bg-neutral-50 px-3 py-2">
      <span className="text-caption text-muted">{label}</span>
      <span className={cn('text-body', mono && 'font-mono')}>{value}</span>
      {note ? <span className="text-caption text-muted">{note}</span> : null}
    </div>
  );
}
