# Environment Variables

_Last updated: 2026-12-28 · Demo: `docker-compose.yml` or `pnpm demo` set everything; AI keys go in `.env` (Docker) or `apps/api/.env`. Local: `scripts/setup-local-db.sh` writes a working `apps/api/.env`. Production: copy `deploy/.env.production.example` (see [DEPLOYMENT.md](DEPLOYMENT.md))._

Rules:
- Real values live **only** in a git-ignored `.env` file or the hosting platform's secrets settings. Never in code, never in Git, never in chat.
- The API checks every value at startup and refuses to start if one is missing or malformed, naming the problem.
- 🔒 = secret.

## API and background workers (`apps/api`)

### Core
| Variable | Required | Example / format | Notes |
|---|---|---|---|
| `NODE_ENV` | no | `development` / `production` | Production turns off the simulated WhatsApp number and refuses test-only email modes |
| `PORT` | no | `4000` | |
| `APP_URL` | yes | `https://app.yourdomain.com` | Dashboard address: email links and the only origin allowed to call the API (CORS) in production |
| `API_URL` | yes | `https://api.yourdomain.com` | Public API address. Meta webhook URL is `${API_URL}/webhooks/whatsapp` |
| `DATABASE_URL` 🔒 | yes | `postgresql://clinic_app:…@host:5432/clinic` | App role; Row Level Security applies |
| `DATABASE_ADMIN_URL` 🔒 | yes | `postgresql://clinic_admin:…` | RLS-bypass role: login, membership checks, platform admin, background sweeps |
| `DATABASE_MIGRATOR_URL` 🔒 | migrations only | `postgresql://clinic_migrator:…` | Table owner; used by `prisma migrate` |
| `TEST_DATABASE_URL`, `TEST_DATABASE_ADMIN_URL`, `TEST_DATABASE_MIGRATOR_URL` 🔒 | tests only | `…/clinic_test` | Tests refuse to run against any other database |
| `REDIS_URL` 🔒 | yes | `redis://:password@host:6379` | Job queue. Needs persistence and `maxmemory-policy noeviction` |
| `QUEUE_PREFIX` | no | `clinic-prod` | Defaults to `clinic-<database name>` so environments sharing one Redis never take each other's jobs |
| `RUN_WORKERS` | no | `true` | Set `false` on extra API-only instances if you run workers separately |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` 🔒 | yes | 32+ characters | `openssl rand -base64 48` |
| `ENCRYPTION_KEY` 🔒 | yes | 32+ characters | `openssl rand -base64 48`. Encrypts WhatsApp tokens. **Back it up; losing it means every clinic reconnects WhatsApp** |
| `ACCESS_TOKEN_TTL_SEC` | no | `900` | Login token lifetime (15 min) |
| `REFRESH_TOKEN_TTL_DAYS` | no | `30` | How long a device stays signed in |
| `THROTTLE_LIMIT`, `AUTH_THROTTLE_LIMIT` | no | `120`, `10` | Requests per minute per IP (general / login-type). The assistant test chat is fixed at 30 per minute |

### Email
| Variable | Required | Notes |
|---|---|---|
| `EMAIL_PROVIDER` | no | `console` (prints emails in the API terminal; default), `file` (writes to `EMAIL_OUTBOX_DIR`; browser tests), `memory` (API tests), `resend` (real email). only `resend` is accepted in production (the others would put password-reset links in logs or on disk) |
| `EMAIL_FROM` | yes | e.g. `ClinicDesk <no-reply@yourdomain.com>`; the domain must be verified with the provider |
| `RESEND_API_KEY` 🔒 | if resend | resend.com → API keys |
| `RESEND_BASE_URL` | no | Default `https://api.resend.com`. Only for tests and rehearsals |
| `EMAIL_OUTBOX_DIR` | if file | Default `.outbox` |

### WhatsApp (Meta Cloud API)
Set **all four** of the first four, or none. With none, only the simulated test number is available (and only outside production unless `WHATSAPP_ALLOW_MOCK=true`). Exception: with `WHATSAPP_DEV_CONNECT=true` (development only), `META_ES_CONFIG_ID` may be left empty.

| Variable | Notes |
|---|---|
| `META_APP_ID` | Meta App Dashboard → App settings → Basic |
| `META_APP_SECRET` 🔒 | Same page. Verifies webhook signatures and exchanges Embedded Signup codes |
| `META_WEBHOOK_VERIFY_TOKEN` 🔒 | Random, 16+ characters. Enter the same value in Meta App Dashboard → WhatsApp → Configuration |
| `META_ES_CONFIG_ID` | Facebook Login for Business → Configurations (Embedded Signup) |
| `META_GRAPH_API_VERSION` | Default `v27.0`. Change only after checking Meta's changelog |
| `META_GRAPH_BASE_URL` | Default `https://graph.facebook.com`. Tests point it at a fake |
| `WHATSAPP_ALLOW_MOCK` | Allow the simulated test number. Default: on in development, off in production |
| `WHATSAPP_DEV_CONNECT` | Development only. Lets a clinic owner connect Meta's **developer test number** by pasting its IDs and an access token, without Embedded Signup or Meta approval. Needs `META_APP_ID`, `META_APP_SECRET` and `META_WEBHOOK_VERIFY_TOKEN`. **The API refuses to start with it in production.** Default off. Guide: [meta/DEVELOPER_TESTING.md](meta/DEVELOPER_TESTING.md) |

The App ID and Embedded Signup configuration ID are given to the dashboard by the API when needed; the app secret and clinic tokens never leave the server.

### AI receptionist
| Variable | Notes |
|---|---|
| `LLM_PROVIDER` | `rules` (default, **free**: a built-in assistant using buttons and fixed replies), `gemini` or `openai` (your own key; usually paid per use). `mock` is accepted as an old name for `rules` |
| `LLM_MODEL` | Required for gemini/openai: the exact model ID from the provider's current model list |
| `GEMINI_API_KEY` 🔒 | If gemini. Use a **paid tier** whose terms exclude training on inputs. Free-tier keys allow about 20 requests a day; when the quota runs out, chats are handed to staff |
| `OPENAI_API_KEY` 🔒 | If openai |
| `LLM_BASE_URL` | Optional. Any server with an OpenAI-compatible chat completions API (with `LLM_PROVIDER=openai`), or a proxy |
| `LLM_TRANSCRIBE_MODEL` | OpenAI only: model for voice notes (default `gpt-4o-mini-transcribe`). Gemini uses `LLM_MODEL`. The built-in engine cannot transcribe |

## Web dashboard (`apps/web`)

| Variable | Required | Notes |
|---|---|---|
| `NEXT_PUBLIC_API_URL` | yes | The API address. Built into the dashboard at build time, so changing it needs a rebuild. Public by design |
| `NEXT_PUBLIC_CONTACT_EMAIL` | before launch | Contact address on `/privacy` and `/terms`. In compose: `CONTACT_EMAIL` |
| `NEXT_PUBLIC_DEMO_MODE` | no | `true` adds the "Open the demo clinic" button and the "Demo data" badge. Set by `pnpm demo` and `docker-compose.yml`. **Never set it on a real server** |
| `NEXT_PUBLIC_LEGAL_REVIEWED` | no | `true` removes the "Draft, pending legal review" notice. Set only after a lawyer approves the pages. In compose: `LEGAL_REVIEWED` |

Nothing secret is ever prefixed `NEXT_PUBLIC_`, because those values are visible in the browser.

## Not used yet
Payments, error tracking (e.g. Sentry) and media storage (S3) are not integrated. Plans are billed offline for now; patients' photos and documents are fetched from Meta when staff open them and are not stored.
