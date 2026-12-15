import type {
  DocumentDto,
  ReservationDocumentsRetentionDto,
  ReservationDto,
} from '@ota/schemas';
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

import { OverrideNotice } from '@/components/override-notice';
import { deskAccess } from '@/lib/overrides';
import { DocumentPurgeNotes } from '@/components/document-purges';
import { RegenerateDocumentsButton } from '@/components/documents-controls';
import { PageHeader } from '@/components/page-header';
import { ReservationPicker } from '@/components/reservation-picker';
import { apiFetch, getServerSession } from '@/lib/api';

export default async function DocumentsPage({
  searchParams,
}: {
  searchParams: Promise<{ reservation?: string }>;
}) {
  const { reservation } = await searchParams;
  const t = await getTranslations('backoffice.documents');
  const session = await getServerSession();
  const access = await deskAccess(session?.user.role, 'bookings');
  const canManage = access.canManage;

  let reservations: ReservationDto[] = [];
  let documents: DocumentDto[] = [];
  let retention: ReservationDocumentsRetentionDto | null = null;
  let loadError: string | null = null;

  try {
    reservations = await apiFetch<ReservationDto[]>('/reservations');
    if (reservation) {
      [documents, retention] = await Promise.all([
        apiFetch<DocumentDto[]>(`/reservations/${reservation}/documents`),
        apiFetch<ReservationDocumentsRetentionDto>(
          `/reservations/${reservation}/documents/retention`,
        ).catch(() => null),
      ]);
    }
  } catch (error) {
    loadError = error instanceof Error ? error.message : t('loadError');
  }

  return (
    <div className="space-y-6">
      <PageHeader title={t('title')} description={t('description')} />
      <OverrideNotice capability="bookings" overrides={access.overrides} />

      <ReservationPicker
        id="documents-reservation"
        action="/bookings/documents"
        reservations={reservations}
        selectedId={reservation}
      />

      {loadError ? <Alert variant="destructive">{loadError}</Alert> : null}

      {reservation ? (
        <Card>
          <CardHeader>
            <CardTitle>{t('generated')}</CardTitle>
            <CardDescription>
              {t('documentsCount', { count: documents.length })}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <RegenerateDocumentsButton
              reservationId={reservation}
              bookingCode={
                reservations.find((candidate) => candidate.id === reservation)
                  ?.bookingCode ?? null
              }
              canManage={canManage}
              refused={retention?.regenerateRefused ?? false}
            />
            <DocumentPurgeNotes purges={retention?.purges ?? []} />

            {documents.length === 0 ? (
              <Alert>{t('empty')}</Alert>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t('type')}</TableHead>
                    <TableHead>{t('generatedAt')}</TableHead>
                    <TableHead>{t('download')}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {documents.map((document) => (
                    <TableRow key={document.id}>
                      <TableCell>
                        <Badge variant="secondary">
                          {document.type.replaceAll('_', ' ')}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        {new Date(document.generatedAt).toLocaleString()}
                      </TableCell>
                      <TableCell>
                        <a
                          className="text-body-sm font-medium text-primary-600 underline-offset-4 hover:underline"
                          href={`/api/ota/documents/${document.id}/download`}
                          target="_blank"
                          rel="noreferrer"
                        >
                          {t('downloadPdf')}
                        </a>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
