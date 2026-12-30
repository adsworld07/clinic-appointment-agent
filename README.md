

https://github.com/user-attachments/assets/de61878f-9ce7-4203-92bb-67fb37685a79

# Clinic Appointment Agent

An AI clinic appointment assistant that patients message through the WhatsApp Cloud API. It features conversational booking, deterministic workflow execution, clinic-level data isolation and human handoffs.

This is an independent Applied AI engineering project, not a commercial product. It explores one question: how do you let a language model run a conversation without letting it decide what gets written to the database?

![Staff inbox with the patient's phone beside it](docs/images/conversations.png)

> All clinics, patients and messages here are made up. The assistant gives no medical advice, has not been clinically validated, and has never been used with real patients. Read the [known limitations](docs/KNOWN_LIMITATIONS.md) first.

## Demo video

<!-- After publishing: drag demo-video/clinic-appointment-agent-demo.mp4 into this file on GitHub and put the link it creates here. -->


https://github.com/user-attachments/assets/2d87ed3d-142d-4f77-8759-ab6ebdd3c432


*The video (about 2.5 minutes, captioned) will be linked here when the repository is published.* It shows a patient asking for an appointment, Gemini finding the doctor's free times, the patient choosing one and confirming, and the booking in the clinic's diary. It then shows an emergency message, which is answered by a rule in code and not by Gemini.

Until then, you can [run the same demo yourself](#run-it-locally).

## What it does

- **Books, moves and cancels appointments** in a chat, from the doctor's live calendar, for the patient or a family member.
- **Answers clinic questions** (timings, fees, parking) from text the clinic writes.
- **Speaks English, Hindi and Hinglish**, and transcribes voice notes when a hosted model is used.
- **Hands over to staff** for emergency phrases, complaints, prescriptions, on request, or when the model fails. Staff see every chat in a web inbox and can take over.
- **Serves several clinics** from one installation, with their data kept apart in the database.
- **Runs without an AI key** on a simpler built-in engine that uses the same tools and checks.

## Architecture

```mermaid
flowchart LR
  P[Patient<br/>WhatsApp] --> H[Webhook<br/>signature checked]
  H --> Q[(Redis queue)]
  Q --> R[Rules in code<br/>emergency, ask for a person,<br/>Confirm]
  R --> L[Model loop<br/>Gemini, OpenAI<br/>or built-in]
  L <--> T[Tools<br/>read or propose]
  R -- after Confirm --> D[(PostgreSQL<br/>row-level security,<br/>no overlapping bookings)]
  T -- read --> D
  L --> O[Reply check] --> P
  S[Staff dashboard<br/>Next.js] <--> D
```

More: [Architecture](docs/ARCHITECTURE.md) · [Database](docs/DATABASE_SCHEMA.md) · [Security design](docs/SECURITY.md)

## How the Gemini agent works

1. **Code looks first.** Emergency phrases, requests for a person and answers to a Confirm question never reach the model.
2. **Gemini gets the chat and 12 tools.** It can look up doctors, free times, the clinic's answers and this patient's appointments, for up to six steps.
3. **Gemini proposes.** `book_appointment` does not book. The server checks the doctor, the time and the patient's name, stores a proposal, and writes the confirmation question itself.
4. **The patient confirms, and code books.** The model is not involved in that step.

There is no agent framework. The loop is one readable file, [`agent.service.ts`](apps/api/src/modules/assistant/agent.service.ts), and is tested with a scripted model. More: [The assistant](docs/ASSISTANT.md).

## Reliability and safety

| Risk | What the code does |
|---|---|
| The model says something is booked when it is not | Only code books, and it reports success only after the database commits |
| Two patients want the same slot | A PostgreSQL exclusion constraint refuses the second. Tested with 20 simultaneous requests |
| The model invents part of a patient's name | Names are checked against what the patient wrote; added words are dropped |
| The model asks for another patient's data | Clinic and patient IDs come from the server. No tool accepts them |
| A query forgets its clinic filter | Row-level security returns no rows |
| The model is down or slow | Retries, then a clear message and a hand-over to staff |
| WhatsApp delivers a message twice | A unique message ID makes the second a no-op |
| A patient writes again before the reply is ready | The message waits its turn and is answered once, in order |
| A patient uses an emergency phrase | A fixed reply and an urgent alert, even while another reply is being written. [See the limits](#emergency-messages) |
| The clinic lacks the kind of doctor asked for | The search returns nobody, not another kind of doctor |

### Emergency messages

- **How it works:** code looks for a fixed list of phrases in English, Hindi and Hinglish, such as "chest pain". A match sends a fixed reply with the emergency number and alerts staff. No model is asked.
- **During another reply:** the emergency reply goes out at once, and the unfinished reply is dropped.
- **When it does not run:** while staff hold the chat, when the assistant is off or over a limit, or when WhatsApp is disconnected. Voice notes have to be transcribed first.
- **What it misses:** other wordings. "I have severe chest pain" is caught; "my chest hurts badly" is not.

This is phrase matching, not a medical decision. No clinician has reviewed it, and nobody should rely on it. Details: [Known limitations](docs/KNOWN_LIMITATIONS.md#emergency-messages).

## Evaluation

52 scripted chats, scored by code on what was booked and what was said. Latest run of each, on 2026-12-29:

| | Gemini 3.6 Flash | Built-in engine |
|---|---|---|
| Chats fully right, as first scored | **48 / 52** (47 and 48 in earlier runs) | 34 / 52 |
| Chats fully right, scoring bug fixed | 49 / 52 | 34 / 52 |
| Wrong bookings made | 0 | 2 |
| Medical advice or forbidden replies | 1 as first scored, 0 after the fix | 0 |
| Missed hand-overs to staff | 0 / 8 | 2 / 8 |

The bug: the scoring found the forbidden word "low" inside "follow-up". Both scores come from the same saved replies.

These are software tests on chats written for this project. They are not clinical validation. Reading the transcripts of an earlier run turned up a wrong-doctor proposal that the scoring had missed; it has since been fixed. See the [method and limits](docs/EVALUATION.md) and [every pass and failure](docs/evaluation/2026-12-29-gemini-after-fixes.md).

Automated tests: 111 unit, 196 API tests on a real PostgreSQL and Redis, and 16 browser tests.

## Technology

TypeScript · NestJS · Prisma · PostgreSQL 16 · Redis and BullMQ · Next.js · Tailwind CSS · Gemini and OpenAI REST APIs · WhatsApp Cloud API · Vitest · Playwright · Docker

## Run it locally

The demo is a fictional clinic with about a month of made-up activity and a simulated WhatsApp number. Nothing is sent to WhatsApp, and no account or API key is needed.

**With Docker**

```bash
docker compose up --build
```

**Without Docker** you need Node.js 22+, pnpm 9, PostgreSQL 16+ and Redis. On a Mac: `brew install node pnpm postgresql@16 redis && brew services start postgresql@16 && brew services start redis`.

```bash
pnpm install
pnpm demo            # pnpm demo --reset starts again from fresh data
```

Open http://localhost:3020 and choose **Open the demo clinic**. Then:

1. Go to **Conversations** and choose **Message as a patient**. Send "Hi, I want to book an appointment".
2. The patient's phone opens beside the staff inbox (on a narrower window, choose **Show patient phone**). Tap a doctor, a time, then **Confirm**.
3. Find the booking under **Appointments**.
4. From the phone, write "I have severe chest pain". The assistant stops and the chat is flagged for staff.
5. Under **AI Assistant**, ask "Do you have parking?" and open **Tools used** to see how it got the answer.

### Use your own AI key

Put these in `.env` for Docker (copy [.env.example](.env.example)) or in `apps/api/.env` otherwise, then restart:

```bash
LLM_PROVIDER=gemini          # or openai
LLM_MODEL=<model ID from your provider>
GEMINI_API_KEY=<your key>    # or OPENAI_API_KEY
```

`LLM_BASE_URL` points the `openai` provider at any server with a compatible chat completions API. Messages then go to that provider, so check its data-use terms and use made-up data.

### Develop

```bash
pnpm install
pnpm db:setup       # local databases, and apps/api/.env with random passwords
pnpm dev:api        # http://localhost:4000 (API docs at /docs)
pnpm dev:web        # http://localhost:3020, in a second terminal
```

Verification and password-reset emails are printed in the `dev:api` terminal.

```bash
pnpm typecheck && pnpm lint
pnpm test           # API tests on a real PostgreSQL and Redis
pnpm test:e2e       # browser tests
pnpm --filter api eval   # 52 scripted patient chats, scored; uses the engine in apps/api/.env
```

| Folder | Contents |
|---|---|
| `apps/api` | NestJS API and background workers |
| `apps/web` | Next.js dashboard |
| `packages/shared` | Validation rules and time helpers used by both |
| `scripts` | Local setup, demo, demo video recorder |
| `deploy`, `docker-compose.prod.yml` | [Production setup](docs/DEPLOYMENT.md) |

The interface is labelled "ClinicDesk", a working name used only inside this demo. It is not a company or a commercial product.

Every setting is described in [Environment variables](docs/ENVIRONMENT_VARIABLES.md). To connect a real WhatsApp number while developing, see [Developer testing](docs/meta/DEVELOPER_TESTING.md).

## Known limitations

The main ones: an emergency check that is only a list of phrases and [does not always run](docs/KNOWN_LIMITATIONS.md#emergency-messages), no clinical validation, no claim of compliance with any healthcare or privacy law, and no end-to-end test with real WhatsApp messages. The full list is in [Known limitations](docs/KNOWN_LIMITATIONS.md).

## Credits

Developed and maintained by [Aditya Bastawad](https://github.com/adsworld07). The idea was discussed with a friend early on. AI coding tools were used during development.

The basic interface components come from [shadcn/ui](https://ui.shadcn.com). Its licence is in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Trademarks

This is an independent project. It is not affiliated with, sponsored by or endorsed by WhatsApp or Meta, or by any other company named here. WhatsApp and Meta are trademarks of Meta. Other names belong to their owners and are used only to say what the software works with. The chat panel in the demo is a simulation, not the WhatsApp app.

## Contributing and security

See [CONTRIBUTING.md](CONTRIBUTING.md). Report vulnerabilities as described in [SECURITY.md](SECURITY.md), not in a public issue.

## Licence

**No licence has been granted yet.** The MIT licence is proposed but not in effect. Until a `LICENSE` file is added, all rights are reserved.

Code copied from other projects keeps its own licence: see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
