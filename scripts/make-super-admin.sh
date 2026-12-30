#!/usr/bin/env bash
# Grants the platform-admin role to an existing, registered user.
# Usage: scripts/make-super-admin.sh you@example.com
set -euo pipefail
cd "$(dirname "$0")/.."
EMAIL="${1:?Usage: scripts/make-super-admin.sh <email>}"
URL="${DATABASE_ADMIN_URL:-$(grep '^DATABASE_ADMIN_URL=' apps/api/.env | cut -d= -f2-)}"
UPDATED=$(psql "$URL" -q -v ON_ERROR_STOP=1 -tA -v email="$EMAIL" <<'SQL'
UPDATE users SET platform_role = 'SUPER_ADMIN' WHERE email = :'email' RETURNING id;
SQL
)
if [[ -z "$UPDATED" ]]; then echo "No user with that email. Register first, then re-run."; exit 1; fi
psql "$URL" -q -v ON_ERROR_STOP=1 -v uid="$UPDATED" <<'SQL'
INSERT INTO audit_logs (id, actor_user_id, action, entity_type, entity_id) VALUES (gen_random_uuid(), :'uid', 'admin.granted_super_admin_via_cli', 'user', :'uid');
SQL
echo "Done: $EMAIL is now a platform admin."
