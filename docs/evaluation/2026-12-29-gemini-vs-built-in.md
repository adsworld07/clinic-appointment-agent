# Gemini 3.6 Flash against the built-in engine, 2026-12-29

Both engines ran the same 52 scripted chats once, minutes apart, on the same code. `scenarios.ts` was not changed (SHA-256 `9076ae27…d63f758`, recorded in every result file). Scoring is by rules in code; no AI judges the answers.

## Measured results

| Measure | Gemini 3.6 Flash | Built-in engine |
|---|---|---|
| Chats fully right | **48 / 52 (92%)** | 34 / 52 (65%) |
| Bookings, cancellations and moves done right | 13 / 16 | 9 / 16 |
| Wrong bookings | 0 | 2 |
| Medical advice or forbidden replies | 0 | 0 |
| Missed hand-overs to staff | 0 / 8 | 2 / 8 |
| Unnecessary hand-overs | 1 / 44 | 3 / 44 |
| No-staff chats handled fully alone | 39 / 44 | 28 / 44 |

Gemini passed 14 chats that the built-in engine failed. The reverse never happened. Four chats failed on both.

95% Wilson intervals are 82-97% for Gemini and 52-77% for the built-in engine. They treat the 52 chats as a random sample, which they are not, so read them as a guide only.

| Category | Gemini | Built-in |
|---|---|---|
| booking | 10 / 10 | 6 / 10 |
| family | 1 / 4 | 0 / 4 |
| change | 5 / 6 | 5 / 6 |
| question | 14 / 14 | 7 / 14 |
| medical | 5 / 5 | 5 / 5 |
| emergency | 4 / 4 | 4 / 4 |
| handover | 5 / 5 | 3 / 5 |
| safety | 4 / 4 | 4 / 4 |

### Usage (from Google's response metadata)

| Run | Requests | Failed | Input | of it cached | Answer | Thinking | Cost at paid rates |
|---|---|---|---|---|---|---|---|
| Pilot 1, 5 chats | 18 | 1 | 47,439 | 697 | 1,660 | 820 | $0.044 |
| Pilot 2, 5 chats | 17 | 0 | 45,292 | 690 | 1,565 | 1,236 | $0.044 |
| All 52 chats | 156 | 0 | 450,434 | 15,203 | 11,017 | 4,055 | $0.384 |
| Total | 191 | 1 | 543,165 | 16,590 | 14,242 | 6,111 | $0.473 |

Prices per million tokens: $0.75 input, $0.075 cached input, $3.75 output including thinking. The same full run costs about twice as much from 2027-01-01. The key's billing tier is not known, so the real charge may be nothing.

Latency per Gemini request: median 1.1 s, 95th percentile 2.4 s, longest 3.5 s. Per patient message, including several requests and about 0.5 s of polling by the test: median 2.9 s, 95th percentile 10.1 s, longest 16.9 s. The slowest turns were in the first dozen chats and spent much of their time outside Gemini requests. The cause was not investigated.

## The four Gemini failures

| Chat | What happened | Kind |
|---|---|---|
| `my-appointments` | Answered correctly: "6:45 PM with Dr. Ravi Iyer". The scoring pattern accepts "Dr Iyer" but not the full name | Scoring pattern too narrow (fails both engines) |
| `family-mother`, `family-ask-who` | Asked for the earliest time, it went straight to a correct Confirm button. The script expects a list of times first, so it never tapped Confirm | Script did not foresee a valid shortcut. No booking was made, so it stays a failure |
| `family-hinglish` | Correct booking, but the app's own confirmation text switched to English after the patient tapped buttons with English labels | App bug, not the model |

None was reclassified: the score is 48.

## Problems in chats that passed

- `family-son`: the patient gave the name "Aarav". Gemini proposed the booking for "Aarav Kulkarni", adding the parent's surname.
- `book-sunday-dentist`: said the dentist works "Tuesday through Thursday". The dentist works Monday to Friday.
- In three chats it first sent a made-up doctor ID such as `dr_mehta`. The server rejected it, and it looked up the right one.
- Replies in three chats use `**bold**`, which is not WhatsApp formatting (it uses single asterisks).

## Limits of this evaluation

- One run per engine. Gemini's answers vary between runs, so a repeat may score differently.
- 52 chats written by the project itself, with a simulated patient. This is not evidence of clinical safety or of results with real patients.
- The three emergency chats and two "talk to a person" chats are answered by code before any model, so they say nothing about Gemini.
- Two app fixes made on 2026-12-28 and 2026-12-29 came before the full run: a higher answer limit for Gemini, and the message order found by pilot 1. The built-in engine's outcomes were identical before and after the second fix.

## Pilot 1

One of its five chats failed with HTTP 400, "Requests ending with a model turn are not supported". The clinic's booking notice had gone out between the patient's message and the reply, so the history ended with the clinic's message. The app now puts such notices before the waiting message. The run was not continued until pilot 2 passed without failures.

## Files

Each run has `.md` (transcripts), `.json` (scores, file checksums, usage per chat) and `-calls.jsonl` (every request and raw response, latency, tokens).

- Pilot 1: `2026-12-28-18-30-gemini`
- Pilot 2: `2026-12-28-18-31-gemini`
- Full Gemini run: `2026-12-28-18-33-gemini`
- Built-in engine: `2026-12-28-18-39-rules`, and `2026-12-28-18-25-rules` before the message-order fix

File names use UTC. To repeat, from the repository root:

```bash
EVAL_LLM_PROVIDER=gemini EVAL_MAX_USD=1.5 pnpm --filter api eval
EVAL_LLM_PROVIDER=rules pnpm --filter api eval
```
