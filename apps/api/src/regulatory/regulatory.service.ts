import { Injectable } from '@nestjs/common';
import {
  REPORTABLE_STATUSES,
  ServiceType,
  calculateRegulatory,
  reportingWindow,
} from '@ota/domain';
import type { RegulatoryRangeQuery, RegulatorySummaryDto } from '@ota/schemas';

import { PrismaService } from '../prisma/prisma.service';

/** Escape a CSV cell; the reports only carry codes, enums, and numbers. */
function csvCell(value: string | number): string {
  const text = String(value);
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/**
 * Read-only statutory reporting (spec §4.9.2). Raw rows are fetched and reduced
 * by the pure domain helper, so the MINTUR/ecotourism maths stays testable.
 * Which trips count, and in which period, is docs/regulatory-scope-plan.md.
 */
@Injectable()
export class RegulatoryService {
  constructor(private readonly prisma: PrismaService) {}

  async summary(query: RegulatoryRangeQuery): Promise<RegulatorySummaryDto> {
    const window = reportingWindow(query.from, query.to);
    // Narrows the rows only; calculateRegulatory decides what counts. A stay
    // overlaps the window when it starts by its last day and ends after its
    // first (the departure day is not a night). One day of slack on each side
    // keeps a stay whose instants carry a Havana time.
    const slack = 86_400_000;
    const startDate = {
      ...(window.firstDay ? { gte: window.firstDay } : {}),
      ...(window.lastDay ? { lte: window.lastDay } : {}),
    };
    const nightInWindow = {
      serviceType: ServiceType.Accommodation,
      ...(window.lastDay
        ? { serviceDateStart: { lt: new Date(window.lastDay.getTime() + 2 * slack) } }
        : {}),
      ...(window.firstDay
        ? { serviceDateEnd: { gt: new Date(window.firstDay.getTime() - slack) } }
        : {}),
    };
    const where = {
      status: { in: [...REPORTABLE_STATUSES] },
      ...(window.firstDay || window.lastDay
        ? { OR: [{ startDate }, { serviceItems: { some: nightInWindow } }] }
        : {}),
    };

    const reservations = await this.prisma.reservation.findMany({
      where,
      select: {
        status: true,
        startDate: true,
        tourismCategory: true,
        partySize: true,
        user: { select: { nationality: true } },
        travelers: { select: { nationality: true }, orderBy: { position: 'asc' } },
        serviceItems: {
          select: {
            serviceType: true,
            province: true,
            serviceDateStart: true,
            serviceDateEnd: true,
          },
        },
      },
    });

    const summary = calculateRegulatory(
      reservations.map((reservation) => ({
        status: reservation.status,
        startDate: reservation.startDate,
        tourismCategory: reservation.tourismCategory,
        nationality: reservation.user.nationality,
        partySize: reservation.partySize,
        travelerNationalities: reservation.travelers.map(
          (traveler) => traveler.nationality,
        ),
        serviceItems: reservation.serviceItems,
      })),
      window,
    );

    return {
      range: {
        from: query.from ? query.from.toISOString() : null,
        to: query.to ? query.to.toISOString() : null,
      },
      ...summary,
    };
  }

  /**
   * ONAT-oriented ledger export: paid receipts in the window, one PAYMENT row
   * each with its rail fee, and refunds sent in the window as REFUND rows with
   * a negative amount (M4), in date order. This is a data export, not a
   * tax-formatted filing.
   */
  async fiscalExport(query: RegulatoryRangeQuery): Promise<string> {
    const createdAtFilter =
      query.from || query.to
        ? {
            ...(query.from ? { gte: query.from } : {}),
            ...(query.to ? { lte: query.to } : {}),
          }
        : undefined;

    const receipts = await this.prisma.paymentReceipt.findMany({
      where: {
        status: 'PAID',
        ...(createdAtFilter ? { createdAt: createdAtFilter } : {}),
      },
      orderBy: { createdAt: 'asc' },
      select: {
        createdAt: true,
        rail: true,
        currency: true,
        amount: true,
        feeAmount: true,
        reservation: { select: { bookingCode: true } },
      },
    });
    const refunds = await this.prisma.refund.findMany({
      where: {
        status: 'SENT',
        ...(createdAtFilter ? { sentAt: createdAtFilter } : {}),
      },
      orderBy: { sentAt: 'asc' },
      select: {
        sentAt: true,
        currency: true,
        amount: true,
        receipt: { select: { rail: true } },
        reservation: { select: { bookingCode: true } },
      },
    });

    const entries = [
      ...receipts.map((receipt) => ({
        at: receipt.createdAt,
        cells: [
          receipt.reservation.bookingCode,
          receipt.createdAt.toISOString(),
          receipt.rail,
          receipt.currency,
          Number(receipt.amount).toFixed(2),
          Number(receipt.feeAmount).toFixed(2),
          'PAYMENT',
        ],
      })),
      ...refunds.map((refund) => ({
        at: refund.sentAt!,
        cells: [
          refund.reservation.bookingCode,
          refund.sentAt!.toISOString(),
          refund.receipt.rail,
          refund.currency,
          (-Number(refund.amount)).toFixed(2),
          '0.00',
          'REFUND',
        ],
      })),
    ].sort((a, b) => a.at.getTime() - b.at.getTime());

    const header = 'booking_code,paid_at,rail,currency,amount,fee,kind';
    const rows = entries.map((entry) => entry.cells.map(csvCell).join(','));

    return [header, ...rows].join('\n');
  }
}
