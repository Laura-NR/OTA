import {
  OfferAnswer,
  RESERVATION_STATUSES,
  ServiceItemStatus,
  ServiceType,
  type ReservationStatus,
} from '@ota/domain';
import { z } from 'zod';

import { currentJobStepSchema, jobBriefSchema, jobStepTimesSchema } from './job';
import { nationalitySchema, tourismCategorySchema } from './regulatory';

/**
 * Reservation status as accepted over the wire. Derived from the canonical
 * domain list so the two can never drift.
 */
export const reservationStatusSchema = z.enum(
  RESERVATION_STATUSES as [ReservationStatus, ...ReservationStatus[]],
);

export const transitionReservationSchema = z.object({
  to: reservationStatusSchema,
  reason: z.string().trim().max(500).optional(),
});

export type TransitionReservationRequest = z.infer<typeof transitionReservationSchema>;

export const listReservationsQuerySchema = z.object({
  status: reservationStatusSchema.optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export type ListReservationsQuery = z.infer<typeof listReservationsQuerySchema>;

export const reservationSchema = z.object({
  id: z.string().uuid(),
  bookingCode: z.string(),
  status: reservationStatusSchema,
  tourismCategory: tourismCategorySchema,
  startDate: z.string(),
  endDate: z.string(),
  totalCurrency: z.string(),
  totalAmount: z.string(),
  createdAt: z.string(),
});

export type ReservationDto = z.infer<typeof reservationSchema>;

/** Ops-created booking. The storefront builder will adopt the same payload. */
export const createReservationSchema = z.object({
  travelerEmail: z.string().email(),
  /** Optional traveler nationality to record for statutory reporting (§4.9.2). */
  nationality: nationalitySchema.optional(),
  startDate: z.coerce.date(),
  endDate: z.coerce.date(),
  totalCurrency: z.string().trim().length(3).default('EUR'),
  totalAmount: z.coerce.number().nonnegative().default(0),
  tourismCategory: tourismCategorySchema.optional(),
  customItineraryPayload: z.record(z.string(), z.unknown()).optional(),
});

export type CreateReservationRequest = z.infer<typeof createReservationSchema>;

/** Pipeline list row: the reservation plus the operator-relevant context. */
export const reservationListItemSchema = reservationSchema.extend({
  travelerEmail: z.string().email(),
  travelerName: z.string().nullable(),
  serviceItemCount: z.number().int().nonnegative(),
  /** The curated package it was booked from; null for a custom itinerary. */
  packageName: z.string().nullable(),
  /** The distinct provinces its services take place in. */
  provinces: z.array(z.string()),
  /** Services a worker has accepted or fulfilled. */
  serviceItemsAccepted: z.number().int().nonnegative(),
  /** The sum of its PAID receipts, in the booking's currency. */
  paidAmount: z.string(),
  /** US persons still without an OFAC affidavit; any holds payment and vouchers (M3). */
  ofacMissing: z.number().int().nonnegative(),
  /**
   * M4: the next instalment still due. Past its date, a deposit or full payment
   * is an expired payment window and a balance is overdue.
   */
  nextInstalment: z
    .object({
      kind: z.enum(['DEPOSIT', 'BALANCE', 'FULL', 'TICKETS']),
      amount: z.string(),
      dueAt: z.string(),
    })
    .nullable(),
});

export type ReservationListItemDto = z.infer<typeof reservationListItemSchema>;

export const reservationServiceItemSchema = z.object({
  id: z.string().uuid(),
  serviceType: z.enum([
    ServiceType.Guide,
    ServiceType.Transportation,
    ServiceType.Accommodation,
    ServiceType.Experience,
  ]),
  status: z.enum([
    ServiceItemStatus.Unassigned,
    ServiceItemStatus.Offered,
    ServiceItemStatus.Accepted,
    ServiceItemStatus.Declined,
    ServiceItemStatus.Timeout,
    ServiceItemStatus.Fulfilled,
  ]),
  province: z.string().nullable(),
  serviceDateStart: z.string(),
  serviceDateEnd: z.string(),
  supplierId: z.string().uuid().nullable(),
  /** W-Job J4: the worker's latest step, which the traveler sees too. */
  currentStep: currentJobStepSchema.nullable(),
});

export type ReservationServiceItemDto = z.infer<typeof reservationServiceItemSchema>;

/**
 * A service on the desk's booking page: who holds it and the payout agreed with
 * them. Ops-only; the traveler's own view keeps `reservationServiceItemSchema`.
 */
export const reservationDeskItemSchema = reservationServiceItemSchema.extend({
  supplierName: z.string().nullable(),
  payoutRate: z.string(),
  /** W-Job J1, J2: the desk's brief for the worker and each step's time. */
  brief: jobBriefSchema,
  steps: jobStepTimesSchema,
  /**
   * The worker's answer the desk recorded by phone, while the service still
   * rests on it; null when the answer came from the app or there is none.
   */
  phoneAnswer: z
    .object({
      answer: z.enum([OfferAnswer.Accepted, OfferAnswer.Declined]),
      at: z.string(),
      /** The staff member who recorded it: their name, else their email. */
      by: z.string().nullable(),
    })
    .nullable(),
});

export type ReservationDeskItemDto = z.infer<typeof reservationDeskItemSchema>;

export const reservationDetailSchema = reservationListItemSchema.extend({
  travelerId: z.string().uuid(),
  /** The curated package it was booked from (its tiers, departures and extras). */
  packageId: z.string().uuid().nullable(),
  serviceItems: z.array(reservationDeskItemSchema),
});

export type ReservationDetailDto = z.infer<typeof reservationDetailSchema>;

export const auditLogEntrySchema = z.object({
  id: z.string().uuid(),
  action: z.string(),
  entityType: z.string(),
  entityId: z.string().nullable(),
  actorEmail: z.string().email().nullable(),
  metadata: z.unknown().nullable(),
  createdAt: z.string(),
});

export type AuditLogEntryDto = z.infer<typeof auditLogEntrySchema>;
