import { describe, expect, it } from 'vitest';

import {
  DEFAULT_OPERATING_THRESHOLDS,
  documentPurgeReason,
  fiscalAgePassed,
  fiscalRetentionEndsAt,
  planBookingDocumentPurge,
  proofPurgeDue,
  type BookingDocumentRow,
  type BookingRetentionFacts,
} from '../src';

const at = (iso: string): Date => new Date(`${iso}T12:00:00Z`);

const active: BookingRetentionFacts = {
  travelerAnonymizedAt: null,
  supplierErasedAt: [],
};

function row(
  id: string,
  type: BookingDocumentRow['type'],
  storageKey: string,
  generatedAt: string,
): BookingDocumentRow {
  return { id, type, storageKey, generatedAt: at(generatedAt) };
}

describe('the fiscal age (D2a, D4a)', () => {
  it('counts from the end of the calendar year the record was issued', () => {
    expect(fiscalRetentionEndsAt(at('2026-05-01'), 6).toISOString()).toBe(
      '2033-01-01T00:00:00.000Z',
    );
    expect(fiscalRetentionEndsAt(at('2026-12-31'), 6).toISOString()).toBe(
      '2033-01-01T00:00:00.000Z',
    );
  });

  it('passes on the first day after the last kept year, not a moment sooner', () => {
    expect(fiscalAgePassed(at('2026-05-01'), 6, new Date('2032-12-31T23:59:59Z'))).toBe(
      false,
    );
    expect(fiscalAgePassed(at('2026-05-01'), 6, new Date('2033-01-01T00:00:00Z'))).toBe(
      true,
    );
  });

  it('never passes while the age is not set', () => {
    expect(fiscalAgePassed(at('2000-01-01'), null, at('2099-01-01'))).toBe(false);
  });

  it('is not set by default, so nothing fiscal is deleted until counsel names it', () => {
    expect(DEFAULT_OPERATING_THRESHOLDS.fiscalDocumentRetentionYears).toBeNull();
  });
});

describe('which documents go, and why (D1a, D2a)', () => {
  const voucher = row('v', 'VOUCHER', 'B1/voucher-1.pdf', '2026-03-01');
  const workOrder = row('w', 'WORK_ORDER', 'B1/work_order-2.pdf', '2026-03-01');
  const invoice = row('i', 'INVOICE', 'B1/invoice-3.pdf', '2026-03-01');
  const now = at('2026-12-15');

  it('keeps every document of an active traveler with no erased supplier', () => {
    for (const document of [voucher, workOrder, invoice]) {
      expect(
        documentPurgeReason(document, active, invoice.generatedAt, 6, now),
      ).toBeNull();
    }
  });

  it('deletes the trip papers once the traveler is anonymized, but keeps the invoice', () => {
    const facts = { travelerAnonymizedAt: at('2026-12-01'), supplierErasedAt: [] };
    expect(documentPurgeReason(voucher, facts, invoice.generatedAt, 6, now)).toBe(
      'traveler_anonymized',
    );
    expect(documentPurgeReason(workOrder, facts, invoice.generatedAt, 6, now)).toBe(
      'traveler_anonymized',
    );
    expect(documentPurgeReason(invoice, facts, invoice.generatedAt, 6, now)).toBeNull();
  });

  it('deletes the trip papers rendered before a supplier of the booking was erased', () => {
    const facts = { travelerAnonymizedAt: null, supplierErasedAt: [at('2026-06-01')] };
    expect(documentPurgeReason(voucher, facts, null, null, now)).toBe('supplier_erased');
    expect(documentPurgeReason(workOrder, facts, null, null, now)).toBe(
      'supplier_erased',
    );
  });

  it('keeps a paper regenerated after the erasure: it prints the placeholder, not the supplier', () => {
    const facts = { travelerAnonymizedAt: null, supplierErasedAt: [at('2026-06-01')] };
    const regenerated = row('v2', 'VOUCHER', 'B1/voucher-1.pdf', '2026-07-01');
    expect(documentPurgeReason(regenerated, facts, null, null, now)).toBeNull();
  });

  it('deletes an invoice at the fiscal age counted from the booking’s last invoice', () => {
    const later = at('2027-02-01');
    expect(documentPurgeReason(invoice, active, later, 3, at('2030-12-31'))).toBeNull();
    expect(documentPurgeReason(invoice, active, later, 3, at('2031-01-01'))).toBe(
      'fiscal_age',
    );
  });

  it('treats a receipt as a fiscal record and an emergency sheet as a trip paper', () => {
    const facts = { travelerAnonymizedAt: at('2026-12-01'), supplierErasedAt: [] };
    const receipt = row('r', 'RECEIPT', 'B1/receipt-1.pdf', '2026-03-01');
    const sheet = row(
      'e',
      'EMERGENCY_CONTACT',
      'B1/emergency_contact-1.pdf',
      '2026-03-01',
    );
    expect(
      documentPurgeReason(receipt, facts, receipt.generatedAt, null, now),
    ).toBeNull();
    expect(documentPurgeReason(sheet, facts, null, null, now)).toBe(
      'traveler_anonymized',
    );
  });
});

describe('a booking’s purge plan (D6a)', () => {
  it('deletes a file only when every row naming it is due', () => {
    // Regenerated after the supplier's erasure: the new voucher row owns the
    // same file name, so the old row goes and the newer file stays.
    const rows = [
      row('old-voucher', 'VOUCHER', 'B1/voucher-1.pdf', '2026-03-01'),
      row('old-order', 'WORK_ORDER', 'B1/work_order-2.pdf', '2026-03-01'),
      row('old-order-3', 'WORK_ORDER', 'B1/work_order-3.pdf', '2026-03-01'),
      row('new-voucher', 'VOUCHER', 'B1/voucher-1.pdf', '2026-07-01'),
      row('new-order', 'WORK_ORDER', 'B1/work_order-2.pdf', '2026-07-01'),
    ];
    const plan = planBookingDocumentPurge(
      rows,
      { travelerAnonymizedAt: null, supplierErasedAt: [at('2026-06-01')] },
      null,
      at('2026-12-15'),
    );
    expect(plan.rows.map((due) => due.id)).toEqual([
      'old-voucher',
      'old-order',
      'old-order-3',
    ]);
    expect(plan.files).toEqual(['B1/work_order-3.pdf']);
  });

  it('deletes every row and file of the trip papers once the traveler is anonymized', () => {
    const rows = [
      row('v1', 'VOUCHER', 'B1/voucher-1.pdf', '2026-03-01'),
      row('v2', 'VOUCHER', 'B1/voucher-1.pdf', '2026-04-01'),
      row('i1', 'INVOICE', 'B1/invoice-2.pdf', '2026-03-01'),
    ];
    const plan = planBookingDocumentPurge(
      rows,
      { travelerAnonymizedAt: at('2026-12-01'), supplierErasedAt: [] },
      6,
      at('2026-12-15'),
    );
    expect(plan.rows.map((due) => [due.id, due.reason])).toEqual([
      ['v1', 'traveler_anonymized'],
      ['v2', 'traveler_anonymized'],
    ]);
    expect(plan.files).toEqual(['B1/voucher-1.pdf']);
  });

  it('deletes all of a booking’s invoices together once its last one has passed the age', () => {
    const rows = [
      row('i1', 'INVOICE', 'B1/invoice-3.pdf', '2026-03-01'),
      row('i2', 'INVOICE', 'B1/invoice-3.pdf', '2027-01-10'),
    ];
    expect(planBookingDocumentPurge(rows, active, 3, at('2030-12-31')).rows).toEqual([]);
    const plan = planBookingDocumentPurge(rows, active, 3, at('2031-01-01'));
    expect(plan.rows.map((due) => due.id)).toEqual(['i1', 'i2']);
    expect(plan.files).toEqual(['B1/invoice-3.pdf']);
  });

  it('plans nothing for an active booking while the fiscal age is not set', () => {
    const rows = [
      row('v', 'VOUCHER', 'B1/voucher-1.pdf', '2001-03-01'),
      row('i', 'INVOICE', 'B1/invoice-2.pdf', '2001-03-01'),
    ];
    expect(planBookingDocumentPurge(rows, active, null, at('2099-01-01'))).toEqual({
      files: [],
      rows: [],
    });
  });
});

describe('proofs of transfer (D3a)', () => {
  it('follow the invoice: deleted at the fiscal age counted from their upload year', () => {
    const proof = { createdAt: at('2026-11-30') };
    expect(proofPurgeDue(proof, 4, at('2030-12-31'))).toBe(false);
    expect(proofPurgeDue(proof, 4, at('2031-01-01'))).toBe(true);
  });

  it('stay while the age is not set', () => {
    expect(proofPurgeDue({ createdAt: at('2001-01-01') }, null, at('2099-01-01'))).toBe(
      false,
    );
  });
});
