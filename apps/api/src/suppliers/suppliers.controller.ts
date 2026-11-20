import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Res,
} from '@nestjs/common';
import { UserRole } from '@ota/domain';
import {
  approveCredentialSchema,
  availabilityQuerySchema,
  checkIdentityCardSchema,
  confirmResourcesSchema,
  expiringSuppliersQuerySchema,
  listSuppliersQuerySchema,
  offboardSupplierSchema,
  recordSupplierPayoutSchema,
  rejectCredentialSchema,
  rejectVehicleSchema,
  setAvailabilitySchema,
  setPayoutMethodSchema,
  setVerificationSchema,
  uploadCredentialSchema,
  vehicleDetailsInputSchema,
  type ApproveCredentialRequest,
  type AvailabilityDayDto,
  type AvailabilityQuery,
  type CheckIdentityCardRequest,
  type ConfirmResourcesRequest,
  type ExpiringSuppliersQuery,
  type ListSuppliersQuery,
  type OffboardSupplierRequest,
  type RecordSupplierPayoutRequest,
  type RejectCredentialRequest,
  type RejectVehicleRequest,
  type SetAvailabilityRequest,
  type SetPayoutMethodRequest,
  type SetVerificationRequest,
  type SupplierCredentialsDto,
  type SupplierDetailDto,
  type SupplierDto,
  type SupplierOffboardingDto,
  type SupplierPayoutLedgerDto,
  type SupplierRowDto,
  type UploadCredentialRequest,
  type VehicleDetailsRequest,
} from '@ota/schemas';
import type { Response } from 'express';

import type { AuthUser } from '../common/auth/auth-user';
import { CurrentUser } from '../common/auth/current-user.decorator';
import { Capability } from '../common/auth/capability.decorator';
import { Roles } from '../common/auth/roles.decorator';
import { ZodValidationPipe } from '../common/validation/zod-validation.pipe';
import { sendPdf } from '../proposals/proposal-pdf';
import { SupplierCredentialsService } from './supplier-credentials.service';
import { SupplierOffboardingService } from './supplier-offboarding.service';
import { SupplierPayoutsService } from './supplier-payouts.service';
import { SupplierVehicleService } from './supplier-vehicle.service';
import { SuppliersService } from './suppliers.service';

const READ_ROLES = [
  UserRole.OperationsAdmin,
  UserRole.AdministrativeSupport,
  UserRole.SuperAdmin,
] as const;

@Capability('suppliers')
@Controller('suppliers')
export class SuppliersController {
  constructor(
    private readonly suppliers: SuppliersService,
    private readonly payouts: SupplierPayoutsService,
    private readonly credentials: SupplierCredentialsService,
    private readonly vehicles: SupplierVehicleService,
    private readonly offboarding: SupplierOffboardingService,
  ) {}

  @Get()
  @Roles(...READ_ROLES)
  list(
    @Query(new ZodValidationPipe(listSuppliersQuerySchema))
    query: ListSuppliersQuery,
  ): Promise<SupplierRowDto[]> {
    return this.suppliers.list(query);
  }

  @Get('expiring')
  @Roles(...READ_ROLES)
  expiring(
    @Query(new ZodValidationPipe(expiringSuppliersQuerySchema))
    query: ExpiringSuppliersQuery,
  ): Promise<SupplierDto[]> {
    return this.suppliers.listExpiring(query);
  }

  @Get(':id')
  @Roles(...READ_ROLES)
  getById(@Param('id', ParseUUIDPipe) id: string): Promise<SupplierDetailDto> {
    return this.suppliers.getById(id);
  }

  /** W-Credentials: each required document with its current, pending and rejected version. */
  @Get(':id/credentials')
  @Roles(...READ_ROLES)
  credentialList(
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<SupplierCredentialsDto> {
    return this.credentials.forSupplier(id);
  }

  /** One version's file, inline; every read is audited. */
  @Get(':id/credentials/:credentialId/file')
  @Roles(...READ_ROLES)
  async credentialFile(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('credentialId', ParseUUIDPipe) credentialId: string,
    @CurrentUser() actor: AuthUser,
    @Res() response: Response,
  ): Promise<void> {
    const { data, contentType } = await this.credentials.readFile(
      id,
      credentialId,
      actor,
    );
    response.setHeader('content-type', contentType);
    response.setHeader('content-disposition', 'inline');
    response.send(Buffer.from(data));
  }

  @Get(':id/availability')
  @Roles(...READ_ROLES)
  listAvailability(
    @Param('id', ParseUUIDPipe) id: string,
    @Query(new ZodValidationPipe(availabilityQuerySchema)) query: AvailabilityQuery,
  ): Promise<AvailabilityDayDto[]> {
    return this.suppliers.listAvailability(id, query);
  }

  @Put(':id/availability')
  @HttpCode(HttpStatus.OK)
  @Roles(UserRole.OperationsAdmin, UserRole.SuperAdmin)
  async setAvailability(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(setAvailabilitySchema)) body: SetAvailabilityRequest,
    @CurrentUser() actor: AuthUser,
  ): Promise<AvailabilityDayDto> {
    await this.offboarding.assertWritable(id);
    return this.suppliers.setAvailability(id, body, actor);
  }

  /** M6 D4: the desk confirms a casa's power or a driver's fuel; support reads only. */
  @Put(':id/resources')
  @HttpCode(HttpStatus.OK)
  @Roles(UserRole.OperationsAdmin, UserRole.SuperAdmin)
  async confirmResources(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(confirmResourcesSchema)) body: ConfirmResourcesRequest,
    @CurrentUser() actor: AuthUser,
  ): Promise<SupplierDetailDto> {
    await this.offboarding.assertWritable(id);
    return this.suppliers.confirmResources(id, body, actor);
  }

  /** M6 D7(b): a driver's vehicle, written by the desk like the resources. */
  @Put(':id/vehicle')
  @HttpCode(HttpStatus.OK)
  @Roles(UserRole.OperationsAdmin, UserRole.SuperAdmin)
  async setVehicle(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(vehicleDetailsInputSchema)) body: VehicleDetailsRequest,
    @CurrentUser() actor: AuthUser,
  ): Promise<SupplierDetailDto> {
    await this.offboarding.assertWritable(id);
    return this.suppliers.setVehicle(id, body, actor);
  }

  /** The vehicle change the worker asked for becomes the vehicle (`docs/schema-w-vehicle.md` X1a). */
  @Post(':id/vehicle/approve')
  @HttpCode(HttpStatus.OK)
  @Roles(UserRole.OperationsAdmin, UserRole.SuperAdmin)
  async approveVehicle(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() actor: AuthUser,
  ): Promise<SupplierDetailDto> {
    await this.offboarding.assertWritable(id);
    return this.vehicles.approve(id, actor);
  }

  /** The change is refused; the worker reads the reason in the app. */
  @Post(':id/vehicle/reject')
  @HttpCode(HttpStatus.OK)
  @Roles(UserRole.OperationsAdmin, UserRole.SuperAdmin)
  async rejectVehicle(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(rejectVehicleSchema)) body: RejectVehicleRequest,
    @CurrentUser() actor: AuthUser,
  ): Promise<SupplierDetailDto> {
    await this.offboarding.assertWritable(id);
    return this.vehicles.reject(id, body, actor);
  }

  /** W-Earnings E2, E3: how the worker is paid; the app only shows it. */
  @Put(':id/payout-method')
  @HttpCode(HttpStatus.OK)
  @Roles(UserRole.OperationsAdmin, UserRole.SuperAdmin)
  async setPayoutMethod(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(setPayoutMethodSchema)) body: SetPayoutMethodRequest,
    @CurrentUser() actor: AuthUser,
  ): Promise<SupplierDetailDto> {
    await this.offboarding.assertWritable(id);
    return this.suppliers.setPayoutMethod(id, body.method, actor);
  }

  /** W-Earnings: the finished jobs not yet paid and the payments made. */
  @Get(':id/payouts')
  @Roles(...READ_ROLES)
  payoutLedger(@Param('id', ParseUUIDPipe) id: string): Promise<SupplierPayoutLedgerDto> {
    return this.payouts.ledger(id);
  }

  /** W-Earnings E1, E7: record a payment made to the worker. */
  @Post(':id/payouts')
  @HttpCode(HttpStatus.CREATED)
  @Roles(UserRole.OperationsAdmin, UserRole.SuperAdmin)
  async recordPayout(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(recordSupplierPayoutSchema))
    body: RecordSupplierPayoutRequest,
    @CurrentUser() actor: AuthUser,
  ): Promise<SupplierPayoutLedgerDto> {
    await this.offboarding.assertWritable(id);
    return this.payouts.record(id, body, actor);
  }

  /** W-Earnings E5: a payment's receipt, printed for the worker to sign. */
  @Get(':id/payouts/:payoutId/receipt')
  @Roles(...READ_ROLES)
  async payoutReceipt(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('payoutId', ParseUUIDPipe) payoutId: string,
    @Res() response: Response,
  ): Promise<void> {
    const { body, filename } = await this.payouts.receipt(payoutId, id);
    sendPdf(response, body, filename);
  }

  @Post(':id/verification')
  @HttpCode(HttpStatus.OK)
  @Roles(UserRole.OperationsAdmin, UserRole.SuperAdmin)
  async setVerification(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(setVerificationSchema)) body: SetVerificationRequest,
    @CurrentUser() actor: AuthUser,
  ): Promise<SupplierDto> {
    await this.offboarding.assertWritable(id, { offboarded: true });
    return this.suppliers.setVerification(id, body, actor);
  }

  /** PII Tier 3 T4a: what stands in the way of off-boarding, and when erasure would run. */
  @Get(':id/offboarding')
  @Roles(...READ_ROLES)
  offboardingCheck(
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<SupplierOffboardingDto> {
    return this.offboarding.check(id);
  }

  /** T3a: deactivate the worker now; the retention scan erases them 30 days later. */
  @Post(':id/offboard')
  @HttpCode(HttpStatus.OK)
  @Roles(UserRole.OperationsAdmin, UserRole.SuperAdmin)
  async offboard(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(offboardSupplierSchema)) body: OffboardSupplierRequest,
    @CurrentUser() actor: AuthUser,
  ): Promise<SupplierDetailDto> {
    await this.offboarding.offboard(id, body, actor);
    return this.suppliers.getById(id);
  }

  /** T3a: cancel an off-boarding before erasure runs. */
  @Delete(':id/offboard')
  @HttpCode(HttpStatus.OK)
  @Roles(UserRole.OperationsAdmin, UserRole.SuperAdmin)
  async cancelOffboarding(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() actor: AuthUser,
  ): Promise<SupplierDetailDto> {
    await this.offboarding.cancel(id, actor);
    return this.suppliers.getById(id);
  }

  /** A document received by visit, phone or WhatsApp; it waits for review like the worker's. */
  @Post(':id/credential')
  @HttpCode(HttpStatus.OK)
  @Roles(...READ_ROLES)
  async uploadCredential(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(uploadCredentialSchema)) body: UploadCredentialRequest,
    @CurrentUser() actor: AuthUser,
  ): Promise<SupplierCredentialsDto> {
    await this.offboarding.assertWritable(id);
    const { via, ...upload } = body;
    return this.credentials.uploadForDesk(id, upload, via, actor);
  }

  @Post(':id/credentials/identity-card')
  @HttpCode(HttpStatus.OK)
  @Roles(UserRole.OperationsAdmin, UserRole.SuperAdmin)
  async checkIdentityCard(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(checkIdentityCardSchema)) body: CheckIdentityCardRequest,
    @CurrentUser() actor: AuthUser,
  ): Promise<SupplierCredentialsDto> {
    await this.offboarding.assertWritable(id);
    return this.credentials.checkIdentityCard(id, body, actor);
  }

  @Post(':id/credentials/:credentialId/approve')
  @HttpCode(HttpStatus.OK)
  @Roles(UserRole.OperationsAdmin, UserRole.SuperAdmin)
  async approveCredential(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('credentialId', ParseUUIDPipe) credentialId: string,
    @Body(new ZodValidationPipe(approveCredentialSchema)) body: ApproveCredentialRequest,
    @CurrentUser() actor: AuthUser,
  ): Promise<SupplierCredentialsDto> {
    await this.offboarding.assertWritable(id);
    return this.credentials.approve(id, credentialId, body, actor);
  }

  @Post(':id/credentials/:credentialId/reject')
  @HttpCode(HttpStatus.OK)
  @Roles(UserRole.OperationsAdmin, UserRole.SuperAdmin)
  async rejectCredential(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('credentialId', ParseUUIDPipe) credentialId: string,
    @Body(new ZodValidationPipe(rejectCredentialSchema)) body: RejectCredentialRequest,
    @CurrentUser() actor: AuthUser,
  ): Promise<SupplierCredentialsDto> {
    await this.offboarding.assertWritable(id);
    return this.credentials.reject(id, credentialId, body, actor);
  }
}
