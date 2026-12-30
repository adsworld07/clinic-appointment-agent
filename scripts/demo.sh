#!/usr/bin/env bash
# Starts ClinicDesk with a fictional, ready-to-explore clinic.
#   pnpm demo           prepare the demo database (kept if it already has data) and start the app
#   pnpm demo --reset   same, but start again from fresh demo data
#   pnpm demo:reset     only refresh the demo data (the app can stay running)
#   LLM_PROVIDER=rules pnpm demo   use the free built-in engine, whatever apps/api/.env says
# Uses its own database (clinic_demo) and a simulated WhatsApp number: nothing leaves your computer
# unless you choose an AI provider in apps/api/.env.
set -euo pipefail
cd "$(dirname "$0")/.."

MODE=start SEED=--if-empty
for arg in "$@"; do
  case "$arg" in
    --reset) SEED="" ;;
    --seed-only) MODE=seed SEED="" ;;
    *) echo "Unknown option: $arg"; exit 1 ;;
  esac
done

scripts/setup-local-db.sh
from_env() { grep -E "^$1=" apps/api/.env | tail -1 | cut -d= -f2- || true; }
LOCAL_DB_PASSWORD="$(from_env LOCAL_DB_PASSWORD)"
API_PORT="${DEMO_API_PORT:-4000}" WEB_PORT="${DEMO_WEB_PORT:-3020}"
ASSISTANT="${LLM_PROVIDER:-$(from_env LLM_PROVIDER)}"
HOST="${PGHOST:-localhost}:${PGPORT:-5432}"
export PORT="$API_PORT" APP_URL="http://localhost:$WEB_PORT" API_URL="http://localhost:$API_PORT"
export DATABASE_URL="postgresql://clinic_app:$LOCAL_DB_PASSWORD@$HOST/clinic_demo"
export DATABASE_ADMIN_URL="postgresql://clinic_admin:$LOCAL_DB_PASSWORD@$HOST/clinic_demo"
export DATABASE_MIGRATOR_URL="postgresql://clinic_migrator:$LOCAL_DB_PASSWORD@$HOST/clinic_demo"
export EMAIL_PROVIDER=console WHATSAPP_ALLOW_MOCK=true WHATSAPP_DEV_CONNECT=false
# The demo never talks to Meta, whatever apps/api/.env contains.
export META_APP_ID="" META_APP_SECRET="" META_WEBHOOK_VERIFY_TOKEN="" META_ES_CONFIG_ID=""
export NEXT_PUBLIC_API_URL="$API_URL" NEXT_PUBLIC_DEMO_MODE=true NEXT_TELEMETRY_DISABLED=1 NEXT_DIST_DIR=.next-demo

if [[ $MODE == start ]]; then
  for p in "$API_PORT" "$WEB_PORT"; do
    if (exec 3<>"/dev/tcp/127.0.0.1/$p") 2>/dev/null; then echo "Port $p is already in use. Stop that program, or choose others: DEMO_API_PORT=4001 DEMO_WEB_PORT=3021 pnpm demo"; exit 1; fi
  done
fi

pnpm --filter @clinic/shared build
pnpm --filter api exec prisma migrate deploy
pnpm --filter api build
(cd apps/api && NODE_ENV=development node dist/demo/seed.js $SEED)
if [[ $MODE == seed ]]; then exit 0; fi
(cd apps/web && node node_modules/next/dist/bin/next build)

PIDS=()
stop() { trap - EXIT INT TERM; for p in "${PIDS[@]}"; do kill "$p" 2>/dev/null || true; done; wait 2>/dev/null || true; }
trap stop EXIT INT TERM
(cd apps/api && NODE_ENV=development exec node dist/main.js) & PIDS+=($!)
(cd apps/web && exec node node_modules/next/dist/bin/next start -p "$WEB_PORT") & PIDS+=($!)
alive() { kill -0 "${PIDS[0]}" 2>/dev/null && kill -0 "${PIDS[1]}" 2>/dev/null; }
# Print the login last, once both halves answer, so start-up logs do not bury it.
until ! alive || { curl -sf "$API_URL/health" >/dev/null && curl -sf "$APP_URL/login" >/dev/null; }; do sleep 1; done
if alive; then
  echo
  echo "  Dashboard:  $APP_URL"
  echo "  Log in:     demo@clinicdesk.example / demo-clinic-2026"
  echo "  API docs:   $API_URL/docs"
  echo "  Assistant:  ${ASSISTANT:-rules} (change LLM_PROVIDER in apps/api/.env)"
  echo "  Stop with Ctrl+C."
  echo
fi
# If either half stops, stop the other too.
while alive; do sleep 1; done
echo "The demo stopped."
