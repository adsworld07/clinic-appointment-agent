# Demo video

`record.mjs` drives the running demo in a clean browser and writes `demo-video/clinic-appointment-agent-demo.mp4` (1920×1080, about 2.5 minutes, silent with captions) and a matching `.srt` file with the caption times. `demo-video/` is not committed.

```bash
pnpm demo --reset                      # terminal 1; wait for the login details
node scripts/demo-video/record.mjs     # terminal 2; takes about 2 minutes
```

It needs `ffmpeg` and Playwright's Chromium (`pnpm --filter web exec playwright install chromium`).

To record with a model, set it up in `apps/api/.env`, start the demo again and name it in the captions: `ENGINE="Gemini 3.6 Flash" node scripts/demo-video/record.mjs`. This also uses fuller patient messages that only a model understands. Hosted models word their answers differently each time, so watch the result before sharing it.

## Narration

Read this over the video if you want a voice-over. Start each part when its first caption or card appears.

| Part | Say |
|---|---|
| Title | A language model is good at conversation and bad at being certain. This project lets one run a clinic's WhatsApp chat, while code decides what gets booked. |
| Overview | This is what the front desk sees. Two chats need a person right now. |
| Booking | On the right is the patient's phone. They ask for a doctor tomorrow evening. Gemini works out what they want and asks for free times, which come from the live calendar. The patient picks one. Nothing is booked until they confirm, and then code does it, not the model. |
| Diary | And it is in the clinic's diary straight away. |
| Emergency | This message matches a list of emergency phrases. A fixed reply goes out and staff are alerted. Gemini is not asked, and this is not a medical decision. Staff take over in the same chat. |
| Test chat | Clinics can test the assistant and open each step. Here it looked up the right doctor and their free times. |
| Architecture | Messages arrive on a signed webhook and go through a queue, then through rules in code before any model. The model works through a fixed set of tools and never touches the database directly. |
| Reliability | If the model fails, staff get the chat. The database itself refuses double bookings and keeps clinics apart. |
| Closing | You can run it yourself with one command, with or without your own AI key. |
