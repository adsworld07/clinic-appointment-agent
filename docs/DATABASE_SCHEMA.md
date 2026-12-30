# Database

PostgreSQL 16, managed with Prisma. The source of truth is [`schema.prisma`](../apps/api/prisma/schema.prisma) and the [migrations](../apps/api/prisma/migrations); the exclusion constraint, row-level security and permissions are in the migrations only.

- IDs are UUIDs. Times are stored in UTC and shown in the clinic's time zone. Money is in minor units (paise).
- Tables that hold a clinic's data have a `tenant_id` and forced row-level security. See [Keeping clinics apart](ARCHITECTURE.md#keeping-clinics-apart).

```mermaid
erDiagram
  tenants ||--o{ tenant_users : "has members"
  users ||--o{ tenant_users : "belongs to"
  tenants ||--o{ doctors : employs
  doctors ||--o{ doctor_availability : "weekly hours"
  doctors ||--o{ doctor_time_off : "leave"
  tenants ||--o{ patients : has
  patients ||--o{ patients : "family members"
  doctors ||--o{ appointments : attends
  patients ||--o{ appointments : books
  appointments ||--o{ appointment_events : history
  tenants ||--o| whatsapp_accounts : connects
  patients ||--o| conversations : "one per clinic"
  conversations ||--o{ messages : contains
  conversations ||--o{ handover_events : "handed to staff"
  tenants ||--o| ai_settings : configures
  tenants ||--o{ knowledge_items : "publishes answers"
```

| Area | Tables | Worth knowing |
|---|---|---|
| Accounts | `users`, `refresh_tokens`, `email_tokens`, `tenants`, `tenant_users`, `invitations` | Users are global and can belong to several clinics. Tokens are stored only as hashes |
| Clinic and doctors | `clinic_hours`, `clinic_holidays`, `doctors`, `doctor_availability`, `doctor_time_off` | Several rows for one weekday make a lunch break |
| Patients | `patients` | Unique on clinic, phone and `member_key`. Family members share the contact's phone and point to them with `contact_id`. The same person at two clinics is two records |
| Appointments | `appointments`, `appointment_events` | Overlaps are refused by [a constraint](ARCHITECTURE.md#preventing-double-bookings). Events are append-only |
| Messaging | `whatsapp_accounts`, `conversations`, `messages`, `webhook_events`, `wa_templates` | Access tokens are encrypted. `messages.wa_message_id` is unique. `messages.handled_at` is empty while a patient's message still waits for an answer. `conversations.pending_action` holds a proposal waiting for Confirm |
| Assistant | `ai_settings`, `knowledge_items`, `ai_usage_logs`, `handover_events` | Usage holds token counts, no message text |
| Notifications | `appointment_notifications` | Unique on appointment, kind and start time, so a reminder is sent once |
| Platform | `plans`, `rate_cards`, `audit_logs` | Plans hold limits only; there is no payment. The audit log is append-only |

## Roles

| Role | Used for | Row-level security |
|---|---|---|
| `clinic_app` | Everything done inside one clinic | Enforced. Cannot read login tokens, password hashes or raw webhooks, or change history |
| `clinic_admin` | Sign-in, membership checks, webhook routing, sweeps, platform admin | Bypassed |
| `clinic_migrator` | Owns the tables and runs migrations | Not used by the application |
