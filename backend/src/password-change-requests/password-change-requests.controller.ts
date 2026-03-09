import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../users/guards/roles.guard';
import { Roles } from '../users/decorators/roles.decorator';
import { UserRole } from '@prisma/client';
import { PasswordChangeRequestsService } from './password-change-requests.service';
import { CreatePasswordChangeRequestDto } from './dto/create-password-change-request.dto';
import { ApprovePasswordChangeRequestDto } from './dto/approve-password-change-request.dto';
import { RejectPasswordChangeRequestDto } from './dto/reject-password-change-request.dto';

@Controller('password-change-requests')
@UseGuards(JwtAuthGuard, RolesGuard)
export class PasswordChangeRequestsController {
  constructor(
    private readonly passwordChangeRequestsService: PasswordChangeRequestsService,
  ) {}

  @Post()
  @Roles(
    UserRole.WSP_ADMIN,
    UserRole.SUB_ADMIN,
    UserRole.POS_MANAGER,
    UserRole.CLIENT,
  )
  create(@Body() dto: CreatePasswordChangeRequestDto, @Request() req) {
    return this.passwordChangeRequestsService.create(dto, req.user);
  }

  @Get()
  @Roles(
    UserRole.WSP_ADMIN,
    UserRole.SUB_ADMIN,
    UserRole.POS_MANAGER,
    UserRole.CLIENT,
  )
  findAll(@Query() query: any, @Request() req) {
    return this.passwordChangeRequestsService.findAll(query, req.user);
  }

  @Get(':id')
  @Roles(
    UserRole.WSP_ADMIN,
    UserRole.SUB_ADMIN,
    UserRole.POS_MANAGER,
    UserRole.CLIENT,
  )
  findOne(@Param('id') id: string, @Request() req) {
    return this.passwordChangeRequestsService.findOne(id, req.user);
  }

  @Patch(':id/approve')
  @Roles(UserRole.WSP_ADMIN, UserRole.SUB_ADMIN)
  approve(
    @Param('id') id: string,
    @Body() dto: ApprovePasswordChangeRequestDto,
    @Request() req,
  ) {
    return this.passwordChangeRequestsService.approve(id, dto, req.user);
  }

  @Patch(':id/reject')
  @Roles(UserRole.WSP_ADMIN, UserRole.SUB_ADMIN)
  reject(
    @Param('id') id: string,
    @Body() dto: RejectPasswordChangeRequestDto,
    @Request() req,
  ) {
    return this.passwordChangeRequestsService.reject(id, dto, req.user);
  }
}

