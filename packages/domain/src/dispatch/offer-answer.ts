import { ServiceItemStatus } from '../reservation/status';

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
  if (
    item.supplierId !== read.supplierId ||
    item.dispatchDeadline?.getTime() !== read.deadline.getTime()
  ) {
    return 'offer_changed';
  }
  return null;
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
