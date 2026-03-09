import { IsOptional, IsString } from 'class-validator';

export class ApprovePackageUpgradeRequestDto {
  @IsOptional()
  @IsString()
  note?: string;
}

