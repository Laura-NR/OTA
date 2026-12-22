import { zonedCalendarDay } from '../time/ops-calendar';

/**
 * Whether a custom request's arrival (a calendar day at UTC midnight, as the
 * builder sends it) is before today. The trip happens in Cuba, so today is
 * Havana's calendar day, wherever the traveler is; arriving today is allowed.
 */
export function isPastArrival(startDate: Date, now: Date): boolean {
  return startDate.getTime() < zonedCalendarDay(now).getTime();
}
