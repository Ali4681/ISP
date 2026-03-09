import { IsDateString, IsOptional, IsString, IsUUID } from 'class-validator';

export class CreatePackageUpgradeRequestDto {
  @IsUUID()
  subscriptionId: string;

  @IsUUID()
  requestedPlanId: string;

  @IsOptional()
  @IsDateString()
  effectiveDate?: string;

  @IsOptional()
  @IsString()
  reason?: string;
}

