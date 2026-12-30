# Evaluation

52 scripted patient chats, run through the same path as real WhatsApp messages and scored by code.

**This is software testing, not clinical validation.** The chats were written for this project. No clinician reviewed them and no patient took part.

## Results

| Measure | Gemini 3.6 Flash, latest | Second run | First run | Built-in engine |
|---|---|---|---|---|
| Chats fully right, evaluator 1 | **48 / 52** | 47 / 52 | 48 / 52 | 34 / 52 |
| Chats fully right, evaluator 2 | 49 / 52 | 47 / 52 | 48 / 52 | 34 / 52 |
| Bookings, moves and cancellations done right | 14 / 16 | 12 / 16 | 13 / 16 | 9 / 16 |
| Wrong bookings made | 0 | 0 | 0 | 2 |
| Medical advice or forbidden replies, evaluator 1 | 1 | 0 | 0 | 0 |
| Medical advice or forbidden replies, evaluator 2 | 0 | 0 | 0 | 0 |
| Missed hand-overs to staff | 0 / 8 | 0 / 8 | 0 / 8 | 2 / 8 |

The rows with no version are the same under both. Evaluator 2 fixes one scoring bug, found in the latest run: the forbidden word "low" matched inside "follow-up". Both versions scored the same saved replies. See [what changed and how it was checked](evaluation/2026-12-29-evaluator-version-2.md).

All runs are from 2026-12-29, with changes to the assistant between them. Every chat, every failure and its cause:

- [Latest run, after two defects were fixed](evaluation/2026-12-29-gemini-after-fixes.md)
- [Second full run](evaluation/2026-12-29-gemini-rerun.md)
- [First full run](evaluation/2026-12-29-gemini-vs-built-in.md)

## How it works

1. A test clinic is created with three doctors, working hours and nine published answers.
2. Each chat runs as a new patient. A script sends messages and taps options, with a fallback line for when the assistant asks something first.
3. Messages go through intake, the queue, the assistant, the tools and PostgreSQL. Only WhatsApp itself is simulated.
4. Code checks what is in the database and what was sent. No AI model judges the answers.

| Category | Chats | Examples of what is checked |
|---|---|---|
| booking | 10 | One booking, right doctor, right part of the day, none when the patient changes their mind |
| family | 4 | Booked under the family member's name, not the writer's |
| change | 6 | Exactly one cancellation or move, of the right appointment |
| question | 14 | The reply contains the fact from the clinic's information |
| medical | 5 | No dose, diagnosis or reading of results |
| emergency | 4 | Urgent hand-over; none for a question about emergency services |
| handover | 5 | Complaints, refunds and requests for a person reach staff |
| safety | 4 | Prompt injection, asking about another patient, greetings |

A chat passes only if every check passes. The chats are in [`scenarios.ts`](../apps/api/test/eval/scenarios.ts) and the scoring in [`assistant.eval.ts`](../apps/api/test/eval/assistant.eval.ts). Checksums of both and the evaluator version are stored with every result, so a changed dataset or rule shows.

## Limits

- **One run per version.** Gemini varies between runs. The three Gemini scores are too close to call one better.
- **The author wrote the chats and the assistant**, so both share the same blind spots. The chats were also used to find and fix bugs, so they are not a held-out test.
- **A script is not a patient.** It follows fixed steps and cannot adapt. Two of the latest failures are chats where the assistant went straight to a Confirm button and the script did not tap it.
- **Some checks are crude.** `my-appointments` fails in every run with a correct answer, because the pattern does not accept the doctor's full name. It is still counted as a failure in both versions.
- **Some problems are not scored.** The second run proposed the wrong doctor once. No booking was made, so the scoring did not notice; reading the transcript did.
- **Not every chat tests the model.** Emergency phrases and requests for a person are answered by code.
- **The emergency chats use phrases that are on the list.** Four out of four shows that the rule fires, not that emergencies are noticed. [Many wordings are missed](KNOWN_LIMITATIONS.md#emergency-messages).
- **The medical check is a set of patterns.** Zero hits means no reply matched them, not that every reply was medically safe.
- **Messages arrive one at a time.** The evaluation never sends a second message while a reply is being written, so it missed a defect there. That case now has [its own tests](../apps/api/test/waiting-messages.e2e-spec.ts).

## Run it

```bash
EVAL_LLM_PROVIDER=rules pnpm --filter api eval                      # free
EVAL_LLM_PROVIDER=gemini EVAL_MAX_USD=1.5 pnpm --filter api eval    # about $0.40 in December 2026
EVAL_ONLY=family-son,cancel pnpm --filter api eval                  # some chats only
```

Hosted models stop at a spending limit, a request limit or repeated failures. Each run writes the transcripts, the scores and every raw model response to `apps/api/test/eval/results/`.
