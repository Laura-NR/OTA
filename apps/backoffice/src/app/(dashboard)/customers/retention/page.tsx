import {
  IMPORT_BATCH_RETENTION_DAYS,
  REVIEWED_APPLICATION_RETENTION_DAYS,
  SUPPLIER_ERASURE_GRACE_DAYS,
  UNREVIEWED_APPLICATION_RETENTION_MONTHS,
} from '@ota/domain';
import type { RetentionPendingSupplierDto, RetentionPendingUserDto } from '@ota/schemas';
import {
  Alert,
  Badge,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@ota/ui';
import { getTranslations } from 'next-intl/server';
import Link from 'next/link';

import { getThresholds } from '@/lib/operating';
import { PageHeader } from '@/components/page-header';
import { apiFetch } from '@/lib/api';

function statusVariant(
  status: string,
): 'secondary' | 'outline' | 'destructive' | 'success' {
  if (status === 'PURGE_DUE') {
    return 'destructive';
  }
  if (status === 'GRACE_PERIOD') {
    return 'secondary';
  }
  if (status === 'ANONYMIZED') {
    return 'success';
  }
  return 'outline';
}

function formatDate(value: string | null): string {
  return value ? value.slice(0, 10) : '—';
}

export default async function RetentionPage() {
  const t = await getTranslations('backoffice.retention');
  const thresholds = await getThresholds();
  const pending = await apiFetch<RetentionPendingUserDto[]>(
    '/retention/pending?limit=100',
  ).catch(() => []);
  const suppliers = await apiFetch<RetentionPendingSupplierDto[]>(
    '/retention/suppliers',
  ).catch(() => []);

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('title')}
        description={t('description', {
          months: thresholds.retentionTriggerMonths,
          days: thresholds.retentionGraceDays,
        })}
      />
      <p className="text-body-sm text-secondary">
        {t('otherRules', {
          reviewedDays: REVIEWED_APPLICATION_RETENTION_DAYS,
          unreviewedMonths: UNREVIEWED_APPLICATION_RETENTION_MONTHS,
          importDays: IMPORT_BATCH_RETENTION_DAYS,
        })}
      </p>
      <p className="text-body-sm text-secondary" data-document-rules>
        {t('documentRules')}{' '}
        {thresholds.fiscalDocumentRetentionYears === null
          ? t('fiscalKept')
          : t('fiscalAge', { years: thresholds.fiscalDocumentRetentionYears })}
      </p>

      <Card>
        <CardHeader>
          <CardTitle>{t('pipeline')}</CardTitle>
          <CardDescription>{t('pipelineDescription')}</CardDescription>
        </CardHeader>
        <CardContent>
          {pending.length === 0 ? (
            <Alert>{t('empty')}</Alert>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('traveler')}</TableHead>
                  <TableHead>{t('status')}</TableHead>
                  <TableHead>{t('lastCompleted')}</TableHead>
                  <TableHead>{t('noticeSent')}</TableHead>
                  <TableHead>{t('consent')}</TableHead>
                  <TableHead>{t('anonymizes')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {pending.map((row) => (
                  <TableRow key={row.userId}>
                    <TableCell className="font-medium">
                      {row.fullName ?? row.email ?? row.userId}
                    </TableCell>
                    <TableCell>
                      <Badge variant={statusVariant(row.status)}>{row.status}</Badge>
                    </TableCell>
                    <TableCell>{formatDate(row.latestCompletedAt)}</TableCell>
                    <TableCell>{formatDate(row.noticeSentAt)}</TableCell>
                    <TableCell>{formatDate(row.consentGrantedAt)}</TableCell>
                    <TableCell>{formatDate(row.purgeAt)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t('suppliers.title')}</CardTitle>
          <CardDescription>
            {t('suppliers.description', { days: SUPPLIER_ERASURE_GRACE_DAYS })}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {suppliers.length === 0 ? (
            <Alert>{t('suppliers.empty')}</Alert>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('suppliers.supplier')}</TableHead>
                  <TableHead>{t('suppliers.category')}</TableHead>
                  <TableHead>{t('suppliers.offboarded')}</TableHead>
                  <TableHead>{t('suppliers.erases')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {suppliers.map((row) => (
                  <TableRow key={row.supplierId}>
                    <TableCell className="font-medium">
                      <Link
                        href={`/suppliers/${row.supplierId}`}
                        className="text-primary-600 underline-offset-4 hover:underline"
                      >
                        {row.fullName ?? row.supplierId}
                      </Link>
                    </TableCell>
                    <TableCell>{row.category.replaceAll('_', ' ')}</TableCell>
                    <TableCell>{formatDate(row.offboardedAt)}</TableCell>
                    <TableCell>{formatDate(row.eraseAt)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
