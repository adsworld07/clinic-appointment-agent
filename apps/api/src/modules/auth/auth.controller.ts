import { Body, Controller, Get, HttpCode, Inject, Post, Req, Res, BadRequestException } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import {
  emailOnlySchema,
  loginSchema,
  registerSchema,
  resetPasswordSchema,
  tokenSchema,
  twoFactorCodeSchema,
  twoFactorDisableSchema,
  type LoginInput,
  type RegisterInput,
} from '@clinic/shared';
import { z } from 'zod';
import { AuthService, type SessionTokens } from './auth.service.js';
import { CurrentUser, Public, type AuthUser } from '../../common/auth/request-context.js';
import { ZodApiBody } from '../../common/http/api-body.js';
import { ENV, type Env } from '../../config/env.js';

export const REFRESH_COOKIE = 'rt';

/** Throttle limit for auth endpoints is read from env at startup (see AUTH_THROTTLE_LIMIT). */
const authThrottle = () => Throttle({ default: { limit: Number(process.env.AUTH_THROTTLE_LIMIT ?? 10), ttl: 60_000 } });

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  @Public()
  @authThrottle()
  @Post('register')
  @ZodApiBody(registerSchema)
  async register(@Body({ schema: registerSchema }) body: RegisterInput, @Req() req: Request) {
    await this.auth.register(body, req);
    return { message: 'If this email can be registered, a verification link has been sent.' };
  }

  @Public()
  @authThrottle()
  @Post('verify-email')
  @HttpCode(200)
  @ZodApiBody(tokenSchema)
  async verifyEmail(@Body({ schema: tokenSchema }) body: z.infer<typeof tokenSchema>) {
    await this.auth.verifyEmail(body.token);
    return { message: 'Email verified. You can now log in.' };
  }

  @Public()
  @authThrottle()
  @Post('resend-verification')
  @HttpCode(200)
  @ZodApiBody(emailOnlySchema)
  async resend(@Body({ schema: emailOnlySchema }) body: z.infer<typeof emailOnlySchema>) {
    await this.auth.resendVerification(body.email);
    return { message: 'If this account needs verification, a new link has been sent.' };
  }

  @Public()
  @authThrottle()
  @Post('login')
  @HttpCode(200)
  @ZodApiBody(loginSchema)
  async login(@Body({ schema: loginSchema }) body: LoginInput, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const session = await this.auth.login(body, req);
    this.setRefreshCookie(res, session);
    return { accessToken: session.accessToken, user: await this.auth.me(session.userId) };
  }

  @Public()
  @Post('refresh')
  @HttpCode(200)
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    this.requireFetchHeader(req);
    const session = await this.auth.refresh(req.cookies?.[REFRESH_COOKIE], req);
    this.setRefreshCookie(res, session);
    return { accessToken: session.accessToken };
  }

  @Public()
  @Post('logout')
  @HttpCode(200)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    this.requireFetchHeader(req);
    await this.auth.logout(req.cookies?.[REFRESH_COOKIE]);
    res.clearCookie(REFRESH_COOKIE, { path: '/auth' });
    return { message: 'Logged out' };
  }

  @Public()
  @authThrottle()
  @Post('forgot-password')
  @HttpCode(200)
  @ZodApiBody(emailOnlySchema)
  async forgot(@Body({ schema: emailOnlySchema }) body: z.infer<typeof emailOnlySchema>) {
    await this.auth.forgotPassword(body.email);
    return { message: 'If an account exists for this email, a reset link has been sent.' };
  }

  @Public()
  @authThrottle()
  @Post('reset-password')
  @HttpCode(200)
  @ZodApiBody(resetPasswordSchema)
  async reset(@Body({ schema: resetPasswordSchema }) body: z.infer<typeof resetPasswordSchema>, @Req() req: Request) {
    await this.auth.resetPassword(body.token, body.password, req);
    return { message: 'Password updated. Please log in with your new password.' };
  }

  // ── Two-step login (for the signed-in user) ──

  @ApiBearerAuth()
  @authThrottle()
  @Post('2fa/setup')
  @HttpCode(200)
  setupTwoFactor(@CurrentUser() user: AuthUser) {
    return this.auth.startTwoFactor(user.id);
  }

  @ApiBearerAuth()
  @authThrottle()
  @Post('2fa/enable')
  @HttpCode(200)
  @ZodApiBody(twoFactorCodeSchema)
  enableTwoFactor(@CurrentUser() user: AuthUser, @Body({ schema: twoFactorCodeSchema }) body: z.infer<typeof twoFactorCodeSchema>, @Req() req: Request) {
    return this.auth.enableTwoFactor(user.id, body.code, req);
  }

  @ApiBearerAuth()
  @authThrottle()
  @Post('2fa/disable')
  @HttpCode(200)
  @ZodApiBody(twoFactorDisableSchema)
  async disableTwoFactor(@CurrentUser() user: AuthUser, @Body({ schema: twoFactorDisableSchema }) body: z.infer<typeof twoFactorDisableSchema>, @Req() req: Request) {
    await this.auth.disableTwoFactor(user.id, body.password, body.code, req);
    return { message: 'Two-step login is off' };
  }

  @ApiBearerAuth()
  @Get('me')
  me(@CurrentUser() user: AuthUser) {
    return this.auth.me(user.id);
  }

  private setRefreshCookie(res: Response, s: SessionTokens) {
    res.cookie(REFRESH_COOKIE, s.refreshToken, {
      httpOnly: true,
      secure: this.env.NODE_ENV === 'production',
      sameSite: 'strict',
      path: '/auth',
      expires: s.refreshExpiresAt,
    });
  }

  /**
   * Cookie-authenticated endpoints require a custom header. Browsers cannot add custom headers
   * to cross-site requests without CORS approval, which blocks CSRF.
   */
  private requireFetchHeader(req: Request) {
    if (req.headers['x-requested-with'] !== 'fetch') throw new BadRequestException('Missing X-Requested-With header');
  }
}
