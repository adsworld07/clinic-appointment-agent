import { StandardSchemaValidationPipe, type INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { Logger } from 'nestjs-pino';
import { ENV, type Env } from './config/env.js';

const LOCALHOST_ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1):\d{2,5}$/;

/**
 * Which browser origins may call the API with credentials.
 * Production: only the real web app (APP_URL). Development/test: also any localhost port,
 * so the dashboard keeps working if it has to run on a different local port.
 */
export function isAllowedOrigin(origin: string | undefined, env: Pick<Env, 'APP_URL' | 'NODE_ENV'>): boolean {
  if (!origin) return true; // same-origin requests, curl, server-to-server (no browser CORS involved)
  if (origin === new URL(env.APP_URL).origin) return true;
  return env.NODE_ENV !== 'production' && LOCALHOST_ORIGIN.test(origin);
}

/** Shared HTTP setup used by both the real server and the automated tests. */
export function setupApp(app: INestApplication) {
  const env = app.get<Env>(ENV);
  const express = app as NestExpressApplication;
  express.set('trust proxy', 1); // correct client IPs behind the hosting load balancer
  express.useBodyParser('json', { limit: '200kb' });
  app.useLogger(app.get(Logger));
  app.use(helmet());
  app.use(cookieParser());
  app.enableCors({
    origin: (origin: string | undefined, cb: (err: Error | null, allow?: boolean) => void) => cb(null, isAllowedOrigin(origin, env)),
    credentials: true,
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Tenant-Id', 'X-Requested-With'],
  });
  app.useGlobalPipes(new StandardSchemaValidationPipe());
  app.enableShutdownHooks();
  return env;
}
