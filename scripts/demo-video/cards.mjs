// The still parts of the video: caption strip, title, architecture and closing cards. 1920x1080 HTML pages.
const base = `
  * { box-sizing: border-box; margin: 0 } body { width: 1920px; height: 1080px; font-family: Geist, "Helvetica Neue", Arial, sans-serif; background: #eef2ef; color: #14211b; -webkit-font-smoothing: antialiased }
  .card { height: 1080px; padding: 96px 140px; display: flex; flex-direction: column; justify-content: center }
  h1 { font-size: 92px; letter-spacing: -3px; font-weight: 650 } h2 { font-size: 54px; letter-spacing: -1.2px; font-weight: 620; margin-bottom: 44px }
  p { font-size: 34px; line-height: 1.45; color: #40514a } code { font-family: Menlo, monospace }`;
const page = (body, css = "") => `<!doctype html><meta charset="utf-8"><style>${base}${css}</style>${body}`;

export const caption = (text) =>
  page(`<div class="strip"><span style="text-wrap:balance">${text}</span></div>`, `.strip { position: absolute; left: 120px; right: 120px; top: 973px; height: 107px; display: flex; align-items: center; justify-content: center; text-align: center; text-wrap: balance; font-size: 33px; line-height: 1.25; font-weight: 520 }`);

export const title = () =>
  page(`<div class="card"><h1>Clinic Appointment Agent</h1><p style="font-size:44px;margin:20px 0 64px;color:#14211b">An independent Applied AI engineering project</p>
  <p>A language model runs the conversation. Code decides what gets booked.<br>Patients write on WhatsApp; clinic staff see every chat and can take over.</p>
  <p style="margin-top:72px;font-size:26px">Recorded from the running app. The clinic, patients and messages are fictional, and the WhatsApp number is simulated.</p></div>`);

const box = (t, d, cls = "") => `<div class="box ${cls}"><b>${t}</b><span>${d}</span></div>`;
export const architecture = () =>
  page(`<div class="card"><h2>How one message is handled</h2>
  <div class="row">${box("WhatsApp webhook", "Signature checked, duplicates dropped, stored")}<i>→</i>${box("Queue", "Redis and BullMQ, retried, one reply at a time per chat")}<i>→</i>${box("Rules in code", "Emergencies, “talk to a person” and Confirm taps are handled before any model", "key")}<i>→</i>${box("Assistant loop", "Up to 6 steps, output checked for medical advice")}</div>
  <div class="row two">${box("Your choice of model", "Gemini, OpenAI or a compatible server, or the built-in engine with no model")}${box("Tools", "Find slots, search clinic answers, propose a booking, hand to staff")}${box("PostgreSQL", "Row-level security separates clinics. A constraint prevents double booking", "key")}</div>
  <p style="margin-top:48px">The assistant can only <b>propose</b> a booking. Code makes it when the patient confirms.</p></div>`,
  `.row { display: flex; align-items: stretch; gap: 18px } .row i { align-self: center; font-style: normal; font-size: 40px; color: #6b7d75 } .two { margin-top: 28px; gap: 28px }
   .box { flex: 1; background: #fff; border: 2px solid #cfd9d3; border-radius: 16px; padding: 28px } .box b { display: block; font-size: 31px; margin-bottom: 12px } .box span { font-size: 25px; line-height: 1.4; color: #40514a } .key { border-color: #065f46 }`);

export const decisions = (tests) =>
  page(`<div class="card"><h2>What keeps it reliable</h2><dl>
  <dt>If the model fails</dt><dd>The patient gets a clear reply in their language and the chat goes to staff.</dd>
  <dt>If two people want one slot</dt><dd>The database refuses the second booking, whatever the application does.</dd>
  <dt>If the model asks for too much</dt><dd>Clinic and patient IDs come from the server, never from the model.</dd>
  <dt>If something breaks later</dt><dd>${tests}</dd></dl></div>`,
  `dl { display: grid; grid-template-columns: 560px 1fr; gap: 40px 48px } dt { font-size: 34px; font-weight: 620 } dd { font-size: 34px; line-height: 1.4; color: #40514a }`);

export const closing = () =>
  page(`<div class="card"><h2>Run it yourself</h2><pre>docker compose up --build</pre><p>Opens a fictional clinic on your own computer. It works without any API key;<br>add your own Gemini or OpenAI key to use a model.</p>
  <p style="margin-top:72px;font-size:26px">A portfolio project, never used with real patients. It does not give medical advice, has not been clinically validated,<br>and makes no claim of healthcare regulatory compliance. Known limitations are listed in the repository.</p></div>`,
  `pre { font: 40px Menlo, monospace; background: #14211b; color: #e8f3ed; padding: 32px 40px; border-radius: 14px; margin-bottom: 40px; width: fit-content }`);
