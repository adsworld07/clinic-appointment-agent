import 'dotenv/config';
import { defineConfig } from 'prisma/config';

// Migrations run as the table-owner role, never as the app's runtime role.
// PRISMA_TARGET=test points the CLI at the test database.
const url =
  process.env.PRISMA_TARGET === 'test'
    ? process.env.TEST_DATABASE_MIGRATOR_URL
    : process.env.DATABASE_MIGRATOR_URL;

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
  },
  datasource: {
    url: url ?? '',
  },
});
