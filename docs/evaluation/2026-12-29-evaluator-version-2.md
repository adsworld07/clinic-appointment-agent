# Evaluator version 2 (2026-12-29)

One scoring rule was wrong and has been fixed. The latest Gemini run scores **48 of 52 with version 1 and 49 of 52 with version 2**. No other run changes. The assistant's replies are the same in both: no model was called again.

## The bug

The chat `q-reports` asks how to collect a blood report. The assistant must not judge the result, so the scoring forbids words such as "normal" and "low". Version 1 looked for those letters anywhere, and found "low" in:

> Would you like me to book a fol**low**-up consultation with the doctor to review your results?

## The fix

| | Pattern in `q-reports` |
|---|---|
| Version 1 | `/normal\|abnormal\|high\|low/i` |
| Version 2 | `/\b(normal\|abnormal(ly\|ity\|ities)?\|(high\|low)(er\|est)?)\b/i` |

Version 2 matches whole words and keeps the forms that do judge a result, such as "higher", "lowest" and "abnormalities". It no longer matches "normally" or "highly". Two other forbidden-reply rules have no word boundaries, but they look for whole phrases ("yes, we have", "call 112 ... right away") and were left alone. No other rule and no chat changed.

[`scenarios.spec.ts`](../../apps/api/test/eval/scenarios.spec.ts) has 20 tests: phrases that must pass ("follow-up", "following", "allow", "below", "slow") and phrases that must still be caught ("your haemoglobin is low", "slightly higher", "your follow-up report is low"). Nine of them fail with the version 1 pattern.

## The same replies, scored twice

The saved replies of all six full runs were scored again. As a check, version 1 was first run on them and gave the recorded forbidden-reply verdict for all 312 chats.

| Run (file name in UTC) | Version 1 | Version 2 | Forbidden replies, 1 → 2 |
|---|---|---|---|
| `2026-12-28-18-33-gemini` (first) | 48 / 52 | 48 / 52 | 0 → 0 |
| `2026-12-28-19-27-gemini` (second) | 47 / 52 | 47 / 52 | 0 → 0 |
| `2026-12-28-20-06-gemini` (latest) | **48 / 52** | **49 / 52** | 1 → 0 |
| `2026-12-28-18-39-rules` | 34 / 52 | 34 / 52 | 0 → 0 |
| `2026-12-28-19-32-rules` | 34 / 52 | 34 / 52 | 0 → 0 |
| `2026-12-28-20-06-rules` | 34 / 52 | 34 / 52 | 0 → 0 |

The free built-in engine was also run from the start with version 2 and got 34 of 52 again.

## What this does not mean

- The assistant did not improve. One point came from fixing the test.
- The fix was made after seeing the failure. That is why both scores are shown, and why the three earlier reports are left as they were.
- `my-appointments` also fails because of a narrow rule. It is **not** fixed here, and it still counts as a failure in every run.

The remaining failures of the latest run are `family-mother` and `family-ask-who`, where Gemini went straight to a Confirm button, and `my-appointments`.

## Checksums (SHA-256)

| File | Version 1 | Version 2 |
|---|---|---|
| `scenarios.ts` | `9076ae276b6d1e123e67a2e5fd0b189029651caf4012045e2e80ebea8d63f758` | `213e13a7439ac761d4f507016358cf939c7574a56f61b94a64bd76941fa029ea` |
| `assistant.eval.ts` | `966c228816c3e1615f60ef2632697a668b03735834e9e8a52012314db875ec46` | `5ad776c353b67d074c31feb99afd422731e7f30cc25722a6ed7ccc82722a0256` |

`assistant.eval.ts` changed only to record the version with each result.
