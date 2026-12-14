import { ReservationStatus, ServiceItemStatus } from '../reservation/status';

/** A supplier's answer to an offer (docs/phone-answers-plan.md). */
export const OfferAnswer = {
  Accepted: 'ACCEPTED',
  Declined: 'DECLINED',
} as const;

export type OfferAnswer = (typeof OfferAnswer)[keyof typeof OfferAnswer];

/** How an answer reached the API: the worker app, or the desk after a call. */
export type OfferAnswerVia = 'app' | 'phone';

/** A service item as far as answering its offer goes. */
export interface OfferState {
  status: ServiceItemStatus;
  supplierId: string | null;
  dispatchDeadline: Date | null;
}

/** The offer the desk was looking at when it recorded an answer by phone. */
export interface ReadOffer {
  supplierId: string;
  deadline: Date;
}

/**
 * Why the desk may not record a phone answer now, or null when it may (P1a).
 * `not_open`: the item holds no open offer. `offer_changed`: it does, but not
 * the one the desk read (re-dispatched since), so the answer it heard is not
 * an answer to this offer.
 */
export function phoneAnswerRefusal(
  item: OfferState,
  read: ReadOffer,
): 'not_open' | 'offer_changed' | null {
  if (item.status !== ServiceItemStatus.Offered) {
    return 'not_open';
  }
  return isOfferRead(item, read) ? null : 'offer_changed';
}

/** Whether the item still carries the offer the desk read: same worker, same deadline. */
function isOfferRead(item: OfferState, read: ReadOffer): boolean {
  return (
    item.supplierId === read.supplierId &&
    item.dispatchDeadline?.getTime() === read.deadline.getTime()
  );
}

/**
 * Why the desk may not record a "yes" a worker gave on the phone after their
 * offer's timer ran out, or null when it may (docs/late-phone-yes-plan.md
 * L2a). `not_timed_out`: the item is not a timed-out offer. `offer_changed`:
 * it timed out, but not the offer the desk read (re-dispatched since).
 * `service_started`: too late to take the job. The worker's eligibility and
 * calendar are checked by the caller, as for a supplier named on re-dispatch.
 */
export function latePhoneYesRefusal(
  item: OfferState & { serviceDateStart: Date },
  read: ReadOffer,
  now: Date,
): 'not_timed_out' | 'offer_changed' | 'service_started' | null {
  if (item.status !== ServiceItemStatus.Timeout) {
    return 'not_timed_out';
  }
  if (!isOfferRead(item, read)) {
    return 'offer_changed';
  }
  return item.serviceDateStart.getTime() <= now.getTime() ? 'service_started' : null;
}

/** Service states that leave a booking waiting on the desk. */
const AWAITING_THE_DESK: readonly ServiceItemStatus[] = [
  ServiceItemStatus.Unassigned,
  ServiceItemStatus.Declined,
  ServiceItemStatus.Timeout,
];

/**
 * Whether a booking flagged ACTION_REQUIRED goes back to dispatch once a late
 * yes is recorded (L3a): only when none of its services still waits on the
 * desk, as a re-dispatch would resume it. `services` is read after the yes.
 */
export function resumesAfterLateYes(
  reservationStatus: ReservationStatus,
  services: readonly Pick<OfferState, 'status'>[],
): boolean {
  return (
    reservationStatus === ReservationStatus.ActionRequired &&
    services.every((service) => !AWAITING_THE_DESK.includes(service.status))
  );
}

/**
 * Whether the desk may re-dispatch a service in this state: while its offer is
 * open or it waits on the desk, never once a worker holds it (accepted or
 * fulfilled). A re-dispatch read from a page that went stale must not take a
 * service away from the worker who accepted it.
 */
export function isRedispatchable(status: ServiceItemStatus): boolean {
  return status === ServiceItemStatus.Offered || AWAITING_THE_DESK.includes(status);
}

const HELD_BY_ANSWER: Record<OfferAnswer, ServiceItemStatus> = {
  [OfferAnswer.Accepted]: ServiceItemStatus.Accepted,
  [OfferAnswer.Declined]: ServiceItemStatus.Declined,
};

/**
 * What to do with a worker's own answer (P5a). `record` while the offer made
 * to this worker is open; `repeat` when the item already holds this very answer from this
 * worker (the desk took it by phone, or the app resent it), which is answered
 * as done and writes nothing; `refused` otherwise.
 */
export function offerAnswerDecision(
  item: OfferState,
  supplierId: string,
  answer: OfferAnswer,
): 'record' | 'repeat' | 'refused' {
  if (item.supplierId !== supplierId) {
    return 'refused';
  }
  if (item.status === ServiceItemStatus.Offered) {
    return 'record';
  }
  return item.status === HELD_BY_ANSWER[answer] ? 'repeat' : 'refused';
}

/** An audit row of an answer on one service item (`dispatch.accept` / `.decline`). */
export interface RecordedAnswer {
  answer: OfferAnswer;
  via: OfferAnswerVia;
  supplierId: string | null;
  at: Date;
  /** Who recorded it: the staff member for a phone answer. */
  by: string | null;
}

const STANDS_FOR_ANSWER: Record<OfferAnswer, readonly ServiceItemStatus[]> = {
  [OfferAnswer.Accepted]: [ServiceItemStatus.Accepted, ServiceItemStatus.Fulfilled],
  [OfferAnswer.Declined]: [ServiceItemStatus.Declined],
};

/**
 * The phone answer the item's current state rests on, if any: the latest
 * answer recorded on the item, when it came by phone and the item still holds
 * it for the same supplier. A later offer or answer replaces it.
 */
export function standingPhoneAnswer(
  item: Pick<OfferState, 'status' | 'supplierId'>,
  answers: readonly RecordedAnswer[],
): RecordedAnswer | null {
  const latest = answers.reduce<RecordedAnswer | null>(
    (newest, answer) =>
      newest === null || answer.at.getTime() > newest.at.getTime() ? answer : newest,
    null,
  );
  if (
    latest === null ||
    latest.via !== 'phone' ||
    latest.supplierId !== item.supplierId ||
    !STANDS_FOR_ANSWER[latest.answer].includes(item.status)
  ) {
    return null;
  }
  return latest;
}
