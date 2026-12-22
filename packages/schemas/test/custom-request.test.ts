import { describe, expect, it } from 'vitest';

import { createCustomRequestSchema, updateCustomRequestSchema } from '../src';

/** A calendar day `offset` days from today (UTC), as the builder sends it. */
const dayFromToday = (offset: number) =>
  new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

const base = {
  startDate: dayFromToday(60),
  endDate: dayFromToday(70),
  adults: 2,
  children: 0,
};

describe('createCustomRequestSchema (the designed builder)', () => {
  it('takes a route whose nights add up to the trip, with transport and guiding', () => {
    const parsed = createCustomRequestSchema.parse({
      ...base,
      route: [
        { province: 'CU03', nights: 3, stay: 'comfort' },
        { province: 'CU01', nights: 4 },
        { province: 'CU07', nights: 3, stay: 'heritage' },
      ],
      transport: 'minivan',
      guiding: 'shared',
      interpreter: false,
      stepFree: true,
      pace: 'moderate',
      interests: ['nature', 'food'],
    });
    expect(parsed.route).toHaveLength(3);
    expect(parsed.guiding).toBe('shared');
  });

  it('still takes the first-cut request without a route', () => {
    expect(createCustomRequestSchema.parse(base).route).toEqual([]);
  });

  it("refuses a route whose nights do not match the trip's", () => {
    const result = createCustomRequestSchema.safeParse({
      ...base,
      route: [{ province: 'CU03', nights: 3 }],
    });
    expect(result.success).toBe(false);
  });

  it('refuses an unknown province code, guiding choice or too many stops', () => {
    expect(
      createCustomRequestSchema.safeParse({
        ...base,
        route: [{ province: 'Havana', nights: 10 }],
      }).success,
    ).toBe(false);
    expect(createCustomRequestSchema.safeParse({ ...base, guiding: 'bus' }).success).toBe(
      false,
    );
    expect(
      createCustomRequestSchema.safeParse({
        ...base,
        endDate: dayFromToday(67),
        route: Array.from({ length: 7 }, (_, index) => ({
          province: `CU0${index + 1}`,
          nights: 1,
        })),
      }).success,
    ).toBe(false);
  });

  it('refuses an arrival before today, on a new request and on an edit', () => {
    const past = { ...base, startDate: dayFromToday(-2), endDate: dayFromToday(5) };
    for (const schema of [createCustomRequestSchema, updateCustomRequestSchema]) {
      const result = schema.safeParse(past);
      expect(result.success).toBe(false);
      expect(result.error?.issues.map((issue) => issue.path.join('.'))).toContain(
        'startDate',
      );
    }
  });

  it('takes an arrival tomorrow', () => {
    // Tomorrow in UTC is today or later in Havana (UTC−5/−4) at any hour.
    expect(
      createCustomRequestSchema.safeParse({
        ...base,
        startDate: dayFromToday(1),
        endDate: dayFromToday(4),
      }).success,
    ).toBe(true);
  });
});
