import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { termSectionIssues } from '../src/terms';

const builder = {
  status: 'placeholder',
  currency: 'EUR',
  transports: [{ key: 'minivan', pricePerPersonDay: 28 }],
  stayStyles: [{ key: 'comfort', pricePerNight: 45 }],
  defaultStayStyle: 'comfort',
  guiding: { sharedPerPersonDay: 25, privatePerGroupDay: 55 },
  interpreterPerGroupDay: 40,
  offsetPerNight: 5,
  feePercent: 12,
  spreadPercent: 6,
};

function kinds(section: Parameters<typeof termSectionIssues>[0], value: unknown) {
  return termSectionIssues(section, value).map(({ path, kind, limit }) => ({
    path,
    kind,
    ...(limit === undefined ? {} : { limit }),
  }));
}

describe('termSectionIssues: the desk form checks a section as the API does', () => {
  it('passes a section the manifest accepts', () => {
    expect(kinds('customBuilder', builder)).toEqual([]);
    expect(kinds('customBuilder', null)).toEqual([]);
    expect(
      kinds('emergencyContacts', [{ label: 'Desk', phone: '+53 5555 0100' }]),
    ).toEqual([]);
  });

  it('names a bound and whether it is inclusive', () => {
    expect(kinds('cardFeePercent', 25)).toEqual([{ path: '', kind: 'max', limit: 10 }]);
    expect(kinds('cardFeePercent', -1)).toEqual([{ path: '', kind: 'min', limit: 0 }]);
    expect(
      kinds('proposals', {
        validityDays: 0,
        responseHours: 4,
        planningFee: 140,
        defaultDepositPolicy: 'standard',
        defaultCancellationPolicy: null,
      }),
    ).toEqual([{ path: 'validityDays', kind: 'above', limit: 0 }]);
  });

  it('reads an empty or mistyped number field (NaN) as "enter a number"', () => {
    expect(kinds('cardFeePercent', Number.NaN)).toEqual([{ path: '', kind: 'number' }]);
  });

  it('points at the row and field inside a list', () => {
    expect(
      kinds('pricing', {
        childBands: [{ maxAge: 1.5, rate: 2 }],
        fees: [{ label: '', unit: 'PER_TRIP', amount: 10 }],
      }),
    ).toEqual([
      { path: 'childBands.0.maxAge', kind: 'integer' },
      { path: 'childBands.0.rate', kind: 'max', limit: 1 },
      { path: 'fees.0.label', kind: 'required' },
      { path: 'fees.0.unit', kind: 'choice' },
    ]);
    expect(kinds('emergencyContacts', [{ label: 'Desk' }])).toEqual([
      { path: '0.phone', kind: 'required' },
    ]);
  });

  it("tags the sections' own rules so the desk can word them", () => {
    expect(
      kinds('policies', {
        deposit: {
          early: {
            percent: 20,
            minDaysBeforeDeparture: 30,
            balanceDaysBeforeDeparture: 30,
          },
        },
        cancellation: { strict: { bands: [] } },
      }),
    ).toEqual([
      { path: 'deposit.early', kind: 'balanceAfterDeposit' },
      { path: 'cancellation.strict.bands', kind: 'minItems', limit: 1 },
    ]);
    expect(kinds('customBuilder', { ...builder, defaultStayStyle: 'boutique' })).toEqual([
      { path: 'defaultStayStyle', kind: 'defaultStayStyle' },
    ]);
    expect(
      kinds('workerPayouts', {
        status: 'placeholder',
        office: null,
        sessions: [
          { weekday: 6, from: '13:00', to: '10:00' },
          { weekday: 6, from: '25:00', to: '26:00' },
        ],
      }),
    ).toEqual([
      { path: 'sessions.0', kind: 'sessionOrder' },
      { path: 'sessions.1.from', kind: 'format' },
      { path: 'sessions.1.to', kind: 'format' },
    ]);
  });

  it("gives a currency's exact length", () => {
    expect(kinds('concierge', { feePerSeat: 15, currency: 'EU' })).toEqual([
      { path: 'currency', kind: 'length', limit: 3 },
    ]);
  });

  it('reads no files, so the desk can run it in the browser', () => {
    const source = readFileSync(join(__dirname, '../src/terms.ts'), 'utf8');
    expect(source).not.toMatch(/from ['"](node:|fs|path)/);
    expect(source).not.toMatch(/from ['"]\.\/tenant['"]/);
  });
});
