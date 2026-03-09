import {
  Injectable,
  BadRequestException,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../common/prisma.service';
import { TelegramService } from './telegram.service';
import { FirebaseService } from './firebase.service';
import { SendNotificationDto } from './dto/send-notification.dto';
import {
  NotificationType,
  NotificationChannel,
  NotificationStatus,
} from '@prisma/client';

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private prisma: PrismaService,
    private telegramService: TelegramService,
    private firebaseService: FirebaseService,
    private configService: ConfigService,
  ) {}

  async sendNotification(dto: SendNotificationDto) {
    const channel = dto.channel || NotificationChannel.BOTH;
    let telegramSuccess = false;
    let firebaseSuccess = false;
    const errorParts: string[] = [];

    // Helper to strip HTML tags for Firebase/DB
    const stripHtml = (html: string) => html.replace(/<[^>]*>?/gm, '');
    const plainMessage = stripHtml(dto.message);

    if (channel === NotificationChannel.TELEGRAM || channel === NotificationChannel.BOTH) {
      if (!dto.telegramChatId) {
        this.logger.warn('Skipping Telegram notification: missing telegramChatId');
        errorParts.push('Skipped Telegram: missing telegramChatId');
      } else {
        // Send FULL HTML to Telegram
        telegramSuccess = await this.telegramService.sendNotification(
          dto.telegramChatId,
          dto.title,
          dto.message,
        );
      }
    }

    let firebaseErrorMessage: string | null = null;
    if (channel === NotificationChannel.FIREBASE || channel === NotificationChannel.BOTH) {
      if (!dto.firebaseToken) {
        this.logger.warn('Skipping Firebase notification: missing firebaseToken');
        errorParts.push('Skipped Firebase: missing firebaseToken');
      } else {
        try {
          // Send PLAIN TEXT to Firebase
          firebaseSuccess = await this.firebaseService.sendNotification(
            dto.firebaseToken,
            dto.title,
            plainMessage,
            dto.metadata,
          );
          this.logger.log(`Firebase notification sent. Success: ${firebaseSuccess}, Token: ${dto.firebaseToken.substring(0, 20)}...`);
          if (!firebaseSuccess) {
            firebaseErrorMessage = 'Firebase service returned false (check initialization or token)';
          }
        } catch (error: any) {
          this.logger.error(`Error sending Firebase notification: ${error.message}`);
          firebaseSuccess = false;
          firebaseErrorMessage = `Firebase Error: ${error.message}`;
        }
      }
    }

    const status =
      (telegramSuccess || firebaseSuccess) && channel === NotificationChannel.BOTH
        ? telegramSuccess && firebaseSuccess
          ? NotificationStatus.SENT
          : NotificationStatus.SENT
        : telegramSuccess || firebaseSuccess
          ? NotificationStatus.SENT
          : NotificationStatus.FAILED;

    const notification = await this.prisma.notification.create({
      data: {
        type: dto.type,
        channel,
        title: dto.title,
        message: plainMessage, // Store PLAIN TEXT in DB for cleaner frontend history
        status,
        recipientId: dto.recipientId || null,
        telegramChatId: dto.telegramChatId || null,
        firebaseToken: dto.firebaseToken || null,
        metadata: dto.metadata || null,
        sentAt: status === NotificationStatus.SENT ? new Date() : null,
        errorMessage:
          status === NotificationStatus.FAILED
            ? [firebaseErrorMessage, ...errorParts]
                .filter(Boolean)
                .join('; ') || 'Failed to send notification'
            : null,
      },
    });

    return notification;
  }

  async sendPaymentWarning(clientId: string, invoiceId: string, amount: number, dueDate: Date) {
    const client = await this.prisma.client.findUnique({
      where: { id: clientId },
      include: {
        user: {
          select: {
            id: true,
            telegramChatId: true,
            firebaseToken: true,
          },
        },
      },
    });

    if (!client) {
      throw new BadRequestException('Client not found');
    }

    const daysUntilDue = Math.ceil(
      (dueDate.getTime() - new Date().getTime()) / (1000 * 60 * 60 * 24),
    );

    const title = 'Payment Warning';
    const message = `Invoice payment due in ${daysUntilDue} days. Amount: ${amount.toFixed(2)}. Due date: ${dueDate.toLocaleDateString()}`;

    const user = client.user;
    if (!user) {
      this.logger.warn(`Client ${clientId} has no associated user account`);
      return null;
    }

    const notification = await this.sendNotification({
      type: NotificationType.PAYMENT_WARNING,
      title,
      message,
      recipientId: user.id,
      telegramChatId: user.telegramChatId || undefined,
      firebaseToken: user.firebaseToken || undefined,
      metadata: {
        clientId,
        invoiceId,
        amount,
        dueDate: dueDate.toISOString(),
        daysUntilDue,
      },
    });

    return notification;
  }

  async sendBandwidthWarning(posId: string, usagePercentage: number) {
    const pos = await this.prisma.pOS.findUnique({
      where: { id: posId },
      include: {
        managers: {
          select: {
            id: true,
            isActive: true,
            telegramChatId: true,
            firebaseToken: true,
          },
        },
      },
    });

    if (!pos) {
      throw new BadRequestException('POS not found');
    }

    const title = 'Bandwidth Warning';
    const message = `POS "${pos.name}" bandwidth usage is at ${usagePercentage.toFixed(2)}%`;

    const notifications: any[] = [];

    for (const manager of pos.managers) {
      if (!manager.isActive) continue;

      const notification = await this.sendNotification({
        type: NotificationType.BANDWIDTH_WARNING,
        title,
        message,
        recipientId: manager.id,
        telegramChatId: manager.telegramChatId || undefined,
        firebaseToken: manager.firebaseToken || undefined,
        metadata: {
          posId,
          posName: pos.name,
          usagePercentage,
          allocatedBandwidth: pos.allocatedBandwidthMbps.toString(),
          currentUsage: pos.currentUsageMbps.toString(),
        },
      });
      notifications.push(notification);
    }

    return notifications;
  }

  async sendAlert(title: string, message: string, recipientId?: string, metadata?: any) {
    return this.sendNotification({
      type: NotificationType.ALERT,
      title,
      message,
      recipientId,
      metadata,
    });
  }

  async getUserNotifications(userId: string, limit = 50) {
    return this.prisma.notification.findMany({
      where: { recipientId: userId },
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
  }

  async checkAndSendPaymentWarnings(daysBeforeDue = 7) {
    const now = new Date();
    const warningDate = new Date();
    warningDate.setDate(warningDate.getDate() + daysBeforeDue);

    const invoices = await this.prisma.invoice.findMany({
      where: {
        dueDate: {
          gte: now,
          lte: warningDate,
        },
      },
      include: {
        client: {
          include: {
            user: {
              select: {
                id: true,
                telegramChatId: true,
                firebaseToken: true,
              },
            },
          },
        },
        payments: true,
      },
    });

    const notifications: any[] = [];

    for (const invoice of invoices) {
      const totalPaid = invoice.payments.reduce((sum: number, payment: any) => {
        return sum + Number(payment.amountPaid) + Number(payment.extraAmount);
      }, 0);

      const invoiceAmount = Number(invoice.amount);

      if (totalPaid < invoiceAmount) {
        try {
          const notification = await this.sendPaymentWarning(
            invoice.clientId,
            invoice.id,
            invoiceAmount,
            invoice.dueDate,
          );
          if (notification) {
            notifications.push(notification);
          }
        } catch (error) {
          this.logger.error(`Failed to send payment warning for invoice ${invoice.id}: ${error.message}`);
        }
      }
    }

    return notifications;
  }

  async checkAndSendBandwidthWarnings(thresholdPercentage = 80) {
    const posList = await this.prisma.pOS.findMany({
      where: { isActive: true },
      include: {
        managers: {
          select: {
            id: true,
            isActive: true,
            telegramChatId: true,
            firebaseToken: true,
          },
        },
      },
    });

    const notifications: any[] = [];

    for (const pos of posList) {
      const usagePercentage =
        (pos.currentUsageMbps.toNumber() / pos.allocatedBandwidthMbps.toNumber()) * 100;

      if (usagePercentage >= thresholdPercentage) {
        try {
          const posNotifications = await this.sendBandwidthWarning(pos.id, usagePercentage);
          notifications.push(...posNotifications);
        } catch (error) {
          this.logger.error(`Failed to send bandwidth warning for POS ${pos.id}: ${error.message}`);
        }
      }
    }

    return notifications;
  }
  async broadcastToAdmins(title: string, message: string, type: NotificationType = NotificationType.ALERT, metadata?: any, shortMessage?: string) {
    // 1. Send to Global Admin Telegram Group/Channel
    const adminChatId = this.configService.get<string>('TELEGRAM_ADMIN_CHAT_ID');
    if (adminChatId) {
      await this.telegramService.sendNotification(adminChatId, title, message);
    } else {
        this.logger.warn('TELEGRAM_ADMIN_CHAT_ID not configured, skipping Telegram broadcast');
    }

    // 2. Send to Individual Admins via Firebase
    const admins = await this.prisma.user.findMany({
      where: {
        role: { in: ['WSP_ADMIN', 'SUB_ADMIN'] },
        isActive: true,
        firebaseToken: { not: null },
      },
      select: {
        id: true,
        firebaseToken: true,
      },
    });

    // Helper to strip HTML tags for Firebase/DB fallback
    const stripHtml = (html: string) => html.replace(/<[^>]*>?/gm, '');
    const firebaseBody = shortMessage || stripHtml(message);

    const promises = admins.map(admin => 
      this.sendNotification({
        type,
        title,
        message: firebaseBody, // Use Short Message for Firebase
        channel: NotificationChannel.FIREBASE, // Only send Firebase invidually
        recipientId: admin.id,
        firebaseToken: admin.firebaseToken!,
        metadata,
      })
    );

    return Promise.all(promises);
  }
}
