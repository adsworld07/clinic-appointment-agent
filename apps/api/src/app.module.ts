import { Global, Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { LoggerModule } from 'nestjs-pino';
import { ENV, validateEnv, type Env } from './config/env.js';
import { PrismaModule } from './common/prisma/prisma.module.js';
import { AuditModule } from './common/audit/audit.service.js';
import { EmailModule } from './common/email/email.service.js';
import { JwtAuthGuard } from './common/auth/jwt-auth.guard.js';
import { PrismaExceptionFilter } from './common/http/prisma-exception.filter.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { TenantsModule } from './modules/tenants/tenants.module.js';
import { DoctorsModule } from './modules/doctors/doctors.module.js';
import { TeamModule } from './modules/team/team.controller.js';
import { PatientsModule } from './modules/patients/patients.controller.js';
import { AppointmentsModule } from './modules/appointments/appointments.controller.js';
import { QueueModule } from './common/queue/queue.service.js';
import { WhatsAppModule } from './modules/whatsapp/whatsapp.controller.js';
import { ConversationsModule } from './modules/conversations/conversations.controller.js';
import { AssistantModule } from './modules/assistant/assistant.module.js';
import { NotificationsModule } from './modules/notifications/notifications.module.js';
import { PrivacyModule } from './modules/privacy/privacy.controller.js';
import { BillingModule } from './modules/billing/billing.controller.js';
import { PlansModule } from './modules/billing/plans.service.js';
import { UsageModule } from './modules/usage/usage.controller.js';
import { DashboardModule } from './modules/dashboard/dashboard.controller.js';
import { AdminModule } from './modules/admin/admin.controller.js';
import { HealthModule } from './modules/health/health.controller.js';

@Global()
@Module({
  providers: [{ provide: ENV, useFactory: () => validateEnv(process.env) }],
  exports: [ENV],
})
class EnvModule {}

@Module({
  imports: [
    EnvModule,
    LoggerModule.forRootAsync({
      inject: [ENV],
      useFactory: (env: Env) => ({
        pinoHttp: {
          level: env.NODE_ENV === 'test' ? 'silent' : env.NODE_ENV === 'production' ? 'info' : 'debug',
          transport: env.NODE_ENV === 'development' ? { target: 'pino-pretty', options: { singleLine: true } } : undefined,
          // Never write credentials to logs.
          redact: ['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]'],
          // Log only what helps debugging. Request bodies (which may hold personal data) are never logged.
          serializers: {
            req: (req: { id: unknown; method: string; url: string }) => ({ id: req.id, method: req.method, url: req.url.split('?')[0] }),
            res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }),
          },
        },
      }),
    }),
    ThrottlerModule.forRootAsync({
      inject: [ENV],
      useFactory: (env: Env) => [{ ttl: 60_000, limit: env.THROTTLE_LIMIT }],
    }),
    JwtModule.registerAsync({
      global: true,
      inject: [ENV],
      useFactory: (env: Env) => ({
        secret: env.JWT_ACCESS_SECRET,
        signOptions: { expiresIn: env.ACCESS_TOKEN_TTL_SEC, issuer: 'clinic-api' },
        verifyOptions: { issuer: 'clinic-api' },
      }),
    }),
    PrismaModule,
    AuditModule,
    EmailModule,
    AuthModule,
    TenantsModule,
    DoctorsModule,
    TeamModule,
    PatientsModule,
    AppointmentsModule,
    QueueModule,
    WhatsAppModule,
    ConversationsModule,
    AssistantModule,
    NotificationsModule,
    UsageModule,
    PlansModule,
    BillingModule,
    PrivacyModule,
    DashboardModule,
    AdminModule,
    HealthModule,
  ],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_FILTER, useClass: PrismaExceptionFilter },
  ],
})
export class AppModule {}
