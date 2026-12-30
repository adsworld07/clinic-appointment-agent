/**
 * Every Embedded Signup outcome ends with a clear message and a usable button: cancelled, Meta errors,
 * WhatsApp Business app numbers, incomplete answers, no answer at all, and success.
 * Meta's popup is simulated (a stand-in `FB` object plus the window messages Meta documents); IDs are fictional.
 */
import { expect, test, type Page } from "@playwright/test";
import { createClinic, signUp, uniqueEmail } from "./helpers";

const SIGNUP = { appId: "000000000000001", configId: "000000000000002", graphVersion: "v27.0" };

async function setUp(page: Page) {
  // Pretend Meta is configured on the server (the test API has no Meta app).
  await page.route("**/whatsapp/account", async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    await route.fulfill({ json: { account: null, embeddedSignup: SIGNUP, testNumberAllowed: true } });
  });
  // Stand-in for Meta's SDK: records the login call so the test can answer it like the popup would.
  await page.addInitScript(() => {
    const w = window as unknown as Record<string, unknown>;
    w.FB = {
      init() {},
      login(cb: (r: unknown) => void, opts: unknown) {
        w.__fbLoginCalls = ((w.__fbLoginCalls as number) ?? 0) + 1;
        w.__fbAnswer = cb;
        w.__fbOpts = opts;
      },
    };
  });
  await signUp(page, "Signup Tester", uniqueEmail("signup"));
  await createClinic(page, "Signup Outcomes Clinic");
  await page.goto("/whatsapp");
}

const connectButton = (page: Page) => page.getByRole("button", { name: "Connect with Facebook" });
const popupMessage = (page: Page, event: string, data: Record<string, string>, origin = "https://www.facebook.com") =>
  page.evaluate(
    ([event, data, origin]) => window.dispatchEvent(new MessageEvent("message", { origin, data: JSON.stringify({ type: "WA_EMBEDDED_SIGNUP", event, data }) })),
    [event, data, origin] as const,
  );
const popupReturns = (page: Page, code?: string) =>
  page.evaluate((code) => ((window as unknown as { __fbAnswer: (r: unknown) => void }).__fbAnswer)({ authResponse: code ? { code } : null }), code);

async function startSignup(page: Page) {
  await expect(connectButton(page)).toBeEnabled();
  await connectButton(page).click();
  await expect(connectButton(page)).toBeDisabled(); // loading while the popup is open
  await expect.poll(() => page.evaluate(() => (window as unknown as { __fbLoginCalls?: number }).__fbLoginCalls ?? 0)).toBeGreaterThan(0);
}

async function expectRetryable(page: Page, message: RegExp) {
  await expect(page.getByRole("alert").filter({ hasText: message })).toBeVisible();
  await expect(connectButton(page)).toBeEnabled();
}

test("signup outcomes: cancellation, Meta errors and unexpected answers each end with a clear message and a retry", async ({ page }) => {
  await setUp(page);

  // Cancelled partway (Meta sends CANCEL with the step).
  await startSignup(page);
  await popupMessage(page, "CANCEL", { current_step: "PHONE_NUMBER_VERIFICATION" });
  await expectRetryable(page, /closed while verifying the phone number before it finished/);
  const opts = await page.evaluate(() => (window as unknown as { __fbOpts: Record<string, unknown> }).__fbOpts);
  expect(opts).toMatchObject({ config_id: SIGNUP.configId, response_type: "code", override_default_response_type: true });

  // Popup closed with no code and no message.
  await startSignup(page);
  await popupReturns(page);
  await expectRetryable(page, /closed before it finished\. Nothing was connected/);

  // Meta reports an error.
  await startSignup(page);
  await popupMessage(page, "ERROR", { error_message: "Phone number already registered", error_code: "524126", session_id: "sess-123" });
  await expectRetryable(page, /Phone number already registered \(code 524126, reference sess-123\)/);

  // A WhatsApp Business app number (coexistence) — not supported, said plainly.
  await startSignup(page);
  await popupMessage(page, "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING", { waba_id: "1000000001" });
  await expectRetryable(page, /used in the WhatsApp Business app/);

  // Finished, but without a phone number.
  await startSignup(page);
  await popupMessage(page, "FINISH", { waba_id: "1000000002", business_id: "1000000003" });
  await popupReturns(page, "code-without-number");
  await expectRetryable(page, /didn’t return a phone number/);

  // Messages from other sites and unknown events are ignored (still waiting, then cancelled).
  await startSignup(page);
  await popupMessage(page, "FINISH", { waba_id: "1", phone_number_id: "2" }, "https://evil.example");
  await popupMessage(page, "SOME_FUTURE_EVENT", {});
  await page.waitForTimeout(300);
  await expect(connectButton(page)).toBeDisabled();
  await popupMessage(page, "CANCEL", {});
  await expectRetryable(page, /closed before it finished/);
});

test("signup outcome: a code but no account details does not load forever", async ({ page }) => {
  await page.clock.install();
  await setUp(page);
  await startSignup(page);
  await popupReturns(page, "code-without-details");
  await page.clock.fastForward(31_000);
  await expectRetryable(page, /didn’t send the account details/);
});

test("signup outcome: success connects the number", async ({ page }) => {
  await setUp(page);
  let sent: unknown;
  await page.route("**/whatsapp/connect/embedded-signup", async (route) => {
    sent = route.request().postDataJSON();
    await route.fulfill({
      status: 201,
      json: {
        id: "acc-1", provider: "CLOUD", status: "CONNECTED", wabaId: "1000000004", phoneNumberId: "1000000005",
        displayPhoneNumber: "+91 20 4000 0000", verifiedName: "Signup Outcomes Clinic", qualityRating: "GREEN",
        connectedAt: new Date().toISOString(), disconnectedAt: null, lastError: null,
      },
    });
  });
  await startSignup(page);
  await popupMessage(page, "FINISH", { waba_id: "1000000004", phone_number_id: "1000000005", business_id: "1000000006" });
  await popupReturns(page, "one-time-code");
  await expect(page.getByText("+91 20 4000 0000").first()).toBeVisible();
  expect(sent).toEqual({ code: "one-time-code", wabaId: "1000000004", phoneNumberId: "1000000005", businessId: "1000000006" });
});

test("a clinic whose access was removed sees a reconnect warning everywhere and can reconnect", async ({ page }) => {
  await page.route("**/whatsapp/account", async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    await route.fulfill({
      json: {
        embeddedSignup: SIGNUP, testNumberAllowed: true,
        account: {
          id: "acc-2", provider: "CLOUD", status: "NEEDS_RECONNECT", wabaId: "1000000007", phoneNumberId: "1000000008",
          displayPhoneNumber: "+91 20 4000 0001", verifiedName: null, qualityRating: null, connectedAt: null, disconnectedAt: null,
          lastError: "Your Meta business removed ClinicDesk's access to this WhatsApp account.",
        },
      },
    });
  });
  await signUp(page, "Reconnect Tester", uniqueEmail("reconnect"));
  await createClinic(page, "Reconnect Banner Clinic");
  await page.goto("/whatsapp");
  await expect(page.getByRole("alert").filter({ hasText: "WhatsApp needs reconnecting." })).toBeVisible(); // app-wide banner
  await expect(page.getByText("Reconnect your WhatsApp number")).toBeVisible();
  await expect(page.getByText(/removed ClinicDesk's access/)).toBeVisible();
  await expect(connectButton(page)).toBeEnabled();
  await page.screenshot({ path: "test-results/shots/whatsapp-needs-reconnect.png", fullPage: true });
});
