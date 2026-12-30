# Known limitations

This is an engineering portfolio project. It has never been used with real patients and is not ready to be.

## Emergency messages

The app compares messages with a fixed list of phrases and sends a fixed reply. It makes no medical decision, and no clinician has reviewed the list. **Do not rely on it to notice an emergency.**

**It misses emergencies worded differently.** Checked on 2026-12-29:

| Message | Result |
|---|---|
| "I have severe chest pain" | Caught |
| "my chest hurts badly", "pain in my chest", "cheast pain" | **Missed** |
| "he collapsed", "he is not responding", "my baby is turning blue" | **Missed** |
| Any language other than English, Hindi or Hinglish | **Missed** |
| "I do not have chest pain", "I had chest pain last year" | False alarm |

A message is also checked on its own, so an emergency described across two messages can be missed. Missed messages go to the model, which is told to look out for emergencies but may not. The built-in engine has no such second chance.

**It does not run when the assistant may not answer:**

| Situation | What staff see |
|---|---|
| Staff already hold the chat | An ordinary alert, not marked urgent, and at most one every 10 minutes per chat. **There may be no alert** |
| The assistant is switched off, or the clinic's monthly limit is reached | The chat is flagged, not marked urgent |
| The assistant has sent 40 messages in the chat within an hour | The chat is handed over, not marked urgent |
| WhatsApp is disconnected | The chat is flagged. No reply can be sent |

In all of these the patient gets no emergency reply. The 10-minute limit on alerts applies to every row; only urgent alerts are always sent.

**It can be delayed:**

- Voice notes have to be turned into text first, and they wait for a reply already being written. Without a hosted model they cannot be read at all; staff are asked to listen.
- Photos and documents are not read.
- Each API process handles five patient messages at a time. If five chats are waiting for the model, an emergency in a sixth waits for one of them.

**The question before it goes unanswered.** If a patient asks something and then reports an emergency, the assistant drops its answer and leaves the chat to staff.

## Not verified

- **Nothing here is clinically validated.** No clinician has reviewed the emergency phrases, the fixed replies or the check on the assistant's own replies, which is also a list of patterns.
- **No regulatory compliance is claimed** (for example India's DPDP Act, HIPAA or GDPR). The privacy policy and terms pages are drafts.
- **Assistant quality is measured only on scripted chats** written for this project: 48 of 52 right with Gemini 3.6 Flash in the latest run as first scored, 49 after a scoring bug was fixed. See [Evaluation](EVALUATION.md). OpenAI models have not been scored.
- **Real WhatsApp messages have not been exchanged end to end.** Token checks, webhook verification and template submission were confirmed with Meta's developer test number. Sending and receiving patient messages is tested against a simulated Meta server.
- **No independent security review, load test or long-running deployment.**

## Assistant

- **Kinds of doctor come from a fixed list** of common specialties and everyday words in English, Hinglish and some Hindi ([`specialties.ts`](../apps/api/src/modules/doctors/specialties.ts)). A word outside it matches only a doctor whose profile uses the same word. Otherwise the search finds nobody, even if a suitable doctor works there.
- **The rule against offering another kind of doctor is enforced for one reply at a time.** After a search for a specialty the clinic lacks, code refuses times and bookings with other doctors in that reply. In later replies, and in what the model writes, it is only an instruction to the model.
- Two messages sent to a patient within the same moment can arrive in the wrong order. The app does not wait for WhatsApp to deliver one before sending the next.
- When a patient asks for the earliest time, Gemini often goes straight to a Confirm button instead of offering times.
- It sometimes writes `**bold**`, which WhatsApp shows as asterisks.
- It accepts a new name only as the patient wrote it in the last 20 messages. A misspelling, by the patient or by voice transcription, stays until staff correct it.
- Fixed messages are in English, Hindi and Hinglish. Some button labels are English in every language.
- The built-in engine understands buttons and common phrases, not free conversation. It cannot book for a family member or understand voice notes; those chats go to staff.

## Product

- Appointments have fixed time slots. There are no walk-in queues.
- Plans have limits but no payment.
- The inbox refreshes every few seconds instead of receiving live updates.
- There is no error tracking and no alert for AI spending.
- Staff viewing a conversation is not recorded in the audit log.

## Running it

- With a hosted model, patient messages go to that provider. Free tiers often allow only a few requests a day, and their terms may allow training on what you send.
- The database driver prints a deprecation warning ("client is already executing a query") under load. It has caused no failures with the pinned version; check it before upgrading `pg`.
