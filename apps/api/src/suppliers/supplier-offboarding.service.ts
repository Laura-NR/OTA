import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import {
  VerificationStatus,
  offboardRefusals,
  supplierEraseAt,
  type OffboardRefusal,
  type OffboardingFacts,
} from '@ota/domain';
import type { OffboardSupplierRequest, SupplierOffboardingDto } from '@ota/schemas';

import type { AuthUser } from '../common/auth/auth-user';
import { PrismaService } from '../prisma/prisma.service';
import { workerCodeIdentifier } from '../worker/worker-codes.service';
import { payoutCents } from './payouts';

const REFUSAL_MESSAGE: Record<OffboardRefusal, string> = {
  ALREADY_OFFBOARDED: 'This supplier is already off-boarded',
  ERASED: 'This supplier has been erased',
  OPEN_OFFER: 'An offer to this supplier is still open',
  JOB_NOT_ENDED: 'A job this supplier took has not ended',
  UNPAID_JOB: 'A finished job of this supplier is not paid yet',
  ACTIVE_CATALOG_ITEM: 'An active catalog item names this supplier',
};

/**
 * Off-boarding a supplier (`docs/schema-pii-tier3.md` T3a, T4a): the worker
 * account is deactivated at once, which the guard already refuses, and the
 * daily retention scan erases the supplier 30 days later
 * (`SupplierRetentionService`). Until then the desk can cancel it.
 */
@Injectable()
export class SupplierOffboardingService {
  constructor(private readonly prisma: PrismaService) {}

  /** What stands in the way of off-boarding now, and when erasure would run. */
  async check(id: string, now: Date = new Date()): Promise<SupplierOffboardingDto> {
    const facts = await this.facts(id);
    return {
      refusals: offboardRefusals(facts, now),
      eraseAt: supplierEraseAt(facts.offboardedAt ?? now).toISOString(),
    };
  }

  /**
   * Deactivate the worker account, end its sessions and sign-in code, take the
   * supplier out of dispatch (`SUSPENDED`) and audit the reason. Refused while
   * anything is open, owed or linked (T4a).
   */
  async offboard(
    id: string,
    input: OffboardSupplierRequest,
    actor: AuthUser,
    now: Date = new Date(),
  ): Promise<void> {
    const facts = await this.facts(id);
    const refusals = offboardRefusals(facts, now);
    if (refusals.length > 0) {
      throw new ConflictException({
        error: 'SupplierNotOffboardable',
        message: refusals.map((refusal) => REFUSAL_MESSAGE[refusal]).join('; '),
        refusals,
      });
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: facts.userId }, data: { deactivatedAt: now } });
      await tx.session.deleteMany({ where: { userId: facts.userId } });
      await tx.verification.deleteMany({
        where: { identifier: workerCodeIdentifier(facts.userId) },
      });
      await tx.supplierProfile.update({
        where: { id },
        data: { verificationStatus: VerificationStatus.Suspended },
      });
      await tx.auditLog.create({
        data: {
          actorUserId: actor.id,
          action: 'supplier.offboarded',
          entityType: 'SupplierProfile',
          entityId: id,
          metadata: {
            from: facts.verificationStatus,
            reason: input.reason,
            eraseAt: supplierEraseAt(now).toISOString(),
          },
        },
      });
    });
  }

  /**
   * Restore the worker account before erasure runs. The status stays
   * `SUSPENDED`: the desk reviews the supplier before reinstating them.
   */
  async cancel(id: string, actor: AuthUser): Promise<void> {
    const facts = await this.facts(id);
    if (facts.erasedAt) {
      throw new ConflictException(REFUSAL_MESSAGE.ERASED);
    }
    if (!facts.offboardedAt) {
      throw new ConflictException('This supplier is not off-boarded');
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: facts.userId },
        data: { deactivatedAt: null },
      });
      await tx.auditLog.create({
        data: {
          actorUserId: actor.id,
          action: 'supplier.offboarding_cancelled',
          entityType: 'SupplierProfile',
          entityId: id,
          metadata: {},
        },
      });
    });
  }

  /**
   * Refuses a desk write to an erased supplier, which would put personal data
   * back on the profile; with `offboarded`, also to one waiting for erasure
   * (a verification change would put them back in dispatch). A missing
   * supplier is left to the write's own 404.
   */
  async assertWritable(
    id: string,
    options: { offboarded?: boolean } = {},
  ): Promise<void> {
    const row = await this.prisma.supplierProfile.findUnique({
      where: { id },
      select: { user: { select: { deactivatedAt: true, anonymizedAt: true } } },
    });
    const user = (
      row as { user?: { deactivatedAt?: Date | null; anonymizedAt?: Date | null } } | null
    )?.user;
    if (user?.anonymizedAt) {
      throw new ConflictException(REFUSAL_MESSAGE.ERASED);
    }
    if (options.offboarded && user?.deactivatedAt) {
      throw new ConflictException(
        'This supplier is off-boarded: cancel the off-boarding before changing their status',
      );
    }
  }

  private async facts(
    id: string,
  ): Promise<OffboardingFacts & { userId: string; verificationStatus: string }> {
    const supplier = await this.prisma.supplierProfile.findUnique({
      where: { id },
      select: {
        userId: true,
        verificationStatus: true,
        user: { select: { deactivatedAt: true, anonymizedAt: true } },
      },
    });
    if (!supplier) {
      throw new NotFoundException(`Supplier ${id} not found`);
    }
    const [items, activeCatalogItems] = await Promise.all([
      this.prisma.serviceItem.findMany({
        where: { supplierId: id },
        select: {
          status: true,
          serviceDateEnd: true,
          payoutRate: true,
          payoutStatus: true,
          reservation: { select: { status: true } },
        },
      }),
      this.prisma.inventoryItem.count({ where: { supplierId: id, active: true } }),
    ]);
    return {
      userId: supplier.userId,
      verificationStatus: supplier.verificationStatus,
      offboardedAt: supplier.user.deactivatedAt,
      erasedAt: supplier.user.anonymizedAt,
      activeCatalogItems,
      jobs: items.map((item) => ({
        status: item.status,
        reservationStatus: item.reservation.status,
        endsAt: item.serviceDateEnd,
        payoutCents: payoutCents(item.payoutRate),
        payoutStatus: item.payoutStatus,
      })),
    };
  }
}
