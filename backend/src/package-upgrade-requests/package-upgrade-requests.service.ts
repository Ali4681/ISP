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
import { NotificationsService } from '../notifications/notifications.service';
import { CreatePackageUpgradeRequestDto } from './dto/create-package-upgrade-request.dto';
import { ApprovePackageUpgradeRequestDto } from './dto/approve-package-upgrade-request.dto';
import { RejectPackageUpgradeRequestDto } from './dto/reject-package-upgrade-request.dto';

@Injectable()
export class PackageUpgradeRequestsService {
  constructor(
    private prisma: PrismaService,
    private notificationsService: NotificationsService,
  ) {}

  private async enforceCreateScope(subscriptionClientId: string, currentUser: any) {
    if (currentUser.role === UserRole.CLIENT) {
      if (!currentUser.clientId || currentUser.clientId !== subscriptionClientId) {
        throw new ForbiddenException(
          'You can only request upgrades for your own subscription',
        );
      }
      return;
    }

    if (currentUser.role === UserRole.POS_MANAGER) {
      const client = await this.prisma.client.findUnique({
        where: { id: subscriptionClientId },
        select: { posId: true },
      });
      if (!client || client.posId !== currentUser.posId) {
        throw new ForbiddenException(
          'You can only request upgrades for clients in your POS',
        );
      }
    }
  }

  async create(dto: CreatePackageUpgradeRequestDto, currentUser: any) {
    const subscription = await this.prisma.subscription.findUnique({
      where: { id: dto.subscriptionId },
      include: {
        client: {
          include: {
            user: { select: { id: true } },
          },
        },
        plan: true,
      },
    });

    if (!subscription) {
      throw new NotFoundException(`Subscription with ID ${dto.subscriptionId} not found`);
    }

    const requestedPlan = await this.prisma.servicePlan.findUnique({
      where: { id: dto.requestedPlanId },
      select: { id: true, isActive: true },
    });

    if (!requestedPlan) {
      throw new NotFoundException(`Requested plan with ID ${dto.requestedPlanId} not found`);
    }
    if (!requestedPlan.isActive) {
      throw new BadRequestException('Requested plan is inactive');
    }
    if (dto.requestedPlanId === subscription.planId) {
      throw new BadRequestException('Requested plan must be different from current plan');
    }

    await this.enforceCreateScope(subscription.clientId, currentUser);

    const existingPending = await this.prisma.packageUpgradeRequest.findFirst({
      where: {
        subscriptionId: dto.subscriptionId,
        status: RequestStatus.PENDING,
      },
    });
    if (existingPending) {
      throw new BadRequestException(
        'A pending package upgrade request already exists for this subscription',
      );
    }

    const request = await this.prisma.packageUpgradeRequest.create({
      data: {
        subscriptionId: subscription.id,
        clientId: subscription.clientId,
        currentPlanId: subscription.planId,
        requestedPlanId: dto.requestedPlanId,
        effectiveDate: dto.effectiveDate ? new Date(dto.effectiveDate) : null,
        reason: dto.reason,
        requestedBy: currentUser.id,
        status: RequestStatus.PENDING,
      },
      include: {
        subscription: true,
        client: true,
        currentPlan: true,
        requestedPlan: true,
        requestedByUser: {
          select: { id: true, username: true, email: true },
        },
        approvedByUser: {
          select: { id: true, username: true, email: true },
        },
      },
    });

    await this.notificationsService.broadcastToAdmins(
      'Package Upgrade Request',
      `Client ${request.clientId} requested a package upgrade`,
      NotificationType.ALERT,
      {
        type: 'PACKAGE_UPGRADE_REQUEST',
        requestId: request.id,
        clientId: request.clientId,
        subscriptionId: request.subscriptionId,
      },
      'New package upgrade request',
    );

    return request;
  }

  async findAll(query: any, currentUser: any) {
    const where: any = {};

    if (query.status) where.status = query.status;
    if (query.subscriptionId) where.subscriptionId = query.subscriptionId;
    if (query.clientId) where.clientId = query.clientId;

    if (currentUser.role === UserRole.CLIENT) {
      where.clientId = currentUser.clientId;
    } else if (currentUser.role === UserRole.POS_MANAGER) {
      where.client = { posId: currentUser.posId };
    }

    return this.prisma.packageUpgradeRequest.findMany({
      where,
      include: {
        subscription: true,
        client: true,
        currentPlan: true,
        requestedPlan: true,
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
    const request = await this.prisma.packageUpgradeRequest.findUnique({
      where: { id },
      include: {
        subscription: true,
        client: true,
        currentPlan: true,
        requestedPlan: true,
        requestedByUser: {
          select: { id: true, username: true, email: true },
        },
        approvedByUser: {
          select: { id: true, username: true, email: true },
        },
      },
    });

    if (!request) {
      throw new NotFoundException(`Package upgrade request with ID ${id} not found`);
    }

    if (currentUser.role === UserRole.CLIENT && request.clientId !== currentUser.clientId) {
      throw new ForbiddenException('You can only view your own requests');
    }
    if (currentUser.role === UserRole.POS_MANAGER) {
      const client = await this.prisma.client.findUnique({
        where: { id: request.clientId },
        select: { posId: true },
      });
      if (!client || client.posId !== currentUser.posId) {
        throw new ForbiddenException('You can only view requests for clients in your POS');
      }
    }

    return request;
  }

  async approve(id: string, dto: ApprovePackageUpgradeRequestDto, currentUser: any) {
    const request = await this.prisma.packageUpgradeRequest.findUnique({
      where: { id },
      include: {
        subscription: true,
        requestedPlan: true,
        client: { include: { user: { select: { id: true } } } },
      },
    });

    if (!request) {
      throw new NotFoundException(`Package upgrade request with ID ${id} not found`);
    }

    if (request.status === RequestStatus.APPROVED) {
      return this.findOne(id, currentUser);
    }

    if (request.status !== RequestStatus.PENDING) {
      throw new BadRequestException(
        `Cannot approve request with status ${request.status}. Only PENDING requests can be approved.`,
      );
    }

    const approved = await this.prisma.$transaction(async (tx) => {
      await tx.subscription.update({
        where: { id: request.subscriptionId },
        data: {
          planId: request.requestedPlanId,
          bandwidthAllocatedMbps: request.requestedPlan.downloadSpeedMbps,
          originalBandwidthMbps: request.requestedPlan.downloadSpeedMbps,
        },
      });

      return tx.packageUpgradeRequest.update({
        where: { id },
        data: {
          status: RequestStatus.APPROVED,
          approvedBy: currentUser.id,
          processedAt: new Date(),
          resultingSubscriptionId: request.subscriptionId,
          reason: dto.note
            ? `${request.reason || ''} [Approval: ${dto.note}]`.trim()
            : request.reason,
        },
        include: {
          subscription: true,
          client: true,
          currentPlan: true,
          requestedPlan: true,
          requestedByUser: {
            select: { id: true, username: true, email: true },
          },
          approvedByUser: {
            select: { id: true, username: true, email: true },
          },
        },
      });
    });

    const recipientId = request.client.user?.id;
    if (recipientId) {
      await this.notificationsService.sendAlert(
        'Package Upgrade Approved',
        'Your package upgrade request has been approved.',
        recipientId,
        {
          type: 'PACKAGE_UPGRADE_REQUEST',
          requestId: request.id,
          status: RequestStatus.APPROVED,
        },
      );
    }

    return approved;
  }

  async reject(id: string, dto: RejectPackageUpgradeRequestDto, currentUser: any) {
    const request = await this.prisma.packageUpgradeRequest.findUnique({
      where: { id },
      include: {
        client: { include: { user: { select: { id: true } } } },
      },
    });

    if (!request) {
      throw new NotFoundException(`Package upgrade request with ID ${id} not found`);
    }

    if (request.status !== RequestStatus.PENDING) {
      throw new BadRequestException(
        `Cannot reject request with status ${request.status}. Only PENDING requests can be rejected.`,
      );
    }

    const rejected = await this.prisma.packageUpgradeRequest.update({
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
        subscription: true,
        client: true,
        currentPlan: true,
        requestedPlan: true,
        requestedByUser: {
          select: { id: true, username: true, email: true },
        },
        approvedByUser: {
          select: { id: true, username: true, email: true },
        },
      },
    });

    const recipientId = request.client.user?.id;
    if (recipientId) {
      await this.notificationsService.sendAlert(
        'Package Upgrade Rejected',
        'Your package upgrade request was rejected.',
        recipientId,
        {
          type: 'PACKAGE_UPGRADE_REQUEST',
          requestId: request.id,
          status: RequestStatus.REJECTED,
          rejectionReason: dto.rejectionReason,
        },
      );
    }

    return {
      ...rejected,
      rejectionReason: dto.rejectionReason,
    };
  }
}
