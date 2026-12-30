# Security design

✅ = built and covered by tests. Unmarked items are advice for whoever runs it.

> No independent security review has been done, and these controls do **not** make an installation compliant with any privacy or healthcare law. See [Known limitations](KNOWN_LIMITATIONS.md).

## 1. Threat summary

| Threat | Main controls |
|---|---|
| Clinic A sees Clinic B's data | ✅ Tenant guard, tenant-scoped data layer, Postgres RLS (FORCE), isolation tests |
| Stolen WhatsApp access tokens | ✅ AES-256-GCM encryption at rest with the key outside the DB; tokens never sent to the browser or logs |
| Forged webhooks | ✅ `X-Hub-Signature-256` HMAC verification with the app secret; constant-time compare; reject on failure |
| Webhook replay / duplicates | ✅ Unique `wa_message_id`; a repeated delivery changes nothing |
| AI misuse (prompt injection, data exfiltration, medical advice) | ✅ Fixed tool list, server-injected tenant/patient IDs, checked arguments, patient names checked against what the patient wrote, confirmation gate, output guards, no raw DB access |
| Account takeover | ✅ argon2id hashing, ✅ login rate limits and lockout, ✅ email verification, ✅ rotating refresh tokens in httpOnly/Secure/SameSite cookies; ✅ optional two-step login (authenticator app, RFC 6238) for every user, with 8 one-time recovery codes; wrong codes count toward lockout, codes cannot be reused, a password reset does not bypass it, and the authenticator secret is encrypted with `ENCRYPTION_KEY` |
| Staff abuse | ✅ Role-based permissions, ✅ append-only audit log (DB refuses UPDATE/DELETE) of changes to clinic settings, doctors, team, patients, exports and erasures. Appointment changes have their own append-only history. Viewing conversations is not logged yet |
| Injection / XSS / CSRF | ✅ Prisma parameterised queries, Zod validation of API request bodies, React escaping, security headers (helmet), SameSite=strict cookies + required `X-Requested-With` header on cookie-authenticated endpoints |
| Denial of service / cost blow-up | ✅ Per-IP rate limits (stricter on login and the assistant test chat), ✅ max 40 assistant replies per conversation per hour, ✅ max 6 tool steps per turn, ✅ plan limits on conversations per month, 200 KB request size limit. Spend alerting: not built |
| Secrets leakage | ✅ Environment variables / platform secrets manager only; `.env` git-ignored. Automated secret scanning: not set up |

## 2. Data minimisation for the AI

- The LLM receives: the clinic's information, doctors and published answers, the last 20 messages of the chat, the patient's **name as stored**, their family members' names and relations, and upcoming appointments when it looks them up. Voice notes are sent for transcription.
- The app does not add dates of birth, phone numbers, other patients' data or staff notes. Anything the patient types in the chat is sent as written.
- The AI does not ask for symptoms. A short optional "reason for visit" is stored on the appointment, but the AI is instructed not to probe for medical details.
- Use LLM API tiers whose terms say inputs are **not used for training**. Verify each provider's data-use and retention terms before go-live. Prefer paid API tiers: free tiers may allow training on inputs.

## 3. Data retention

✅ Each clinic sets message retention (30–3650 days; by default messages are kept until the clinic chooses a period); a nightly job at 03:30 UTC removes message text older than that, and deletes raw webhook records older than 30 days. Patient media is never copied to our storage: staff view it through the API while Meta still has it. With a hosted AI model, voice notes are sent to that provider to be transcribed, and the transcript is stored as message text.

✅ **Patient rights:** owners/admins can export a patient's data (JSON) and erase a patient. Erasure cancels upcoming appointments, removes message text, the visit reason, the patient's name, phone and details, and raw webhook records containing the phone number. Appointment rows and usage counters remain without identifying details. Owners can export the whole clinic's data. Exports and erasures are audit-logged.

Note: the append-only appointment history (`appointment_events`) keeps who changed what and when; it does not hold message text.

✅ **Plans and rate cards** are editable only by the platform admin; the clinic database role cannot write them.

## 4. Privacy and healthcare law

Not reviewed by a lawyer. Anyone running this with real patients is responsible for the law that applies to them, for agreements with the providers that process the data (Meta, the model provider, hosting, email), and for how children's data is handled.

✅ Before the assistant's first reply, a new patient is told that an automated assistant is answering, that it gives no medical advice, and how to reach staff or stop reminders. The `/privacy` and `/terms` pages are drafts.

## 5. Operational security
- ✅ Least-privilege DB roles: `clinic_app` (RLS enforced, cannot read login tokens, password hashes, authenticator secrets or recovery codes; it may read only names, emails and similar user columns), `clinic_admin` (RLS bypass, used for login, membership checks, webhook routing, background sweeps and the platform admin area), `clinic_migrator` (owns tables, runs migrations).
- ✅ Refresh tokens rotate on every use; replaying an old token (outside a 15-second multi-tab grace window) logs out the whole session. Tokens are stored only as SHA-256 hashes.
- ✅ Logs never contain passwords, tokens, cookies or request bodies.
- ✅ CORS: only the dashboard's own address may call the API in production.
- ✅ WhatsApp tokens and number PINs are encrypted with `ENCRYPTION_KEY` and never sent to the browser.
- Daily automated backups with point-in-time recovery on managed Postgres; quarterly restore test.
- Run `pnpm audit` before each release, and switch on Dependabot and secret scanning in GitHub. Neither runs in CI today.
- Production access limited to named individuals with 2FA on every provider account (Meta, hosting, GitHub, LLM, email).
