import { randomUUID } from 'node:crypto';

import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { PricingConfig, TenantConfig } from '@ota/config';
import type { Prisma } from '@ota/db';
import {
  isUsPerson,
  planRooms,
  sameCharge,
  signatureMatches,
  travelerKindOn,
  type BookingExtraInput,
  type BookingPrice,
  type ConsentPurpose,
  type OfacCategory,
  type RoomPlan,
  type TravelerKind,
} from '@ota/domain';
import { encryptPassportNumber } from '@ota/domain/passport-cipher';
import type { BookPackageRequest } from '@ota/schemas';

import { AffidavitsService, type SigningClient } from '../compliance/affidavits.service';
import { ConsentsService } from '../compliance/consents.service';
import type { ResolvedText } from '../compliance/legal-texts.service';
import { PrismaService } from '../prisma/prisma.service';
import { TENANT_CONFIG } from '../tenant/tenant.tokens';
import { bookingRefused } from '../travelers/departure-seats';
import { pricePackageChoice, priceLineRows } from '../travelers/package-pricing';
import { PASSPORT_KEY } from '../travelers/travelers.tokens';
import { OperatingSettingsService } from '../settings/operating-settings.service';

const PACKAGE_INCLUDE = {
  services: {
    include: { inventoryItem: true },
    orderBy: [{ dayOffset: 'asc' as const }, { position: 'asc' as const }],
  },
  tiers: true,
  departures: true,
  extras: true,
};

type BookedPackage = Prisma.PackageGetPayload<{ include: typeof PACKAGE_INCLUDE }>;

interface PlannedExtra extends BookingExtraInput {
  packageExtraId: string;
}

/** Everything a booking needs; its departure, tier and extras are held in the transaction. */
export interface PackageBookingPlan {
  pkg: BookedPackage;
  departureId: string;
  tierId: string | null;
  startDate: Date;
  endDate: Date;
  travelerIds: string[];
  kinds: TravelerKind[];
  rooms: RoomPlan;
  roomIds: string[];
  extras: PlannedExtra[];
  price: BookingPrice;
  consents: { purpose: ConsentPurpose; text: ResolvedText }[];
  affidavits: { traveler: number; category: OfacCategory; signature: string }[];
  statement: ResolvedText | null;
  passportKey: Buffer | null;
}

/** The new booking as `createSubmission` made it. */
export interface SubmittedReservation {
  id: string;
  bookingCode: string;
  startDate: Date;
  endDate: Date;
  totalCurrency: string;
}

function priceChanged(total: number, currency: string): ConflictException {
  return new ConflictException({
    error: 'PriceChanged',
    message: `The price changed since it was shown; it is now ${total.toFixed(2)} ${currency}`,
    total: total.toFixed(2),
    currency,
  });
}

function addDays(day: Date, days: number): Date {
  const result = new Date(day);
  result.setUTCDate(result.getUTCDate() + days);
  return result;
}

/**
 * The storefront Booking form's booking (Booking board, five steps). `plan`
 * prices the traveler's choices with the M2 rules and checks the certifications
 * and the consents without writing; `write` then stores the party, rooms,
 * extras, frozen price lines, certifications and consents in the transaction
 * that creates the booking, so they land together or not at all. Whether the
 * departure is open and has room is decided in that transaction too
 * (`claimDepartureSeats`), so two bookings cannot both take its last seats, and
 * the tier and extras are held there (`claimPackageChoices`), so a package save
 * cannot remove or withdraw them under the booking. With them held, the price is
 * confirmed there too (`confirmPrice`), so a save that changed one in place
 * since `plan` cannot book the party at a price that is no longer offered.
 */
@Injectable()
export class PackageBookingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly affidavits: AffidavitsService,
    private readonly consents: ConsentsService,
    @Inject(TENANT_CONFIG) private readonly tenant: TenantConfig,
    @Inject(PASSPORT_KEY) private readonly passportKey: Buffer | null,
    private readonly settings: OperatingSettingsService,
  ) {}

  async plan(input: BookPackageRequest): Promise<PackageBookingPlan> {
    const pkg = await this.prisma.package.findUnique({
      where: { id: input.packageId },
      include: PACKAGE_INCLUDE,
    });
    if (!pkg || pkg.status !== 'PUBLISHED') {
      throw new NotFoundException(`Package ${input.packageId} not found`);
    }

    const departure = pkg.departures.find(
      (candidate) => candidate.id === input.departureId,
    );
    if (!departure) {
      throw new BadRequestException(
        `Departure ${input.departureId} is not on this package`,
      );
    }

    let tier = pkg.tiers.find((candidate) => candidate.isDefault) ?? null;
    if (input.tierId !== null) {
      tier = pkg.tiers.find((candidate) => candidate.id === input.tierId) ?? null;
      if (!tier) {
        throw new BadRequestException(`Tier ${input.tierId} is not on this package`);
      }
    }

    const startDate = departure.startDate;
    const kinds = input.travelers.map((traveler) =>
      travelerKindOn(traveler.dateOfBirth, startDate),
    );
    if (kinds[0] !== 'ADULT') {
      throw new BadRequestException('The lead traveler must be 18 or over on departure');
    }
    const rooms = planRooms(kinds, input.rooming);

    const { pricing } = await this.settings.tenantInForce();
    const { extras, price } = this.priceChoices(
      pkg,
      departure,
      tier,
      input,
      kinds,
      rooms.singleRooms,
      pricing,
    );
    if (
      input.expectedTotal !== undefined &&
      Math.abs(input.expectedTotal - price.total) >= 0.005
    ) {
      throw priceChanged(price.total, pkg.currency);
    }

    const consents = input.consents.map((consent) => ({
      purpose: consent.purpose,
      text: this.consents.requireText(consent.purpose, consent.textVersion, input.locale),
    }));

    let statement: ResolvedText | null = null;
    if (input.affidavits.length > 0) {
      statement = this.affidavits.requireStatement(input.locale);
      if (statement.version !== input.statementVersion) {
        throw bookingRefused(
          'StatementChanged',
          'The certification statement changed since it was shown; read it again and sign',
        );
      }
    }
    for (const affidavit of input.affidavits) {
      const traveler = input.travelers[affidavit.traveler]!;
      if (!isUsPerson({ nationality: traveler.nationality, usPerson: null })) {
        throw new BadRequestException(
          `${traveler.fullName} does not need a travel-category certification`,
        );
      }
      if (!signatureMatches(affidavit.signature, traveler.fullName)) {
        throw new BadRequestException(
          `The signature must be ${traveler.fullName}'s full name as entered`,
        );
      }
    }

    const passportKey = input.travelers.some((traveler) => traveler.passportNumber)
      ? this.requireKey()
      : null;

    return {
      pkg,
      departureId: departure.id,
      tierId: tier?.id ?? null,
      startDate,
      endDate: addDays(startDate, Math.max(0, pkg.durationDays - 1)),
      travelerIds: input.travelers.map(() => randomUUID()),
      kinds,
      rooms,
      roomIds: rooms.rooms.map(() => randomUUID()),
      extras,
      price,
      consents,
      affidavits: input.affidavits,
      statement,
      passportKey,
    };
  }

  /** Store the planned party, price and records inside the booking's transaction. */
  async write(
    tx: Prisma.TransactionClient,
    reservation: SubmittedReservation,
    plan: PackageBookingPlan,
    input: BookPackageRequest,
    userId: string,
    client: SigningClient,
  ): Promise<void> {
    if (plan.roomIds.length > 0) {
      await tx.reservationRoom.createMany({
        data: plan.rooms.rooms.map((room, position) => ({
          id: plan.roomIds[position]!,
          reservationId: reservation.id,
          label: `Room ${position + 1}`,
          capacity: room.capacity,
          position,
        })),
      });
    }

    await tx.reservationTraveler.createMany({
      data: input.travelers.map((traveler, position) => {
        const id = plan.travelerIds[position]!;
        const room = plan.rooms.roomOf[position];
        const lead = position === 0;
        return {
          id,
          reservationId: reservation.id,
          position,
          kind: plan.kinds[position]!,
          isLead: lead,
          fullName: traveler.fullName,
          dateOfBirth: traveler.dateOfBirth,
          nationality: traveler.nationality,
          passportNumberEnc: traveler.passportNumber
            ? encryptPassportNumber(traveler.passportNumber, plan.passportKey!, id)
            : null,
          emergencyContactName: lead ? (input.emergencyContactName ?? null) : null,
          emergencyContactPhone: lead ? (input.emergencyContactPhone ?? null) : null,
          roomId: room === null || room === undefined ? null : plan.roomIds[room]!,
        };
      }),
    });

    const extraLines = plan.price.lines.filter((line) => line.kind === 'EXTRA');
    if (plan.extras.length > 0) {
      await tx.reservationExtra.createMany({
        data: plan.extras.map((extra, position) => ({
          reservationId: reservation.id,
          packageExtraId: extra.packageExtraId,
          label: extra.label,
          unit: extra.unit,
          quantity: extra.quantity,
          unitAmount: extra.unitAmount,
          amount: extraLines[position]?.amount ?? 0,
          currency: reservation.totalCurrency,
          position,
        })),
      });
    }
    await tx.reservationPriceLine.createMany({
      data: priceLineRows(
        plan.price,
        reservation.id,
        plan.travelerIds,
        reservation.totalCurrency,
      ),
    });

    if (input.phone) {
      await tx.user.update({ where: { id: userId }, data: { phone: input.phone } });
    }

    for (const affidavit of plan.affidavits) {
      const traveler = input.travelers[affidavit.traveler]!;
      await this.affidavits.createOnline(
        tx,
        userId,
        reservation,
        {
          id: plan.travelerIds[affidavit.traveler]!,
          fullName: traveler.fullName,
          nationality: traveler.nationality,
        },
        null,
        affidavit,
        plan.statement!,
        client,
      );
    }

    await tx.consentRecord.createMany({
      data: plan.consents.map((consent) => ({
        userId,
        reservationId: reservation.id,
        purpose: consent.purpose,
        granted: true,
        textVersion: consent.text.version,
        textHash: consent.text.hash,
        source: 'BOOKING' as const,
        locale: input.locale ?? null,
      })),
    });
  }

  /**
   * Price the plan again inside the booking's transaction, after
   * `claimDepartureSeats` and `claimPackageChoices` hold its departure, tier
   * and extras: a package save that changed one of their prices, or the
   * package's own, in place since `plan` read it has then either committed,
   * and this re-read sees it, or waits for the booking. The package row is
   * locked last because a save updates it after its departures, tiers and
   * extras, so the two cannot deadlock. A charge that moved, or a new
   * currency, is the same 409 as a stale `expectedTotal`: the traveler
   * accepted the price `plan` showed, and nothing is written.
   */
  async confirmPrice(
    tx: Prisma.TransactionClient,
    plan: PackageBookingPlan,
    input: BookPackageRequest,
  ): Promise<void> {
    await tx.$queryRaw`SELECT id FROM packages WHERE id = ${plan.pkg.id}::uuid FOR SHARE`;
    const pkg = await tx.package.findUnique({
      where: { id: plan.pkg.id },
      include: PACKAGE_INCLUDE,
    });
    const departure = pkg?.departures.find(
      (candidate) => candidate.id === plan.departureId,
    );
    if (!pkg || !departure) {
      throw bookingRefused('DepartureClosed', 'That departure is not open for booking');
    }
    const tier =
      plan.tierId === null
        ? null
        : (pkg.tiers.find((candidate) => candidate.id === plan.tierId) ?? null);

    const { pricing } = await this.settings.tenantInForce();
    const { price } = this.priceChoices(
      pkg,
      departure,
      tier,
      input,
      plan.kinds,
      plan.rooms.singleRooms,
      pricing,
    );
    if (pkg.currency !== plan.pkg.currency || !sameCharge(price, plan.price)) {
      throw priceChanged(price.total, pkg.currency);
    }
  }

  /** The chosen extras and the M2 price of the choices on these package rows. */
  private priceChoices(
    pkg: BookedPackage,
    departure: BookedPackage['departures'][number],
    tier: BookedPackage['tiers'][number] | null,
    input: BookPackageRequest,
    kinds: TravelerKind[],
    singleRooms: number,
    pricing: PricingConfig,
  ): { extras: PlannedExtra[]; price: BookingPrice } {
    const extras = input.extras.map((choice): PlannedExtra => {
      const extra = pkg.extras.find(
        (candidate) => candidate.id === choice.packageExtraId && candidate.active,
      );
      if (!extra) {
        throw new BadRequestException(
          `Extra ${choice.packageExtraId} is not offered on this package`,
        );
      }
      return {
        packageExtraId: extra.id,
        label: extra.name,
        unit: extra.priceUnit,
        unitAmount: Number(extra.price),
        quantity: choice.quantity,
      };
    });

    const price = pricePackageChoice(
      pkg,
      {
        tier,
        departure,
        travelDate: departure.startDate,
        travelers: input.travelers.map((traveler, index) => ({
          kind: kinds[index]!,
          dateOfBirth: traveler.dateOfBirth,
        })),
        singleRooms,
        extras,
      },
      pricing,
    );
    return { extras, price };
  }

  private requireKey(): Buffer {
    if (!this.passportKey) {
      throw new ServiceUnavailableException(
        'Passport numbers cannot be stored: PASSPORT_ENCRYPTION_KEY is not set',
      );
    }
    return this.passportKey;
  }
}
