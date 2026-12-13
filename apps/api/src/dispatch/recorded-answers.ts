import { OfferAnswer, type RecordedAnswer } from '@ota/domain';

import type { PrismaService } from '../prisma/prisma.service';

/** The audit actions `DispatchService.recordAnswer` writes, by answer. */
const ANSWER_ACTIONS: Record<string, OfferAnswer> = {
  'dispatch.accept': OfferAnswer.Accepted,
  'dispatch.decline': OfferAnswer.Declined,
};

/**
 * Every answer recorded on these service items, read back from their audit
 * rows: a phone answer's row carries `via: 'phone'` and the supplier, and its
 * actor is the staff member who took the call.
 */
export async function recordedAnswersByItem(
  prisma: Pick<PrismaService, 'auditLog'>,
  serviceItemIds: readonly string[],
): Promise<Map<string, RecordedAnswer[]>> {
  const byItem = new Map<string, RecordedAnswer[]>();
  if (serviceItemIds.length === 0) {
    return byItem;
  }
  const rows = await prisma.auditLog.findMany({
    where: {
      entityType: 'ServiceItem',
      entityId: { in: [...serviceItemIds] },
      action: { in: Object.keys(ANSWER_ACTIONS) },
    },
    select: {
      entityId: true,
      action: true,
      metadata: true,
      createdAt: true,
      actor: { select: { fullName: true, email: true } },
    },
  });
  for (const row of rows) {
    const answer = ANSWER_ACTIONS[row.action];
    if (!row.entityId || !answer) {
      continue;
    }
    const metadata =
      row.metadata && typeof row.metadata === 'object' && !Array.isArray(row.metadata)
        ? row.metadata
        : {};
    const list = byItem.get(row.entityId) ?? [];
    list.push({
      answer,
      via: metadata.via === 'phone' ? 'phone' : 'app',
      supplierId: typeof metadata.supplierId === 'string' ? metadata.supplierId : null,
      at: row.createdAt,
      by: row.actor ? (row.actor.fullName ?? row.actor.email) : null,
    });
    byItem.set(row.entityId, list);
  }
  return byItem;
}
