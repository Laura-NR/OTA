import { OfferAnswer, ServiceItemStatus, ServiceType } from '@ota/domain';
import { z } from 'zod';

import { reservationStatusSchema } from './reservation';
import { supplierCategorySchema } from './supplier';

export const serviceTypeSchema = z.enum([
  ServiceType.Guide,
  ServiceType.Transportation,
  ServiceType.Accommodation,
  ServiceType.Experience,
]);

export const serviceItemStatusSchema = z.enum([
  ServiceItemStatus.Unassigned,
  ServiceItemStatus.Offered,
  ServiceItemStatus.Accepted,
  ServiceItemStatus.Declined,
  ServiceItemStatus.Timeout,
  ServiceItemStatus.Fulfilled,
]);

export const escalationAlertSchema = z.enum(['NONE', 'AMBER', 'RED']);

export const declineServiceItemSchema = z.object({
  reason: z.string().trim().min(1).max(500),
});

export type DeclineServiceItemRequest = z.infer<typeof declineServiceItemSchema>;

export const reassignServiceItemSchema = z.object({
  supplierId: z.string().uuid().optional(),
});

export type ReassignServiceItemRequest = z.infer<typeof reassignServiceItemSchema>;

/**
 * The offer the desk was looking at when it called the worker: an answer is
 * recorded only while that offer still stands (docs/phone-answers-plan.md).
 */
const readOfferShape = {
  supplierId: z.string().uuid(),
  deadline: z.string().datetime(),
};

/** `POST /service-items/:id/phone-answer`: a worker's answer the desk took by phone. */
export const phoneAnswerSchema = z.discriminatedUnion('answer', [
  z.object({ answer: z.literal(OfferAnswer.Accepted), ...readOfferShape }),
  z.object({
    answer: z.literal(OfferAnswer.Declined),
    ...readOfferShape,
    reason: declineServiceItemSchema.shape.reason,
  }),
]);

export type PhoneAnswerRequest = z.infer<typeof phoneAnswerSchema>;

/**
 * Why a "yes" heard after the offer's timer was refused
 * (docs/late-phone-yes-plan.md L2a): the item was re-dispatched since the desk
 * read it, the service has started, or the worker can no longer take it
 * (eligibility, or a day blocked in their calendar).
 */
export const latePhoneYesRefusalSchema = z.enum([
  'offer_changed',
  'service_started',
  'not_eligible',
  'not_free',
]);

export type LatePhoneYesRefusal = z.infer<typeof latePhoneYesRefusalSchema>;

/** The 409 body of a refused late yes. */
export const latePhoneYesRefusedSchema = z.object({
  error: z.literal('LatePhoneYesRefused'),
  message: z.string(),
  refusal: latePhoneYesRefusalSchema,
});

/**
 * Why a re-dispatch was refused: a worker holds the service (`not_open`), or it
 * changed while the re-dispatch was being written (`offer_changed`).
 */
export const redispatchRefusalSchema = z.enum(['not_open', 'offer_changed']);

export type RedispatchRefusal = z.infer<typeof redispatchRefusalSchema>;

/** The 409 body of a refused re-dispatch. */
export const redispatchRefusedSchema = z.object({
  error: z.literal('RedispatchRefused'),
  message: z.string(),
  refusal: redispatchRefusalSchema,
});

/** Where a desk action came from: the desk itself or Ops Lite on a phone. */
export const deskChannelSchema = z.enum(['desk', 'ops_lite']);

export type DeskChannel = z.infer<typeof deskChannelSchema>;

/**
 * `?channel=` on the dispatch writes (re-dispatch, acknowledge, mute, unmute),
 * recorded in their audit rows; the desk is the default.
 */
export const deskChannelQuerySchema = z.object({
  channel: deskChannelSchema.default('desk'),
});

export type DeskChannelQuery = z.infer<typeof deskChannelQuerySchema>;

export const dispatchServiceItemSchema = z.object({
  id: z.string().uuid(),
  serviceType: serviceTypeSchema,
  status: serviceItemStatusSchema,
  supplierId: z.string().uuid().nullable(),
  province: z.string().nullable(),
  offeredAt: z.string().nullable(),
  deadline: z.string().nullable(),
  escalation: escalationAlertSchema,
  // Present when the item is offered, for the operations desk's click-to-call.
  workerPhone: z.string().nullable(),
});

export type DispatchServiceItemDto = z.infer<typeof dispatchServiceItemSchema>;

export const dispatchCandidateSchema = z.object({
  supplierId: z.string().uuid(),
  fullName: z.string().nullable(),
  category: supplierCategorySchema,
  primaryPhone: z.string(),
  provincesActive: z.array(z.string()),
  credentialExpiresAt: z.string().nullable(),
  /** Acceptance over answered offers; null before the first answer. */
  acceptanceRate: z.number().nullable(),
  /**
   * Below the reliability floor: automatic dispatch skips the supplier, the
   * desk may still choose them.
   */
  belowReliabilityFloor: z.boolean(),
});

export type DispatchCandidateDto = z.infer<typeof dispatchCandidateSchema>;

export const dispatchViewSchema = z.object({
  reservationId: z.string().uuid(),
  bookingCode: z.string(),
  status: reservationStatusSchema,
  serviceItems: z.array(dispatchServiceItemSchema),
});

export type DispatchViewDto = z.infer<typeof dispatchViewSchema>;

/**
 * A row of the operations desk's dispatch matrix (A-Dashboard,
 * `GET /dispatch/active`): the dispatch view plus who and when. Ops-only; a
 * worker's own view stays `DispatchViewDto`, which names nobody.
 */
/**
 * Who on the desk acknowledged an item's red alert (A-A11y 01), for the offer
 * that raised it. One acknowledgement stops the cue for the whole desk.
 */
export const alertAcknowledgementSchema = z.object({
  at: z.string(),
  /** The operator's name, else their email; null once the account is gone. */
  by: z.string().nullable(),
});

export type AlertAcknowledgementDto = z.infer<typeof alertAcknowledgementSchema>;

export const dispatchBoardItemSchema = dispatchServiceItemSchema.extend({
  supplierName: z.string().nullable(),
  /** When the worker answered: a decline's time dates its red alert. */
  respondedAt: z.string().nullable(),
  /** The current red alert's acknowledgement; null when it has none. */
  acknowledgement: alertAcknowledgementSchema.nullable(),
});

export type DispatchBoardItemDto = z.infer<typeof dispatchBoardItemSchema>;

export const dispatchBoardRowSchema = dispatchViewSchema.extend({
  travelerName: z.string().nullable(),
  travelerEmail: z.string().email(),
  startDate: z.string(),
  endDate: z.string(),
  /**
   * When the booking started waiting on workers: its first offer, which a
   * re-dispatch keeps; the booking's creation when nothing was offered yet.
   */
  waitingSince: z.string(),
  serviceItems: z.array(dispatchBoardItemSchema),
});

export type DispatchBoardRowDto = z.infer<typeof dispatchBoardRowSchema>;

/**
 * `POST /service-items/:id/acknowledge-alert`: the offer whose red alert the
 * desk acknowledged, so an item offered again since is not acknowledged by
 * mistake.
 */
export const acknowledgeAlertSchema = z.object({
  offeredAt: z.string().datetime().nullable(),
});

export type AcknowledgeAlertRequest = z.infer<typeof acknowledgeAlertSchema>;

/** The desk's "Mute 15 min" in force: who muted the cue, and until when. */
export const deskAlertMuteSchema = z.object({
  startedAt: z.string(),
  until: z.string(),
  by: z.string().nullable(),
});

export type DeskAlertMuteDto = z.infer<typeof deskAlertMuteSchema>;

/** `GET|POST|DELETE /dispatch/alert-mute`. */
export const deskAlertMuteStateSchema = z.object({
  mute: deskAlertMuteSchema.nullable(),
});

export type DeskAlertMuteStateDto = z.infer<typeof deskAlertMuteStateSchema>;
