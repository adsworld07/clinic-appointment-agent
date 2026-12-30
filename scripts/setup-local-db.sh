#!/usr/bin/env bash
# Creates local PostgreSQL roles + databases for development and tests,
# and writes apps/api/.env (git-ignored) with random local passwords.
# Safe to re-run: existing roles/databases are kept, passwords are reset to the ones in .env.
set -euo pipefail
cd "$(dirname "$0")/.."
ENV_FILE=apps/api/.env
PSQL="psql -v ON_ERROR_STOP=1 -q -d postgres"

if [[ -f "$ENV_FILE" ]] && grep -q '^LOCAL_DB_PASSWORD=' "$ENV_FILE"; then
  PW=$(grep '^LOCAL_DB_PASSWORD=' "$ENV_FILE" | cut -d= -f2)
else
  PW=$(openssl rand -hex 16)
fi

# clinic_migrator: owns tables, runs migrations.
# clinic_app:      used by the API for clinic requests. Row Level Security applies.
# clinic_admin:    used only for platform-level work (login lookup, webhook routing, admin). Bypasses RLS; every use is audited.
for role in clinic_migrator clinic_app clinic_admin; do
  $PSQL -c "DO \$\$BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='$role') THEN CREATE ROLE $role LOGIN; END IF; END\$\$;"
  $PSQL -c "ALTER ROLE $role WITH LOGIN PASSWORD '$PW';"
done
$PSQL -c "ALTER ROLE clinic_admin BYPASSRLS;"
$PSQL -c "ALTER ROLE clinic_migrator CREATEDB;"   # needed by prisma migrate dev (shadow database)

for db in clinic_dev clinic_test clinic_demo; do
  if ! psql -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname='$db'" | grep -q 1; then
    $PSQL -c "CREATE DATABASE $db OWNER clinic_migrator;"
  fi
  psql -v ON_ERROR_STOP=1 -q -d "$db" <<SQL
ALTER SCHEMA public OWNER TO clinic_migrator;
CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE EXTENSION IF NOT EXISTS citext;
GRANT USAGE ON SCHEMA public TO clinic_app, clinic_admin;
ALTER DEFAULT PRIVILEGES FOR ROLE clinic_migrator IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO clinic_app, clinic_admin;
ALTER DEFAULT PRIVILEGES FOR ROLE clinic_migrator IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO clinic_app, clinic_admin;
SQL
done

if [[ ! -f "$ENV_FILE" ]]; then
  cat > "$ENV_FILE" <<ENV
# Local development only. Never commit this file.
LOCAL_DB_PASSWORD=$PW
NODE_ENV=development
PORT=4000
APP_URL=http://localhost:3020
API_URL=http://localhost:4000
DATABASE_URL=postgresql://clinic_app:$PW@localhost:5432/clinic_dev
DATABASE_ADMIN_URL=postgresql://clinic_admin:$PW@localhost:5432/clinic_dev
DATABASE_MIGRATOR_URL=postgresql://clinic_migrator:$PW@localhost:5432/clinic_dev
TEST_DATABASE_URL=postgresql://clinic_app:$PW@localhost:5432/clinic_test
TEST_DATABASE_ADMIN_URL=postgresql://clinic_admin:$PW@localhost:5432/clinic_test
TEST_DATABASE_MIGRATOR_URL=postgresql://clinic_migrator:$PW@localhost:5432/clinic_test
REDIS_URL=redis://localhost:6379
JWT_ACCESS_SECRET=$(openssl rand -base64 48 | tr -d '\n')
JWT_REFRESH_SECRET=$(openssl rand -base64 48 | tr -d '\n')
ENCRYPTION_KEY=$(openssl rand -base64 32 | tr -d '\n')
EMAIL_PROVIDER=console
EMAIL_FROM=no-reply@localhost
# Free built-in assistant; see docs/ENVIRONMENT_VARIABLES.md for Gemini/OpenAI and Meta settings.
LLM_PROVIDER=rules
ENV
  echo "Wrote $ENV_FILE"
fi
echo "Local databases ready: clinic_dev, clinic_test, clinic_demo"
