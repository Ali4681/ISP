import { IsOptional, IsString } from 'class-validator';

export class RejectPasswordChangeRequestDto {
  @IsString()
  rejectionReason: string;

  @IsOptional()
  @IsString()
  note?: string;
}

