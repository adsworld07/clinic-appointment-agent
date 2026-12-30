#!/usr/bin/env bash
# Runs once, when the Postgres container starts with an empty data folder.
# Creates the three database roles the platform uses (see docs/SECURITY.md):
#   clinic_migrator  owns the tables and runs migrations
#   clinic_app       used by the API for clinic requests; Row Level Security applies
#   clinic_admin     platform-level work only (login, webhook routing, admin); bypasses RLS
set -euo pipefail
: "${MIGRATOR_PASSWORD:?}" "${APP_PASSWORD:?}" "${ADMIN_PASSWORD:?}" "${CLINIC_DB:=clinic}"
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres <<SQL
CREATE ROLE clinic_migrator LOGIN PASSWORD '${MIGRATOR_PASSWORD}';
CREATE ROLE clinic_app LOGIN PASSWORD '${APP_PASSWORD}';
CREATE ROLE clinic_admin LOGIN BYPASSRLS PASSWORD '${ADMIN_PASSWORD}';
CREATE DATABASE ${CLINIC_DB} OWNER clinic_migrator;
SQL
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$CLINIC_DB" <<SQL
ALTER SCHEMA public OWNER TO clinic_migrator;
CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE EXTENSION IF NOT EXISTS citext;
GRANT USAGE ON SCHEMA public TO clinic_app, clinic_admin;
ALTER DEFAULT PRIVILEGES FOR ROLE clinic_migrator IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO clinic_app, clinic_admin;
ALTER DEFAULT PRIVILEGES FOR ROLE clinic_migrator IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO clinic_app, clinic_admin;
SQL
