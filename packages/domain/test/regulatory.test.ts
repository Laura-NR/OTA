import { describe, expect, it } from 'vitest';

import {
  REPORTABLE_STATUSES,
  ReservationStatus,
  TOURISM_CATEGORIES,
  calculateRegulatory,
  reportingWindow,
  zonedMidnight,
  type RegulatoryReservation,
  type RegulatoryServiceItem,
} from '../src';

function reservation(
  overrides: Partial<RegulatoryReservation> = {},
): RegulatoryReservation {
  return {
    status: overrides.status ?? 'CONFIRMED',
    startDate: overrides.startDate ?? new Date('2026-10-01T00:00:00Z'),
    tourismCategory: overrides.tourismCategory ?? 'GENERAL',
    nationality: overrides.nationality ?? null,
    partySize: overrides.partySize ?? 1,
    travelerNationalities: overrides.travelerNationalities ?? [],
    serviceItems: overrides.serviceItems ?? [],
  };
}

function stay(
  start: string,
  end: string,
  province: string | null = null,
): RegulatoryServiceItem {
  return {
    serviceType: 'ACCOMMODATION',
    province,
    serviceDateStart: new Date(start),
    serviceDateEnd: new Date(end),
  };
}

const year2026 = reportingWindow(
  zonedMidnight(2026, 1, 1),
  new Date(zonedMidnight(2027, 1, 1).getTime() - 1),
);
const year2027 = reportingWindow(
  zonedMidnight(2027, 1, 1),
  new Date(zonedMidnight(2028, 1, 1).getTime() - 1),
);

describe('calculateRegulatory', () => {
  it('breaks bookings down by category and computes the specialised ratio', () => {
    const summary = calculateRegulatory([
      reservation({ tourismCategory: 'ECOTOURISM' }),
      reservation({ tourismCategory: 'NATURE' }),
      reservation({ tourismCategory: 'CULTURAL' }),
      reservation({ tourismCategory: 'GENERAL' }),
    ]);

    expect(summary.bookings).toBe(4);
    expect(summary.specialisedRatio).toBe(0.5);
    expect(summary.byCategory).toHaveLength(TOURISM_CATEGORIES.length);
    expect(summary.byCategory.find((row) => row.category === 'ECOTOURISM')).toEqual({
      category: 'ECOTOURISM',
      count: 1,
      ratio: 0.25,
    });
  });

  it('counts travelers per booking, accommodation bed-nights, nationalities, circuits', () => {
    const summary = calculateRegulatory([
      reservation({
        nationality: 'ES',
        serviceItems: [
          {
            serviceType: 'ACCOMMODATION',
            province: 'La Habana',
            serviceDateStart: new Date('2026-10-01T00:00:00Z'),
            serviceDateEnd: new Date('2026-10-04T00:00:00Z'),
          },
          {
            serviceType: 'GUIDE',
            province: 'La Habana',
            serviceDateStart: new Date('2026-10-01T00:00:00Z'),
            serviceDateEnd: new Date('2026-10-01T00:00:00Z'),
          },
        ],
      }),
      reservation({
        nationality: 'ES',
        serviceItems: [
          {
            serviceType: 'ACCOMMODATION',
            province: 'Vinales',
            serviceDateStart: new Date('2026-11-01T00:00:00Z'),
            serviceDateEnd: new Date('2026-11-03T00:00:00Z'),
          },
        ],
      }),
      reservation({ nationality: 'FR' }),
    ]);

    expect(summary.travelers).toBe(3);
    expect(summary.bedNights).toBe(5);
    expect(summary.nationalities).toEqual([
      { nationality: 'ES', count: 2 },
      { nationality: 'FR', count: 1 },
    ]);
    expect(summary.circuits).toEqual([
      { province: 'La Habana', count: 2 },
      { province: 'Vinales', count: 1 },
    ]);
  });

  it('guards against division by zero and groups missing nationality', () => {
    const summary = calculateRegulatory([]);

    expect(summary.bookings).toBe(0);
    expect(summary.travelers).toBe(0);
    expect(summary.specialisedRatio).toBe(0);
    expect(summary.byCategory.every((row) => row.ratio === 0)).toBe(true);

    const unspecified = calculateRegulatory([reservation({ nationality: null })]);
    expect(unspecified.nationalities).toEqual([{ nationality: 'Unspecified', count: 1 }]);
  });

  it('counts a bed-night for every traveler in the party, per accommodation night', () => {
    const stay = {
      serviceType: 'ACCOMMODATION',
      province: 'Trinidad',
      serviceDateStart: new Date('2026-10-01T00:00:00Z'),
      serviceDateEnd: new Date('2026-10-04T00:00:00Z'),
    };
    const summary = calculateRegulatory([
      reservation({
        partySize: 4,
        serviceItems: [
          stay,
          {
            serviceType: 'TRANSPORT',
            province: 'Trinidad',
            serviceDateStart: new Date('2026-10-01T00:00:00Z'),
            serviceDateEnd: new Date('2026-10-04T00:00:00Z'),
          },
        ],
      }),
      reservation({ partySize: 2, serviceItems: [stay] }),
    ]);

    expect(summary.bedNights).toBe(3 * 4 + 3 * 2);
  });

  it('counts a party recorded as empty as one guest', () => {
    const summary = calculateRegulatory([
      reservation({
        partySize: 0,
        serviceItems: [
          {
            serviceType: 'ACCOMMODATION',
            province: null,
            serviceDateStart: new Date('2026-10-01T00:00:00Z'),
            serviceDateEnd: new Date('2026-10-03T00:00:00Z'),
          },
        ],
      }),
    ]);

    expect(summary.bedNights).toBe(2);
  });

  it('never returns negative bed-nights for inverted or same-day ranges', () => {
    const summary = calculateRegulatory([
      reservation({
        serviceItems: [
          {
            serviceType: 'ACCOMMODATION',
            province: null,
            serviceDateStart: new Date('2026-10-05T00:00:00Z'),
            serviceDateEnd: new Date('2026-10-05T00:00:00Z'),
          },
          {
            serviceType: 'ACCOMMODATION',
            province: null,
            serviceDateStart: new Date('2026-10-10T00:00:00Z'),
            serviceDateEnd: new Date('2026-10-05T00:00:00Z'),
          },
        ],
      }),
    ]);

    expect(summary.bedNights).toBe(0);
  });

  it('counts only firm trips: confirmed, in progress and completed', () => {
    expect([...REPORTABLE_STATUSES].sort()).toEqual([
      'COMPLETED',
      'CONFIRMED',
      'IN_PROGRESS',
    ]);

    const left = Object.values(ReservationStatus).filter(
      (status) => !REPORTABLE_STATUSES.includes(status),
    );
    expect(left).toEqual(
      expect.arrayContaining([
        'DRAFT',
        'PENDING_PAYMENT',
        'ACTION_REQUIRED',
        'CANCELLED',
      ]),
    );

    const trip = (status: string) =>
      reservation({
        status,
        partySize: 2,
        nationality: 'ES',
        tourismCategory: 'ECOTOURISM',
        serviceItems: [stay('2026-10-01T00:00:00Z', '2026-10-03T00:00:00Z', 'Trinidad')],
      });
    const summary = calculateRegulatory([
      ...REPORTABLE_STATUSES.map(trip),
      ...left.map(trip),
    ]);

    expect(summary.bookings).toBe(3);
    expect(summary.travelers).toBe(6);
    expect(summary.bedNights).toBe(3 * 2 * 2);
    expect(summary.nationalities).toEqual([
      { nationality: 'ES', count: 3 },
      { nationality: 'Unspecified', count: 3 },
    ]);
    expect(summary.circuits).toEqual([{ province: 'Trinidad', count: 3 }]);
    expect(summary.specialisedRatio).toBe(1);
  });

  it('counts a trip in the year it arrives and each night in the year it is spent', () => {
    const newYear = reservation({
      startDate: new Date('2026-12-30T00:00:00Z'),
      partySize: 3,
      nationality: 'FR',
      serviceItems: [stay('2026-12-30T00:00:00Z', '2027-01-03T00:00:00Z', 'Viñales')],
    });

    const arriving = calculateRegulatory([newYear], year2026);
    expect(arriving.bookings).toBe(1);
    expect(arriving.travelers).toBe(3);
    expect(arriving.bedNights).toBe(2 * 3);
    expect(arriving.circuits).toEqual([{ province: 'Viñales', count: 1 }]);

    const staying = calculateRegulatory([newYear], year2027);
    expect(staying.bookings).toBe(0);
    expect(staying.travelers).toBe(0);
    expect(staying.nationalities).toEqual([]);
    expect(staying.circuits).toEqual([]);
    expect(staying.bedNights).toBe(2 * 3);

    expect(calculateRegulatory([newYear]).bedNights).toBe(4 * 3);
  });

  it('reads a stay with a check-in time by its Havana calendar days', () => {
    const summary2026 = calculateRegulatory(
      [
        reservation({
          startDate: new Date('2026-12-31T00:00:00Z'),
          // 15:00 on 31 December to 11:00 on 2 January, Havana time.
          serviceItems: [stay('2026-12-31T20:00:00Z', '2027-01-02T16:00:00Z')],
        }),
      ],
      year2026,
    );
    expect(summary2026.bookings).toBe(1);
    expect(summary2026.bedNights).toBe(1);
  });

  it('turns a Havana-time range into its calendar days', () => {
    expect(year2026.firstDay?.toISOString()).toBe('2026-01-01T00:00:00.000Z');
    expect(year2026.lastDay?.toISOString()).toBe('2026-12-31T00:00:00.000Z');
    expect(reportingWindow(null, undefined)).toEqual({ firstDay: null, lastDay: null });
  });

  it('counts each traveler under their own nationality, adding up to the travelers', () => {
    const summary = calculateRegulatory([
      // Party list shorter than the party: the seat with no traveler is Unspecified.
      reservation({
        nationality: 'US',
        partySize: 3,
        travelerNationalities: ['ES', null],
      }),
      // No party list: the first seat takes the account holder's nationality.
      reservation({ nationality: 'FR', partySize: 2 }),
      // A list longer than the party is cut at the party size.
      reservation({
        nationality: 'DE',
        partySize: 2,
        travelerNationalities: ['DE', 'IT', 'CA'],
      }),
    ]);

    expect(summary.travelers).toBe(7);
    expect(summary.nationalities).toEqual([
      { nationality: 'Unspecified', count: 3 },
      { nationality: 'ES', count: 1 },
      { nationality: 'FR', count: 1 },
      { nationality: 'DE', count: 1 },
      { nationality: 'IT', count: 1 },
    ]);
    expect(summary.nationalities.reduce((sum, row) => sum + row.count, 0)).toBe(
      summary.travelers,
    );
  });
});
