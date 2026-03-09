import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../common/prisma.service';
import {
  NotificationType,
  RequestStatus,
  UserRole,
} from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { NotificationsService } from '../notifications/notifications.service';
import { CreatePasswordChangeRequestDto } from './dto/create-password-change-request.dto';
import { ApprovePasswordChangeRequestDto } from './dto/approve-password-change-request.dto';
import { RejectPasswordChangeRequestDto } from './dto/reject-password-change-request.dto';

@Injectable()
export class PasswordChangeRequestsService {
  constructor(
    private prisma: PrismaService,
    private notificationsService: NotificationsService,
  ) {}

  async create(dto: CreatePasswordChangeRequestDto, currentUser: any) {
    const user = await this.prisma.user.findUnique({
      where: { id: currentUser.id },
      select: {
        id: true,
        role: true,
        clientId: true,
        passwordHash: true,
        isActive: true,
      },
    });

    if (!user || !user.isActive) {
      throw new NotFoundException('User not found or inactive');
    }

    const isCurrentPasswordValid = await bcrypt.compare(
      dto.currentPassword,
      user.passwordHash,
    );
    if (!isCurrentPasswordValid) {
      throw new BadRequestException('Current password is incorrect');
    }

    const isSamePassword = await bcrypt.compare(dto.newPassword, user.passwordHash);
    if (isSamePassword) {
      throw new BadRequestException(
        'New password must be different from current password',
      );
    }

    const newPasswordHash = await bcrypt.hash(dto.newPassword, 10);

    const request = await this.prisma.passwordChangeRequest.create({
      data: {
        userId: user.id,
        newPasswordHash,
        status: RequestStatus.PENDING,
        reason: dto.reason,
        requestedBy: user.id,
      },
      include: {
        user: {
          select: { id: true, username: true, email: true, role: true },
        },
      },
    });

    await this.notificationsService.broadcastToAdmins(
      'Password Change Request',
      `User ${request.user.username} requested a password change`,
      NotificationType.ALERT,
      {
        type: 'PASSWORD_CHANGE_REQUEST',
        requestId: request.id,
        userId: request.userId,
      },
      `Password change request from ${request.user.username}`,
    );

    return request;
  }

  async findAll(query: any, currentUser: any) {
    const where: any = {};

    if (query.status) {
      where.status = query.status;
    }
    if (query.userId) {
      where.userId = query.userId;
    }

    if (currentUser.role === UserRole.CLIENT) {
      where.userId = currentUser.id;
    } else if (currentUser.role === UserRole.POS_MANAGER) {
      where.user = { posId: currentUser.posId };
    }

    return this.prisma.passwordChangeRequest.findMany({
      where,
      include: {
        user: {
          select: { id: true, username: true, email: true, role: true },
        },
        requestedByUser: {
          select: { id: true, username: true, email: true },
        },
        approvedByUser: {
          select: { id: true, username: true, email: true },
        },
      },
      orderBy: { requestedAt: 'desc' },
    });
  }

  async findOne(id: string, currentUser: any) {
    const request = await this.prisma.passwordChangeRequest.findUnique({
      where: { id },
      include: {
        user: {
          select: { id: true, username: true, email: true, role: true, posId: true },
        },
        requestedByUser: {
          select: { id: true, username: true, email: true },
        },
        approvedByUser: {
          select: { id: true, username: true, email: true },
        },
      },
    });

    if (!request) {
      throw new NotFoundException(`Password change request with ID ${id} not found`);
    }

    if (currentUser.role === UserRole.CLIENT && request.userId !== currentUser.id) {
      throw new ForbiddenException('You can only view your own requests');
    }
    if (
      currentUser.role === UserRole.POS_MANAGER &&
      request.user?.posId !== currentUser.posId
    ) {
      throw new ForbiddenException('You can only view requests for users in your POS');
    }

    return request;
  }

  async approve(id: string, dto: ApprovePasswordChangeRequestDto, currentUser: any) {
    const request = await this.prisma.passwordChangeRequest.findUnique({
      where: { id },
      include: {
        user: { select: { id: true, username: true, email: true } },
      },
    });

    if (!request) {
      throw new NotFoundException(`Password change request with ID ${id} not found`);
    }

    if (request.status === RequestStatus.APPROVED) {
      return this.findOne(id, currentUser);
    }

    if (request.status !== RequestStatus.PENDING) {
      throw new BadRequestException(
        `Cannot approve request with status ${request.status}. Only PENDING requests can be approved.`,
      );
    }

    const result = await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: request.userId },
        data: {
          passwordHash: request.newPasswordHash,
          passwordChangedAt: new Date(),
        },
      });

      return tx.passwordChangeRequest.update({
        where: { id },
        data: {
          status: RequestStatus.APPROVED,
          approvedBy: currentUser.id,
          processedAt: new Date(),
          reason: dto.note
            ? `${request.reason || ''} [Approval: ${dto.note}]`.trim()
            : request.reason,
        },
        include: {
          user: { select: { id: true, username: true, email: true } },
          requestedByUser: { select: { id: true, username: true, email: true } },
          approvedByUser: { select: { id: true, username: true, email: true } },
        },
      });
    });

    await this.notificationsService.sendAlert(
      'Password Change Approved',
      'Your password change request has been approved.',
      request.userId,
      {
        type: 'PASSWORD_CHANGE_REQUEST',
        requestId: request.id,
        status: RequestStatus.APPROVED,
      },
    );

    return result;
  }

  async reject(id: string, dto: RejectPasswordChangeRequestDto, currentUser: any) {
    const request = await this.prisma.passwordChangeRequest.findUnique({
      where: { id },
      include: {
        user: { select: { id: true, username: true, email: true } },
      },
    });

    if (!request) {
      throw new NotFoundException(`Password change request with ID ${id} not found`);
    }

    if (request.status !== RequestStatus.PENDING) {
      throw new BadRequestException(
        `Cannot reject request with status ${request.status}. Only PENDING requests can be rejected.`,
      );
    }

    const rejected = await this.prisma.passwordChangeRequest.update({
      where: { id },
      data: {
        status: RequestStatus.REJECTED,
        approvedBy: currentUser.id,
        processedAt: new Date(),
        reason: dto.note
          ? `[REJECTED: ${dto.rejectionReason}] ${dto.note}`
          : `[REJECTED: ${dto.rejectionReason}]`,
      },
      include: {
        user: { select: { id: true, username: true, email: true } },
        requestedByUser: { select: { id: true, username: true, email: true } },
        approvedByUser: { select: { id: true, username: true, email: true } },
      },
    });

    await this.notificationsService.sendAlert(
      'Password Change Rejected',
      'Your password change request was rejected.',
      request.userId,
      {
        type: 'PASSWORD_CHANGE_REQUEST',
        requestId: request.id,
        status: RequestStatus.REJECTED,
        rejectionReason: dto.rejectionReason,
      },
    );

    return {
      ...rejected,
      rejectionReason: dto.rejectionReason,
    };
  }
}
