import { IsOptional, IsString } from 'class-validator';

export class ApprovePasswordChangeRequestDto {
  @IsOptional()
  @IsString()
  note?: string;
}

