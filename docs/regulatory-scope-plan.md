# MINTUR summary: which bookings count, plan for review

- **Date:** 2026-11-28
- **Status:** Approved 2026-11-29 by the owner, S1a–S4a as recommended. Built 2026-11-29 as
  §3 lists.
- **Reader:** the owner. This plan changes what the desk's statutory figures mean (Reports ›
  Regulatory, the XLSX and the PDF digest), so it is planned first.
- **Migration:** none. **New dependency:** none. **New route:** none. The API answer keeps its
  shape; the meaning of `bookings`, `travelers`, `nationalities` and `bedNights` changes.

## 1. Today

`GET /analytics/regulatory?from&to` (`apps/api/src/regulatory/regulatory.service.ts`) takes
every booking **created** in the range, **of any status**, and reduces it with
`calculateRegulatory` (`packages/domain/src/analytics/regulatory.ts`):

- **Bookings:** how many of those bookings there are, drafts and cancelled ones included.
- **Travelers:** distinct booking **accounts**, not people. A party of four is one traveler.
- **Bed-nights:** each accommodation item's nights × the booking's party size (since
  2026-11-28), all counted in the period the booking was *created*, even if the stay is next
  year.
- **Nationalities:** the account holder's, once per booking, although each traveler on the
  party list (`ReservationTraveler.nationality`) has their own.
- **Categories, specialised ratio, circuits:** per booking, over the same set.

The fiscal CSV (`fiscal-export`) is a payments ledger by payment date. It is **not changed**.

## 2. Decisions (options and recommendation)

**S1. Which bookings count.**
- **(a) Recommended.** Only trips that are firm: `CONFIRMED`, `IN_PROGRESS`, `COMPLETED`.
  A booking becomes `CONFIRMED` when its first payment is received, so these are paid trips.
  Drafts, the pipeline before payment (submitted, dispatch, assembly, secured, pending
  payment, action required) and cancelled bookings are left out. (`ACTION_REQUIRED` can only
  be reached before confirmation, `packages/domain/src/reservation/state-machine.ts`.)
- (b) Everything except `DRAFT` and `CANCELLED`. This counts unpaid requests that may never
  travel.
- *Either way:* a trip cancelled while `IN_PROGRESS` drops out entirely. Nothing records the
  day it ended, so its nights already stayed cannot be counted. This would be recorded as a
  known limitation.

**S2. Which period a trip belongs to.**
- **(a) Recommended: arrivals and nights.** Bookings, travelers, nationalities, categories and
  circuits count the trips that **start** in the range (`Reservation.startDate`). Bed-nights
  count the accommodation nights that **fall** in the range, from any counted trip. A trip
  from 30 December to 3 January gives 2 nights to each year. Tourism statistics usually split
  them this way (an arrival is counted on the day it happens, a night where it is spent), and
  yearly totals add up with nothing counted twice.
- (b) Everything by start date: a trip and all its nights belong to the period it starts in.
  This is simpler, but a year's bed-nights then include nights spent the next year.
- (c) Keep the creation date (today's rule).
- *Dates:* the desk's range is Havana time. It is turned into Havana calendar days
  (`zonedCalendarDay`), and the night of day D counts when D falls between the first and last
  day. A stay's days are read as dispatch reads them (`serviceCalendarDay`: a UTC-midnight
  value is that date, any other instant its Havana day). "All time" has no filter.

**S3. Travelers.**
- **(a) Recommended.** People on the counted trips: the sum of each trip's party size (at
  least 1). A person on two trips counts twice, as arrivals are counted. Nothing reliably
  identifies the same person across two bookings, so people cannot be de-duplicated.
- (b) Distinct booking accounts (today's rule).

**S4. Nationalities.**
- **(a) Recommended.** One count per person, so the counts add up to Travelers. Each traveler on
  the party list counts under their own nationality, or Unspecified if it is blank. Seats with
  no traveler entered count as Unspecified, except one case: a booking with no party list at
  all gives its first seat the account holder's nationality. That keeps today's figure for a
  one-person desk booking whose party is not entered yet.
- (b) The same, but with no account-holder fallback: every seat without an entered traveler
  is Unspecified.
- (c) The account holder's, once per booking (today's rule).

**S5. Categories, the specialised ratio and circuits.** No option: they stay per booking (the
tourism category is set on a booking), over the set S1 and S2 choose.

## 3. What gets built (with S1a–S4a)

1. **Domain** (`packages/domain/src/analytics/regulatory.ts`): `REPORTABLE_STATUSES`, nights
   clipped to a window of calendar days, and `calculateRegulatory(reservations, window)`:
   arrivals by start day, nights in the window, travelers as party sizes, and nationalities
   per person. Unit tests cover each rule, including a stay across the year end, a cancelled
   trip, an unpaid trip, a party list shorter than the party size, and a booking with no list.
2. **API** (`RegulatoryService.summary`): fetch the reportable trips that start in the range
   *or* have an accommodation night in it, with their party list's nationalities. The
   regulatory API test covers the new rules.
3. **Desk** (Reports › Regulatory, en/es/fr): notes under Bookings ("confirmed trips arriving
   in the period"), Travelers ("people on those trips") and Bed-nights ("nights in the period
   × travelers"); the nationalities panel reads "Travelers by nationality". The XLSX's
   Nationalities sheet labels its count "Travelers" (it said "Bookings"); the PDF has no
   nationality table.
4. **E2E** (`e2e/regulatory.spec.ts`): its fixture becomes a confirmed trip and gains a
   cancelled one that must not count.
5. **Docs:** known limitations (the cancelled-in-progress case, infants, the desk booking
   without a party list), the decision log, and the handoff.

The other Reports sections keep the creation-date range. Only the regulatory section's
figures change.
