# Architecture

One NestJS application, one Next.js dashboard, PostgreSQL and Redis. Many clinics share the same installation and database.

- How the assistant itself works: [ASSISTANT.md](ASSISTANT.md)
- Tables: [DATABASE_SCHEMA.md](DATABASE_SCHEMA.md)
- What does not work yet: [KNOWN_LIMITATIONS.md](KNOWN_LIMITATIONS.md)

## System

```mermaid
flowchart LR
  P[Patient on WhatsApp] <--> M[Meta WhatsApp Cloud API]
  S[Clinic staff in a browser] <--> W[Next.js dashboard]
  M -- signed webhook --> A
  W -- REST --> A
  subgraph API["NestJS application"]
    A[HTTP API] --> Q[(Redis, BullMQ)]
    Q --> K[Workers]
    K --> G[Assistant]
  end
  G <--> L[Gemini, OpenAI or built-in engine]
  A --> D[(PostgreSQL)]
  K --> D
  K -- replies, reminders --> M
```

The API and the workers are the same code. `RUN_WORKERS=false` turns the workers off in a process, so they can run separately.

In the demo and the tests, a mock transport stands in for Meta. Simulated messages enter just after the signature check and follow the same path from there.

| Folder in `apps/api/src/modules` | Responsibility |
|---|---|
| `whatsapp` | Webhook, message intake, sending, templates, connecting a number |
| `assistant` | The turn processor, agent loop, tools, safety rules and model adapters |
| `appointments`, `doctors` | Free times, booking, moving, cancelling, working hours |
| `conversations` | Inbox, hand-over to staff and back, staff alerts |
| `patients`, `privacy` | Records, family members, export, erasure, retention |
| `notifications` | Confirmations, reminders and follow-ups |
| `auth`, `team`, `tenants`, `admin`, `billing` | Sign-in, roles, clinic settings, platform admin, plan limits |

## From a WhatsApp message to a reply

```mermaid
sequenceDiagram
  participant M as Meta
  participant A as Webhook
  participant W as Workers
  participant D as PostgreSQL
  participant G as Assistant
  M->>A: POST, X-Hub-Signature-256
  A->>A: Check the HMAC over the raw body
  A->>D: Store the raw event
  A-->>M: 200, before any processing
  W->>D: Find the clinic by the number written to
  W->>D: Save patient, conversation and message (duplicates ignored)
  W->>W: Emergency phrase? Reply and alert staff now
  W->>W: Otherwise take the lock for this conversation
  W->>G: Last 20 messages and any pending action
  G-->>W: Reply, new pending action, hand-over
  W->>M: Send, retried with backoff
```

1. **Accept.** A missing or wrong signature gets a 401. A valid event is stored and queued, and Meta gets its answer at once.
2. **Route.** The clinic is found by `phone_number_id`, the number the patient wrote *to*. The sender's number never decides it.
3. **Save.** Patient, conversation and message are written in one transaction. `wa_message_id` is unique, so a repeated delivery changes nothing.
4. **Decide whether to answer.** The assistant stays silent when staff hold the chat, the assistant is off, the plan's monthly limit is reached, or it has sent 40 messages in that chat within an hour. In each case the chat is flagged or staff are alerted.
5. **Answer.** See [ASSISTANT.md](ASSISTANT.md).

### Messages that arrive during a reply

A model can take several seconds, and patients keep typing. [`turn.processor.ts`](../apps/api/src/modules/assistant/turn.processor.ts) handles that with two locks and one column:

- **One reply is written at a time per chat.** A message that arrives meanwhile goes back to the queue and is looked at again every half second. This does not use up its retries.
- **`messages.handled_at`** is set when a message has been answered or left to staff. It decides what still needs an answer, so nothing is skipped and a repeated job does nothing.
- **Waiting messages are answered together, oldest first.** A button tap, a "yes" to an open question or a request for staff gets a turn of its own.
- **An emergency phrase does not wait.** It is matched against a fixed list before the reply lock, without a model. The fixed reply goes out under a second, short lock that is held only while sending. The check is skipped when the assistant may not answer at all (step 4 above), and it [misses many wordings](KNOWN_LIMITATIONS.md#emergency-messages).
- **A reply is checked again before it is sent.** If an emergency or a member of staff has taken over the chat, it is dropped. The one exception is the result of a booking the patient had already confirmed.
- **A typed "yes" counts only if it was written after the question was sent.**

Tested in [`waiting-messages.e2e-spec.ts`](../apps/api/test/waiting-messages.e2e-spec.ts), including chest pain reported one second after another message.

## Keeping clinics apart

```mermaid
flowchart LR
  R[Request with X-Tenant-Id] --> G{Is the user a member<br/>of this clinic?}
  G -- no --> N[404, as if it did not exist]
  G -- yes --> F["forTenant(id): sets app.tenant_id<br/>inside the transaction"]
  F --> P{Row-level security:<br/>tenant_id = app.tenant_id}
  P -- match --> OK[Rows]
  P -- no match --> E[No rows; writes refused]
```

1. **Request.** `TenantGuard` checks membership and role on the server. The clinic ID in the header is only a request; a clinic the user does not belong to looks like one that does not exist.
2. **Queries.** Clinic data is read through `forTenant()` or `tenantTx()`, which set `app.tenant_id` for that transaction. Queries also filter by `tenant_id` themselves.
3. **Database.** Clinic tables have forced row-level security. The application connects as `clinic_app`, which cannot bypass it. With no clinic set, it sees no rows, so a forgotten filter returns nothing instead of another clinic's data.
4. **Foreign keys** include `tenant_id`, so an appointment cannot point at another clinic's doctor or patient.

A second role, `clinic_admin`, bypasses row-level security. It is used where no clinic is known yet or the work spans clinics: sign-in, membership checks, webhook routing, background sweeps and platform admin screens. Code on that connection has only its own filters to rely on.

Tested in [`tenant-isolation.e2e-spec.ts`](../apps/api/test/tenant-isolation.e2e-spec.ts), including an unfiltered query with clinic A set and a write into clinic B.

## Preventing double bookings

Checking that a time is free and then inserting leaves a gap in which someone else can book. PostgreSQL closes it:

```sql
ALTER TABLE "appointments" ADD CONSTRAINT appointments_no_overlap
  EXCLUDE USING gist (
    doctor_id WITH =,
    tstzrange(starts_at, ends_at, '[)') WITH &&
  ) WHERE (status IN ('PENDING', 'CONFIRMED'));
```

- Two active appointments for one doctor cannot overlap, whichever code path creates them.
- The service also checks the time against working hours, breaks, leave and holidays, inside the same transaction as the insert.
- If the constraint refuses a booking, the patient is told the time was just taken and offered others.
- Moving an appointment creates a new row and marks the old one `RESCHEDULED`, so history is kept.

[`appointments.e2e-spec.ts`](../apps/api/test/appointments.e2e-spec.ts) sends 20 simultaneous requests for one slot and expects exactly one to succeed.

## When something fails

| Failure | What happens |
|---|---|
| Meta delivers the same message twice | The unique message ID makes the second a no-op |
| The process stops between accepting and handling | The job is in Redis and the raw event in PostgreSQL. This depends on Redis being persistent |
| Sending to WhatsApp fails for a passing reason | Up to 5 attempts with exponential backoff |
| The model times out (30 s), or answers 429 or 5xx | The turn is tried up to 3 times, then the patient is told staff will reply and the chat is handed over |
| The model returns an empty answer | Asked once more, then treated as above |
| The model keeps calling tools | Stopped after 6 steps and handed to staff |
| A patient reports an emergency while a reply is being written | The fixed emergency reply goes out at once and the unfinished reply is dropped |
| Two workers pick up the same chat | A Redis lock allows one reply at a time per conversation; the other message waits its turn |
| A message cannot be answered after 3 tries | The chat is flagged for staff |
| A patient confirms after the time was taken | The booking is refused and other times are offered |
| A reminder job runs twice | A unique row per appointment, kind and start time is claimed before sending |
| WhatsApp access is revoked | Messages still arrive and staff see a "needs reconnecting" notice. Replies wait |

## Messages the clinic starts

WhatsApp allows free text only within 24 hours of the patient's last message. After that the app sends an approved template, and never to a patient who opted out. A sweep every five minutes finds appointments due a reminder at 24 hours and 2 hours.

## Choices and their cost

| Choice | Why | Cost |
|---|---|---|
| One application, not services | One deployment and simple transactions | API and workers are released together |
| Shared tables with row-level security, not a database per clinic | Simple migrations; isolation does not depend on remembering a filter | Every clinic query runs in a transaction, and one role that bypasses it must be used carefully |
| An exclusion constraint, not application locks | Holds for every code path | Tied to PostgreSQL |
| Own agent loop, not a framework | The whole loop is in one file and can be tested with a scripted model | Provider features have to be added by hand |
| Keyword search over clinic answers, not vectors | A clinic has a few pages of answers, usually small enough to put in the prompt | Different wording can miss once there is too much to fit |
