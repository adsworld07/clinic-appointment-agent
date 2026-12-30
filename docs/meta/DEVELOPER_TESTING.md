# Testing real WhatsApp before Meta approval

_Written 2026-12-13. Meta's documentation was checked on 2026-12-12/13; sources are listed at the end._

Meta gives every developer app a free **test WhatsApp Business Account and test phone number**. With those, the whole product can run against the **real** WhatsApp Cloud API: real messages to your own phone, real webhooks, the receptionist, bookings, delivery ticks. No Business Verification, App Review or Tech Provider status is needed, because you only use **your own** test account.

ClinicDesk supports this with a **developer test connection**: on a development server, a clinic owner pastes the test number's IDs and an access token instead of going through Embedded Signup.

## 1. Audit: what works now, and what waits for Meta

| Area | State in the code | Can be tested with Meta's test number? |
|---|---|---|
| Sending (text, buttons, lists, templates, read receipts) | Built (`transport.ts`, `messaging.service.ts`) | **Yes**, to the recipient numbers you add in API Setup |
| Receiving (signed webhooks, every message type) | Built (`whatsapp.controller.ts`, `ingest.service.ts`) | **Yes**, needs a public HTTPS URL (step 3) |
| Routing to the right clinic by phone number ID | Built | **Yes** (one test number = one clinic at a time) |
| Delivery, read and failure statuses | Built | **Yes** |
| AI receptionist and booking over WhatsApp | Built | **Yes** |
| Template submission and approval status | Built (on connect) | **Yes**: templates can be created on the test account. Approval is Meta's decision |
| Expired or revoked token → "Needs reconnecting" | Built (2026-12-12) | **Yes**: the temporary token expires within hours, which tests this for you |
| `account_update` webhook | Built (2026-12-12) | Partly: removing the app from your own business triggers it |
| **Embedded Signup** (clinics connect their own numbers) | Built, unchanged | **No**: needs Meta's approvals (section 6) |
| Developer test connection | **New** (this document) | — |

Nothing that already worked was changed. Embedded Signup stays the only way to connect a clinic in production.

## 2. Safety rules built in

- **Off by default.** It only exists when the API runs with `WHATSAPP_DEV_CONNECT=true`.
- **Never in production.** The API **refuses to start** with `WHATSAPP_DEV_CONNECT=true` and `NODE_ENV=production`. If a developer connection somehow reached a production database, the API still **refuses to send** through it.
- **No shared credentials.** There is no token in environment variables or code. Each clinic's token is pasted once in the dashboard, stored **encrypted** for that clinic only (as Embedded Signup tokens are), never shown again, and never written to logs or the audit log.
- **Same isolation as production.**
  - One phone number belongs to one clinic at a time; a second clinic gets "already connected".
  - Messages are routed by phone number ID, and each clinic sends only with its own token.
  - All clinic data stays behind database row-level security.
- **Only owners and admins** can connect.
- **Clearly marked.** The dashboard shows a "Developer test connection" badge on such a connection.
- **No real patients.** Meta's test number can only message the recipient numbers you add yourself. Use your own phones.

## 3. One-time setup (developer)

Everything here is free.

1. **Create the Meta app.**
   - At developers.facebook.com, create an app with the WhatsApp use case.
   - Open the app's WhatsApp setup. In the 2026 dashboard this is the **Connect on WhatsApp** use case → **Basic setup → Step 1. Try it out**; older dashboards call it **WhatsApp → API Setup**.
   - Click **Claim a WhatsApp test number**. Meta creates the test account and test number.
   - Note the **Phone Number ID** and the **Messaging account ID**. The Messaging account ID is the WhatsApp Business Account ID that ClinicDesk asks for.
   - The sample message there may be a demo template (e.g. `jaspers_market_order_confirmation_v1`) rather than `hello_world`. Any of them proves the number works.
   - Meta's sample uses a Graph API version in its URL (e.g. `v25.0`). Set `META_GRAPH_API_VERSION` to the same value (step 5).
2. **Add your phone as a recipient.** Under **Send a message from your test number**, open the **Recipient** list, add your own phone and follow Meta's prompts. Only numbers added this way can receive messages from the test number.
3. **Get an access token.** Choose one:
   - **Temporary token** (API Setup → Generate access token). Meta says it "expires quickly", within hours. Good for a first try.
   - **System user token** (longer-lived; Meta recommends it for development).
     - In Meta Business Settings → **System users**, add a system user.
     - Assign it your app and your WhatsApp account.
     - Generate a token with the permissions `whatsapp_business_management` and `whatsapp_business_messaging`. Meta's getting-started page also lists `business_management`.
   - Keep the token out of files, chats and the repository: you paste it only into the dashboard form.
4. **Get a public HTTPS address for your local API.** Meta can't reach `localhost`, and it refuses self-signed certificates.
   - Use a tunnel, for example Cloudflare's free `cloudflared tunnel --url http://localhost:4000` (no account needed) or ngrok (free account).
   - The webhook URL is `https://<tunnel address>/webhooks/whatsapp`.
5. **Configure the API** in `apps/api/.env`. This file is never committed.
   ```
   META_APP_ID=<App settings → Basic → App ID>
   META_APP_SECRET=<App settings → Basic → App secret>
   META_WEBHOOK_VERIFY_TOKEN=<any random text, 16+ characters>
   META_GRAPH_API_VERSION=<the version in Meta's sample request, e.g. v25.0>
   WHATSAPP_DEV_CONNECT=true
   ```
   - Leave `META_ES_CONFIG_ID` empty if you have no Embedded Signup configuration.
   - Restart the API.
6. **Set up the webhook in Meta.**
   - In the App Dashboard → **WhatsApp → Configuration**, enter the callback URL and the same verify token, then click **Verify and save**.
   - Subscribe to the fields **`messages`**, **`message_template_status_update`** and **`account_update`**.
7. **Connect the clinic.**
   - In ClinicDesk, open **WhatsApp Integration → Developer test connection**.
   - Paste the WhatsApp Business Account ID, the phone number ID and the token, then click **Connect test number**.
   - ClinicDesk checks the token with Meta, subscribes to the account's webhooks and shows the number as connected.
   - If the webhook subscription is refused, the dashboard says so: sending will work, but incoming messages may not.

## 4. Test script

Use only your own phones.

| # | Do this | Expect |
|---|---|---|
| 1 | Finish the clinic setup (doctors, hours) and go live | Assistant on |
| 2 | (App published, see below) From your phone, send "Hi" to the test number | Webhook arrives; the conversation appears in **Conversations**; you get the automated-assistant notice and the menu |
| 3 | Tap **Book appointment**, choose a time, tap **Confirm** | "Confirmed" on your phone; the appointment is in **Appointments** marked as booked by the assistant |
| 4 | Ask a question from the knowledge base | An answer from the knowledge base |
| 5 | Send "STAFF", then reply from **Conversations** | The chat is handed over; your reply arrives on the phone |
| 6 | Watch the message ticks in Conversations | Sent → delivered → read |
| 7 | Wait for a temporary token to expire (or remove the system user's access), then send | The message fails without retrying; a red "WhatsApp needs reconnecting" banner appears; patients' messages still arrive |
| 8 | Paste a fresh token in the form | Connected again; sending works |
| 9 | **WhatsApp Integration → Templates** | The four reminder templates were submitted; their status updates as Meta reviews them |
| 10 | Disconnect | No more messages are routed to the clinic |

**Templates and the 24-hour window:**
- Outside the 24-hour window that opens when the patient last wrote, Meta allows **only approved templates**. Reminders use them.
- Until Meta approves the clinic's templates, reminders outside the window can't be sent. Replies inside the window work straight away.

**Incoming messages need a published app.** Meta's webhook setup screen (seen 2026-12-13) says: *"Apps will only be able to receive test webhooks sent from the app dashboard while the app is unpublished. No production data, including from app admins, developers or testers, will be delivered unless the app has been published."* So:
- **Before publishing:**
  - sending to your recipient numbers works;
  - the dashboard's **test webhooks** reach ClinicDesk;
  - messages you send from your phone do **not** arrive.
- **To test the receptionist from a real phone, publish the app** ("Publish your app" on that screen). Meta lists what it needs, typically a privacy policy URL and app details. Publishing is not App Review: the app keeps Standard Access and still only works with your own test account.

## 5. What was tested here

All of this was tested against a **simulated Meta**.

- `apps/api/test/whatsapp-developer.e2e-spec.ts` (8 tests) covers:
  - connecting, with the token checked, webhooks subscribed, no registration call, and the token stored encrypted and never returned;
  - a token Meta rejects;
  - the webhook subscription being refused;
  - isolation between two clinics (one number per clinic, each clinic's own token, routing);
  - the assistant notice, menu and a full booking over WhatsApp;
  - delivered, read and failed statuses;
  - the recipient-not-allowed error;
  - an expired token, then reconnecting with a new one;
  - disconnecting.
- `apps/api/test/whatsapp.e2e-spec.ts`: the feature is off by default.
- `apps/api/src/config/env.spec.ts`: refused in production; settings required; sending blocked in production.
- `apps/web/e2e/developer-connect.spec.ts`: the form, a hidden token field, Meta's error and the success badge.

**Real Meta, 2026-12-13** (Meta's test number):
- ✅ Webhook verification. The callback URL must end in `/webhooks/whatsapp`, and ngrok must point at the API (port 4000), not the dashboard (3001).
- ✅ Developer test connection: the token was accepted and the number's details were read.
- ✅ Subscribing to the account's webhooks.
- ✅ The 4 templates were submitted and accepted by Meta (pending review).
- ✅ A real signed webhook (`account_update`, `WEBHOOK_CONFIG_UPDATED`) was received and processed.
- ⏳ Real messages in and out: needs the app published (see section 4).

## 6. What stays blocked until Meta approves

| Needs | Blocked until | Why |
|---|---|---|
| Clinics connecting **their own** numbers through **Connect with Facebook** (Embedded Signup) | Business Verification, App Review (Advanced Access) for `whatsapp_business_management` and `whatsapp_business_messaging`, Tech Provider onboarding | Meta: partner apps without Advanced Access get error 200 on other businesses' accounts |
| Messaging **real patients** (anyone not in your recipient list) | A real number on a real account. For clinics, that means Embedded Signup above | The test number only reaches the recipients you add |
| Volume | Business Verification raises the limit | New, unverified business portfolios can message 250 unique people outside the 24-hour window per rolling 24 hours, and start with up to two registered numbers |
| Paying Meta for clinics' messages | A Solution Partner credit line, or clinics adding a payment method | Business arrangement |

Meta's Access Verification step is now listed as *"no longer required"* (legacy page).

**Not confirmed in Meta's docs** (check in the App Dashboard): how many recipient numbers the test number allows and how they're verified, how long the test number lasts, the exact lifetimes of the temporary and system user tokens, and whether `hello_world` is provided as a sample template.

## Sources (Meta official)
- Get started: https://developers.facebook.com/docs/whatsapp/cloud-api/get-started
- Access tokens: https://developers.facebook.com/docs/whatsapp/access-tokens
- Business phone numbers (test number "generated and registered for you automatically"): https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/phone-numbers
- WhatsApp Business Accounts: https://developers.facebook.com/documentation/business-messaging/whatsapp/whatsapp-business-accounts
- Webhooks: https://developers.facebook.com/docs/whatsapp/cloud-api/guides/set-up-webhooks, https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/create-webhook-endpoint, https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/set-up-whatsapp-echo-bot
- Messaging limits: https://developers.facebook.com/documentation/business-messaging/whatsapp/messaging-limits
- Sending messages and the 24-hour window: https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/send-messages
- Templates: https://developers.facebook.com/docs/whatsapp/business-management-api/message-templates
- Access Verification (legacy): https://developers.facebook.com/documentation/development/release/access-verification
