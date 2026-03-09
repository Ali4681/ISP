import { Module } from '@nestjs/common';
import { PackageUpgradeRequestsController } from './package-upgrade-requests.controller';
import { PackageUpgradeRequestsService } from './package-upgrade-requests.service';
import { PrismaService } from '../common/prisma.service';
import { NotificationsModule } from '../notifications/notifications.module';

@Module({
  imports: [NotificationsModule],
  controllers: [PackageUpgradeRequestsController],
  providers: [PackageUpgradeRequestsService, PrismaService],
  exports: [PackageUpgradeRequestsService],
})
export class PackageUpgradeRequestsModule {}

