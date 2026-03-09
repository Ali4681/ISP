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
import { PackageUpgradeRequestsService } from './package-upgrade-requests.service';
import { CreatePackageUpgradeRequestDto } from './dto/create-package-upgrade-request.dto';
import { ApprovePackageUpgradeRequestDto } from './dto/approve-package-upgrade-request.dto';
import { RejectPackageUpgradeRequestDto } from './dto/reject-package-upgrade-request.dto';

@Controller('package-upgrade-requests')
@UseGuards(JwtAuthGuard, RolesGuard)
export class PackageUpgradeRequestsController {
  constructor(
    private readonly packageUpgradeRequestsService: PackageUpgradeRequestsService,
  ) {}

  @Post()
  @Roles(
    UserRole.WSP_ADMIN,
    UserRole.SUB_ADMIN,
    UserRole.POS_MANAGER,
    UserRole.CLIENT,
  )
  create(@Body() dto: CreatePackageUpgradeRequestDto, @Request() req) {
    return this.packageUpgradeRequestsService.create(dto, req.user);
  }

  @Get()
  @Roles(
    UserRole.WSP_ADMIN,
    UserRole.SUB_ADMIN,
    UserRole.POS_MANAGER,
    UserRole.CLIENT,
  )
  findAll(@Query() query: any, @Request() req) {
    return this.packageUpgradeRequestsService.findAll(query, req.user);
  }

  @Get(':id')
  @Roles(
    UserRole.WSP_ADMIN,
    UserRole.SUB_ADMIN,
    UserRole.POS_MANAGER,
    UserRole.CLIENT,
  )
  findOne(@Param('id') id: string, @Request() req) {
    return this.packageUpgradeRequestsService.findOne(id, req.user);
  }

  @Patch(':id/approve')
  @Roles(UserRole.WSP_ADMIN, UserRole.SUB_ADMIN)
  approve(
    @Param('id') id: string,
    @Body() dto: ApprovePackageUpgradeRequestDto,
    @Request() req,
  ) {
    return this.packageUpgradeRequestsService.approve(id, dto, req.user);
  }

  @Patch(':id/reject')
  @Roles(UserRole.WSP_ADMIN, UserRole.SUB_ADMIN)
  reject(
    @Param('id') id: string,
    @Body() dto: RejectPackageUpgradeRequestDto,
    @Request() req,
  ) {
    return this.packageUpgradeRequestsService.reject(id, dto, req.user);
  }
}

