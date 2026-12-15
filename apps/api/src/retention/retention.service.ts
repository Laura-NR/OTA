import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import type { TenantConfig } from '@ota/config';
import { Prisma, Role } from '@ota/db';
import {
  isRetentionNoticeDue,
  isRetentionPurgeDue,
  isRetentionReminderDue,
  retentionPurgeAt,
  retentionStatus,
  eventRequestPurgeDue,
  isInvitePurgeDue,
  type RetentionClock,
  type RetentionPolicy,
} from '@ota/domain';
import { retentionNoticeEmail, type Mailer } from '@ota/email';
import type {
  ListRetentionQuery,
  RetentionPendingUserDto,
  RetentionScanResultDto,
} from '@ota/schemas';
import type { ObjectStorage } from '@ota/storage';

import { MAILER } from '../email/email.module';
import { PrismaService } from '../prisma/prisma.service';
import { OperatingSettingsService } from '../settings/operating-settings.service';
import { OBJECT_STORAGE } from '../storage/storage.module';
import { TENANT_CONFIG } from '../tenant/tenant.tokens';
import { signRetentionToken, verifyRetentionToken } from './retention-token';
import { DocumentRetentionService } from './document-retention.service';
import { RETENTION_SCHEDULER, type RetentionScheduler } from './retention.scheduler';
import { SupplierRetentionService } from './supplier-retention.service';

const STATUS_ORDER: Record<string, number> = {
  PURGE_DUE: 0,
  GRACE_PERIOD: 1,
  NOTICE_DUE: 2,
  ANONYMIZED: 3,
};

export interface KeepAliveResult {
  status: number;
  html: string;
}

interface RetentionUserRow {
  id: string;
  email: string;
  fullName: string | null;
  retentionNoticeSentAt: Date | null;
  retentionConsentGrantedAt: Date | null;
  anonymizedAt: Date | null;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function iso(date: Date | null): string | null {
  return date ? date.toISOString() : null;
}

/** Free-text keys that must not survive anonymization in audit metadata. */
const PII_AUDIT_KEYS = ['reason', 'note', 'email', 'declineReason'];

/**
 * Remove free-text PII keys from an audit metadata object. Returns undefined
 * when there is nothing to change, so the caller can skip the write.
 */
function redactAuditMetadata(
  metadata: Prisma.JsonValue | null,
): Prisma.JsonObject | undefined {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
    return undefined;
  }
  let changed = false;
  const cleaned: Prisma.JsonObject = {};
  for (const [key, value] of Object.entries(metadata)) {
    if (PII_AUDIT_KEYS.includes(key)) {
      changed = true;
      continue;
    }
    cleaned[key] = value as Prisma.JsonValue;
  }
  return changed ? cleaned : undefined;
}

/**
 * GDPR retention lifecycle (spec §3.5). Sends the 6-month keep-alive notice,
 * honors the tokenized confirmation, and anonymizes records whose 30-day grace
 * period lapsed — scrubbing PII while keeping the reservation/payment/audit rows
 * that back the fiscal aggregates.
 */
@Injectable()
export class RetentionService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RetentionService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(MAILER) private readonly mailer: Mailer,
    @Inject(TENANT_CONFIG) private readonly tenant: TenantConfig,
    @Inject(RETENTION_SCHEDULER) private readonly scheduler: RetentionScheduler,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
    private readonly settings: OperatingSettingsService,
    private readonly suppliers: SupplierRetentionService,
    private readonly documents: DocumentRetentionService,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.scheduler.schedule(async () => {
      await this.scan();
    });
  }

  async onModuleDestroy(): Promise<void> {
    await this.scheduler.close();
  }

  /**
   * One pass of the lifecycle job, under the retention policy in force (M9):
   * notices first, then their one reminder a week before the deadline, then
   * due purges, then the OFAC affidavits whose five years have run out (M3,
   * D6), then staff invitations closed for 90 days (M9), then event requests
   * closed without a booking for 90 days (M10), then PII Tier 3: supplier
   * applications, import batches and off-boarded suppliers past their 30 days.
   */
  async scan(): Promise<RetentionScanResultDto> {
    const now = new Date();
    const policy = await this.settings.retentionPolicy();
    const noticed = await this.sendDueNotices(now, policy);
    const reminded = await this.sendDueReminders(now, policy);
    const purged = await this.purgeExpired(now, policy);
    const affidavitsDeleted = await this.sweepAffidavits(now);
    const invitesDeleted = await this.sweepInvites(now);
    const eventRequestsDeleted = await this.sweepEventRequests(now);
    const applicationsDeleted = await this.suppliers.sweepApplications(now);
    const importBatchesDeleted = await this.suppliers.sweepImportBatches(now);
    const suppliersErased = await this.suppliers.eraseDueSuppliers(now);
    // Last, so the documents of this run's purges and erasures go too (PII Tier 2).
    const { documentsDeleted, proofsDeleted } = await this.documents.sweep(now);
    const result: RetentionScanResultDto = {
      noticed,
      reminded,
      purged,
      affidavitsDeleted,
      invitesDeleted,
      eventRequestsDeleted,
      applicationsDeleted,
      importBatchesDeleted,
      suppliersErased,
      documentsDeleted,
      proofsDeleted,
    };
    if (Object.values(result).some((count) => count > 0)) {
      this.logger.log(
        `Retention scan: ${noticed} notice(s) sent, ${reminded} reminder(s) sent, ${purged} record(s) anonymized, ${affidavitsDeleted} affidavit(s) past retention deleted, ${invitesDeleted} closed invitation(s) deleted, ${eventRequestsDeleted} closed event request(s) deleted, ${applicationsDeleted} supplier application(s) deleted, ${importBatchesDeleted} import batch(es) deleted, ${suppliersErased} supplier(s) erased, ${documentsDeleted} document(s) and ${proofsDeleted} proof(s) of transfer deleted`,
      );
    }
    return result;
  }

  /**
   * Delete event requests that closed without ever reaching a booking, 90 days
   * after they closed (M10 D9, the board's "keep it for 90 days"). The audit
   * log keeps the steps by reference.
   */
  private async sweepEventRequests(now: Date): Promise<number> {
    const candidates = await this.prisma.eventRequest.findMany({
      where: {
        status: { in: ['UNAVAILABLE', 'CANCELLED'] },
        reservationId: null,
        closedAt: { not: null },
      },
      select: { id: true, status: true, reservationId: true, closedAt: true },
    });
    const due = candidates.filter((request) => eventRequestPurgeDue(request, now));
    if (due.length === 0) return 0;
    const deleted = await this.prisma.eventRequest.deleteMany({
      where: { id: { in: due.map((request) => request.id) } },
    });
    return deleted.count;
  }

  /**
   * Delete staff invitations 90 days after they closed (accepted, revoked or
   * expired): each holds a work email, and the audit log keeps the event.
   */
  private async sweepInvites(now: Date): Promise<number> {
    const candidates = await this.prisma.staffInvite.findMany({
      where: {
        OR: [
          { acceptedAt: { not: null } },
          { revokedAt: { not: null } },
          { expiresAt: { lte: now } },
        ],
      },
    });
    const due = candidates.filter((invite) => isInvitePurgeDue(invite, now));
    if (due.length === 0) return 0;
    const deleted = await this.prisma.staffInvite.deleteMany({
      where: { id: { in: due.map((invite) => invite.id) } },
    });
    return deleted.count;
  }

  /**
   * Delete affidavits past `retainUntil` and their scans. They are kept out of
   * the traveler purge (their own snapshot outlives it) and end only here; a
   * newer affidavit that superseded one keeps its row, its link turning null.
   */
  private async sweepAffidavits(now: Date): Promise<number> {
    const expired = await this.prisma.travelerAffidavit.findMany({
      where: { retainUntil: { lt: now } },
      select: { id: true, documentKey: true },
    });
    if (expired.length === 0) {
      return 0;
    }
    for (const affidavit of expired) {
      if (affidavit.documentKey) {
        await this.storage.delete(affidavit.documentKey).catch(() => undefined);
      }
    }
    await this.prisma.travelerAffidavit.deleteMany({
      where: { id: { in: expired.map((affidavit) => affidavit.id) } },
    });
    await this.prisma.auditLog.create({
      data: {
        action: 'retention.affidavits_deleted',
        entityType: 'TravelerAffidavit',
        entityId: null,
        metadata: { count: expired.length },
      },
    });
    return expired.length;
  }

  /** Travelers whose lifecycle is not simply ACTIVE, most urgent first. */
  async listPending(query: ListRetentionQuery): Promise<RetentionPendingUserDto[]> {
    const now = new Date();
    const policy = await this.settings.retentionPolicy();
    const completions = await this.prisma.reservation.groupBy({
      by: ['userId'],
      where: { completedAt: { not: null }, user: { role: Role.TRAVELER } },
      _max: { completedAt: true },
    });

    const pending: RetentionPendingUserDto[] = [];
    for (const row of completions) {
      const user = await this.prisma.user.findUnique({ where: { id: row.userId } });
      if (!user || user.role !== Role.TRAVELER) {
        continue;
      }
      const dto = this.toPendingDto(
        {
          id: user.id,
          email: user.email,
          fullName: user.fullName,
          retentionNoticeSentAt: user.retentionNoticeSentAt,
          retentionConsentGrantedAt: user.retentionConsentGrantedAt,
          anonymizedAt: user.anonymizedAt,
        },
        row._max.completedAt,
        now,
        policy,
      );
      if (dto) {
        pending.push(dto);
      }
    }

    pending.sort((a, b) => {
      const byStatus = (STATUS_ORDER[a.status] ?? 99) - (STATUS_ORDER[b.status] ?? 99);
      if (byStatus !== 0) {
        return byStatus;
      }
      return (a.purgeAt ?? '').localeCompare(b.purgeAt ?? '');
    });

    return pending.slice(0, query.limit);
  }

  /**
   * Grant the keep-alive confirmation for a token. Returns an HTML page and an
   * HTTP status so the email link resolves to a readable, branded result.
   */
  async confirmKeepAlive(token: string): Promise<KeepAliveResult> {
    const secret = process.env.AUTH_SECRET;
    const payload = secret ? verifyRetentionToken(token, secret) : null;
    if (!payload) {
      return this.keepAlivePage(
        400,
        'This link is invalid or has expired. Please contact the agency if you still wish to keep your account.',
      );
    }

    const user = await this.prisma.user.findUnique({
      where: { id: payload.userId },
      select: { id: true, anonymizedAt: true },
    });
    if (!user) {
      return this.keepAlivePage(400, 'This link is invalid or has expired.');
    }
    if (user.anonymizedAt) {
      return this.keepAlivePage(
        409,
        'This account has already been anonymized and can no longer be restored.',
      );
    }

    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: { retentionConsentGrantedAt: now },
      });
      await tx.auditLog.create({
        data: {
          action: 'retention.consent_granted',
          entityType: 'User',
          entityId: user.id,
          metadata: {},
        },
      });
    });

    return this.keepAlivePage(
      200,
      'Thank you. Your account will stay active for another 12 months.',
    );
  }

  private async sendDueNotices(now: Date, policy: RetentionPolicy): Promise<number> {
    const completions = await this.prisma.reservation.groupBy({
      by: ['userId'],
      where: { completedAt: { not: null }, user: { role: Role.TRAVELER } },
      _max: { completedAt: true },
    });

    const authSecret = process.env.AUTH_SECRET;
    if (!authSecret) {
      this.logger.error('AUTH_SECRET is not set; cannot send retention notices');
      return 0;
    }

    let noticed = 0;
    for (const row of completions) {
      const latestCompletedAt = row._max.completedAt;
      if (!latestCompletedAt) {
        continue;
      }
      const user = await this.prisma.user.findUnique({ where: { id: row.userId } });
      if (!user || user.role !== Role.TRAVELER) {
        continue;
      }
      const clock: RetentionClock = {
        latestCompletedAt,
        noticeSentAt: user.retentionNoticeSentAt,
        consentGrantedAt: user.retentionConsentGrantedAt,
        anonymizedAt: user.anonymizedAt,
      };
      if (!isRetentionNoticeDue(clock, now, policy)) {
        continue;
      }

      const purgeAt = retentionPurgeAt(now, policy);
      const token = signRetentionToken({
        userId: user.id,
        expiresAt: purgeAt,
        secret: authSecret,
      });

      try {
        await this.mailer.send(
          retentionNoticeEmail({
            to: user.email,
            keepAliveUrl: `${this.linkBaseUrl()}/retention/keep-alive?token=${encodeURIComponent(token)}`,
            purgeAt,
            branding: this.tenant.branding,
            name: user.fullName,
            locale: user.locale,
          }),
        );
      } catch (error) {
        this.logger.warn(
          `Retention notice failed for user ${user.id}: ${
            error instanceof Error ? error.message : 'unknown error'
          }`,
        );
        continue;
      }

      await this.prisma.$transaction(async (tx) => {
        await tx.user.update({
          where: { id: user.id },
          data: { retentionNoticeSentAt: now },
        });
        await tx.auditLog.create({
          data: {
            action: 'retention.notice_sent',
            entityType: 'User',
            entityId: user.id,
            metadata: { purgeAt: purgeAt.toISOString() },
          },
        });
      });
      noticed += 1;
    }

    return noticed;
  }

  /**
   * E-Retention's one reminder: a week before the deadline, to a traveler who
   * has not kept the account. The audit log, keyed by the notice it follows,
   * is the sent ledger, so a re-run never sends twice and no column is added.
   */
  private async sendDueReminders(now: Date, policy: RetentionPolicy): Promise<number> {
    const authSecret = process.env.AUTH_SECRET;
    if (!authSecret) {
      return 0;
    }
    const users = await this.prisma.user.findMany({
      where: {
        role: Role.TRAVELER,
        anonymizedAt: null,
        retentionNoticeSentAt: { not: null },
      },
    });

    let reminded = 0;
    for (const user of users) {
      const noticeSentAt = user.retentionNoticeSentAt!;
      const clock: RetentionClock = {
        latestCompletedAt: null,
        noticeSentAt,
        consentGrantedAt: user.retentionConsentGrantedAt,
        anonymizedAt: user.anonymizedAt,
      };
      if (!isRetentionReminderDue(clock, now, policy)) {
        continue;
      }
      const already = await this.prisma.auditLog.findFirst({
        where: {
          action: 'retention.reminder_sent',
          entityType: 'User',
          entityId: user.id,
          metadata: { path: ['noticeSentAt'], equals: noticeSentAt.toISOString() },
        },
        select: { id: true },
      });
      if (already) {
        continue;
      }

      const purgeAt = retentionPurgeAt(noticeSentAt, policy);
      const token = signRetentionToken({
        userId: user.id,
        expiresAt: purgeAt,
        secret: authSecret,
      });
      try {
        await this.mailer.send(
          retentionNoticeEmail({
            to: user.email,
            keepAliveUrl: `${this.linkBaseUrl()}/retention/keep-alive?token=${encodeURIComponent(token)}`,
            purgeAt,
            branding: this.tenant.branding,
            name: user.fullName,
            locale: user.locale,
            reminder: true,
          }),
        );
      } catch (error) {
        this.logger.warn(
          `Retention reminder failed for user ${user.id}: ${
            error instanceof Error ? error.message : 'unknown error'
          }`,
        );
        continue;
      }
      await this.prisma.auditLog.create({
        data: {
          action: 'retention.reminder_sent',
          entityType: 'User',
          entityId: user.id,
          metadata: {
            noticeSentAt: noticeSentAt.toISOString(),
            purgeAt: purgeAt.toISOString(),
          },
        },
      });
      reminded += 1;
    }
    return reminded;
  }

  private async purgeExpired(now: Date, policy: RetentionPolicy): Promise<number> {
    const candidates = await this.prisma.user.findMany({
      where: {
        role: Role.TRAVELER,
        anonymizedAt: null,
        retentionNoticeSentAt: { not: null },
      },
    });

    let purged = 0;
    for (const user of candidates) {
      const clock: RetentionClock = {
        latestCompletedAt: null,
        noticeSentAt: user.retentionNoticeSentAt,
        consentGrantedAt: user.retentionConsentGrantedAt,
        anonymizedAt: user.anonymizedAt,
      };
      if (!isRetentionPurgeDue(clock, now, policy)) {
        continue;
      }
      await this.anonymize(user.id, user.email, now);
      purged += 1;
    }

    return purged;
  }

  /**
   * Scrub the traveler's PII and revoke their credentials in one transaction.
   * Fiscal rows (reservation totals, service items, price lines, payment
   * receipts, audit trail) are kept, but free-text PII on the traveler's
   * bookings is redacted, every traveler in their parties loses name, date of
   * birth, nationality, passport and emergency contact, and their consent log
   * loses its link to them (`docs/pii-at-rest-review.md`, Tier 1; M3 D6). OFAC
   * affidavits are kept for their five years, critical-advisory
   * acknowledgements stay with the anonymized user (M7 D8), and disruption
   * cases keep the booking's safety state and choice but lose its notes (M8).
   */
  private async anonymize(userId: string, email: string, now: Date): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const reservations = await tx.reservation.findMany({
        where: { userId },
        select: { id: true, serviceItems: { select: { id: true } } },
      });
      const reservationIds = reservations.map((reservation) => reservation.id);
      const serviceItemIds = reservations.flatMap((reservation) =>
        reservation.serviceItems.map((item) => item.id),
      );

      // Redact reservation-scoped free text; keep the rows (sender, rating,
      // severity, dates) so aggregate metrics survive.
      await tx.reservation.updateMany({
        where: { userId },
        data: { customItineraryPayload: Prisma.DbNull },
      });
      await tx.message.updateMany({
        where: { reservationId: { in: reservationIds } },
        data: { body: '[redacted]' },
      });
      await tx.review.updateMany({
        where: { reservationId: { in: reservationIds } },
        data: { comment: null },
      });
      // W-Job J5: a worker's report keeps its type and times, not where it was.
      await tx.incident.updateMany({
        where: { reservationId: { in: reservationIds } },
        data: {
          description: '[redacted]',
          latitude: null,
          longitude: null,
          locationAccuracyM: null,
        },
      });
      // M3 D6: the consent log keeps its versioned counts, not who gave them.
      // OFAC affidavits are not touched: they keep their own snapshot for five
      // years and end in sweepAffidavits.
      await tx.consentRecord.updateMany({
        where: { userId },
        data: { userId: null, visitorId: null, ipCountry: null },
      });
      // M2 party rows: keep kind, lead flag and room (party size and bed-nights
      // stay reportable); drop who they were.
      await tx.reservationTraveler.updateMany({
        where: { reservationId: { in: reservationIds } },
        data: {
          fullName: '[redacted]',
          dateOfBirth: null,
          nationality: null,
          passportNumberEnc: null,
          passportExpiresAt: null,
          emergencyContactName: null,
          emergencyContactPhone: null,
        },
      });
      // W-Job J1: the desk's brief may name the travelers or their health.
      await tx.serviceItem.updateMany({
        where: { reservationId: { in: reservationIds } },
        data: {
          declineReason: null,
          meetingPoint: null,
          dropOff: null,
          workerBrief: null,
        },
      });
      if (serviceItemIds.length > 0) {
        await tx.dispatchOffer.updateMany({
          where: { serviceItemId: { in: serviceItemIds } },
          data: { declineReason: null },
        });
        // Worker messages M8: one about these jobs may name the travelers or
        // their health; a worker's message about no job is the supplier's own.
        await tx.workerMessage.updateMany({
          where: { serviceItemId: { in: serviceItemIds } },
          data: { body: '[redacted]' },
        });
      }

      // M8: the status board's notes about the party go; the case, its
      // safety states and choices stay for the incident report.
      await tx.disruptionCaseBooking.updateMany({
        where: { reservationId: { in: reservationIds } },
        data: { safetyNote: null },
      });

      // M10: an event request keeps its event, seats and frozen amounts for
      // the aggregates; the traveler's notes and the desk's reason go.
      await tx.eventRequest.updateMany({
        where: { userId },
        data: { notes: null, closedReason: null },
      });

      // M5: a custom request is a planning record. Keep its dates, party and
      // chosen item ids for reporting; drop the traveler's notes and the
      // personal itinerary narrative, and remove the proposal PDF.
      const customRequests = await tx.customRequest.findMany({
        where: { userId },
        select: {
          id: true,
          payload: true,
          proposals: {
            select: {
              versions: { select: { id: true, document: true, pdfKey: true } },
            },
          },
        },
      });
      if (customRequests.length > 0) {
        for (const request of customRequests) {
          const payload = (request.payload ?? {}) as Record<string, unknown>;
          await tx.customRequest.update({
            where: { id: request.id },
            data: {
              notes: null,
              payload: {
                startDate: payload.startDate ?? null,
                endDate: payload.endDate ?? null,
                adults: payload.adults ?? 1,
                children: payload.children ?? 0,
                inventoryItemIds: Array.isArray(payload.inventoryItemIds)
                  ? payload.inventoryItemIds
                  : [],
              } as Prisma.InputJsonValue,
            },
          });
          for (const proposal of request.proposals) {
            for (const version of proposal.versions) {
              const document = (version.document ?? {}) as Record<string, unknown>;
              if (version.pdfKey) {
                await this.storage.delete(version.pdfKey).catch(() => undefined);
              }
              await tx.proposalVersion.update({
                where: { id: version.id },
                data: {
                  pdfKey: null,
                  document: {
                    summary: '[redacted]',
                    startDate: document.startDate ?? '',
                    endDate: document.endDate ?? '',
                    adults: document.adults ?? 1,
                    children: document.children ?? 0,
                    stops: [],
                    days: [],
                    options: [],
                  } as Prisma.InputJsonValue,
                },
              });
            }
          }
        }
        await tx.auditLog.create({
          data: {
            action: 'retention.custom_requests_scrubbed',
            entityType: 'User',
            entityId: userId,
            metadata: { count: customRequests.length },
          },
        });
      }

      // Better Auth verification rows are keyed by the old address.
      await tx.verification.deleteMany({
        where: { identifier: { contains: email } },
      });

      // Strip free-text PII keys from the traveler's audit metadata.
      if (reservationIds.length > 0 || serviceItemIds.length > 0) {
        const cases = await tx.disruptionCaseBooking.findMany({
          where: { reservationId: { in: reservationIds } },
          select: { caseId: true },
        });
        const audits = await tx.auditLog.findMany({
          where: {
            OR: [
              { entityType: 'Reservation', entityId: { in: reservationIds } },
              { entityType: 'ServiceItem', entityId: { in: serviceItemIds } },
              {
                entityType: 'DisruptionCase',
                entityId: { in: cases.map((item) => item.caseId) },
              },
            ],
          },
          select: { id: true, entityType: true, metadata: true },
        });
        for (const audit of audits) {
          // A case log also holds other travelers' lines; only this traveler's go.
          if (
            audit.entityType === 'DisruptionCase' &&
            !reservationIds.includes(
              String(
                (audit.metadata as { reservationId?: unknown } | null)?.reservationId,
              ),
            )
          ) {
            continue;
          }
          const cleaned = redactAuditMetadata(audit.metadata);
          if (cleaned) {
            await tx.auditLog.update({
              where: { id: audit.id },
              data: { metadata: cleaned },
            });
          }
        }
      }

      await tx.user.update({
        where: { id: userId },
        data: {
          email: `anonymized+${userId}@anonymized.invalid`,
          fullName: null,
          phone: null,
          image: null,
          nationality: null,
          anonymizedAt: now,
        },
      });
      await tx.session.deleteMany({ where: { userId } });
      await tx.account.deleteMany({ where: { userId } });
      await tx.passkey.deleteMany({ where: { userId } });
      await tx.auditLog.create({
        data: {
          action: 'retention.anonymized',
          entityType: 'User',
          entityId: userId,
          metadata: {},
        },
      });
    });
  }

  private toPendingDto(
    user: RetentionUserRow,
    latestCompletedAt: Date | null,
    now: Date,
    policy: RetentionPolicy,
  ): RetentionPendingUserDto | null {
    const clock: RetentionClock = {
      latestCompletedAt,
      noticeSentAt: user.retentionNoticeSentAt,
      consentGrantedAt: user.retentionConsentGrantedAt,
      anonymizedAt: user.anonymizedAt,
    };
    const status = retentionStatus(clock, now, policy);
    if (status === 'ACTIVE') {
      return null;
    }

    const purgeAt = user.anonymizedAt
      ? user.anonymizedAt
      : user.retentionNoticeSentAt
        ? retentionPurgeAt(user.retentionNoticeSentAt, policy)
        : null;

    return {
      userId: user.id,
      email: user.email,
      fullName: user.fullName,
      status,
      latestCompletedAt: iso(latestCompletedAt),
      noticeSentAt: iso(user.retentionNoticeSentAt),
      consentGrantedAt: iso(user.retentionConsentGrantedAt),
      purgeAt: iso(purgeAt),
    };
  }

  private linkBaseUrl(): string {
    return (
      process.env.API_PUBLIC_URL ??
      process.env.BETTER_AUTH_URL ??
      `http://localhost:${process.env.PORT ?? 3001}`
    );
  }

  private keepAlivePage(status: number, message: string): KeepAliveResult {
    const { agencyName, primaryColor, licenseNumber } = this.tenant.branding;
    const html = `<!doctype html>
<html>
<body style="font-family: Arial, Helvetica, sans-serif; color: #1f2937; max-width: 480px; margin: 40px auto;">
  <h1 style="color: ${escapeHtml(primaryColor)}; font-size: 20px;">${escapeHtml(agencyName)}</h1>
  <p>${escapeHtml(message)}</p>
  <hr style="border:none;border-top:1px solid #e5e7eb;" />
  <p style="color:#6b7280;font-size:11px;">
    ${escapeHtml(agencyName)} · MINTUR License ${escapeHtml(licenseNumber)}
  </p>
</body>
</html>`;
    return { status, html };
  }
}
