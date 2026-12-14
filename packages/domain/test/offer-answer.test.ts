import { describe, expect, it } from 'vitest';

import {
  OfferAnswer,
  ReservationStatus,
  ServiceItemStatus,
  isRedispatchable,
  latePhoneYesRefusal,
  phoneAnswerRefusal,
  resumesAfterLateYes,
  standingPhoneAnswer,
  offerAnswerDecision,
  type OfferState,
  type RecordedAnswer,
} from '../src';

const DEADLINE = new Date('2026-12-13T12:30:00Z');
const WORKER = 'supplier-a';

function offered(overrides: Partial<OfferState> = {}): OfferState {
  return {
    status: ServiceItemStatus.Offered,
    supplierId: WORKER,
    dispatchDeadline: DEADLINE,
    ...overrides,
  };
}

describe('phoneAnswerRefusal (P1a: the desk answers the open offer it read)', () => {
  it('lets the desk record an answer to the open offer it was looking at', () => {
    expect(
      phoneAnswerRefusal(offered(), {
        supplierId: WORKER,
        deadline: new Date(DEADLINE.getTime()),
      }),
    ).toBeNull();
  });

  it.each([
    ServiceItemStatus.Unassigned,
    ServiceItemStatus.Accepted,
    ServiceItemStatus.Declined,
    ServiceItemStatus.Timeout,
    ServiceItemStatus.Fulfilled,
  ])('refuses once the offer is no longer open (%s)', (status) => {
    expect(
      phoneAnswerRefusal(offered({ status }), { supplierId: WORKER, deadline: DEADLINE }),
    ).toBe('not_open');
  });

  it('refuses an answer heard from a worker the item is no longer offered to', () => {
    expect(
      phoneAnswerRefusal(offered({ supplierId: 'supplier-b' }), {
        supplierId: WORKER,
        deadline: DEADLINE,
      }),
    ).toBe('offer_changed');
  });

  it('refuses an answer to an earlier offer of the same item (another deadline)', () => {
    expect(
      phoneAnswerRefusal(
        offered({ dispatchDeadline: new Date('2026-12-13T14:00:00Z') }),
        {
          supplierId: WORKER,
          deadline: DEADLINE,
        },
      ),
    ).toBe('offer_changed');
  });
});

describe('offerAnswerDecision (P5a: the same answer again is already done)', () => {
  it('records an answer while the offer is open', () => {
    expect(offerAnswerDecision(offered(), WORKER, OfferAnswer.Accepted)).toBe('record');
    expect(offerAnswerDecision(offered(), WORKER, OfferAnswer.Declined)).toBe('record');
  });

  it('takes an accept as done when the desk already recorded this worker’s yes', () => {
    expect(
      offerAnswerDecision(
        offered({ status: ServiceItemStatus.Accepted }),
        WORKER,
        OfferAnswer.Accepted,
      ),
    ).toBe('repeat');
  });

  it('takes a decline as done when this worker’s no is already recorded', () => {
    expect(
      offerAnswerDecision(
        offered({ status: ServiceItemStatus.Declined }),
        WORKER,
        OfferAnswer.Declined,
      ),
    ).toBe('repeat');
  });

  it('refuses a different answer from the one recorded (a decline after a phone yes)', () => {
    expect(
      offerAnswerDecision(
        offered({ status: ServiceItemStatus.Accepted }),
        WORKER,
        OfferAnswer.Declined,
      ),
    ).toBe('refused');
    expect(
      offerAnswerDecision(
        offered({ status: ServiceItemStatus.Declined }),
        WORKER,
        OfferAnswer.Accepted,
      ),
    ).toBe('refused');
  });

  it('refuses an answer to an open offer made to another worker', () => {
    expect(
      offerAnswerDecision(
        offered({ supplierId: 'supplier-b' }),
        WORKER,
        OfferAnswer.Accepted,
      ),
    ).toBe('refused');
  });

  it('refuses an answer to an offer that timed out, or that another worker holds', () => {
    expect(
      offerAnswerDecision(
        offered({ status: ServiceItemStatus.Timeout }),
        WORKER,
        OfferAnswer.Accepted,
      ),
    ).toBe('refused');
    expect(
      offerAnswerDecision(
        offered({ status: ServiceItemStatus.Accepted, supplierId: 'supplier-b' }),
        WORKER,
        OfferAnswer.Accepted,
      ),
    ).toBe('refused');
  });

  it('refuses an accept once the job is finished (only an open job takes it as done)', () => {
    expect(
      offerAnswerDecision(
        offered({ status: ServiceItemStatus.Fulfilled }),
        WORKER,
        OfferAnswer.Accepted,
      ),
    ).toBe('refused');
  });
});

describe('standingPhoneAnswer (the Services row says "by phone")', () => {
  const at = (minute: number): Date => new Date(Date.UTC(2026, 11, 13, 12, minute));
  const answer = (overrides: Partial<RecordedAnswer> = {}): RecordedAnswer => ({
    answer: OfferAnswer.Accepted,
    via: 'phone',
    supplierId: WORKER,
    at: at(10),
    by: 'Desk Operator',
    ...overrides,
  });
  const accepted = { status: ServiceItemStatus.Accepted, supplierId: WORKER };

  it('names the phone answer the accepted item rests on, also once the job is done', () => {
    expect(standingPhoneAnswer(accepted, [answer()])).toEqual(answer());
    expect(
      standingPhoneAnswer({ ...accepted, status: ServiceItemStatus.Fulfilled }, [
        answer(),
      ]),
    ).toEqual(answer());
  });

  it('names a phone decline while the item is still declined', () => {
    const no = answer({ answer: OfferAnswer.Declined });
    expect(
      standingPhoneAnswer({ status: ServiceItemStatus.Declined, supplierId: WORKER }, [
        no,
      ]),
    ).toEqual(no);
  });

  it('says nothing for an answer given in the app', () => {
    expect(standingPhoneAnswer(accepted, [answer({ via: 'app' })])).toBeNull();
  });

  it('reads only the latest answer: a later app answer replaces a phone one', () => {
    const phone = answer({ answer: OfferAnswer.Declined, supplierId: 'supplier-b' });
    const app = answer({ via: 'app', at: at(40) });
    expect(standingPhoneAnswer(accepted, [app, phone])).toBeNull();
    expect(standingPhoneAnswer(accepted, [phone, answer({ at: at(40) })])).toEqual(
      answer({ at: at(40) }),
    );
  });

  it('says nothing once the item was re-dispatched after a phone answer', () => {
    expect(
      standingPhoneAnswer(
        { status: ServiceItemStatus.Offered, supplierId: 'supplier-b' },
        [answer({ answer: OfferAnswer.Declined })],
      ),
    ).toBeNull();
    expect(
      standingPhoneAnswer({ status: ServiceItemStatus.Unassigned, supplierId: null }, []),
    ).toBeNull();
  });
});

describe('latePhoneYesRefusal (L2a: a yes heard after the timer, on the offer the desk read)', () => {
  const STARTS = new Date('2026-12-20T09:00:00Z');
  const NOW = new Date('2026-12-13T13:00:00Z');
  const timedOut = (overrides: Partial<OfferState> = {}) => ({
    ...offered({ status: ServiceItemStatus.Timeout, ...overrides }),
    serviceDateStart: STARTS,
  });
  const read = { supplierId: WORKER, deadline: new Date(DEADLINE.getTime()) };

  it('lets the desk record the yes on the timed-out offer it read, before the service', () => {
    expect(latePhoneYesRefusal(timedOut(), read, NOW)).toBeNull();
  });

  it.each([
    ServiceItemStatus.Unassigned,
    ServiceItemStatus.Offered,
    ServiceItemStatus.Accepted,
    ServiceItemStatus.Declined,
    ServiceItemStatus.Fulfilled,
  ])('is not a late yes unless the offer timed out (%s)', (status) => {
    expect(latePhoneYesRefusal(timedOut({ status }), read, NOW)).toBe('not_timed_out');
  });

  it('refuses a yes from a worker the item was not offered to', () => {
    expect(latePhoneYesRefusal(timedOut({ supplierId: 'supplier-b' }), read, NOW)).toBe(
      'offer_changed',
    );
  });

  it('refuses a yes to another timed-out offer of the same item', () => {
    expect(
      latePhoneYesRefusal(
        timedOut({ dispatchDeadline: new Date('2026-12-13T14:00:00Z') }),
        read,
        NOW,
      ),
    ).toBe('offer_changed');
  });

  it('refuses once the service has started', () => {
    expect(latePhoneYesRefusal(timedOut(), read, STARTS)).toBe('service_started');
    expect(
      latePhoneYesRefusal(timedOut(), read, new Date(STARTS.getTime() + 60_000)),
    ).toBe('service_started');
  });
});

describe('resumesAfterLateYes (L3a: the flagged booking goes back to dispatch)', () => {
  const services = (...statuses: ServiceItemStatus[]) =>
    statuses.map((status) => ({ status }));

  it('resumes a flagged booking whose services are all taken or still offered', () => {
    expect(
      resumesAfterLateYes(
        ReservationStatus.ActionRequired,
        services(ServiceItemStatus.Accepted, ServiceItemStatus.Offered),
      ),
    ).toBe(true);
  });

  it.each([
    ServiceItemStatus.Unassigned,
    ServiceItemStatus.Declined,
    ServiceItemStatus.Timeout,
  ])('keeps it flagged while another service waits on the desk (%s)', (status) => {
    expect(
      resumesAfterLateYes(
        ReservationStatus.ActionRequired,
        services(ServiceItemStatus.Accepted, status),
      ),
    ).toBe(false);
  });

  it.each([
    ReservationStatus.DispatchInProgress,
    ReservationStatus.AssemblyAndEscalation,
    ReservationStatus.Cancelled,
  ])('leaves a booking that is not flagged alone (%s)', (status) => {
    expect(resumesAfterLateYes(status, services(ServiceItemStatus.Accepted))).toBe(false);
  });
});

describe('isRedispatchable (a re-dispatch never takes a service from its worker)', () => {
  it.each([
    ServiceItemStatus.Unassigned,
    ServiceItemStatus.Offered,
    ServiceItemStatus.Declined,
    ServiceItemStatus.Timeout,
  ])('lets the desk re-dispatch a service that is %s', (status) => {
    expect(isRedispatchable(status)).toBe(true);
  });

  it.each([ServiceItemStatus.Accepted, ServiceItemStatus.Fulfilled])(
    'refuses a service a worker holds (%s)',
    (status) => {
      expect(isRedispatchable(status)).toBe(false);
    },
  );
});
