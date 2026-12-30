import { Inject, Injectable, UnauthorizedException, BadRequestException, ForbiddenException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as argon2 from 'argon2';
import { randomUUID } from 'node:crypto';
import type { Request } from 'express';
import type { RegisterInput, LoginInput } from '@clinic/shared';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { EmailService } from '../../common/email/email.service.js';
import { AuditService } from '../../common/audit/audit.service.js';
import { decryptSecret, encryptSecret, hashToken, randomToken } from '../../common/crypto.js';
import { newRecoveryCodes, newTotpSecret, normalizeRecoveryCode, otpauthUrl, verifyTotp } from './totp.js';
import { ENV, type Env } from '../../config/env.js';
import type { EmailTokenType } from '../../generated/prisma/client.js';

const MAX_FAILED_LOGINS = 5;
const LOCK_MINUTES = 15;
const VERIFY_TTL_H = 24;
const RESET_TTL_H = 1;
/** Two browser tabs refreshing at the same moment is normal, not an attack. */
const REFRESH_GRACE_MS = 15_000;

export interface SessionTokens {
  accessToken: string;
  refreshToken: string;
  refreshExpiresAt: Date;
}

@Injectable()
export class AuthService {
  /** Used to make "unknown email" take as long as "wrong password" (no account probing by timing). */
  private dummyHash: Promise<string>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly email: EmailService,
    private readonly audit: AuditService,
    @Inject(ENV) private readonly env: Env,
  ) {
    this.dummyHash = argon2.hash(randomToken());
  }

  // ───────────── Registration & email verification ─────────────

  /** Always responds the same way, whether or not the email is already registered. */
  async register(input: RegisterInput, req: Request): Promise<void> {
    const existing = await this.prisma.admin.user.findUnique({ where: { email: input.email } });
    if (existing) {
      if (!existing.emailVerifiedAt) await this.sendVerification(existing.id, existing.email);
      return;
    }
    const user = await this.prisma.admin.user.create({
      data: { email: input.email, name: input.name, passwordHash: await argon2.hash(input.password, { type: argon2.argon2id }) },
    });
    await this.audit.log({ action: 'user.registered', actorUserId: user.id, entityType: 'user', entityId: user.id, req });
    await this.sendVerification(user.id, user.email);
  }

  async resendVerification(email: string): Promise<void> {
    const user = await this.prisma.admin.user.findUnique({ where: { email } });
    if (user && !user.emailVerifiedAt) await this.sendVerification(user.id, user.email);
  }

  async verifyEmail(token: string): Promise<void> {
    const record = await this.consumeEmailToken(token, 'VERIFY_EMAIL');
    await this.prisma.admin.user.update({ where: { id: record.userId }, data: { emailVerifiedAt: new Date() } });
    await this.audit.log({ action: 'user.email_verified', actorUserId: record.userId, entityType: 'user', entityId: record.userId });
  }

  private async sendVerification(userId: string, email: string) {
    const token = await this.issueEmailToken(userId, 'VERIFY_EMAIL', VERIFY_TTL_H);
    await this.email.send({
      to: email,
      subject: 'Verify your email address',
      text: `Welcome! Please verify your email address by opening this link:\n\n${this.env.APP_URL}/verify-email?token=${token}\n\nThe link expires in ${VERIFY_TTL_H} hours. If you did not create an account, ignore this email.`,
    });
  }

  // ───────────── Password reset ─────────────

  async forgotPassword(email: string): Promise<void> {
    const user = await this.prisma.admin.user.findUnique({ where: { email } });
    if (!user) return; // same response either way
    const token = await this.issueEmailToken(user.id, 'RESET_PASSWORD', RESET_TTL_H);
    await this.email.send({
      to: user.email,
      subject: 'Reset your password',
      text: `Someone asked to reset the password for this account. To choose a new password, open:\n\n${this.env.APP_URL}/reset-password?token=${token}\n\nThe link expires in ${RESET_TTL_H} hour. If this was not you, ignore this email; your password is unchanged.`,
    });
  }

  async resetPassword(token: string, password: string, req: Request): Promise<void> {
    const record = await this.consumeEmailToken(token, 'RESET_PASSWORD');
    await this.prisma.admin.$transaction([
      this.prisma.admin.user.update({
        where: { id: record.userId },
        // Proving control of the inbox also verifies the email.
        data: { passwordHash: await argon2.hash(password, { type: argon2.argon2id }), failedLogins: 0, lockedUntil: null, emailVerifiedAt: new Date() },
      }),
      // Log out every existing session.
      this.prisma.admin.refreshToken.updateMany({ where: { userId: record.userId, revokedAt: null }, data: { revokedAt: new Date() } }),
    ]);
    await this.audit.log({ action: 'user.password_reset', actorUserId: record.userId, entityType: 'user', entityId: record.userId, req });
  }

  // ───────────── Login & sessions ─────────────

  async login(input: LoginInput, req: Request): Promise<SessionTokens & { userId: string }> {
    const user = await this.prisma.admin.user.findUnique({ where: { email: input.email } });
    if (!user) {
      await argon2.verify(await this.dummyHash, input.password).catch(() => false);
      throw new UnauthorizedException('Incorrect email or password');
    }
    if (user.lockedUntil && user.lockedUntil > new Date()) {
      throw new ForbiddenException('Too many failed attempts. Try again in a few minutes or reset your password.');
    }
    const passwordOk = await argon2.verify(user.passwordHash, input.password);
    // Two-step login: with a correct password, ask for the code; a wrong code counts as a failed attempt.
    let secondStep: 'none' | 'missing' | 'ok' | 'recovery' | 'bad' = 'none';
    if (passwordOk && user.totpEnabledAt) {
      if (!input.code) secondStep = 'missing';
      else secondStep = await this.checkSecondStep(user, input.code);
    }
    if (secondStep === 'missing') {
      throw new UnauthorizedException({ message: 'Enter the 6-digit code from your authenticator app', code: 'TWO_FACTOR_REQUIRED' });
    }
    const ok = passwordOk && secondStep !== 'bad';
    if (!ok) {
      const failed = user.failedLogins + 1;
      const lock = failed >= MAX_FAILED_LOGINS;
      await this.prisma.admin.user.update({
        where: { id: user.id },
        data: { failedLogins: lock ? 0 : failed, lockedUntil: lock ? new Date(Date.now() + LOCK_MINUTES * 60_000) : null },
      });
      await this.audit.log({ action: lock ? 'user.locked' : 'user.login_failed', actorUserId: user.id, metadata: secondStep === 'bad' ? { reason: 'two_factor_code' } : undefined, req });
      if (secondStep === 'bad') throw new UnauthorizedException({ message: 'That code is not right. Check the time on your phone, or use a recovery code.', code: 'TWO_FACTOR_INVALID' });
      throw new UnauthorizedException('Incorrect email or password');
    }
    if (!user.emailVerifiedAt) {
      throw new ForbiddenException({ message: 'Please verify your email address first', code: 'EMAIL_NOT_VERIFIED' });
    }
    await this.prisma.admin.user.update({
      where: { id: user.id },
      data: { failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() },
    });
    if (secondStep === 'recovery') await this.audit.log({ action: 'user.2fa_recovery_code_used', actorUserId: user.id, req });
    await this.audit.log({ action: 'user.login', actorUserId: user.id, req });
    return { userId: user.id, ...(await this.createSession(user.id, randomUUID(), req)) };
  }

  /**
   * Exchanges a refresh token for a new pair (rotation). Presenting an already-used token
   * outside the grace window means it was stolen: the whole session family is revoked.
   */
  async refresh(rawToken: string | undefined, req: Request): Promise<SessionTokens> {
    if (!rawToken) throw new UnauthorizedException();
    const record = await this.prisma.admin.refreshToken.findUnique({ where: { tokenHash: hashToken(rawToken) } });
    if (!record || record.revokedAt || record.expiresAt < new Date()) throw new UnauthorizedException();

    if (record.usedAt) {
      if (Date.now() - record.usedAt.getTime() > REFRESH_GRACE_MS) {
        await this.revokeFamily(record.familyId);
        await this.audit.log({ action: 'session.refresh_reuse_detected', actorUserId: record.userId, req });
        throw new UnauthorizedException();
      }
    } else {
      // Atomic claim: only one concurrent request can mark it used.
      const claimed = await this.prisma.admin.refreshToken.updateMany({
        where: { id: record.id, usedAt: null },
        data: { usedAt: new Date() },
      });
      if (claimed.count === 0 && !(await this.withinGrace(record.id))) throw new UnauthorizedException();
    }
    return this.createSession(record.userId, record.familyId, req);
  }

  async logout(rawToken: string | undefined): Promise<void> {
    if (!rawToken) return;
    const record = await this.prisma.admin.refreshToken.findUnique({ where: { tokenHash: hashToken(rawToken) } });
    if (record) await this.revokeFamily(record.familyId);
  }

  async me(userId: string) {
    const user = await this.prisma.admin.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        name: true,
        email: true,
        platformRole: true,
        totpEnabledAt: true,
        recoveryCodes: true,
        memberships: {
          select: {
            role: true,
            tenant: { select: { id: true, name: true, status: true, onboardingStep: true, timezone: true } },
          },
          orderBy: { createdAt: 'asc' },
        },
      },
    });
    if (!user) throw new UnauthorizedException();
    return {
      id: user.id,
      name: user.name,
      email: user.email,
      platformRole: user.platformRole,
      twoFactor: { enabled: !!user.totpEnabledAt, recoveryCodesLeft: user.totpEnabledAt ? user.recoveryCodes.length : 0 },
      memberships: user.memberships.map((m) => ({ role: m.role, ...m.tenant })),
    };
  }

  // ───────────── Two-step login ─────────────

  /** Step 1: a new secret for the authenticator app (not active until confirmed with a code). */
  async startTwoFactor(userId: string) {
    const user = await this.prisma.admin.user.findUniqueOrThrow({ where: { id: userId }, select: { email: true, totpEnabledAt: true } });
    if (user.totpEnabledAt) throw new BadRequestException('Two-step login is already on');
    const secret = newTotpSecret();
    await this.prisma.admin.user.update({ where: { id: userId }, data: { totpSecretEnc: encryptSecret(secret, this.env.ENCRYPTION_KEY), totpLastStep: null } });
    return { secret, otpauthUrl: otpauthUrl(secret, user.email, 'ClinicDesk') };
  }

  /** Step 2: the first code proves the app is set up. Returns recovery codes, shown once. */
  async enableTwoFactor(userId: string, code: string, req: Request) {
    const user = await this.prisma.admin.user.findUniqueOrThrow({ where: { id: userId }, select: { totpSecretEnc: true, totpEnabledAt: true, totpLastStep: true } });
    if (user.totpEnabledAt) throw new BadRequestException('Two-step login is already on');
    if (!user.totpSecretEnc) throw new BadRequestException('Start the set-up first');
    const step = verifyTotp(decryptSecret(user.totpSecretEnc, this.env.ENCRYPTION_KEY), code, user.totpLastStep);
    if (step === null) throw new BadRequestException({ message: 'That code is not right. Check the time on your phone and try the newest code.', code: 'TWO_FACTOR_INVALID' });
    const recoveryCodes = newRecoveryCodes();
    await this.prisma.admin.user.update({
      where: { id: userId },
      data: { totpEnabledAt: new Date(), totpLastStep: step, recoveryCodes: recoveryCodes.map((c) => hashToken(normalizeRecoveryCode(c))) },
    });
    await this.audit.log({ action: 'user.2fa_enabled', actorUserId: userId, entityType: 'user', entityId: userId, req });
    return { recoveryCodes };
  }

  /** Turning it off needs the password and a current code (or a recovery code). */
  async disableTwoFactor(userId: string, password: string, code: string, req: Request) {
    const user = await this.prisma.admin.user.findUniqueOrThrow({ where: { id: userId } });
    if (!user.totpEnabledAt) throw new BadRequestException('Two-step login is not on');
    if (!(await argon2.verify(user.passwordHash, password))) throw new BadRequestException({ message: 'Incorrect password', code: 'BAD_PASSWORD' });
    const result = await this.checkSecondStep(user, code);
    if (result === 'bad') throw new BadRequestException({ message: 'That code is not right', code: 'TWO_FACTOR_INVALID' });
    await this.prisma.admin.user.update({ where: { id: userId }, data: { totpEnabledAt: null, totpSecretEnc: null, totpLastStep: null, recoveryCodes: [] } });
    await this.audit.log({ action: 'user.2fa_disabled', actorUserId: userId, entityType: 'user', entityId: userId, req });
  }

  /** Accepts an authenticator code (once per time step) or an unused recovery code (consumed). */
  private async checkSecondStep(user: { id: string; totpSecretEnc: string | null; totpLastStep: number | null; recoveryCodes: string[] }, code: string): Promise<'ok' | 'recovery' | 'bad'> {
    if (!user.totpSecretEnc) return 'bad';
    if (/^\d{3}\s?\d{3}$/.test(code.trim())) {
      const step = verifyTotp(decryptSecret(user.totpSecretEnc, this.env.ENCRYPTION_KEY), code, user.totpLastStep);
      if (step === null) return 'bad';
      // Atomic: a code accepted by a concurrent request cannot be accepted again.
      const claimed = await this.prisma.admin.user.updateMany({
        where: { id: user.id, OR: [{ totpLastStep: null }, { totpLastStep: { lt: step } }] },
        data: { totpLastStep: step },
      });
      return claimed.count ? 'ok' : 'bad';
    }
    const hash = hashToken(normalizeRecoveryCode(code));
    if (!user.recoveryCodes.includes(hash)) return 'bad';
    const remaining = user.recoveryCodes.filter((h) => h !== hash);
    const claimed = await this.prisma.admin.user.updateMany({ where: { id: user.id, recoveryCodes: { has: hash } }, data: { recoveryCodes: remaining } });
    return claimed.count ? 'recovery' : 'bad';
  }

  // ───────────── helpers ─────────────

  private async withinGrace(id: string) {
    const r = await this.prisma.admin.refreshToken.findUnique({ where: { id } });
    return !!r?.usedAt && Date.now() - r.usedAt.getTime() <= REFRESH_GRACE_MS;
  }

  private async revokeFamily(familyId: string) {
    await this.prisma.admin.refreshToken.updateMany({ where: { familyId, revokedAt: null }, data: { revokedAt: new Date() } });
  }

  private async createSession(userId: string, familyId: string, req: Request): Promise<SessionTokens> {
    const refreshToken = randomToken(48);
    const refreshExpiresAt = new Date(Date.now() + this.env.REFRESH_TOKEN_TTL_DAYS * 86_400_000);
    await this.prisma.admin.refreshToken.create({
      data: {
        userId,
        familyId,
        tokenHash: hashToken(refreshToken),
        expiresAt: refreshExpiresAt,
        userAgent: req.headers['user-agent']?.slice(0, 300),
        ip: req.ip,
      },
    });
    const accessToken = await this.jwt.signAsync({ sub: userId, fam: familyId, typ: 'access' });
    return { accessToken, refreshToken, refreshExpiresAt };
  }

  private async issueEmailToken(userId: string, type: EmailTokenType, ttlHours: number): Promise<string> {
    const token = randomToken();
    await this.prisma.admin.$transaction([
      // Only the newest link works.
      this.prisma.admin.emailToken.updateMany({ where: { userId, type, usedAt: null }, data: { usedAt: new Date() } }),
      this.prisma.admin.emailToken.create({
        data: { userId, type, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + ttlHours * 3_600_000) },
      }),
    ]);
    return token;
  }

  private async consumeEmailToken(token: string, type: EmailTokenType) {
    const record = await this.prisma.admin.emailToken.findUnique({ where: { tokenHash: hashToken(token) } });
    if (!record || record.type !== type || record.usedAt || record.expiresAt < new Date()) {
      throw new BadRequestException('This link is invalid or has expired. Please request a new one.');
    }
    const claimed = await this.prisma.admin.emailToken.updateMany({
      where: { id: record.id, usedAt: null },
      data: { usedAt: new Date() },
    });
    if (claimed.count === 0) throw new BadRequestException('This link has already been used.');
    return record;
  }
}
