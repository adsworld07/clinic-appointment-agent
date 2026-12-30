import { Inject, Injectable, OnModuleDestroy } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, Prisma } from '../../generated/prisma/client.js';
import { ENV, type Env } from '../../config/env.js';

export type TxClient = Prisma.TransactionClient;

/**
 * Two database connections with different powers:
 *
 * - `app`   : the normal connection. Row Level Security is enforced, so a query only ever
 *             sees rows of the clinic set via `app.tenant_id`. Use through `forTenant()` / `tenantTx()`.
 * - `admin` : bypasses RLS. Only for platform-level work that is not inside one clinic:
 *             login lookups, membership checks, platform admin screens, webhook routing.
 */
@Injectable()
export class PrismaService implements OnModuleDestroy {
  readonly app: PrismaClient;
  readonly admin: PrismaClient;

  constructor(@Inject(ENV) env: Env) {
    // Prisma's pg adapter sends timestamps as UTC without an offset, and Postgres reads those in the
    // session time zone. Pin every session to UTC so stored instants are right whatever the server's zone.
    const options = '-c TimeZone=UTC';
    this.app = new PrismaClient({ adapter: new PrismaPg({ connectionString: env.DATABASE_URL, options }) });
    this.admin = new PrismaClient({ adapter: new PrismaPg({ connectionString: env.DATABASE_ADMIN_URL, options }) });
  }

  /**
   * A client whose every query runs in a transaction with `app.tenant_id` set,
   * so the database itself rejects access to any other clinic's rows.
   */
  forTenant(tenantId: string) {
    const base = this.app;
    return base.$extends({
      query: {
        $allModels: {
          async $allOperations({ args, query }) {
            const [, result] = await base.$transaction([
              base.$executeRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`,
              query(args),
            ]);
            return result;
          },
        },
      },
    });
  }

  /** Multi-step work for one clinic, atomically (all-or-nothing). */
  async tenantTx<T>(tenantId: string, fn: (tx: TxClient) => Promise<T>): Promise<T> {
    return this.app.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`;
      return fn(tx);
    });
  }

  async onModuleDestroy() {
    await Promise.all([this.app.$disconnect(), this.admin.$disconnect()]);
  }
}
