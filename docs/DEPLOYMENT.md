# Production deployment notes

> For reference. The project is not run as a live service, and its [known limitations](KNOWN_LIMITATIONS.md) matter to anyone who would rely on it.

_Last updated: 2026-12-12_

> **Tested on 2026-12-12 with Docker** (colima on a Mac), using this exact compose file with only the ports changed and email pointed at a local stand-in:
> - both images build; Postgres, Redis, migrations, API and dashboard start and report healthy; both app containers run as a non-root user;
> - all 8 browser tests that existed then passed against the running stack (sign-up, isolation between clinics, booking, staff invites, inbox, the receptionist booking over the simulated WhatsApp number, reminders settings, analytics, patient erasure);
> - the platform-admin command in section 6 and the backup command in section 7 work, and the backup restored with identical data;
> - data survived restarting every container; reminder and nightly clean-up schedules were registered; the logs had no errors, warnings, passwords or reset links.
>
> **Still untested:** real Meta (WhatsApp), real email delivery, HTTPS and a real server. Section 8 is the checklist for them.

## 1. What you need

| Item | Why | Notes |
|---|---|---|
| A Linux server (2 vCPU, 4 GB RAM is plenty to start) with Docker and Docker Compose | Runs the database, queue, API and dashboard | Any cloud provider. Pick an India region if you can (patient data). |
| Two domain names, e.g. `app.yourdomain.com` and `api.yourdomain.com` | Dashboard and API | Both need HTTPS |
| A reverse proxy with TLS (Caddy is the simplest) | HTTPS in front of the two services | The compose file only listens on `127.0.0.1`, so nothing is exposed until the proxy is set up |
| An email provider account (Resend is built in) | Verification, password reset, staff invites | Requires a verified sending domain |
| A Meta developer app (Tech Provider) | Real WhatsApp numbers | See section 5. Without it, only the simulated test number works, and that is turned off in production |
| Backups | Patient data | Daily database backups, kept off the server |

## 2. Configure

```bash
git clone <your repository> clinic-appointment-agent && cd clinic-appointment-agent
cp deploy/.env.production.example deploy/.env.production
chmod 600 deploy/.env.production
```

Fill in every value. Generate secrets on the server, never reuse the local development ones:

```bash
openssl rand -hex 24      # each database password and the Redis password
openssl rand -base64 48   # JWT_ACCESS_SECRET, JWT_REFRESH_SECRET, ENCRYPTION_KEY
openssl rand -hex 24      # META_WEBHOOK_VERIFY_TOKEN
```

**Back up `ENCRYPTION_KEY` in a password manager.** It encrypts each clinic's WhatsApp access token. If it is lost, every clinic has to reconnect WhatsApp. Never commit `deploy/.env.production`; it is git-ignored.

Each setting is explained in [ENVIRONMENT_VARIABLES.md](ENVIRONMENT_VARIABLES.md).

## 3. Start

```bash
docker compose -f docker-compose.prod.yml --env-file deploy/.env.production up -d --build
```

What happens:
1. **postgres** starts. On first start only, `deploy/postgres/init-roles.sh` creates the `clinic` database and its three roles: `clinic_migrator` (owns the tables), `clinic_app` (what the app uses; Row Level Security applies), and `clinic_admin` (bypasses RLS; used only for login and the platform admin area).
2. **migrate** applies all database migrations (`prisma migrate deploy`), then exits. Migrations only add things; none of the current ones delete data.
3. **redis** starts with persistence on (the job queue must survive restarts).
4. **api** starts on `127.0.0.1:4000` and also runs the background workers (reminders, sending, nightly clean-up).
5. **web** starts on `127.0.0.1:3020`. The API address is built into the dashboard, so changing `API_URL` means rebuilding: `docker compose ... up -d --build web`.

Check: `curl http://127.0.0.1:4000/health` should answer OK (it checks the database connection).

## 4. HTTPS (Caddy example)

`/etc/caddy/Caddyfile`:

```
app.yourdomain.com {
    reverse_proxy 127.0.0.1:3020
}
api.yourdomain.com {
    reverse_proxy 127.0.0.1:4000
}
```

Caddy gets and renews certificates automatically. The API trusts exactly one proxy in front of it (for correct client IPs in rate limiting). If you add a CDN in front of Caddy, raise the `trust proxy` setting in `apps/api/src/setup-app.ts` to match.

## 5. Meta (WhatsApp) setup

This is the longest step and depends on Meta's review, which can take days to weeks. Start early.

1. **Meta Business account** for your company, with **Business Verification** completed.
2. **Create an app** at developers.facebook.com (type: Business). Add the **WhatsApp** product.
3. **Become a Tech Provider** and complete **App Review** for the permissions `whatsapp_business_management` and `whatsapp_business_messaging` (do **not** request `business_management`; a Tech Provider doesn't need it). You will need a privacy policy URL, which is `https://app.yourdomain.com/privacy` (set `CONTACT_EMAIL` first), plus terms at `/terms`, and a screen recording of a clinic connecting a number.
4. **Embedded Signup configuration:** in *Facebook Login for Business → Configurations*, create a configuration for WhatsApp Embedded Signup. Its ID goes in `META_ES_CONFIG_ID`. Add `app.yourdomain.com` to the app's allowed domains.
5. **Webhook:** in *WhatsApp → Configuration*:
   - Callback URL: `https://api.yourdomain.com/webhooks/whatsapp`
   - Verify token: the value of `META_WEBHOOK_VERIFY_TOKEN`
   - Subscribe to the fields **`messages`**, **`message_template_status_update`** and **`account_update`**. Meta requires `account_update`; it is how ClinicDesk learns that a clinic removed its access or that Meta restricted or deleted an account.
6. Copy the **App ID** and **App secret** (*App settings → Basic*) into `META_APP_ID` and `META_APP_SECRET`, then restart the API: `docker compose -f docker-compose.prod.yml --env-file deploy/.env.production up -d api`.
7. **Paying Meta for messages**. Tech Providers cannot share a credit line, so either partner with a Meta **Solution Partner** that shares its credit line with clinics onboarded through your app, or have each clinic add a payment method in their WhatsApp Manager until that is in place. This is a business arrangement, not code.

When a clinic connects through *WhatsApp → Connect* in the dashboard, the API exchanges the code for a token, stores it encrypted, subscribes your app to the clinic's account, registers the number, and submits the four reminder/confirmation templates for Meta approval (usually minutes, sometimes longer). The *WhatsApp* page shows each template's status.

> **Not yet tested against real Meta servers.** All Meta calls follow Meta's documentation and are tested against a faithful fake, but the first real connection should be done with your own clinic number while watching the API logs (`docker compose ... logs -f api`).

## 6. Make yourself platform admin

Register at `https://app.yourdomain.com` and verify your email, then:

```bash
docker compose -f docker-compose.prod.yml --env-file deploy/.env.production exec postgres \
  psql -U postgres -d clinic -c "UPDATE users SET platform_role = 'SUPER_ADMIN' WHERE email = 'you@yourdomain.com';"
```

Sign out and in again, then **turn on two-step login** for yourself (user menu → *Account security*; the admin page reminds you until it's on). Then open `/admin`.

**If someone loses both their phone and their recovery codes:** confirm who they are through a channel you trust (not just an email or WhatsApp from the account), then switch two-step login off for them. They can set it up again after logging in:

```bash
docker compose -f docker-compose.prod.yml --env-file deploy/.env.production exec postgres \
  psql -U postgres -d clinic -c "UPDATE users SET totp_enabled_at = NULL, totp_secret_enc = NULL, totp_last_step = NULL, recovery_codes = '{}' WHERE email = 'person@clinic.example';"
```

From the admin page:
- **Plans:** create your plans (price shown to clinics, limits on doctors, staff and conversations per month) and assign one to each clinic. Clinics without a plan have no limits.
- **Costs → Rate cards:** enter Meta's current per-message prices for India (and AI model prices if you use a paid model). Usage estimates show "incomplete" until these are filled. Check Meta's pricing page; do not guess.
- **Background jobs:** see failures and retry them.

## 7. Backups and maintenance

- **Database backup** (daily, e.g. by cron), and copy the file off the server:
  ```bash
  docker compose -f docker-compose.prod.yml --env-file deploy/.env.production exec -T postgres \
    pg_dump -U postgres -Fc clinic > clinic-$(date +%F).dump
  ```
  Test a restore into a scratch database at least once before going live.
- **Nightly clean-up runs automatically at 03:30 UTC:** messages older than each clinic's retention period lose their text, and raw webhook records older than 30 days are deleted.
- **Updates:** `git pull`, then the same `up -d --build` command. Migrations run before the new API starts.
- **Logs:** `docker compose ... logs -f api`. Logs never contain passwords, tokens, cookies or message bodies.

## 8. Go-live checklist (do these in order)

- [ ] `/health` is OK over HTTPS; the dashboard loads at `https://app.yourdomain.com`
- [ ] Registering sends a real verification email
- [ ] Platform admin works; a plan is assigned to your test clinic; rate cards are entered
- [ ] Your own number connects through Embedded Signup; all four templates show **Approved**
- [ ] From a personal phone: ask the clinic's hours, book, reschedule and cancel an appointment
- [ ] Ask for a human: the conversation appears in *Conversations* as needing attention; staff can reply and hand back
- [ ] Send "chest pain": the emergency message is sent and the conversation is flagged
- [ ] Send "STOP": no reminders are sent afterwards
- [ ] Book an appointment for tomorrow and confirm the 24-hour reminder arrives
- [ ] A database backup has been taken on the server and restored once (the commands were verified in the Docker rehearsal)
- [ ] Privacy policy, clinic Data Processing Agreement and patient notice reviewed by a lawyer (see [SECURITY.md](SECURITY.md) §4)
