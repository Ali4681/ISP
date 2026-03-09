import { Module } from '@nestjs/common';
import { PasswordChangeRequestsController } from './password-change-requests.controller';
import { PasswordChangeRequestsService } from './password-change-requests.service';
import { PrismaService } from '../common/prisma.service';
import { NotificationsModule } from '../notifications/notifications.module';

@Module({
  imports: [NotificationsModule],
  controllers: [PasswordChangeRequestsController],
  providers: [PasswordChangeRequestsService, PrismaService],
  exports: [PasswordChangeRequestsService],
})
export class PasswordChangeRequestsModule {}

