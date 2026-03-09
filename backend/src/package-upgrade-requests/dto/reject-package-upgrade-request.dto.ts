import { IsOptional, IsString } from 'class-validator';

export class RejectPackageUpgradeRequestDto {
  @IsString()
  rejectionReason: string;

  @IsOptional()
  @IsString()
  note?: string;
}

