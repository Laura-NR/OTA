import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { Mailer } from '@ota/email';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AppModule } from '../src/app.module';
import { AuthService } from '../src/auth/auth.service';
import { MAILER } from '../src/email/email.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { withNoSettingsVersion } from './fixtures/operating-settings';
import { signRetentionToken } from '../src/retention/retention-token';

process.env.AUTH_SECRET ??= 'retention-test-secret-0123456789';

const SUPER_ADMIN = {
  id: '11111111-1111-4111-8111-111111111111',
  email: 'admin@example.test',
  role: 'SUPER_ADMIN',
};
const TRAVELER_ID = '33333333-3333-4333-8333-333333333333';

const DAY_MS = 24 * 60 * 60 * 1000;
const now = Date.now();

interface FakeUser {
  id: string;
  email: string;
  fullName: string | null;
  role: string;
  phone: string | null;
  image: string | null;
  nationality: string | null;
  retentionNoticeSentAt: Date | null;
  retentionConsentGrantedAt: Date | null;
  anonymizedAt: Date | null;
}

interface RetentionState {
  users: FakeUser[];
  completions: { userId: string; _max: { completedAt: Date | null } }[];
  audits: {
    action: string;
    entityId: string | null;
    metadata?: Record<string, unknown>;
  }[];
  deleted: { sessions: string[]; accounts: string[]; passkeys: string[] };
  eventRequests: {
    id: string;
    status: string;
    reservationId: string | null;
    closedAt: Date | null;
  }[];
  applications: {
    id: string;
    status: 'PENDING' | 'APPROVED' | 'REJECTED';
    reviewedAt: Date | null;
    createdAt: Date;
  }[];
  importBatches: { id: string; updatedAt: Date }[];
}

/** An in-memory table whose rows the scan lists and deletes by id. */
function sweptTable<T extends { id: string }>(
  rows: () => T[],
  keep: (rows: T[]) => void,
) {
  return {
    findMany: async () => rows(),
    deleteMany: async (args: { where: { id: { in: string[] } } }) => {
      const before = rows().length;
      keep(rows().filter((row) => !args.where.id.in.includes(row.id)));
      return { count: before - rows().length };
    },
  };
}

function makeUser(overrides: Partial<FakeUser> = {}): FakeUser {
  return {
    id: TRAVELER_ID,
    email: 'traveler@example.test',
    fullName: 'Example Traveler',
    role: 'TRAVELER',
    phone: '+53 5555 0000',
    image: null,
    nationality: 'ES',
    retentionNoticeSentAt: null,
    retentionConsentGrantedAt: null,
    anonymizedAt: null,
    ...overrides,
  };
}

function createFakePrisma(state: RetentionState) {
  const noopWrite = async () => ({ count: 0 });
  const prisma: Record<string, unknown> = {
    reservation: {
      groupBy: async () => state.completions,
      // This suite's traveler has no bookings in the fake; Tier 1 scrubbing is
      // proven against a real database in retention.integration.test.ts.
      findMany: async () => [],
      updateMany: noopWrite,
    },
    message: { updateMany: noopWrite },
    review: { updateMany: noopWrite },
    incident: { updateMany: noopWrite },
    reservationTraveler: { updateMany: noopWrite },
    consentRecord: { updateMany: noopWrite },
    travelerAffidavit: { findMany: async () => [], deleteMany: noopWrite },
    serviceItem: { updateMany: noopWrite },
    dispatchOffer: { updateMany: noopWrite },
    verification: { deleteMany: noopWrite },
    customRequest: { findMany: async () => [], update: noopWrite },
    proposalVersion: { update: noopWrite },
    disruptionCaseBooking: { updateMany: noopWrite },
    eventRequest: {
      findMany: async () => state.eventRequests,
      deleteMany: async (args: { where: { id: { in: string[] } } }) => {
        const before = state.eventRequests.length;
        state.eventRequests = state.eventRequests.filter(
          (row) => !args.where.id.in.includes(row.id),
        );
        return { count: before - state.eventRequests.length };
      },
      updateMany: noopWrite,
    },
    supplierApplication: sweptTable(
      () => state.applications,
      (rows) => {
        state.applications = rows;
      },
    ),
    importBatch: sweptTable(
      () => state.importBatches,
      (rows) => {
        state.importBatches = rows;
      },
    ),
    user: {
      findUnique: async (args: { where: { id: string } }) =>
        state.users.find((user) => user.id === args.where.id) ?? null,
      findMany: async (args: { where?: Record<string, unknown> }) => {
        const where = args.where ?? {};
        return state.users.filter((user) => {
          if (where.role && user.role !== where.role) {
            return false;
          }
          if (where.anonymizedAt === null && user.anonymizedAt !== null) {
            return false;
          }
          const notice = where.retentionNoticeSentAt as { not?: unknown } | undefined;
          if (notice && notice.not === null && user.retentionNoticeSentAt === null) {
            return false;
          }
          return true;
        });
      },
      update: async (args: { where: { id: string }; data: Partial<FakeUser> }) => {
        const user = state.users.find((row) => row.id === args.where.id);
        if (!user) throw new Error('user not found');
        Object.assign(user, args.data);
        return user;
      },
    },
    session: {
      deleteMany: async (args: { where: { userId: string } }) => {
        state.deleted.sessions.push(args.where.userId);
        return { count: 1 };
      },
    },
    account: {
      deleteMany: async (args: { where: { userId: string } }) => {
        state.deleted.accounts.push(args.where.userId);
        return { count: 1 };
      },
    },
    passkey: {
      deleteMany: async (args: { where: { userId: string } }) => {
        state.deleted.passkeys.push(args.where.userId);
        return { count: 1 };
      },
    },
    auditLog: {
      create: async (args: {
        data: {
          action: string;
          entityId: string | null;
          metadata?: Record<string, unknown>;
        };
      }) => {
        state.audits.push({
          action: args.data.action,
          entityId: args.data.entityId,
          metadata: args.data.metadata,
        });
        return args.data;
      },
      findFirst: async (args: {
        where: {
          action: string;
          entityId: string;
          metadata?: { path: string[]; equals: unknown };
        };
      }) =>
        state.audits.find(
          (audit) =>
            audit.action === args.where.action &&
            audit.entityId === args.where.entityId &&
            (!args.where.metadata ||
              audit.metadata?.[args.where.metadata.path[0]!] ===
                args.where.metadata.equals),
        ) ?? null,
      findMany: async () => [],
      update: async () => ({}),
    },
    $transaction: async (callback: (tx: unknown) => Promise<unknown>) => callback(prisma),
  };
  return prisma;
}

const fakeAuthService = {
  getSession: async (headers: Record<string, string | string[] | undefined>) => {
    if (headers['x-test-user'] !== SUPER_ADMIN.email) return null;
    return {
      user: {
        id: SUPER_ADMIN.id,
        email: SUPER_ADMIN.email,
        role: SUPER_ADMIN.role,
      },
      session: { id: 'session-1', userId: SUPER_ADMIN.id, expiresAt: new Date() },
    };
  },
};

describe('retention API', () => {
  let app: INestApplication;
  let state: RetentionState;
  let mailer: { send: ReturnType<typeof vi.fn> };

  beforeEach(async () => {
    state = {
      users: [makeUser()],
      completions: [
        {
          userId: TRAVELER_ID,
          _max: { completedAt: new Date(now - 200 * DAY_MS) },
        },
      ],
      audits: [],
      deleted: { sessions: [], accounts: [], passkeys: [] },
      eventRequests: [],
      applications: [],
      importBatches: [],
    };
    mailer = { send: vi.fn(async () => undefined) };

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue(withNoSettingsVersion(createFakePrisma(state)))
      .overrideProvider(AuthService)
      .useValue(fakeAuthService)
      .overrideProvider(MAILER)
      .useValue(mailer as unknown as Mailer)
      .compile();

    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  it('sends the keep-alive notice six months after completion and audits it', async () => {
    const response = await request(app.getHttpServer())
      .post('/retention/scan')
      .set('x-test-user', SUPER_ADMIN.email);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      noticed: 1,
      reminded: 0,
      purged: 0,
      affidavitsDeleted: 0,
      invitesDeleted: 0,
      eventRequestsDeleted: 0,
      applicationsDeleted: 0,
      importBatchesDeleted: 0,
      suppliersErased: 0,
      documentsDeleted: 0,
      proofsDeleted: 0,
    });
    expect(mailer.send).toHaveBeenCalledTimes(1);
    const email = mailer.send.mock.calls[0][0] as {
      to: string;
      subject: string;
      html: string;
    };
    expect(email.to).toBe('traveler@example.test');
    expect(email.subject).toContain('Vereda Expeditions account: keep it');
    expect(email.html).toContain('/retention/keep-alive?token=');
    expect(state.users[0].retentionNoticeSentAt).not.toBeNull();
    expect(state.audits.map((entry) => entry.action)).toContain('retention.notice_sent');
  });

  it('does not notify before six months have elapsed', async () => {
    state.completions = [
      { userId: TRAVELER_ID, _max: { completedAt: new Date(now - 30 * DAY_MS) } },
    ];

    const response = await request(app.getHttpServer())
      .post('/retention/scan')
      .set('x-test-user', SUPER_ADMIN.email);

    expect(response.body).toEqual({
      noticed: 0,
      reminded: 0,
      purged: 0,
      affidavitsDeleted: 0,
      invitesDeleted: 0,
      eventRequestsDeleted: 0,
      applicationsDeleted: 0,
      importBatchesDeleted: 0,
      suppliersErased: 0,
      documentsDeleted: 0,
      proofsDeleted: 0,
    });
    expect(mailer.send).not.toHaveBeenCalled();
  });

  it('reminds once in the last week of the grace period (E-Retention)', async () => {
    state.users = [makeUser({ retentionNoticeSentAt: new Date(now - 24 * DAY_MS) })];
    const scan = () =>
      request(app.getHttpServer())
        .post('/retention/scan')
        .set('x-test-user', SUPER_ADMIN.email);

    const first = await scan();
    expect(first.body).toEqual({
      noticed: 0,
      reminded: 1,
      purged: 0,
      affidavitsDeleted: 0,
      invitesDeleted: 0,
      eventRequestsDeleted: 0,
      applicationsDeleted: 0,
      importBatchesDeleted: 0,
      suppliersErased: 0,
      documentsDeleted: 0,
      proofsDeleted: 0,
    });
    const email = mailer.send.mock.calls[0][0] as { subject: string; html: string };
    expect(email.subject).toMatch(/^Reminder: keep your /);
    expect(email.html).toContain('/retention/keep-alive?token=');
    expect(state.audits.map((entry) => entry.action)).toContain(
      'retention.reminder_sent',
    );

    const second = await scan();
    expect(second.body.reminded).toBe(0);
    expect(mailer.send).toHaveBeenCalledTimes(1);
  });

  it('anonymizes a traveler after the grace period and revokes credentials', async () => {
    state.users = [makeUser({ retentionNoticeSentAt: new Date(now - 31 * DAY_MS) })];

    const response = await request(app.getHttpServer())
      .post('/retention/scan')
      .set('x-test-user', SUPER_ADMIN.email);

    expect(response.body).toEqual({
      noticed: 0,
      reminded: 0,
      purged: 1,
      affidavitsDeleted: 0,
      invitesDeleted: 0,
      eventRequestsDeleted: 0,
      applicationsDeleted: 0,
      importBatchesDeleted: 0,
      suppliersErased: 0,
      documentsDeleted: 0,
      proofsDeleted: 0,
    });
    const user = state.users[0];
    expect(user.email).toBe(`anonymized+${TRAVELER_ID}@anonymized.invalid`);
    expect(user.fullName).toBeNull();
    expect(user.phone).toBeNull();
    expect(user.nationality).toBeNull();
    expect(user.anonymizedAt).not.toBeNull();
    expect(state.deleted).toEqual({
      sessions: [TRAVELER_ID],
      accounts: [TRAVELER_ID],
      passkeys: [TRAVELER_ID],
    });
    expect(state.audits.map((entry) => entry.action)).toContain('retention.anonymized');
    // The completion anchor and reservations are preserved for fiscal reporting.
    expect(state.completions).toHaveLength(1);
  });

  it('keeps the account when the traveler confirms via the keep-alive link', async () => {
    state.users = [makeUser({ retentionNoticeSentAt: new Date(now - 10 * DAY_MS) })];
    const token = signRetentionToken({
      userId: TRAVELER_ID,
      expiresAt: new Date(now + 20 * DAY_MS),
      secret: process.env.AUTH_SECRET!,
    });

    const response = await request(app.getHttpServer()).get(
      `/retention/keep-alive?token=${encodeURIComponent(token)}`,
    );

    expect(response.status).toBe(200);
    expect(response.text).toContain('stay active');
    expect(state.users[0].retentionConsentGrantedAt).not.toBeNull();
    expect(state.audits.map((entry) => entry.action)).toContain(
      'retention.consent_granted',
    );

    const scan = await request(app.getHttpServer())
      .post('/retention/scan')
      .set('x-test-user', SUPER_ADMIN.email);
    expect(scan.body).toEqual({
      noticed: 0,
      reminded: 0,
      purged: 0,
      affidavitsDeleted: 0,
      invitesDeleted: 0,
      eventRequestsDeleted: 0,
      applicationsDeleted: 0,
      importBatchesDeleted: 0,
      suppliersErased: 0,
      documentsDeleted: 0,
      proofsDeleted: 0,
    });
  });

  it('deletes an event request closed without a booking 90 days ago, and keeps the rest (M10 D9)', async () => {
    state.users = [];
    state.completions = [];
    state.eventRequests = [
      {
        id: 'old',
        status: 'UNAVAILABLE',
        reservationId: null,
        closedAt: new Date(now - 91 * DAY_MS),
      },
      {
        id: 'recent',
        status: 'CANCELLED',
        reservationId: null,
        closedAt: new Date(now - 10 * DAY_MS),
      },
      {
        id: 'booked',
        status: 'CANCELLED',
        reservationId: 'r1',
        closedAt: new Date(now - 200 * DAY_MS),
      },
    ];

    const response = await request(app.getHttpServer())
      .post('/retention/scan')
      .set('x-test-user', SUPER_ADMIN.email)
      .expect(200);

    expect(response.body.eventRequestsDeleted).toBe(1);
    expect(state.eventRequests.map((row) => row.id)).toEqual(['recent', 'booked']);
  });

  it('deletes supplier applications 90 days after review, or 12 months after arrival unreviewed (PII Tier 3 T1a)', async () => {
    state.applications = [
      {
        id: 'rejected-old',
        status: 'REJECTED',
        reviewedAt: new Date(now - 91 * DAY_MS),
        createdAt: new Date(now - 100 * DAY_MS),
      },
      {
        id: 'approved-recent',
        status: 'APPROVED',
        reviewedAt: new Date(now - 10 * DAY_MS),
        createdAt: new Date(now - 400 * DAY_MS),
      },
      {
        id: 'pending-stale',
        status: 'PENDING',
        reviewedAt: null,
        createdAt: new Date(now - 370 * DAY_MS),
      },
      {
        id: 'pending-fresh',
        status: 'PENDING',
        reviewedAt: null,
        createdAt: new Date(now - 100 * DAY_MS),
      },
    ];

    const response = await request(app.getHttpServer())
      .post('/retention/scan')
      .set('x-test-user', SUPER_ADMIN.email)
      .expect(200);

    expect(response.body.applicationsDeleted).toBe(2);
    expect(state.applications.map((row) => row.id)).toEqual([
      'approved-recent',
      'pending-fresh',
    ]);
  });

  it('deletes import batches 30 days after their last change (PII Tier 3 T2a)', async () => {
    state.importBatches = [
      { id: 'old', updatedAt: new Date(now - 31 * DAY_MS) },
      { id: 'recent', updatedAt: new Date(now - 29 * DAY_MS) },
    ];

    const response = await request(app.getHttpServer())
      .post('/retention/scan')
      .set('x-test-user', SUPER_ADMIN.email)
      .expect(200);

    expect(response.body.importBatchesDeleted).toBe(1);
    expect(state.importBatches.map((row) => row.id)).toEqual(['recent']);
  });

  it('lists pending retention records for operations', async () => {
    state.users = [makeUser({ retentionNoticeSentAt: new Date(now - 10 * DAY_MS) })];

    const response = await request(app.getHttpServer())
      .get('/retention/pending')
      .set('x-test-user', SUPER_ADMIN.email);

    expect(response.status).toBe(200);
    expect(response.body).toHaveLength(1);
    expect(response.body[0]).toMatchObject({
      userId: TRAVELER_ID,
      status: 'GRACE_PERIOD',
    });
    expect(response.body[0].purgeAt).not.toBeNull();
  });
});
