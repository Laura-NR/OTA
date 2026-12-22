import { describe, expect, it } from 'vitest';

import { isPastArrival } from '../src';

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

describe('isPastArrival (a custom request may not arrive before today in Havana)', () => {
  // 10:00 in Havana (UTC−5 in December) on 22 December.
  const morning = new Date('2026-12-22T15:00:00Z');

  it('refuses yesterday and takes today and later', () => {
    expect(isPastArrival(day('2026-12-21'), morning)).toBe(true);
    expect(isPastArrival(day('2026-12-22'), morning)).toBe(false);
    expect(isPastArrival(day('2027-03-01'), morning)).toBe(false);
  });

  it("still takes Havana's today once UTC has moved to the next day", () => {
    // 22:00 in Havana on 22 December is already 23 December in UTC.
    expect(isPastArrival(day('2026-12-22'), new Date('2026-12-23T03:00:00Z'))).toBe(
      false,
    );
  });

  it('refuses that day once midnight has passed in Havana', () => {
    // 01:00 in Havana on 23 December.
    expect(isPastArrival(day('2026-12-22'), new Date('2026-12-23T06:00:00Z'))).toBe(true);
  });
});
