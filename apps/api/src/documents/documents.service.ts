import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { TenantConfig } from '@ota/config';
import type {
  Document,
  Prisma,
  Reservation,
  ReservationPriceLine,
  ServiceItem,
  SupplierProfile,
  User,
} from '@ota/db';
import {
  buildInvoiceModel,
  buildVoucherModel,
  buildWorkOrderModels,
  renderInvoiceHtml,
  renderVoucherHtml,
  renderWorkOrderHtml,
  type DocumentBranding,
  type ReservationDocumentInput,
} from '@ota/documents';
import { DocumentType, UserRole, referenceAmount } from '@ota/domain';
import {
  documentPurgeSchema,
  type DocumentDto,
  type DocumentPurgeDto,
  type ReservationDocumentsRetentionDto,
} from '@ota/schemas';

import type { AuthUser } from '../common/auth/auth-user';
import { loadOfacGate } from '../compliance/ofac-gate';
import { PrismaService } from '../prisma/prisma.service';
import { TENANT_CONFIG } from '../tenant/tenant.tokens';
import { DOCUMENTS_PURGED_ACTION } from '../retention/document-retention.service';
import { OperatingSettingsService } from '../settings/operating-settings.service';
import { DOCUMENT_RENDERER, type DocumentRenderer } from './document-renderer';
import { DOCUMENT_STORAGE, type DocumentStorage } from './document-storage';

const OPS_ROLES: readonly string[] = [
  UserRole.OperationsAdmin,
  UserRole.AdministrativeSupport,
  UserRole.SuperAdmin,
];

type ReservationForDocuments = Reservation & {
  user: User;
  serviceItems: Array<
    ServiceItem & { supplier: (SupplierProfile & { user: User }) | null }
  >;
  priceLines: ReservationPriceLine[];
  /** M10: the booking's confirmed event seats (absent in older test fakes). */
  eventRequests?: Array<
    Prisma.EventRequestGetPayload<{ include: typeof EVENT_TICKETS_INCLUDE }>
  >;
};

const EVENT_TICKETS_INCLUDE = {
  event: { include: { nights: { orderBy: { position: 'asc' } } } },
  category: true,
} satisfies Prisma.EventRequestInclude;

function toDocumentDto(document: Document): DocumentDto {
  return {
    id: document.id,
    type: document.type,
    storageKey: document.storageKey,
    generatedAt: document.generatedAt.toISOString(),
  };
}

function toDocumentInput(reservation: ReservationForDocuments): ReservationDocumentInput {
  return {
    bookingCode: reservation.bookingCode,
    startDate: reservation.startDate.toISOString(),
    endDate: reservation.endDate.toISOString(),
    totalCurrency: reservation.totalCurrency,
    totalAmount: reservation.totalAmount.toString(),
    status: reservation.status,
    traveler: {
      fullName: reservation.user.fullName,
      email: reservation.user.email,
    },
    serviceItems: reservation.serviceItems.map((item) => ({
      id: item.id,
      serviceType: item.serviceType,
      province: item.province,
      serviceDateStart: item.serviceDateStart.toISOString(),
      serviceDateEnd: item.serviceDateEnd.toISOString(),
      payoutRate: item.payoutRate.toString(),
      travelerPrice: item.travelerPrice === null ? null : item.travelerPrice.toFixed(2),
      meetingPoint: item.meetingPoint,
      dropOff: item.dropOff,
      workerBrief: item.workerBrief,
      supplier: item.supplier
        ? {
            fullName: item.supplier.user.fullName,
            primaryPhone: item.supplier.primaryPhone,
          }
        : null,
    })),
    priceLines: reservation.priceLines.map((line) => ({
      kind: line.kind,
      label: line.label,
      quantity: line.quantity.toString(),
      amount: line.amount.toFixed(2),
    })),
    eventTickets: (reservation.eventRequests ?? []).map((request) => ({
      eventName: request.event.name,
      place: request.event.place,
      categoryName: request.category.name,
      seats: request.seats,
      nights: request.event.nights
        .filter((night) => request.nightIds.includes(night.id))
        .map((night) => ({
          date: night.date.toISOString(),
          label: night.label,
          venue: night.venue,
        })),
    })),
    displayReference:
      reservation.displayCurrency &&
      reservation.displayRate !== null &&
      reservation.displayRateDate
        ? {
            currency: reservation.displayCurrency,
            rate: reservation.displayRate.toString(),
            rateDate: reservation.displayRateDate.toISOString().slice(0, 10),
            amount: referenceAmount(
              Number(reservation.totalAmount),
              Number(reservation.displayRate),
            ).toFixed(2),
          }
        : null,
  };
}

@Injectable()
export class DocumentsService {
  private readonly logger = new Logger(DocumentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(DOCUMENT_RENDERER) private readonly renderer: DocumentRenderer,
    @Inject(DOCUMENT_STORAGE) private readonly storage: DocumentStorage,
    @Inject(TENANT_CONFIG) private readonly tenant: TenantConfig,
    private readonly settings: OperatingSettingsService,
  ) {}

  private async branding(): Promise<DocumentBranding> {
    const { emergencyContacts } = await this.settings.tenantInForce();
    return {
      agencyName: this.tenant.branding.agencyName,
      licenseNumber: this.tenant.branding.licenseNumber,
      primaryColor: this.tenant.branding.primaryColor,
      supportEmail: this.tenant.branding.supportEmail,
      supportPhone: this.tenant.branding.supportPhone,
      emergencyContacts,
    };
  }

  async list(reservationId: string): Promise<DocumentDto[]> {
    const documents = await this.prisma.document.findMany({
      where: { reservationId },
      orderBy: { generatedAt: 'asc' },
    });
    return documents.map(toDocumentDto);
  }

  /**
   * Whether the desk may regenerate the booking's documents (not once its
   * traveler is anonymized, PII Tier 2 D5a) and the retention scan's passes
   * over them, newest first, from the `documents.purged` audit rows.
   */
  async retention(reservationId: string): Promise<ReservationDocumentsRetentionDto> {
    const reservation = await this.prisma.reservation.findUnique({
      where: { id: reservationId },
      select: { user: { select: { anonymizedAt: true } } },
    });
    if (!reservation) {
      throw new NotFoundException(`Reservation ${reservationId} not found`);
    }
    const rows = await this.prisma.auditLog.findMany({
      where: {
        entityType: 'Reservation',
        entityId: reservationId,
        action: DOCUMENTS_PURGED_ACTION,
      },
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true, metadata: true },
    });
    return {
      regenerateRefused: Boolean(reservation.user.anonymizedAt),
      purges: rows.flatMap((row): DocumentPurgeDto[] => {
        const parsed = documentPurgeSchema
          .omit({ purgedAt: true })
          .safeParse(row.metadata);
        return parsed.success
          ? [{ purgedAt: row.createdAt.toISOString(), ...parsed.data }]
          : [];
      }),
    };
  }

  /**
   * Load a stored document for download. The operations roles may read any
   * document. Anyone else, a service worker included, may only fetch the
   * traveler documents of a booking they own, never a supplier work order (it
   * carries the internal payout rate).
   */
  async read(
    documentId: string,
    actor: AuthUser,
  ): Promise<{ document: Document; data: Uint8Array }> {
    const document = await this.prisma.document.findUnique({
      where: { id: documentId },
      include: { reservation: { select: { userId: true } } },
    });
    if (!document) {
      throw new NotFoundException(`Document ${documentId} not found`);
    }
    if (!OPS_ROLES.includes(actor.role)) {
      if (document.reservation.userId !== actor.id) {
        throw new ForbiddenException('Document belongs to another booking');
      }
      if (document.type === DocumentType.WorkOrder) {
        throw new ForbiddenException('Supplier work orders are not traveler documents');
      }
    }
    return { document, data: await this.storage.read(document.storageKey) };
  }

  /**
   * The latest stored file of each requested type, named for an email
   * attachment (`voucher-<code>.pdf`). Types never issued, and files that
   * cannot be read, are left out (and logged), so a missing file never stops
   * the email; the supplier work orders are never asked for here.
   */
  async attachments(
    reservationId: string,
    types: readonly DocumentType[],
  ): Promise<{ type: DocumentType; filename: string; content: Uint8Array }[]> {
    const documents = await this.prisma.document.findMany({
      where: { reservationId, type: { in: [...types] } },
      orderBy: { generatedAt: 'desc' },
      include: { reservation: { select: { bookingCode: true } } },
    });
    const latest = types
      .map((type) => documents.find((document) => document.type === type))
      .filter((document): document is (typeof documents)[number] => Boolean(document));
    const files = await Promise.all(
      latest.map(async (document) => {
        try {
          return {
            type: document.type as DocumentType,
            filename: `${document.type.toLowerCase()}-${document.reservation.bookingCode}.pdf`,
            content: await this.storage.read(document.storageKey),
          };
        } catch (error) {
          this.logger.warn(
            `Document ${document.id} could not be read for an email: ${
              error instanceof Error ? error.message : 'unknown error'
            }`,
          );
          return null;
        }
      }),
    );
    return files.filter((file): file is NonNullable<typeof file> => file !== null);
  }

  /**
   * Compile the legal document set for a reservation: traveler voucher, one
   * supplier work order per assigned service, and an invoice. Each PDF is
   * stored and recorded; the caller (or the CONFIRMED transition) invokes this.
   * While a US traveler has no OFAC certification (M3 D3) the voucher and work
   * orders are held: only the invoice is issued, and the hold is audited. Once
   * the traveler is anonymized it is refused (409 `DocumentsRetired`, PII Tier 2
   * D5a): a voucher would print the placeholder address and a new invoice would
   * overwrite the one issued.
   */
  async generate(reservationId: string, actor: AuthUser | null): Promise<DocumentDto[]> {
    const reservation = await this.prisma.reservation.findUnique({
      where: { id: reservationId },
      include: {
        user: true,
        serviceItems: { include: { supplier: { include: { user: true } } } },
        priceLines: { orderBy: { position: 'asc' } },
        eventRequests: {
          where: { status: 'CONFIRMED' },
          orderBy: { confirmedAt: 'asc' },
          include: EVENT_TICKETS_INCLUDE,
        },
      },
    });
    if (!reservation) {
      throw new NotFoundException(`Reservation ${reservationId} not found`);
    }
    if (reservation.user.anonymizedAt) {
      throw new ConflictException({
        error: 'DocumentsRetired',
        message:
          "The traveler's data was erased, so this booking's documents are not issued again",
      });
    }

    const input = toDocumentInput(reservation);
    const branding = await this.branding();
    const gate = await loadOfacGate(this.prisma, reservationId);
    const held = gate.missing.length > 0;
    const artifacts: Array<{ type: DocumentType; html: string }> = [
      ...(held
        ? []
        : [
            {
              type: DocumentType.Voucher,
              html: renderVoucherHtml(buildVoucherModel(input), branding),
            },
            ...buildWorkOrderModels(input).map((model) => ({
              type: DocumentType.WorkOrder,
              html: renderWorkOrderHtml(model, branding),
            })),
          ]),
      {
        type: DocumentType.Invoice,
        html: renderInvoiceHtml(buildInvoiceModel(input), branding),
      },
    ];

    const created: DocumentDto[] = [];
    for (const [index, artifact] of artifacts.entries()) {
      const bytes = await this.renderer.render(artifact.html);
      const key = `${reservation.bookingCode}/${artifact.type.toLowerCase()}-${index + 1}.pdf`;
      await this.storage.save(key, bytes);
      const document = await this.prisma.document.create({
        data: { reservationId, type: artifact.type, storageKey: key },
      });
      created.push(toDocumentDto(document));
    }

    await this.prisma.auditLog.create({
      data: {
        actorUserId: actor?.id ?? null,
        action: 'documents.generated',
        entityType: 'Reservation',
        entityId: reservationId,
        metadata: { count: created.length },
      },
    });
    if (held) {
      await this.prisma.auditLog.create({
        data: {
          actorUserId: actor?.id ?? null,
          action: 'documents.held',
          entityType: 'Reservation',
          entityId: reservationId,
          metadata: {
            reason: 'ofac_certification_missing',
            travelers: gate.missing.length,
          },
        },
      });
    }

    return created;
  }
}
