import { serviceCalendarDay } from '../dispatch/availability';
import { ReservationStatus, ServiceType } from '../reservation/status';
import { zonedCalendarDay } from '../time/ops-calendar';

/**
 * Statutory tourism classification (spec §4.9.2). `GENERAL` is the default so
 * every booking is reportable; operators classify the specialised ones.
 */
export const TourismCategory = {
  Ecotourism: 'ECOTOURISM',
  Agrotourism: 'AGROTOURISM',
  Nature: 'NATURE',
  Cultural: 'CULTURAL',
  General: 'GENERAL',
} as const;

export type TourismCategory = (typeof TourismCategory)[keyof typeof TourismCategory];

export const TOURISM_CATEGORIES: readonly TourismCategory[] =
  Object.values(TourismCategory);

/** Categories that qualify for the certified specialised-tourism ratio. */
export const SPECIALISED_TOURISM_CATEGORIES: readonly TourismCategory[] = [
  TourismCategory.Ecotourism,
  TourismCategory.Agrotourism,
  TourismCategory.Nature,
];

export interface RegulatoryServiceItem {
  serviceType: string;
  province: string | null;
  serviceDateStart: Date;
  serviceDateEnd: Date;
}

/**
 * Trips the statutory summary counts (2026-11-29, S1a): firm, paid trips only.
 * Drafts, the unpaid pipeline (ACTION_REQUIRED included, which is only reached
 * before confirmation) and cancelled bookings are left out.
 */
export const REPORTABLE_STATUSES: readonly ReservationStatus[] = [
  ReservationStatus.Confirmed,
  ReservationStatus.InProgress,
  ReservationStatus.Completed,
];

export interface RegulatoryReservation {
  status: string;
  /** `Reservation.startDate`: the trip's arrival day. */
  startDate: Date;
  tourismCategory: string;
  /** The account holder's nationality. */
  nationality: string | null;
  /** Travelers on the booking (`Reservation.partySize`); below 1 counts as one guest. */
  partySize: number;
  /** Each party-list traveler's own nationality, in list order. */
  travelerNationalities: (string | null)[];
  serviceItems: RegulatoryServiceItem[];
}

/**
 * The reporting period as calendar days (UTC midnight), both included; a null
 * bound is open. Built from the desk's Havana-time range by `reportingWindow`.
 */
export interface ReportingWindow {
  firstDay: Date | null;
  lastDay: Date | null;
}

const OPEN_WINDOW: ReportingWindow = { firstDay: null, lastDay: null };

/** The Havana calendar days of a range of instants; unset bounds stay open. */
export function reportingWindow(from?: Date | null, to?: Date | null): ReportingWindow {
  return {
    firstDay: from ? zonedCalendarDay(from) : null,
    lastDay: to ? zonedCalendarDay(to) : null,
  };
}

export interface CategoryCount {
  category: string;
  count: number;
  ratio: number;
}

export interface NationalityCount {
  nationality: string;
  count: number;
}

export interface CircuitCount {
  province: string;
  count: number;
}

export interface RegulatorySummary {
  /** Reportable trips arriving in the window. */
  bookings: number;
  /** People on those trips: the sum of their party sizes. */
  travelers: number;
  /**
   * Guest-nights spent in the window: each accommodation night that falls in
   * it, from any reportable trip, times its booking's party size.
   */
  bedNights: number;
  /** ECOTOURISM + AGROTOURISM + NATURE over the counted bookings, 0 when empty. */
  specialisedRatio: number;
  byCategory: CategoryCount[];
  /** One count per traveler, so the counts add up to `travelers`. */
  nationalities: NationalityCount[];
  circuits: CircuitCount[];
}

function ratio(part: number, whole: number): number {
  return whole > 0 ? Math.round((part / whole) * 10000) / 10000 : 0;
}

const DAY_MS = 86_400_000;

/** Days since the epoch of a service instant's calendar day. */
function dayNumber(instant: Date): number {
  return Date.parse(`${serviceCalendarDay(instant)}T00:00:00Z`) / DAY_MS;
}

function inWindow(day: number, window: ReportingWindow): boolean {
  return (
    (window.firstDay === null || day >= dayNumber(window.firstDay)) &&
    (window.lastDay === null || day <= dayNumber(window.lastDay))
  );
}

/**
 * Nights of a stay that fall in the window. A stay from day A to day B holds
 * the nights of A to B-1 (the departure day is not a night); never negative.
 */
function nightsInWindow(item: RegulatoryServiceItem, window: ReportingWindow): number {
  const from = Math.max(
    dayNumber(item.serviceDateStart),
    window.firstDay === null ? -Infinity : dayNumber(window.firstDay),
  );
  const to = Math.min(
    dayNumber(item.serviceDateEnd),
    window.lastDay === null ? Infinity : dayNumber(window.lastDay) + 1,
  );
  return Math.max(0, to - from);
}

function guests(reservation: RegulatoryReservation): number {
  return Math.max(1, reservation.partySize);
}

/**
 * Each seat's nationality (S4a): the party list's own, blank as Unspecified,
 * seats with no traveler entered as Unspecified. A booking with no party list
 * gives its first seat the account holder's. A list longer than the party is
 * cut at the party size so the counts add up to the travelers figure.
 */
function seatNationalities(reservation: RegulatoryReservation): string[] {
  const seats = guests(reservation);
  const listed =
    reservation.travelerNationalities.length > 0
      ? reservation.travelerNationalities
      : [reservation.nationality];
  return Array.from({ length: seats }, (_, index) => listed[index] ?? 'Unspecified');
}

function isSpecialised(category: string): boolean {
  return (SPECIALISED_TOURISM_CATEGORIES as readonly string[]).includes(category);
}

/**
 * Reduce reservation rows into the figures the MINTUR annual activity summary
 * and the ecotourism ratio need (spec §4.9.2; docs/regulatory-scope-plan.md).
 * Only reportable trips count. Arrivals (bookings, travelers, nationalities,
 * categories, circuits) are the trips starting in the window; bed-nights are
 * the nights spent in it. Pure: the caller fetches rows and may pass extra.
 */
export function calculateRegulatory(
  reservations: RegulatoryReservation[],
  window: ReportingWindow = OPEN_WINDOW,
): RegulatorySummary {
  const reportable = reservations.filter((reservation) =>
    (REPORTABLE_STATUSES as readonly string[]).includes(reservation.status),
  );
  const arrivals = reportable.filter((reservation) =>
    inWindow(dayNumber(reservation.startDate), window),
  );

  const bookings = arrivals.length;
  let travelers = 0;
  const categoryCounts = new Map<string, number>(
    TOURISM_CATEGORIES.map((category) => [category, 0]),
  );
  const nationalityCounts = new Map<string, number>();
  const circuitCounts = new Map<string, number>();

  for (const reservation of arrivals) {
    travelers += guests(reservation);
    const { tourismCategory } = reservation;
    categoryCounts.set(tourismCategory, (categoryCounts.get(tourismCategory) ?? 0) + 1);

    for (const nationality of seatNationalities(reservation)) {
      nationalityCounts.set(nationality, (nationalityCounts.get(nationality) ?? 0) + 1);
    }

    for (const item of reservation.serviceItems) {
      const province = item.province ?? 'Unspecified';
      circuitCounts.set(province, (circuitCounts.get(province) ?? 0) + 1);
    }
  }

  let bedNights = 0;
  for (const reservation of reportable) {
    for (const item of reservation.serviceItems) {
      if (item.serviceType === ServiceType.Accommodation) {
        bedNights += nightsInWindow(item, window) * guests(reservation);
      }
    }
  }

  const byCategory = TOURISM_CATEGORIES.map((category) => {
    const count = categoryCounts.get(category) ?? 0;
    return { category, count, ratio: ratio(count, bookings) };
  });

  const specialised = arrivals.filter((reservation) =>
    isSpecialised(reservation.tourismCategory),
  ).length;
  return {
    bookings,
    travelers,
    bedNights,
    specialisedRatio: ratio(specialised, bookings),
    byCategory,
    nationalities: [...nationalityCounts.entries()]
      .map(([nationality, count]) => ({ nationality, count }))
      .sort((a, b) => b.count - a.count),
    circuits: [...circuitCounts.entries()]
      .map(([province, count]) => ({ province, count }))
      .sort((a, b) => b.count - a.count),
  };
}
