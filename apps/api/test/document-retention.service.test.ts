import type { ObjectStorage } from '@ota/storage';
import { describe, expect, it, vi } from 'vitest';

import type { DocumentStorage } from '../src/documents/document-storage';
import type { PrismaService } from '../src/prisma/prisma.service';
import { DocumentRetentionService } from '../src/retention/document-retention.service';
import { fakeOperatingSettings } from './fixtures/operating-settings';

// PII Tier 2 (`docs/pii-tier2-plan.md` D1a–D6a) over a fake Prisma; the live
// proof is `document-retention.integration.test.ts`.

const NOW = new Date('2026-12-15T05:00:00Z');

interface FakeBooking {
  id: string;
  user: { anonymizedAt: Date | null };
  serviceItems: Array<{ supplier: { user: { anonymizedAt: Date | null } } | null }>;
  documents: Array<{ id: string; type: string; storageKey: string; generatedAt: Date }>;
  payments: Array<{ proofs: Array<{ id: string; storageKey: string; createdAt: Date }> }>;
}

function harness(bookings: FakeBooking[], options: { failingFiles?: string[] } = {}) {
  const deletedDocumentIds: string[] = [];
  const deletedProofIds: string[] = [];
  const audits: Array<{ entityId: string; metadata: unknown }> = [];
  const queries: unknown[] = [];
  const prisma = {
    reservation: {
      findMany: async (args: { where: unknown }) => {
        queries.push(args.where);
        return bookings;
      },
    },
    document: {
      deleteMany: (args: { where: { id: { in: string[] } } }) => {
        deletedDocumentIds.push(...args.where.id.in);
        return Promise.resolve({ count: args.where.id.in.length });
      },
    },
    paymentProof: {
      deleteMany: (args: { where: { id: { in: string[] } } }) => {
        deletedProofIds.push(...args.where.id.in);
        return Promise.resolve({ count: args.where.id.in.length });
      },
    },
    auditLog: {
      create: (args: { data: { entityId: string; metadata: unknown } }) => {
        audits.push({ entityId: args.data.entityId, metadata: args.data.metadata });
        return Promise.resolve(args.data);
      },
    },
    $transaction: async (writes: Array<Promise<unknown>>) => Promise.all(writes),
  } as unknown as PrismaService;
  const documents: DocumentStorage = {
    save: vi.fn(),
    read: vi.fn(),
    delete: vi.fn(async (key: string) => {
      if (options.failingFiles?.includes(key)) throw new Error('storage unavailable');
    }),
  };
  const objects: ObjectStorage = {
    put: vi.fn(),
    get: vi.fn(),
    delete: vi.fn(async () => undefined),
  };
  return {
    prisma,
    documents,
    objects,
    deletedDocumentIds,
    deletedProofIds,
    audits,
    queries,
  };
}

const anonymizedBooking: FakeBooking = {
  id: 'res-anon',
  user: { anonymizedAt: new Date('2026-12-15T04:59:00Z') },
  serviceItems: [{ supplier: { user: { anonymizedAt: null } } }],
  documents: [
    {
      id: 'v1',
      type: 'VOUCHER',
      storageKey: 'ANON0001/voucher-1.pdf',
      generatedAt: new Date('2026-03-01'),
    },
    {
      id: 'w1',
      type: 'WORK_ORDER',
      storageKey: 'ANON0001/work_order-2.pdf',
      generatedAt: new Date('2026-03-01'),
    },
    {
      id: 'i1',
      type: 'INVOICE',
      storageKey: 'ANON0001/invoice-3.pdf',
      generatedAt: new Date('2026-03-01'),
    },
  ],
  payments: [
    {
      proofs: [
        {
          id: 'p1',
          storageKey: 'payment-proofs/res-anon/a.pdf',
          createdAt: new Date('2026-02-20'),
        },
      ],
    },
  ],
};

describe('DocumentRetentionService (PII Tier 2)', () => {
  it('deletes an anonymized traveler’s trip papers, files first, and keeps the invoice and proof', async () => {
    const h = harness([anonymizedBooking]);
    const service = new DocumentRetentionService(
      h.prisma,
      h.documents,
      h.objects,
      fakeOperatingSettings(),
    );

    await expect(service.sweep(NOW)).resolves.toEqual({
      documentsDeleted: 2,
      proofsDeleted: 0,
    });

    expect(h.documents.delete).toHaveBeenCalledWith('ANON0001/voucher-1.pdf');
    expect(h.documents.delete).toHaveBeenCalledWith('ANON0001/work_order-2.pdf');
    expect(h.documents.delete).not.toHaveBeenCalledWith('ANON0001/invoice-3.pdf');
    expect(h.objects.delete).not.toHaveBeenCalled();
    expect(h.deletedDocumentIds).toEqual(['v1', 'w1']);
    expect(h.audits).toEqual([
      {
        entityId: 'res-anon',
        metadata: {
          reasons: ['traveler_anonymized'],
          counts: { VOUCHER: 1, WORK_ORDER: 1 },
        },
      },
    ]);
  });

  it('looks for fiscal records only once the fiscal age is set', async () => {
    const unset = harness([]);
    await new DocumentRetentionService(
      unset.prisma,
      unset.documents,
      unset.objects,
      fakeOperatingSettings(),
    ).sweep(NOW);
    expect(JSON.stringify(unset.queries[0])).not.toContain('generatedAt');

    const set = harness([]);
    await new DocumentRetentionService(
      set.prisma,
      set.documents,
      set.objects,
      fakeOperatingSettings({ fiscalDocumentRetentionYears: 5 }),
    ).sweep(NOW);
    // Issued before 2021-01-01, a record kept five years has passed by 2026-12-15.
    expect(JSON.stringify(set.queries[0])).toContain(
      '"generatedAt":{"lt":"2021-01-01T00:00:00.000Z"}',
    );
  });

  it('deletes invoices and proofs once the fiscal age has passed, with one audit row', async () => {
    const h = harness([anonymizedBooking]);
    const service = new DocumentRetentionService(
      h.prisma,
      h.documents,
      h.objects,
      fakeOperatingSettings({ fiscalDocumentRetentionYears: 3 }),
    );

    // Issued in 2026 and kept three years: gone from 2030-01-01.
    await expect(service.sweep(new Date('2030-01-01T05:00:00Z'))).resolves.toEqual({
      documentsDeleted: 3,
      proofsDeleted: 1,
    });

    expect(h.objects.delete).toHaveBeenCalledWith('payment-proofs/res-anon/a.pdf');
    expect(h.deletedProofIds).toEqual(['p1']);
    expect(h.audits).toEqual([
      {
        entityId: 'res-anon',
        metadata: {
          reasons: ['traveler_anonymized', 'fiscal_age'],
          counts: { VOUCHER: 1, WORK_ORDER: 1, INVOICE: 1, PAYMENT_PROOF: 1 },
        },
      },
    ]);
  });

  it('keeps the row of a file it could not delete, for the next day’s scan (D6a)', async () => {
    const h = harness([anonymizedBooking], { failingFiles: ['ANON0001/voucher-1.pdf'] });
    const service = new DocumentRetentionService(
      h.prisma,
      h.documents,
      h.objects,
      fakeOperatingSettings(),
    );

    await expect(service.sweep(NOW)).resolves.toEqual({
      documentsDeleted: 1,
      proofsDeleted: 0,
    });

    expect(h.deletedDocumentIds).toEqual(['w1']);
    expect(h.audits[0]?.metadata).toEqual({
      reasons: ['traveler_anonymized'],
      counts: { WORK_ORDER: 1 },
    });
  });

  it('writes nothing for a booking with nothing due', async () => {
    const h = harness([
      {
        ...anonymizedBooking,
        id: 'res-active',
        user: { anonymizedAt: null },
      },
    ]);
    const service = new DocumentRetentionService(
      h.prisma,
      h.documents,
      h.objects,
      fakeOperatingSettings(),
    );

    await expect(service.sweep(NOW)).resolves.toEqual({
      documentsDeleted: 0,
      proofsDeleted: 0,
    });
    expect(h.documents.delete).not.toHaveBeenCalled();
    expect(h.audits).toEqual([]);
  });
});
