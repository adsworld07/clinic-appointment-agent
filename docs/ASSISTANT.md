# The assistant

The model reads the patient's message, looks things up and words the reply. It cannot change a booking: code does that, after the patient confirms.

## One turn

```mermaid
flowchart TD
  I[Patient message] --> E{Emergency phrase?}
  E -- yes --> EM[Fixed emergency reply<br/>urgent hand-over]
  E -- no --> H{Asks for a person?}
  H -- yes --> HO[Hand over to staff]
  H -- no --> C{Confirms the<br/>pending action?}
  C -- yes --> X[Code books, moves or cancels]
  C -- no --> L[Model with tools<br/>up to 6 steps]
  L -- tool result --> L
  L -- proposes a change --> PA[Store pending action<br/>show Confirm / Change]
  L -- text --> O{Looks like<br/>medical advice?}
  O -- yes --> SF[Withhold it<br/>hand over to staff]
  O -- no --> R[Send reply]
```

The first three checks and everything they lead to run without the model. The order is in `AgentService.run()` in [`agent.service.ts`](../apps/api/src/modules/assistant/agent.service.ts).

## Gemini and tool calling

[`gemini.provider.ts`](../apps/api/src/modules/assistant/llm/gemini.provider.ts) calls Gemini's `generateContent` REST API with function declarations. OpenAI and the built-in engine implement the same small `LlmProvider` interface, so the loop, tools and checks are identical for all three.

Each request holds:

- a system prompt: the rules, today's date in the clinic's time zone, the clinic's published answers (up to 12,000 characters; beyond that the model searches), the patient's name and their family members' names;
- the last 20 messages, with button taps marked as such;
- 12 tool definitions.

| Tools | Effect |
|---|---|
| `get_clinic_info`, `list_doctors`, `get_doctor_schedule`, `find_available_slots`, `get_my_appointments`, `search_knowledge_base` | Read only |
| `book_appointment`, `reschedule_appointment`, `cancel_appointment` | Create a **proposal** for the patient to confirm |
| `offer_choices` | Sends buttons or a list |
| `save_patient_name` | Saves the writer's own name, after the check below |
| `escalate_to_staff` | Hands the chat over |

Details that came from testing against the real API:

- **Thinking uses up the answer limit.** With a low `maxOutputTokens`, Gemini could spend all of it thinking and return nothing. The limit is 4,096, and Gemini 3 models are asked for low thinking.
- **Histories must end with the patient.** Gemini rejects a request that ends with a model turn. If a reminder goes out while a patient waits, it is placed before their message.
- **Raw model turns are passed back unchanged** between steps, which keeps Gemini's thought signatures.

### What the model cannot do

- **Choose whose data it sees.** Clinic and patient IDs come from the conversation on the server. No tool accepts them, and appointment IDs are looked up only among this patient's and their family's appointments.
- **Book a time that does not exist.** Doctor IDs and times are checked against live availability. A bad value returns an error the model can recover from.
- **Swap one kind of doctor for another.** See [Kinds of doctor](#kinds-of-doctor).
- **Run anything else.** An unknown tool name returns an error.

Arguments are checked by hand-written code in [`tools.ts`](../apps/api/src/modules/assistant/tools.ts): lengths, ID format, dates and times.

## Booking and confirmation

```mermaid
sequenceDiagram
  participant P as Patient
  participant C as Code
  participant M as Model
  P->>C: Can I see Dr. Mehta tomorrow evening?
  C->>M: Message, history, tools
  M->>C: find_available_slots(...)
  C-->>M: Real free times
  M->>C: offer_choices(times)
  C->>P: Times to tap
  P->>C: Taps 5:00 PM
  C->>M: The tap
  M->>C: book_appointment(doctor, time)
  C->>C: Time still free? Name from the patient?
  C->>P: Book ... for ...? [Confirm] [Change]
  Note over C,M: Nothing is booked. The proposal is stored on the conversation.
  P->>C: Taps Confirm
  C->>C: Insert, with the database constraint
  C->>P: Your appointment is confirmed
```

- The confirmation question is written by code from the stored proposal. The patient sees exactly what will happen, not the model's description of it.
- Tapping Confirm, or typing a clear "yes" ("haan ji", "ठीक है"), runs the stored proposal without the model. A typed yes counts only if the last message was that question.
- Each proposal has its own ID and lasts 30 minutes. An old button does nothing except offer to start again.
- "Confirmed" is sent only after the transaction succeeds. Clinics can choose to approve bookings themselves, and then the message says the request was received.

## Patient names

In an early evaluation run a patient wrote "my son Aarav", and Gemini proposed the booking for "Aarav Kulkarni", adding the parent's surname. A wrong name on a clinic record is hard to notice later, so [`names.ts`](../apps/api/src/modules/assistant/names.ts) checks every name the model sends:

| The patient wrote | The model sent | Result |
|---|---|---|
| my son Aarav | Aarav Kulkarni | Aarav |
| my son Aarav, with Dr. Shah | Aarav Shah | Aarav: the words must stand together |
| for my son Aarav / his surname is Mehta | Aarav Mehta | Aarav Mehta |
| book for my son | Rahul Verma | Refused; the model is told to ask |
| मेरे बेटे आरव के लिए | Aarav | Refused; the model is told to use the patient's spelling |

- A name already on file is accepted. "Aarav" finds an existing "Aarav Shah", unless two family members share the first name.
- Booking for a relative never renames the person writing.
- Only typed messages and voice transcripts count as the patient's words. Button labels do not.

## Kinds of doctor

Clinics write specialties as free text and patients use everyday words. [`specialties.ts`](../apps/api/src/modules/doctors/specialties.ts) turns both into one name with a fixed table, and doctors match only if the names are equal:

| The search says | Doctors found |
|---|---|
| paediatrician, pediatrics, child, kids doctor, bachchon ka doctor | Only those listed under paediatrics, however it is spelled |
| paediatric cardiologist | Only paediatric cardiology, not paediatrics or cardiology |
| cardiologist, at a clinic without one | None. The model is told to say so and offer the clinic team |
| a word not in the table | Doctors whose own profile or name has that word, otherwise none |
| nothing, or "any doctor" | All |

A search never falls back to all doctors. After one finds that the clinic lacks a specialty, times and bookings with other doctors are refused for the rest of that reply, unless the patient has named that doctor or their specialty.

Tested in [`specialties.e2e-spec.ts`](../apps/api/test/specialties.e2e-spec.ts).

## Emergencies

The assistant does not judge whether something is an emergency. Code compares each message with a **fixed list of phrases**, and neither Gemini nor any other model takes part. The list has not been reviewed by a clinician.

### What happens

[`safety.ts`](../apps/api/src/modules/assistant/safety.ts) holds the phrases, in English, Hindi and Hinglish, such as "chest pain", "saans nahi aa rahi" and "बेहोश". When a message contains one, the app:

1. sends a fixed text with the clinic's emergency number (112 by default);
2. hands the chat to staff, marked urgent, and alerts them;
3. stops answering in that chat until staff hand it back, or until nobody has touched it for 4 hours (each clinic can change this).

A question about emergency services, such as "Do you handle emergency cases?", is answered normally.

### During another reply

A model can take several seconds, and a patient may write again meanwhile. The phrase check runs before the queue for the chat, so the emergency reply does not wait. The unfinished reply to the earlier message is dropped, because staff have the chat by then. [`waiting-messages.e2e-spec.ts`](../apps/api/test/waiting-messages.e2e-spec.ts) tests this with "I have severe chest pain" sent one second after another message.

### When the check does not run, and what it misses

Several conditions switch the check off, and a list of phrases misses many real emergencies. Both are described in [Known limitations](KNOWN_LIMITATIONS.md#emergency-messages).

If no phrase matches, the message goes to the model like any other. The model is told to give the emergency number and call staff if something sounds urgent. That is a second chance, not a safeguard: nothing guarantees it.

## Hand-over to staff

| Trigger | Decided by |
|---|---|
| Emergency phrase; the patient asks for a person | Code |
| The model fails after retries; no answer after 6 steps | Code |
| The reply looks like medical advice, such as a dose or a diagnosis | Code, after the model |
| A voice note that cannot be transcribed; a photo or document without text | Code |
| Complaints, refunds, prescriptions, anything the tools cannot do | The model, through `escalate_to_staff` |

A handed-over chat is flagged in the inbox with the reason, and the assistant stays silent. If staff do nothing for a set time (4 hours by default), the assistant takes the chat back when the patient next writes. Every hand-over is recorded for the review page.

## Language

The fixed messages exist in English, Hindi and Hinglish. The language comes from the patient's most recent typed messages. Button taps are ignored, because a label like "Tue, 29 Dec, 11:00 AM" looks English whatever the patient speaks.

## Built-in engine

With no AI key, [`rules.provider.ts`](../apps/api/src/modules/assistant/llm/rules.provider.ts) drives the same tools with buttons and keywords. It makes the project runnable for free, gives the automated tests a predictable engine, and is the baseline in the [evaluation](EVALUATION.md).
