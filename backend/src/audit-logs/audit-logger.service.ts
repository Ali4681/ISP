import { Injectable, Inject, forwardRef } from '@nestjs/common';
import { PrismaService } from '../common/prisma.service';
import { AuditAction, EntityType, UserRole, NotificationType } from '@prisma/client';
import { SettingsService } from '../settings/settings.service';
import { NotificationsService } from '../notifications/notifications.service';

export interface AuditContext {
  userId: string | null; // null for system actions
  userRole: UserRole;
  ipAddress?: string | null;
  userAgent?: string | null;
}

export interface AuditLogParams {
  context: AuditContext;
  action: AuditAction;
  entityType: EntityType;
  entityId?: string | null;
  oldValues?: any | null;
  newValues?: any | null;
  description?: string | null;
}

@Injectable()
export class AuditLoggerService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(forwardRef(() => SettingsService))
    private readonly settingsService?: SettingsService,
    private readonly notificationsService?: NotificationsService,
  ) {}

  async log(params: AuditLogParams): Promise<void> {
    const {
      context,
      action,
      entityType,
      entityId,
      oldValues,
      newValues,
      description,
    } = params;
    const { userId, userRole, ipAddress, userAgent } = context;

    // Fail-safe: never throw from logger, so it doesn't break main flow
    // Skip logging if userId is null (system actions)
    if (!userId) {
      return;
    }

    // Prevent infinite loops: Do not notify on notification audits
    if (entityType === EntityType.NOTIFICATION) {
       // Just log to database, do not trigger notification
    }

    // Check if audit logging is enabled
    try {
      if (this.settingsService) {
        const isEnabled = await this.settingsService.isAuditLoggingEnabled();
        if (!isEnabled) {
          return;
        }
      }
    } catch (err) {
      // If settings service is not available or error occurs, continue with logging
    }

    try {
      await this.prisma.auditLog.create({
        data: {
          userId,
          userRole,
          action,
          entityType,
          entityId: entityId ?? null,
          oldValues: oldValues ?? null,
          newValues: newValues ?? null,
          ipAddress: ipAddress ?? null,
          userAgent: userAgent ?? null,
          description: description ?? null,
        },
      });

      // Send Notification (Fire and Forget)
      if (
        this.notificationsService && 
        entityType !== EntityType.NOTIFICATION && // ABSOLUTELY CRITICAL: Prevent Loop
        entityType !== EntityType.AUDIT_LOG     // Prevent Loop
      ) {
         this.sendAuditNotification(params).catch(err => console.error('Failed to send audit notification', err));
      }

    } catch (err) {
      // Optional: console.error, but don't rethrow
      // console.error('Failed to write audit log', err);
    }
  }

  private async sendAuditNotification(params: AuditLogParams) {
    if (!this.notificationsService) return;

    const { context, action, entityType, newValues, oldValues } = params;
    
    // 1. Get Emojis
    const emoji = this.getNotificationEmoji(action, entityType);

    // 2. Extract Entity Name/Identifier
    const entityName = this.getEntityName(entityType, newValues) || params.entityId || 'Unknown';

    // 3. Build Title and Message
    let title = `${emoji} ${this.formatTitle(action, entityType)}`;
    let message = '';
    const actor = context.userRole; // We use Role as the actor name is not always available in context

    switch (entityType) {
      case EntityType.USER:
        message = this.formatUserMessage(action, actor, newValues, entityName);
        break;
      case EntityType.CLIENT:
        message = this.formatClientMessage(action, actor, newValues, entityName);
        break;
      case EntityType.PAYMENT:
        message = this.formatPaymentMessage(action, actor, newValues);
        break;
      case EntityType.INVOICE:
        message = this.formatInvoiceMessage(action, actor, newValues, entityName);
        break;
      default:
        // Generic Fallback
        message = `<b>${actor}</b> performed <b>${action}</b> on ${entityType}: <b>${entityName}</b>`;
        break;
    }

    // 4. Add "Changed" details for UPDATEs if available (Only for Long Message)
    if (action === AuditAction.UPDATE && oldValues && newValues) {
       message += this.formatChanges(oldValues, newValues);
    }

    // 5. Construct Short Message (Minimal for Web/Firebase)
    // Format: "Actor Action Entity" (e.g. "Admin updated User")
    // Avoid UUIDs if we don't have a real name
    const shortEntityName = (entityName === params.entityId) ? '' : entityName; // If name is just ID, hide it in short message
    const shortMessage = `${actor} ${action.toLowerCase()}d ${entityType.toLowerCase()}${shortEntityName ? ': ' + shortEntityName : ''}`;

    await this.notificationsService.broadcastToAdmins(
      title, 
      message, 
      NotificationType.ALERT, 
      {
        auditAction: action,
        entityType: entityType,
        entityId: params.entityId
      },
      shortMessage // Pass the minimal version
    );
  }

  private getNotificationEmoji(action: AuditAction, entityType: EntityType): string {
    if (entityType === EntityType.PAYMENT) return '💰';
    if (entityType === EntityType.INVOICE) return '🧾';
    
    switch (action) {
      case AuditAction.CREATE: return '✨';
      case AuditAction.UPDATE: return '✏️';
      case AuditAction.DELETE: return '🗑️';
      case AuditAction.LOGIN: return '🔐';
      case AuditAction.LOGOUT: return '🔒';
      case AuditAction.SUSPEND: return '⛔';
      case AuditAction.REACTIVATE: return '✅';
      case AuditAction.UPGRADE: return '🚀';
      case AuditAction.PAYMENT: return '💵';
      default: return '📢';
    }
  }

  private formatTitle(action: AuditAction, entityType: EntityType): string {
    const readableEntity = entityType.replace(/_/g, ' ');
    const readableAction = action.charAt(0) + action.slice(1).toLowerCase();
    return `${readableAction} ${readableEntity}`;
  }

  private getEntityName(entityType: EntityType, values: any): string | null {
    if (!values) return null;
    if (entityType === EntityType.USER) return values.username;
    if (entityType === EntityType.CLIENT) return values.fullName;
    if (entityType === EntityType.POS) return values.name;
    if (entityType === EntityType.SERVICE_PLAN) return values.planName;
    if (entityType === EntityType.INVOICE) return values.invoiceNumber;
    return null;
  }

  private formatUserMessage(action: AuditAction, actor: string, values: any, name: string): string {
    if (action === AuditAction.LOGIN) return `User <b>${name}</b> logged in.`;
    if (action === AuditAction.LOGOUT) return `User <b>${name}</b> logged out.`;
    if (action === AuditAction.CREATE) return `<b>${actor}</b> created new user: <b>${name}</b> (${values?.role})`;
    return `<b>${actor}</b> ${action.toLowerCase()}d user <b>${name}</b>`;
  }

  private formatClientMessage(action: AuditAction, actor: string, values: any, name: string): string {
    if (action === AuditAction.CREATE) return `<b>${actor}</b> registered new client: <b>${name}</b>`;
    if (action === AuditAction.SUSPEND) return `🚨 <b>${actor}</b> SUSPENDED client: <b>${name}</b>`;
    if (action === AuditAction.REACTIVATE) return `✅ <b>${actor}</b> REACTIVATED client: <b>${name}</b>`;
    return `<b>${actor}</b> ${action.toLowerCase()}d client <b>${name}</b>`;
  }

  private formatPaymentMessage(action: AuditAction, actor: string, values: any): string {
    const amount = values?.amountPaid || values?.amount || '???';
    return `<b>${actor}</b> recorded payment of <b>${amount}</b>`;
  }

  private formatInvoiceMessage(action: AuditAction, actor: string, values: any, name: string): string {
    return `<b>${actor}</b> ${action.toLowerCase()}d invoice <b>#${name}</b>`;
  }

  private formatChanges(oldVal: any, newVal: any): string {
    let changes = '\n\n<i>Changes:</i>';
    let hasChanges = false;
    for (const key of Object.keys(newVal)) {
      if (key === 'passwordHash' || key === 'updatedAt' || key === 'passwordChangedAt') continue; // Skip technical fields
      if (JSON.stringify(oldVal?.[key]) !== JSON.stringify(newVal?.[key])) {
         changes += `\n• <b>${key}</b>: ${oldVal?.[key]} ➔ ${newVal?.[key]}`;
         hasChanges = true;
      }
    }
    return hasChanges ? changes : '';
  }
}

