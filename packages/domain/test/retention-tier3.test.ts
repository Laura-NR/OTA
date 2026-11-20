import { describe, expect, it } from 'vitest';

import {
  applicationPurgeDue,
  erasedSupplierPlaceholders,
  importBatchPurgeDue,
  offboardRefusals,
  stripSupplierAuditMetadata,
  supplierEraseAt,
  supplierErasureDue,
  supplierRetentionState,
  type OffboardingFacts,
  type OffboardingJob,
} from '../src';

const at = (iso: string): Date => new Date(`${iso}T12:00:00Z`);

describe('supplier application retention (T1a)', () => {
  it('deletes a rejected application 90 days after its review, not a day sooner', () => {
    const application = {
      status: 'REJECTED' as const,
      reviewedAt: at('2026-01-01'),
      createdAt: at('2025-12-20'),
    };
    expect(applicationPurgeDue(application, at('2026-03-31'))).toBe(false);
    expect(applicationPurgeDue(application, at('2026-04-01'))).toBe(true);
  });

  it('deletes an approved application 90 days after its review too: its details live on the profile', () => {
    const application = {
      status: 'APPROVED' as const,
      reviewedAt: at('2026-01-01'),
      createdAt: at('2025-12-20'),
    };
    expect(applicationPurgeDue(application, at('2026-04-01'))).toBe(true);
  });

  it('keeps an unreviewed application for 12 months after it arrived', () => {
    const application = {
      status: 'PENDING' as const,
      reviewedAt: null,
      createdAt: at('2026-01-15'),
    };
    expect(applicationPurgeDue(application, at('2026-12-31'))).toBe(false);
    expect(applicationPurgeDue(application, at('2027-01-15'))).toBe(true);
  });
});

describe('import batch retention (T2a)', () => {
  it('deletes a batch 30 days after its last change, whatever its status', () => {
    const batch = { updatedAt: at('2026-05-01') };
    expect(importBatchPurgeDue(batch, at('2026-05-30'))).toBe(false);
    expect(importBatchPurgeDue(batch, at('2026-05-31'))).toBe(true);
  });
});

describe('supplier erasure clock (T3a)', () => {
  it('erases 30 days after off-boarding', () => {
    expect(supplierEraseAt(at('2026-06-01')).toISOString()).toBe(
      at('2026-07-01').toISOString(),
    );
    const facts = { offboardedAt: at('2026-06-01'), erasedAt: null };
    expect(supplierErasureDue(facts, at('2026-06-30'))).toBe(false);
    expect(supplierErasureDue(facts, at('2026-07-01'))).toBe(true);
  });

  it('never erases a supplier who is not off-boarded, or erases one twice', () => {
    expect(
      supplierErasureDue({ offboardedAt: null, erasedAt: null }, at('2030-01-01')),
    ).toBe(false);
    expect(
      supplierErasureDue(
        { offboardedAt: at('2026-01-01'), erasedAt: at('2026-02-01') },
        at('2030-01-01'),
      ),
    ).toBe(false);
  });

  it('names the state the desk shows', () => {
    expect(supplierRetentionState({ offboardedAt: null, erasedAt: null })).toBe('ACTIVE');
    expect(
      supplierRetentionState({ offboardedAt: at('2026-01-01'), erasedAt: null }),
    ).toBe('OFFBOARDED');
    expect(
      supplierRetentionState({
        offboardedAt: at('2026-01-01'),
        erasedAt: at('2026-02-01'),
      }),
    ).toBe('ERASED');
  });
});

describe('off-boarding refusals (T4a)', () => {
  const now = at('2026-06-15');
  const job = (overrides: Partial<OffboardingJob>): OffboardingJob => ({
    status: 'ACCEPTED',
    reservationStatus: 'CONFIRMED',
    endsAt: at('2026-06-01'),
    payoutCents: 5000,
    payoutStatus: 'SETTLED',
    ...overrides,
  });
  const facts = (overrides: Partial<OffboardingFacts>): OffboardingFacts => ({
    offboardedAt: null,
    erasedAt: null,
    jobs: [],
    activeCatalogItems: 0,
    ...overrides,
  });

  it('lets a supplier with only paid, finished jobs leave', () => {
    expect(offboardRefusals(facts({ jobs: [job({})] }), now)).toEqual([]);
  });

  it('refuses while an offer is open', () => {
    expect(
      offboardRefusals(
        facts({ jobs: [job({ status: 'OFFERED', endsAt: at('2026-07-01') })] }),
        now,
      ),
    ).toEqual(['OPEN_OFFER']);
  });

  it('refuses while a taken job has not ended', () => {
    expect(
      offboardRefusals(
        facts({ jobs: [job({ endsAt: at('2026-06-20'), payoutStatus: 'ACCRUED' })] }),
        now,
      ),
    ).toEqual(['JOB_NOT_ENDED']);
  });

  it('refuses while a finished job is owed or its payment failed', () => {
    expect(
      offboardRefusals(facts({ jobs: [job({ payoutStatus: 'ACCRUED' })] }), now),
    ).toEqual(['UNPAID_JOB']);
    expect(
      offboardRefusals(facts({ jobs: [job({ payoutStatus: 'FAILED' })] }), now),
    ).toEqual(['UNPAID_JOB']);
  });

  it('ignores jobs on cancelled bookings and unpaid jobs worth nothing', () => {
    const jobs = [
      job({
        reservationStatus: 'CANCELLED',
        status: 'OFFERED',
        endsAt: at('2026-07-01'),
      }),
      job({
        reservationStatus: 'CANCELLED',
        endsAt: at('2026-07-01'),
        payoutStatus: 'ACCRUED',
      }),
      job({ payoutCents: 0, payoutStatus: 'ACCRUED' }),
    ];
    expect(offboardRefusals(facts({ jobs }), now)).toEqual([]);
  });

  it('refuses while an active catalog item names the supplier', () => {
    expect(offboardRefusals(facts({ activeCatalogItems: 2 }), now)).toEqual([
      'ACTIVE_CATALOG_ITEM',
    ]);
  });

  it('lists every reason at once, so the desk can clear them together', () => {
    expect(
      offboardRefusals(
        facts({
          jobs: [
            job({ status: 'OFFERED', endsAt: at('2026-07-01') }),
            job({ endsAt: at('2026-06-20') }),
            job({ payoutStatus: 'ACCRUED' }),
          ],
          activeCatalogItems: 1,
        }),
        now,
      ),
    ).toEqual(['OPEN_OFFER', 'JOB_NOT_ENDED', 'UNPAID_JOB', 'ACTIVE_CATALOG_ITEM']);
  });

  it('refuses a supplier already off-boarded or erased', () => {
    expect(offboardRefusals(facts({ offboardedAt: at('2026-06-01') }), now)).toEqual([
      'ALREADY_OFFBOARDED',
    ]);
    expect(
      offboardRefusals(
        facts({ offboardedAt: at('2026-01-01'), erasedAt: at('2026-02-01') }),
        now,
      ),
    ).toEqual(['ERASED']);
  });
});

describe('erasing personal keys from supplier audit rows (T5a)', () => {
  it('strips a vehicle request but keeps the rest of the row', () => {
    expect(
      stripSupplierAuditMetadata('supplier.vehicle_requested', {
        requested: { plate: 'P123456' },
        replaced: null,
        via: 'WORKER_APP',
      }),
    ).toEqual({ via: 'WORKER_APP' });
  });

  it('strips a decline or rejection reason', () => {
    expect(
      stripSupplierAuditMetadata('dispatch.decline', { reason: 'my mother is ill' }),
    ).toEqual({});
    expect(
      stripSupplierAuditMetadata('supplier.credential_rejected', {
        credentialId: 'c1',
        kind: 'IDENTITY_CARD',
        reason: 'blurred',
      }),
    ).toEqual({ credentialId: 'c1', kind: 'IDENTITY_CARD' });
  });

  it('leaves rows with nothing personal, and unknown actions, untouched', () => {
    expect(
      stripSupplierAuditMetadata('supplier.payout_recorded', { amount: '50.00' }),
    ).toBeUndefined();
    expect(
      stripSupplierAuditMetadata('supplier.verification', { from: 'VERIFIED' }),
    ).toBeUndefined();
    expect(stripSupplierAuditMetadata('something.else', { reason: 'x' })).toBeUndefined();
    expect(stripSupplierAuditMetadata('dispatch.decline', null)).toBeUndefined();
  });
});

describe('erased profile placeholders', () => {
  it('keeps the licence number unique per profile and the phone empty', () => {
    expect(erasedSupplierPlaceholders('p-1')).toEqual({
      primaryPhone: '',
      rtnLicenseNumber: 'erased-p-1',
    });
  });
});
