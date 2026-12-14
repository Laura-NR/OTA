import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import type {
  Prisma,
  Reservation,
  ServiceItem,
  SupplierCategory as PrismaSupplierCategory,
  SupplierProfile,
} from '@ota/db';
import {
  ReservationStatus,
  SERVICE_TYPE_TO_SUPPLIER_CATEGORIES,
  ServiceItemStatus,
  alertKey,
  assertTransition,
  calculateSupplierReliability,
  canAutoDispatch,
  canTransition,
  coversProvince,
  escalationAlert,
  hoursBetween,
  isFreeForService,
  isRedispatchable,
  latePhoneYesRefusal,
  meetsReliabilityFloor,
  minutesBetween,
  offerAnswerDecision,
  OfferAnswer,
  phoneAnswerRefusal,
  resolveDispatchTimeoutMs,
  resumesAfterLateYes,
  serviceCalendarDays,
  type OfferAnswerVia,
  type ReadOffer,
  type ServiceType,
  type SupplierCategory,
  type SupplierReliability,
  type TransitionReason,
} from '@ota/domain';
import type {
  DeskChannel,
  DispatchBoardRowDto,
  DispatchCandidateDto,
  DispatchServiceItemDto,
  DispatchViewDto,
  LatePhoneYesRefusal,
  PhoneAnswerRequest,
  ReassignServiceItemRequest,
  RedispatchRefusal,
} from '@ota/schemas';

import type { AuthUser } from '../common/auth/auth-user';
import { OperatingSettingsService } from '../settings/operating-settings.service';
import {
  ESCALATION_PUBLISHER,
  type EscalationPublisher,
} from '../escalation/escalation.publisher';
import { PrismaService } from '../prisma/prisma.service';
import { ServerTelemetry } from '../telemetry/server-telemetry';
import {
  ACKNOWLEDGEMENT_SELECT,
  ALERT_ACKNOWLEDGED,
  acknowledgementsByAlert,
} from './alert-acknowledgements';
import { DISPATCH_SCHEDULER, type DispatchScheduler } from './dispatch.scheduler';

const VERIFIED = 'VERIFIED';

type ServiceItemWithSupplier = ServiceItem & { supplier: SupplierProfile | null };
type ReservationWithItems = Reservation & { serviceItems: ServiceItemWithSupplier[] };

const LATE_YES_REFUSAL_MESSAGE: Record<LatePhoneYesRefusal, string> = {
  offer_changed: 'The offer has changed since it was read',
  service_started: 'The service has already started',
  not_eligible: 'The worker is no longer eligible for this service',
  not_free: 'The worker is not free on every day of this service',
};

/** A late yes the desk may not record (docs/late-phone-yes-plan.md L2a). */
function lateYesRefused(refusal: LatePhoneYesRefusal): ConflictException {
  return new ConflictException({
    error: 'LatePhoneYesRefused',
    message: LATE_YES_REFUSAL_MESSAGE[refusal],
    refusal,
  });
}

const REDISPATCH_REFUSAL_MESSAGE: Record<RedispatchRefusal, string> = {
  not_open: 'A worker holds this service; it cannot be re-dispatched',
  offer_changed: 'The service has changed since it was read',
};

/** A re-dispatch that would take a service from its worker, or one that lost a race. */
function redispatchRefused(refusal: RedispatchRefusal): ConflictException {
  return new ConflictException({
    error: 'RedispatchRefused',
    message: REDISPATCH_REFUSAL_MESSAGE[refusal],
    refusal,
  });
}

@Injectable()
export class DispatchService implements OnModuleInit, OnModuleDestroy {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(DISPATCH_SCHEDULER) private readonly scheduler: DispatchScheduler,
    @Inject(ESCALATION_PUBLISHER) private readonly escalation: EscalationPublisher,
    private readonly settings: OperatingSettingsService,
    private readonly telemetry: ServerTelemetry,
  ) {}

  onModuleInit(): void {
    this.scheduler.setTimeoutHandler((serviceItemId, deadline) =>
      this.handleTimeout(serviceItemId, deadline),
    );
  }

  async onModuleDestroy(): Promise<void> {
    await this.scheduler.close();
  }

  /** Start or resume dispatch for every unassigned service item. */
  async startDispatch(reservationId: string, actor: AuthUser): Promise<DispatchViewDto> {
    const reservation = await this.loadReservation(reservationId);

    if (reservation.serviceItems.length === 0) {
      throw new ConflictException('Reservation has no service items to dispatch');
    }

    if (reservation.status !== ReservationStatus.DispatchInProgress) {
      const from = reservation.status as ReservationStatus;
      assertTransition(from, ReservationStatus.DispatchInProgress);
      await this.prisma.reservation.update({
        where: { id: reservationId },
        data: { status: ReservationStatus.DispatchInProgress },
      });
      await this.audit(actor, reservationId, 'reservation.dispatch_started', { from });
      this.telemetry.stateChanged({
        bookingCode: reservation.bookingCode,
        from,
        to: ReservationStatus.DispatchInProgress,
        actor,
        reason: 'dispatch_started',
      });
    }

    for (const item of reservation.serviceItems) {
      if (
        item.status === ServiceItemStatus.Unassigned ||
        item.status === ServiceItemStatus.Declined ||
        item.status === ServiceItemStatus.Timeout
      ) {
        await this.offerToNextCandidate(item, actor);
      }
    }

    return this.getView(reservationId);
  }

  /**
   * The dispatch view for a reservation. Operations see every service item;
   * a worker response passes `onlySupplierId` so a supplier only ever sees
   * their own items (never a peer's identity or phone number).
   */
  async getView(
    reservationId: string,
    onlySupplierId?: string,
  ): Promise<DispatchViewDto> {
    const reservation = await this.loadReservation(reservationId);
    const now = new Date();
    const amber = await this.amberThreshold();

    return {
      reservationId: reservation.id,
      bookingCode: reservation.bookingCode,
      status: reservation.status as ReservationStatus,
      serviceItems: reservation.serviceItems
        .filter((item) => !onlySupplierId || item.supplierId === onlySupplierId)
        .map((item) => this.toItemDto(item, now, amber)),
    };
  }

  /**
   * Every reservation currently in the dispatch/escalation flow, for the live
   * operations dashboard (spec §4.3). A booking waits from its first offer in
   * the ledger, so a re-dispatch never makes it look younger. Each item carries
   * the desk's acknowledgement of its current red alert, if any (A-A11y 01).
   */
  async listActive(): Promise<DispatchBoardRowDto[]> {
    const reservations = await this.prisma.reservation.findMany({
      where: {
        status: {
          in: [
            ReservationStatus.DispatchInProgress,
            ReservationStatus.AssemblyAndEscalation,
            ReservationStatus.ActionRequired,
          ],
        },
      },
      orderBy: { createdAt: 'asc' },
      include: {
        user: { select: { fullName: true, email: true } },
        serviceItems: {
          include: {
            supplier: { include: { user: { select: { fullName: true } } } },
            dispatchOffers: {
              select: { offeredAt: true },
              orderBy: { offeredAt: 'asc' },
              take: 1,
            },
          },
        },
      },
    });

    const now = new Date();
    const amber = await this.amberThreshold();
    const acknowledgements = acknowledgementsByAlert(
      await this.prisma.auditLog.findMany({
        where: {
          action: ALERT_ACKNOWLEDGED,
          entityType: 'ServiceItem',
          entityId: {
            in: reservations.flatMap((reservation) =>
              reservation.serviceItems.map((item) => item.id),
            ),
          },
        },
        select: ACKNOWLEDGEMENT_SELECT,
      }),
    );
    return reservations.map((reservation) => {
      const firstOffers = reservation.serviceItems.flatMap((item) =>
        item.dispatchOffers.map((offer) => offer.offeredAt.getTime()),
      );
      const waitingSince =
        firstOffers.length > 0
          ? new Date(Math.min(...firstOffers))
          : reservation.createdAt;

      return {
        reservationId: reservation.id,
        bookingCode: reservation.bookingCode,
        status: reservation.status as ReservationStatus,
        travelerName: reservation.user.fullName,
        travelerEmail: reservation.user.email,
        startDate: reservation.startDate.toISOString(),
        endDate: reservation.endDate.toISOString(),
        waitingSince: waitingSince.toISOString(),
        serviceItems: reservation.serviceItems.map((item) => {
          const dto = this.toItemDto(item, now, amber);
          return {
            ...dto,
            supplierName: item.supplier?.user.fullName ?? null,
            respondedAt: item.respondedAt ? item.respondedAt.toISOString() : null,
            acknowledgement:
              acknowledgements.get(alertKey(item.id, dto.offeredAt)) ?? null,
          };
        }),
      };
    });
  }

  async accept(serviceItemId: string, actor: AuthUser): Promise<DispatchViewDto> {
    const item = await this.loadItemForWorker(serviceItemId, actor);
    if (this.workerAnswerIsRecorded(item, OfferAnswer.Accepted)) {
      await this.recordAnswer(item, { answer: OfferAnswer.Accepted }, actor, {
        via: 'app',
      });
    }
    return this.getView(item.reservationId, item.supplierId ?? undefined);
  }

  async decline(
    serviceItemId: string,
    reason: string,
    actor: AuthUser,
  ): Promise<DispatchViewDto> {
    const item = await this.loadItemForWorker(serviceItemId, actor);
    if (this.workerAnswerIsRecorded(item, OfferAnswer.Declined)) {
      await this.recordAnswer(item, { answer: OfferAnswer.Declined, reason }, actor, {
        via: 'app',
      });
    }
    return this.getView(item.reservationId, item.supplierId ?? undefined);
  }

  /**
   * The desk records the answer a worker gave on the phone to the offer the
   * desk was looking at (docs/phone-answers-plan.md P1a). It is the worker's
   * answer, recorded as the app's would be; only the audit row (who wrote it
   * down, `via: 'phone'`, the channel) and the T-Event's `via` differ. A yes
   * to an offer that timed out is a late yes (docs/late-phone-yes-plan.md L4a);
   * a no to one is refused, as the offer has already ended.
   */
  async recordPhoneAnswer(
    serviceItemId: string,
    input: PhoneAnswerRequest,
    actor: AuthUser,
    channel: DeskChannel = 'desk',
  ): Promise<DispatchViewDto> {
    const item = await this.prisma.serviceItem.findUnique({
      where: { id: serviceItemId },
      include: { supplier: true },
    });
    if (!item) {
      throw new NotFoundException(`Service item ${serviceItemId} not found`);
    }
    const read: ReadOffer = {
      supplierId: input.supplierId,
      deadline: new Date(input.deadline),
    };
    if (
      item.status === ServiceItemStatus.Timeout &&
      input.answer === OfferAnswer.Accepted
    ) {
      await this.recordLatePhoneYes(item, read, actor, channel);
      return this.getView(item.reservationId);
    }
    const refusal = phoneAnswerRefusal(item, read);
    if (refusal === 'not_open') {
      throw new ConflictException('Service item is not open for a response');
    }
    if (refusal === 'offer_changed') {
      throw new ConflictException('The offer has changed since it was read');
    }

    await this.recordAnswer(
      item,
      input.answer === OfferAnswer.Declined
        ? { answer: OfferAnswer.Declined, reason: input.reason }
        : { answer: OfferAnswer.Accepted },
      actor,
      { via: 'phone', channel },
    );
    return this.getView(item.reservationId);
  }

  /**
   * A worker's yes heard on the phone after their offer timed out
   * (docs/late-phone-yes-plan.md). The ledger keeps the timeout (L1a): only the
   * item and the audit row (`late: true`) record the yes. The worker must still
   * be able to take the service, checked as for a supplier the desk names on
   * re-dispatch (L2a), and the flagged booking resumes as after one (L3a).
   */
  private async recordLatePhoneYes(
    item: ServiceItemWithSupplier,
    read: ReadOffer,
    actor: AuthUser,
    channel: DeskChannel,
  ): Promise<void> {
    const now = new Date();
    const refusal = latePhoneYesRefusal(item, read, now);
    if (refusal === 'not_timed_out' || refusal === 'offer_changed') {
      throw lateYesRefused('offer_changed');
    }
    if (refusal === 'service_started') {
      throw lateYesRefused('service_started');
    }
    const supplier = item.supplier;
    const thresholds = await this.settings.thresholds();
    if (
      !supplier ||
      !this.isEligible(
        supplier,
        SERVICE_TYPE_TO_SUPPLIER_CATEGORIES[item.serviceType as ServiceType],
        now,
        item.province,
        thresholds.credentialExpiryWindowDays,
      )
    ) {
      throw lateYesRefused('not_eligible');
    }
    if (!(await this.dispatchFacts(item, [supplier.id])).isFree(supplier)) {
      throw lateYesRefused('not_free');
    }

    await this.prisma.$transaction(async (tx) => {
      // A re-dispatch or another late yes may land between the read and here.
      const claimed = await tx.serviceItem.updateMany({
        where: {
          id: item.id,
          status: ServiceItemStatus.Timeout,
          supplierId: item.supplierId,
          dispatchDeadline: item.dispatchDeadline,
        },
        data: { status: ServiceItemStatus.Accepted, respondedAt: now },
      });
      if (claimed.count === 0) {
        throw lateYesRefused('offer_changed');
      }
      await tx.auditLog.create({
        data: {
          actorUserId: actor.id,
          action: 'dispatch.accept',
          entityType: 'ServiceItem',
          entityId: item.id,
          metadata: { via: 'phone', supplierId: item.supplierId, channel, late: true },
        },
      });
    });
    this.offerAnswered('offer_accepted', item, now, 'phone');

    await this.resumeAfterLateYes(item.reservationId, actor);
    await this.advanceIfFullyAccepted(item.reservationId, actor);

    this.escalation.publish({
      type: 'dispatch.accept',
      alert: 'NONE',
      reservationId: item.reservationId,
      serviceItemId: item.id,
      supplierId: item.supplierId,
      province: item.province,
      workerPhone: null,
      occurredAt: now.toISOString(),
    });
  }

  /**
   * Put a booking the timeout flagged back into dispatch once nothing else of
   * it waits on the desk (L3a), as a re-dispatch does. Guarded on the status
   * read, so a desk transition at the same moment is never undone.
   */
  private async resumeAfterLateYes(
    reservationId: string,
    actor: AuthUser,
  ): Promise<void> {
    const reservation = await this.loadReservation(reservationId);
    const from = reservation.status as ReservationStatus;
    if (!resumesAfterLateYes(from, reservation.serviceItems)) {
      return;
    }
    assertTransition(from, ReservationStatus.DispatchInProgress);
    const resumed = await this.prisma.reservation.updateMany({
      where: { id: reservationId, status: from },
      data: { status: ReservationStatus.DispatchInProgress },
    });
    if (resumed.count === 0) {
      return;
    }
    this.telemetry.stateChanged({
      bookingCode: reservation.bookingCode,
      from,
      to: ReservationStatus.DispatchInProgress,
      actor,
      reason: 'redispatch',
    });
  }

  /**
   * Whether a worker's own answer is to be written: yes while their offer is
   * open; no when the item already holds this very answer from them (P5a: the
   * desk took it by phone, or the app resent it), which is answered as done.
   * Anything else is refused.
   */
  private workerAnswerIsRecorded(
    item: ServiceItemWithSupplier,
    answer: OfferAnswer,
  ): boolean {
    const decision = item.supplierId
      ? offerAnswerDecision(item, item.supplierId, answer)
      : 'refused';
    if (decision === 'refused') {
      throw new ConflictException('Service item is not open for a response');
    }
    return decision === 'record';
  }

  /**
   * Write a supplier's answer to the offer `item` was read with, then move the
   * booking on (every service accepted) or flag it for the desk (a decline).
   */
  private async recordAnswer(
    item: ServiceItemWithSupplier,
    response:
      | { answer: typeof OfferAnswer.Accepted }
      | { answer: typeof OfferAnswer.Declined; reason: string },
    actor: AuthUser,
    source: { via: 'app' } | { via: 'phone'; channel: DeskChannel },
  ): Promise<void> {
    const accepted = response.answer === OfferAnswer.Accepted;
    const reason = accepted ? null : response.reason;
    const byPhone =
      source.via === 'phone'
        ? { via: source.via, supplierId: item.supplierId, channel: source.channel }
        : {};
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      await this.claimOffer(
        tx,
        item,
        accepted
          ? { status: ServiceItemStatus.Accepted, respondedAt: now }
          : {
              status: ServiceItemStatus.Declined,
              respondedAt: now,
              declineReason: reason,
            },
      );
      await tx.dispatchOffer.updateMany({
        where: { serviceItemId: item.id, status: 'OFFERED' },
        data: accepted
          ? { status: 'ACCEPTED', respondedAt: now }
          : { status: 'DECLINED', respondedAt: now, declineReason: reason },
      });
      const metadata = reason === null ? byPhone : { ...byPhone, reason };
      await tx.auditLog.create({
        data: {
          actorUserId: actor.id,
          action: accepted ? 'dispatch.accept' : 'dispatch.decline',
          entityType: 'ServiceItem',
          entityId: item.id,
          ...(Object.keys(metadata).length > 0 ? { metadata } : {}),
        },
      });
    });
    this.offerAnswered(
      accepted ? 'offer_accepted' : 'offer_declined',
      item,
      now,
      source.via,
    );

    await this.cancelTimeout(item);
    if (reason === null) {
      await this.advanceIfFullyAccepted(item.reservationId, actor);
    } else {
      await this.flagReservation(item.reservationId, actor, reason, 'offer_declined');
    }

    this.escalation.publish({
      type: accepted ? 'dispatch.accept' : 'dispatch.decline',
      alert: accepted ? 'NONE' : 'RED',
      reservationId: item.reservationId,
      serviceItemId: item.id,
      supplierId: item.supplierId,
      province: item.province,
      workerPhone: accepted ? null : (item.supplier?.primaryPhone ?? null),
      occurredAt: now.toISOString(),
    });
  }

  /**
   * Invoked by the scheduler when a dispatch deadline elapses. No-ops if the
   * worker already responded, another API copy already timed the offer out, or
   * the item has been offered again since (its deadline is then another one).
   */
  async handleTimeout(serviceItemId: string, deadline: Date): Promise<void> {
    const item = await this.prisma.serviceItem.findUnique({
      where: { id: serviceItemId },
    });
    if (!item) {
      return;
    }

    const timedOut = await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.serviceItem.updateMany({
        where: {
          id: item.id,
          status: ServiceItemStatus.Offered,
          dispatchDeadline: deadline,
        },
        data: { status: ServiceItemStatus.Timeout },
      });
      if (claimed.count === 0) {
        return false;
      }
      await tx.dispatchOffer.updateMany({
        where: { serviceItemId: item.id, status: 'OFFERED' },
        data: { status: 'TIMEOUT' },
      });
      await tx.auditLog.create({
        data: {
          action: 'dispatch.timeout',
          entityType: 'ServiceItem',
          entityId: item.id,
        },
      });
      return true;
    });
    if (!timedOut) {
      return;
    }
    this.telemetry.emit('offer_timeout', {
      service_item_id: item.id,
      service_type: item.serviceType,
      timer_h:
        item.offeredAt && item.dispatchDeadline
          ? hoursBetween(item.offeredAt, item.dispatchDeadline)
          : undefined,
    });

    await this.flagReservation(
      item.reservationId,
      null,
      'dispatch timeout',
      'offer_timeout',
    );

    this.escalation.publish({
      type: 'dispatch.timeout',
      alert: 'RED',
      reservationId: item.reservationId,
      serviceItemId: item.id,
      supplierId: item.supplierId,
      province: item.province,
      workerPhone: null,
      occurredAt: new Date().toISOString(),
    });
  }

  async reassign(
    serviceItemId: string,
    input: ReassignServiceItemRequest,
    actor: AuthUser,
    channel: DeskChannel = 'desk',
  ): Promise<DispatchViewDto> {
    const item = await this.prisma.serviceItem.findUnique({
      where: { id: serviceItemId },
    });
    if (!item) {
      throw new NotFoundException(`Service item ${serviceItemId} not found`);
    }
    if (!isRedispatchable(item.status as ServiceItemStatus)) {
      throw redispatchRefused('not_open');
    }
    const reservation = await this.prisma.reservation.findUnique({
      where: { id: item.reservationId },
    });
    const from = reservation?.status as ReservationStatus | undefined;
    if (from && from !== ReservationStatus.DispatchInProgress) {
      assertTransition(from, ReservationStatus.DispatchInProgress);
    }

    // The offer as read: its timer is the one to cancel once the claim wins.
    const read = { ...item };
    await this.prisma.$transaction(async (tx) => {
      // Claimed on the state read, so an answer, a timeout or another
      // re-dispatch that lands first wins and this one writes nothing.
      const claimed = await tx.serviceItem.updateMany({
        where: {
          id: read.id,
          status: read.status,
          supplierId: read.supplierId,
          dispatchDeadline: read.dispatchDeadline,
        },
        data: {
          status: ServiceItemStatus.Unassigned,
          supplierId: null,
          offeredAt: null,
          dispatchDeadline: null,
          respondedAt: null,
          declineReason: null,
        },
      });
      if (claimed.count === 0) {
        throw redispatchRefused('offer_changed');
      }
      await tx.dispatchOffer.updateMany({
        where: { serviceItemId: item.id, status: 'OFFERED' },
        data: { status: 'CANCELLED' },
      });
      await tx.auditLog.create({
        data: {
          actorUserId: actor.id,
          action: 'dispatch.reassign',
          entityType: 'ServiceItem',
          entityId: item.id,
          metadata: { preferredSupplierId: input.supplierId ?? null, channel },
        },
      });
    });

    await this.cancelTimeout(read);

    if (reservation && from && from !== ReservationStatus.DispatchInProgress) {
      const resumed = await this.prisma.reservation.updateMany({
        where: { id: reservation.id, status: from },
        data: { status: ReservationStatus.DispatchInProgress },
      });
      if (resumed.count > 0) {
        this.telemetry.stateChanged({
          bookingCode: reservation.bookingCode,
          from,
          to: ReservationStatus.DispatchInProgress,
          actor,
          reason: 'redispatch',
        });
      }
    }

    await this.offerToNextCandidate(item, actor, input.supplierId);

    return this.getView(item.reservationId);
  }

  private async offerToNextCandidate(
    item: ServiceItem,
    actor: AuthUser | null,
    preferredSupplierId?: string,
  ): Promise<void> {
    const previousOffers = await this.prisma.dispatchOffer.findMany({
      where: { serviceItemId: item.id },
      select: { supplierId: true },
    });
    const excluded = new Set(previousOffers.map((offer) => offer.supplierId));
    const categories =
      SERVICE_TYPE_TO_SUPPLIER_CATEGORIES[item.serviceType as ServiceType];
    const now = new Date();

    const supplier = await this.pickSupplier(
      item,
      categories,
      excluded,
      now,
      preferredSupplierId,
    );

    if (!supplier) {
      await this.flagReservation(
        item.reservationId,
        actor,
        'no eligible supplier',
        'no_supplier',
      );
      return;
    }

    const timeoutMs = resolveDispatchTimeoutMs({
      now,
      arrivalAt: item.serviceDateStart,
      timers: await this.settings.dispatchTimers(),
    });
    const deadline = new Date(now.getTime() + timeoutMs);

    await this.prisma.$transaction(async (tx) => {
      await tx.serviceItem.update({
        where: { id: item.id },
        data: {
          supplierId: supplier.id,
          status: ServiceItemStatus.Offered,
          offeredAt: now,
          dispatchDeadline: deadline,
          respondedAt: null,
          declineReason: null,
        },
      });
      await tx.dispatchOffer.create({
        data: {
          serviceItemId: item.id,
          supplierId: supplier.id,
          status: 'OFFERED',
          offeredAt: now,
          deadline,
        },
      });
      await tx.auditLog.create({
        data: {
          actorUserId: actor?.id ?? null,
          action: 'dispatch.offer',
          entityType: 'ServiceItem',
          entityId: item.id,
          metadata: { supplierId: supplier.id, deadline: deadline.toISOString() },
        },
      });
    });

    this.telemetry.emit('offer_sent', {
      service_item_id: item.id,
      service_type: item.serviceType,
      timer_h: hoursBetween(now, deadline),
    });

    await this.scheduler.scheduleTimeout(item.id, deadline);

    this.escalation.publish({
      type: 'dispatch.offer',
      alert: 'NONE',
      reservationId: item.reservationId,
      serviceItemId: item.id,
      supplierId: supplier.id,
      province: item.province,
      workerPhone: supplier.primaryPhone,
      occurredAt: now.toISOString(),
    });
  }

  /**
   * The supplier to offer an item to. A supplier the desk named is offered
   * when eligible and free on the service's days, whatever their reliability
   * (a manual choice). Otherwise the first eligible supplier, in registration
   * order, who is free on every day of the service and meets the reliability
   * floor (A-Suppliers).
   */
  private async pickSupplier(
    item: ServiceItem,
    categories: readonly SupplierCategory[],
    excluded: Set<string>,
    now: Date,
    preferredSupplierId?: string,
  ): Promise<SupplierProfile | null> {
    if (preferredSupplierId && !excluded.has(preferredSupplierId)) {
      const preferred = await this.prisma.supplierProfile.findUnique({
        where: { id: preferredSupplierId },
      });
      const window = (await this.settings.thresholds()).credentialExpiryWindowDays;
      if (
        preferred &&
        this.isEligible(preferred, categories, now, item.province, window)
      ) {
        const facts = await this.dispatchFacts(item, [preferred.id]);
        if (facts.isFree(preferred)) {
          return preferred;
        }
      }
    }

    const thresholds = await this.settings.thresholds();
    const candidates = (
      await this.prisma.supplierProfile.findMany({
        where: {
          category: { in: [...categories] as PrismaSupplierCategory[] },
          isAvailable: true,
          verificationStatus: VERIFIED,
        },
        orderBy: { createdAt: 'asc' },
      })
    ).filter(
      (candidate) =>
        !excluded.has(candidate.id) &&
        this.isEligible(
          candidate,
          categories,
          now,
          item.province,
          thresholds.credentialExpiryWindowDays,
        ),
    );
    const facts = await this.dispatchFacts(
      item,
      candidates.map((candidate) => candidate.id),
    );

    return (
      candidates.find(
        (candidate) =>
          facts.isFree(candidate) &&
          meetsReliabilityFloor(
            facts.scorecard(candidate.id),
            thresholds.reliabilityFloorPercent / 100,
            thresholds.reliabilityMinAnswered,
          ),
      ) ?? null
    );
  }

  /**
   * What dispatch reads beyond the profiles: the service's calendar days, the
   * days each supplier blocked among them (spec §5.2), and each supplier's
   * scorecard over the offer ledger.
   */
  private async dispatchFacts(item: ServiceItem, supplierIds: readonly string[]) {
    const days = serviceCalendarDays(item.serviceDateStart, item.serviceDateEnd);
    const [blockedRows, offers] =
      supplierIds.length === 0
        ? [[], []]
        : await Promise.all([
            this.prisma.availability.findMany({
              where: {
                supplierId: { in: [...supplierIds] },
                isAvailable: false,
                date: { in: days.map((day) => new Date(`${day}T00:00:00Z`)) },
              },
              select: { supplierId: true, date: true },
            }),
            this.prisma.dispatchOffer.findMany({
              where: { supplierId: { in: [...supplierIds] } },
              select: {
                supplierId: true,
                status: true,
                offeredAt: true,
                respondedAt: true,
              },
            }),
          ]);
    const blocked = new Map<string, Set<string>>();
    for (const row of blockedRows) {
      const set = blocked.get(row.supplierId) ?? new Set<string>();
      set.add(row.date.toISOString().slice(0, 10));
      blocked.set(row.supplierId, set);
    }
    const scorecards = new Map<string, SupplierReliability>(
      calculateSupplierReliability(offers).map((card) => [card.supplierId, card]),
    );
    return {
      isFree: (supplier: Pick<SupplierProfile, 'id' | 'isAvailable'>) =>
        isFreeForService(
          supplier.isAvailable,
          blocked.get(supplier.id) ?? new Set<string>(),
          days,
        ),
      scorecard: (supplierId: string) => scorecards.get(supplierId) ?? null,
    };
  }

  private isEligible(
    supplier: SupplierProfile,
    categories: readonly SupplierCategory[],
    now: Date,
    province: string | null,
    credentialWindowDays: number,
  ): boolean {
    if (!categories.includes(supplier.category)) {
      return false;
    }
    if (!coversProvince(supplier.provincesActive, province)) {
      return false;
    }
    return canAutoDispatch(
      {
        verificationStatus: supplier.verificationStatus,
        isAvailable: supplier.isAvailable,
        credentialExpiresAt: supplier.credentialExpiresAt,
      },
      now,
      credentialWindowDays,
    );
  }

  private async advanceIfFullyAccepted(
    reservationId: string,
    actor: AuthUser,
  ): Promise<void> {
    const reservation = await this.loadReservation(reservationId);
    if (
      reservation.status !== ReservationStatus.DispatchInProgress ||
      reservation.serviceItems.length === 0 ||
      !reservation.serviceItems.every(
        (item) => item.status === ServiceItemStatus.Accepted,
      )
    ) {
      return;
    }

    const from = reservation.status as ReservationStatus;
    assertTransition(from, ReservationStatus.AssemblyAndEscalation);
    // The last two items can be accepted at once, in different API copies, and
    // the desk can move the booking after the read above: only the write that
    // still finds it in dispatch advances it.
    const advanced = await this.prisma.reservation.updateMany({
      where: { id: reservationId, status: from },
      data: { status: ReservationStatus.AssemblyAndEscalation },
    });
    if (advanced.count === 0) {
      return;
    }
    await this.audit(actor, reservationId, 'reservation.fully_accepted');
    this.telemetry.stateChanged({
      bookingCode: reservation.bookingCode,
      from,
      to: ReservationStatus.AssemblyAndEscalation,
      actor,
      reason: 'all_accepted',
    });
  }

  /** A supplier's answer to an offer, timed from when it was made. */
  private offerAnswered(
    event: 'offer_accepted' | 'offer_declined',
    item: ServiceItem,
    now: Date,
    via: OfferAnswerVia,
  ): void {
    this.telemetry.emit(event, {
      service_item_id: item.id,
      service_type: item.serviceType,
      minutes_to_answer: item.offeredAt ? minutesBetween(item.offeredAt, now) : undefined,
      via,
    });
  }

  /**
   * Move a booking to ACTION_REQUIRED for the desk. `reason` is the audit
   * log's text (a worker's decline reason included); `trigger` is the code
   * T-Events carries instead.
   */
  private async flagReservation(
    reservationId: string,
    actor: AuthUser | null,
    reason: string,
    trigger: TransitionReason,
  ): Promise<void> {
    const reservation = await this.prisma.reservation.findUnique({
      where: { id: reservationId },
    });
    if (!reservation) {
      return;
    }

    const from = reservation.status as ReservationStatus;
    if (from === ReservationStatus.ActionRequired) {
      return;
    }
    if (!canTransition(from, ReservationStatus.ActionRequired)) {
      return;
    }

    // Two offers of one booking can fail together, in different API copies.
    const flagged = await this.prisma.reservation.updateMany({
      where: { id: reservationId, status: from },
      data: { status: ReservationStatus.ActionRequired },
    });
    if (flagged.count === 0) {
      return;
    }
    await this.audit(actor, reservationId, 'reservation.action_required', {
      from,
      reason,
    });
    this.telemetry.stateChanged({
      bookingCode: reservation.bookingCode,
      from,
      to: ReservationStatus.ActionRequired,
      actor,
      reason: trigger,
    });
  }

  private async loadReservation(reservationId: string): Promise<ReservationWithItems> {
    const reservation = await this.prisma.reservation.findUnique({
      where: { id: reservationId },
      include: { serviceItems: { include: { supplier: true } } },
    });
    if (!reservation) {
      throw new NotFoundException(`Reservation ${reservationId} not found`);
    }
    return reservation;
  }

  private async loadItemForWorker(
    serviceItemId: string,
    actor: AuthUser,
  ): Promise<ServiceItem & { supplier: SupplierProfile | null }> {
    const item = await this.prisma.serviceItem.findUnique({
      where: { id: serviceItemId },
      include: { supplier: true },
    });
    if (!item) {
      throw new NotFoundException(`Service item ${serviceItemId} not found`);
    }
    if (!item.supplier || item.supplier.userId !== actor.id) {
      throw new ForbiddenException('Service item is not assigned to this worker');
    }
    return item;
  }

  /**
   * Manual re-dispatch menu: eligible suppliers that have not already been
   * offered this item, restricted to those covering the item's province and
   * free on every day of the service. A supplier below the reliability floor
   * is listed with the flag: automatic dispatch skips them, the desk may not.
   */
  async getCandidates(serviceItemId: string): Promise<DispatchCandidateDto[]> {
    const item = await this.prisma.serviceItem.findUnique({
      where: { id: serviceItemId },
    });
    if (!item) {
      throw new NotFoundException(`Service item ${serviceItemId} not found`);
    }

    const previousOffers = await this.prisma.dispatchOffer.findMany({
      where: { serviceItemId },
      select: { supplierId: true },
    });
    const excluded = new Set(previousOffers.map((offer) => offer.supplierId));
    const categories =
      SERVICE_TYPE_TO_SUPPLIER_CATEGORIES[item.serviceType as ServiceType];
    const now = new Date();

    const candidates = await this.prisma.supplierProfile.findMany({
      where: {
        category: { in: [...categories] as PrismaSupplierCategory[] },
        isAvailable: true,
        verificationStatus: VERIFIED,
      },
      include: { user: { select: { fullName: true } } },
      orderBy: { createdAt: 'asc' },
    });

    const thresholds = await this.settings.thresholds();
    const eligible = candidates.filter(
      (candidate) =>
        !excluded.has(candidate.id) &&
        this.isEligible(
          candidate,
          categories,
          now,
          item.province,
          thresholds.credentialExpiryWindowDays,
        ),
    );
    const facts = await this.dispatchFacts(
      item,
      eligible.map((candidate) => candidate.id),
    );

    return eligible
      .filter((candidate) => facts.isFree(candidate))
      .map((candidate) => {
        const scorecard = facts.scorecard(candidate.id);
        return {
          supplierId: candidate.id,
          fullName: candidate.user.fullName,
          category: candidate.category,
          primaryPhone: candidate.primaryPhone,
          provincesActive: candidate.provincesActive,
          credentialExpiresAt: candidate.credentialExpiresAt
            ? candidate.credentialExpiresAt.toISOString()
            : null,
          acceptanceRate:
            scorecard && scorecard.answered > 0 ? scorecard.acceptanceRate : null,
          belowReliabilityFloor: !meetsReliabilityFloor(
            scorecard,
            thresholds.reliabilityFloorPercent / 100,
            thresholds.reliabilityMinAnswered,
          ),
        };
      });
  }

  /**
   * Record an answer only while the offer it was read with still stands: its
   * timeout, the desk's re-dispatch, or the other side's answer (the worker's
   * own, or the desk's by phone) may land between the read and here.
   */
  private async claimOffer(
    tx: Prisma.TransactionClient,
    item: ServiceItem,
    data: Prisma.ServiceItemUpdateManyMutationInput,
  ): Promise<void> {
    const claimed = await tx.serviceItem.updateMany({
      where: {
        id: item.id,
        status: ServiceItemStatus.Offered,
        supplierId: item.supplierId,
        dispatchDeadline: item.dispatchDeadline,
      },
      data,
    });
    if (claimed.count === 0) {
      throw new ConflictException('Service item is not open for a response');
    }
  }

  /** Drop the timer of the offer an item was read with, if it has one. */
  private async cancelTimeout(item: ServiceItem): Promise<void> {
    if (item.dispatchDeadline) {
      await this.scheduler.cancelTimeout(item.id, item.dispatchDeadline);
    }
  }

  /** The share of an offer's timer that turns the desk amber (M9). */
  private async amberThreshold(): Promise<number> {
    return (await this.settings.thresholds()).amberPercent / 100;
  }

  private toItemDto(
    item: ServiceItemWithSupplier,
    now: Date,
    amberThreshold: number,
  ): DispatchServiceItemDto {
    let escalation: DispatchServiceItemDto['escalation'] = 'NONE';
    if (
      item.status === ServiceItemStatus.Declined ||
      item.status === ServiceItemStatus.Timeout
    ) {
      escalation = 'RED';
    } else if (
      item.status === ServiceItemStatus.Offered &&
      item.offeredAt &&
      item.dispatchDeadline
    ) {
      escalation = escalationAlert({
        offeredAt: item.offeredAt,
        deadline: item.dispatchDeadline,
        now,
        amberThreshold,
      });
    }

    return {
      id: item.id,
      serviceType: item.serviceType,
      status: item.status,
      supplierId: item.supplierId,
      province: item.province,
      offeredAt: item.offeredAt ? item.offeredAt.toISOString() : null,
      deadline: item.dispatchDeadline ? item.dispatchDeadline.toISOString() : null,
      escalation,
      workerPhone: item.supplier?.primaryPhone ?? null,
    };
  }

  private async audit(
    actor: AuthUser | null,
    reservationId: string,
    action: string,
    metadata?: Prisma.InputJsonObject,
  ): Promise<void> {
    await this.prisma.auditLog.create({
      data: {
        actorUserId: actor?.id ?? null,
        action,
        entityType: 'Reservation',
        entityId: reservationId,
        metadata,
      },
    });
  }
}
