/**
 * Records the product demo video from the running demo (start it first: pnpm demo --reset).
 *   node scripts/demo-video/record.mjs            writes demo-video/clinic-appointment-agent-demo.mp4
 *   ENGINE="Gemini" node scripts/demo-video/record.mjs   names the engine in the captions
 * Needs ffmpeg and Playwright's Chromium. Uses a fresh browser with no profile, so nothing personal can appear.
 */
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { architecture, caption, closing, decisions, title } from "./cards.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");
const { chromium } = createRequire(path.join(ROOT, "apps/web/package.json"))("@playwright/test");
const WEB = process.env.DEMO_WEB_URL ?? "http://localhost:3020";
const ENGINE = process.env.ENGINE ?? "the built-in engine, no AI model";
const NAME = ENGINE.split(" ")[0];
/** A model understands a full request; the built-in engine works through buttons. */
const MODEL = !!process.env.ENGINE;
const TESTS = process.env.TESTS ?? "Automated tests cover booking, clinic isolation, sign-in and the browser journeys, on a real database.";
const OUT = path.join(ROOT, "demo-video");
const TMP = path.join(OUT, "frames");
rmSync(TMP, { recursive: true, force: true });
mkdirSync(TMP, { recursive: true });
const ffmpeg = (...args) => execFileSync("ffmpeg", ["-loglevel", "error", "-y", ...args], { stdio: "inherit" });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// ── Record the app ──
const browser = await chromium.launch({ args: ["--force-device-scale-factor=2", "--window-size=1440,810"] });
const ctx = await browser.newContext({ viewport: null });
await ctx.addInitScript(() => {
  // Headless browsers draw no pointer, so show one where the mouse is.
  const add = () => {
    const c = document.createElement("div");
    c.innerHTML = '<svg width="26" height="26" viewBox="0 0 24 24"><path d="M4 2l15 11.5-6.8.9L16 21.6l-3 1.4-3.7-7.2L4 20z" fill="#111" stroke="#fff" stroke-width="1.5"/></svg>';
    c.style.cssText = "position:fixed;z-index:2147483647;pointer-events:none;left:0;top:0;transform:translate(var(--x,720px),var(--y,500px))";
    document.documentElement.append(c);
    const at = JSON.parse(sessionStorage.getItem("pointer") ?? "null");
    const put = (x, y) => (c.style.setProperty("--x", `${x - 4}px`), c.style.setProperty("--y", `${y - 2}px`));
    if (at) put(...at);
    addEventListener("mousemove", (e) => (put(e.clientX, e.clientY), sessionStorage.setItem("pointer", JSON.stringify([e.clientX, e.clientY]))), true);
  };
  if (document.readyState === "loading") addEventListener("DOMContentLoaded", add);
  else add();
});
const page = await ctx.newPage();
await page.goto(`${WEB}/login`);
await page.getByRole("button", { name: "Open the demo clinic" }).click();
await page.waitForURL(/overview/);
await page.getByText("Appointments per day").waitFor();
await page.waitForTimeout(800);

const frames = [];
const captions = [];
const cdp = await ctx.newCDPSession(page);
cdp.on("Page.screencastFrame", (f) => {
  const file = path.join(TMP, `${String(frames.length).padStart(5, "0")}.jpg`);
  writeFileSync(file, Buffer.from(f.data, "base64"));
  frames.push({ file, at: Date.now() });
  cdp.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {});
});
let captionEnds = 0;
/** Shows a caption, after the previous one has been up long enough to read. */
const say = async (text) => {
  await wait(Math.max(0, captionEnds - Date.now()));
  captions.push({ text, at: Date.now() });
  captionEnds = Date.now() + Math.max(3200, text.replace(/<[^>]+>/g, "").split(/\s+/).length * 330);
};
let mouse = [720, 500];
const point = async (loc) => {
  await loc.waitFor({ timeout: 25_000 });
  await loc.scrollIntoViewIfNeeded({ timeout: 10_000 });
  const b = await loc.boundingBox();
  const to = [b.x + Math.min(b.width / 2, 160), b.y + b.height / 2];
  for (let i = 1; i <= 24; i++) {
    const t = i / 24;
    const e = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
    await page.mouse.move(mouse[0] + (to[0] - mouse[0]) * e, mouse[1] + (to[1] - mouse[1]) * e);
    await wait(18);
  }
  mouse = to;
  await wait(250);
};
const click = async (loc) => {
  await point(loc);
  await loc.click();
};
const type = async (loc, text) => {
  await click(loc);
  await loc.fill("");
  await loc.pressSequentially(text, { delay: 32 });
};
page.setDefaultTimeout(15_000);
/** Opens a section and waits for it, so nothing is read from the page being left. */
const open = async (name) => {
  await click(page.getByRole("link", { name }));
  await page.getByRole("main").getByRole("heading", { name }).first().waitFor();
  await wait(700);
};

await cdp.send("Page.startScreencast", { format: "jpeg", quality: 92 });
await page.mouse.move(...mouse);
const start = Date.now();

await say("The clinic’s day at a glance, including chats the assistant handed to a person.");
await wait(3000);
await open("Conversations");
await say("Staff see every chat. For the demo, we can also write as a patient.");
await click(page.getByRole("button", { name: "Message as a patient" }));
const dialog = page.getByRole("dialog");
await type(dialog.getByLabel("Patient name"), "Neha Kapoor");
await type(dialog.getByRole("textbox", { name: "Message" }), MODEL ? "Hi, can I see Dr. Mehta tomorrow evening? It is for me." : "Hi, I want to book an appointment");
await click(dialog.getByRole("button", { name: "Send as patient" }));

const phone = page.getByRole("region", { name: "Patient phone" });
await say(MODEL ? `On the right is the patient’s phone. ${NAME} works out the doctor, day and time of day, and asks for free times.` : "On the right is the patient’s phone. The assistant offers choices to tap.");
if (!MODEL) await click(phone.getByRole("button", { name: /Mehta/ }));
const slot = phone.getByRole("button", { name: /\d{1,2}:\d{2}/ }).first();
await slot.waitFor({ timeout: 60_000 });
await say(MODEL ? `${NAME} offers the times it got back. They come from the doctor’s live calendar.` : "These times are read live from the doctor’s calendar.");
await wait(1500);
await click(slot);
await phone.getByRole("button", { name: "Confirm", exact: true }).waitFor({ timeout: 60_000 });
await say("Nothing is booked yet. Code wrote this question, and code makes the booking when the patient taps Confirm.");
await wait(2800);
await click(phone.getByRole("button", { name: "Confirm", exact: true }));
await phone.getByText(/Your appointment is confirmed/).waitFor({ timeout: 25_000 });
await wait(2200);

await open("Appointments");
await say("The booking is already in the clinic’s diary, marked as coming from WhatsApp.");
const row = page.getByText("Neha Kapoor").first();
for (let i = 0; i < 5 && !(await row.isVisible()); i++) {
  await click(page.getByRole("button", { name: /next day/i }));
  await wait(900);
}
await point(row);
await wait(2600);

await open("Conversations");
await click(page.getByRole("button", { name: /Neha Kapoor/ }).first());
await say("Next, a message that matches a fixed list of emergency phrases.");
await type(phone.getByLabel("Write as the patient"), "My father has severe chest pain and can't breathe");
await click(phone.getByRole("button", { name: /Send from the patient/ }));
await page.getByRole("button", { name: /Neha Kapoor/ }).first().getByText("Needs attention").waitFor({ timeout: 25_000 });
await say(`This reply is a fixed text sent by a rule in code. ${MODEL ? `${NAME} was not asked` : "No AI model is involved"}, and it is not a medical decision.`);
await wait(4200);
await type(page.getByLabel("Reply", { exact: true }), "This is Priya from the clinic. Please call 112 now. I am phoning you too.");
await click(page.getByRole("button", { name: "Send", exact: true }));
await say("Staff take over in the same chat, and the patient sees their reply.");
await wait(3600);

await open("AI Assistant");
await say("Clinics can test the assistant privately and see how it reached an answer.");
await type(page.getByLabel("Message as a patient"), MODEL ? "Who can see my 4-year-old tomorrow morning?" : "Do you have parking?");
await click(page.getByRole("button", { name: "Send", exact: true }));
const trace = page.locator("details").last();
await trace.waitFor({ timeout: 60_000 });
if (await page.getByText(/^Handed to staff/).count()) throw new Error("The assistant handed this question to staff, so the next caption would be untrue. Check the API log and record again.");
await wait(1200);
await click(trace.locator("summary"));
await trace.scrollIntoViewIfNeeded();
await say(MODEL ? "Here it looked up the doctors and their free times instead of guessing." : "Here it searched the clinic’s own answers instead of guessing.");
await say(`This recording uses ${ENGINE}. Other engines use the same tools and checks.`);
await wait(Math.max(0, captionEnds - Date.now()) + 600);
const end = Date.now();
await cdp.send("Page.stopScreencast");

// ── Draw the captions and cards ──
const still = await (await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 })).newPage();
const draw = async (name, html) => {
  await still.setContent(html);
  await still.screenshot({ path: path.join(TMP, `${name}.png`) });
  return path.join(TMP, `${name}.png`);
};
for (const [i, c] of captions.entries()) c.file = await draw(`caption${i}`, caption(c.text));
const cards = [
  ["title", title(), 9],
  ["architecture", architecture(), 19],
  ["decisions", decisions(TESTS), 15],
  ["closing", closing(), 9],
];
for (const c of cards) c.file = await draw(c[0], c[1]);
await browser.close();

// ── Assemble ──
const list = (name, items) => {
  const lines = items.map((x) => `file '${x.file}'\nduration ${(x.ms / 1000).toFixed(3)}`);
  writeFileSync(path.join(TMP, name), `${lines.join("\n")}\nfile '${items.at(-1).file}'\n`);
  return path.join(TMP, name);
};
const spans = (items) => items.map((x, i) => ({ file: x.file, ms: Math.max(1, (items[i + 1]?.at ?? end) - (i ? x.at : start)) }));
const seconds = ((end - start) / 1000).toFixed(2);
const enc = ["-r", "30", "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p", "-color_range", "tv", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709"];
ffmpeg("-f", "concat", "-safe", "0", "-i", list("captions.txt", spans(captions)), "-f", "concat", "-safe", "0", "-i", list("app.txt", spans(frames)), "-filter_complex",
  "[0]fps=30,scale=1920:1080,setsar=1[bg];[1]fps=30,scale=1680:945:flags=lanczos,setsar=1,drawbox=c=0xcfd9d3:t=2[app];[bg][app]overlay=120:24:format=gbrp,scale=out_range=tv:out_color_matrix=bt709,format=yuv420p", "-t", seconds, ...enc, path.join(TMP, "app.mp4"));
for (const c of cards) ffmpeg("-loop", "1", "-t", String(c[2]), "-i", c.file, "-vf", `fade=in:0:9:c=0xeef2ef,fade=out:${c[2] * 30 - 9}:9:c=0xeef2ef,setsar=1,scale=out_range=tv:out_color_matrix=bt709,format=yuv420p`, ...enc, path.join(TMP, `${c[0]}.mp4`));
writeFileSync(path.join(TMP, "all.txt"), ["title", "app", "architecture", "decisions", "closing"].map((n) => `file '${path.join(TMP, `${n}.mp4`)}'`).join("\n"));
ffmpeg("-f", "concat", "-safe", "0", "-i", path.join(TMP, "all.txt"), "-c", "copy", "-movflags", "+faststart", path.join(OUT, "clinic-appointment-agent-demo.mp4"));

// Caption timings, for a voice-over or subtitles.
const stamp = (s) => new Date(s * 1000).toISOString().slice(11, 23).replace(".", ",");
writeFileSync(path.join(OUT, "clinic-appointment-agent-demo.srt"), captions.map((c, i) => {
  const from = cards[0][2] + (i ? c.at - start : 0) / 1000;
  const to = cards[0][2] + ((captions[i + 1]?.at ?? end) - start) / 1000;
  return `${i + 1}\n${stamp(from)} --> ${stamp(to)}\n${c.text}\n`;
}).join("\n"));
rmSync(TMP, { recursive: true, force: true });
console.log(`demo-video/clinic-appointment-agent-demo.mp4: app part ${seconds} s, ${frames.length} frames`);
