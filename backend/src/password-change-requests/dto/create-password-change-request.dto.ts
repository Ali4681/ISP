import { IsOptional, IsString, MinLength } from 'class-validator';

export class CreatePasswordChangeRequestDto {
  @IsString()
  currentPassword: string;

  @IsString()
  @MinLength(6)
  newPassword: string;

  @IsOptional()
  @IsString()
  reason?: string;
}

