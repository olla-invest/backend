import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { ConfigModule } from '@nestjs/config';
import { EmailModule } from '../../common/email/email.module';
import { AdminAuthController } from './admin-auth.controller';
import { AdminAuthService } from './admin-auth.service';
import { AdminUsersController } from './admin-users.controller';
import { AdminUsersService } from './admin-users.service';
import { AdminAccountsController } from './admin-accounts.controller';
import { AdminAccountsService } from './admin-accounts.service';
import { AdminAuditLogsController } from './admin-audit-logs.controller';
import { AdminDashboardController } from './admin-dashboard.controller';
import { AdminDashboardService } from './admin-dashboard.service';
import { AdminAnalyticsService } from './admin-analytics.service';
import { AdminActivityMetricsService } from './admin-activity-metrics.service';
import { AdminAuditService } from './admin-audit.service';
import { AdminJwtStrategy } from './strategies/admin-jwt.strategy';
import { AdminJwtGuard } from './guards/admin-jwt.guard';
import { AdminRolesGuard } from './guards/admin-roles.guard';

@Module( {
    imports: [ ConfigModule, PassportModule, JwtModule.register( {} ), EmailModule ],
    controllers: [
        AdminAuthController,
        AdminUsersController,
        AdminAccountsController,
        AdminAuditLogsController,
        AdminDashboardController,
    ],
    providers: [
        AdminAuthService,
        AdminUsersService,
        AdminAccountsService,
        AdminDashboardService,
        AdminAnalyticsService,
        AdminActivityMetricsService,
        AdminAuditService,
        AdminJwtStrategy,
        AdminJwtGuard,
        AdminRolesGuard,
    ],
    exports: [ AdminAuditService ],
} )
export class AdminModule {}
