/**
 * The developer test connection form (development servers with WHATSAPP_DEV_CONNECT on).
 * The server's answers are simulated here; the real server path is covered by the API tests.
 */
import { expect, test } from "@playwright/test";
import { createClinic, signUp, uniqueEmail } from "./helpers";

test("developer test connection: token field is hidden, Meta's refusal is shown, success shows the test badge", async ({ page }) => {
  await page.route("**/whatsapp/account", async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    await route.fulfill({ json: { account: null, embeddedSignup: null, testNumberAllowed: true, developerConnect: true, webhookUrl: "http://localhost/webhooks/whatsapp" } });
  });
  let attempts = 0;
  let lastBody: unknown;
  await page.route("**/whatsapp/connect/developer", async (route) => {
    lastBody = route.request().postDataJSON();
    if (++attempts === 1) {
      return route.fulfill({ status: 502, json: { statusCode: 502, message: "Meta rejected the connection at step “check the access token and phone number ID”: Error validating access token: Session has expired" } });
    }
    await route.fulfill({
      status: 201,
      json: {
        id: "acc-dev", provider: "CLOUD", status: "CONNECTED", wabaId: "1000000010", phoneNumberId: "1000000011", displayPhoneNumber: "15550001234",
        verifiedName: "Test Number", qualityRating: "GREEN", connectedAt: new Date().toISOString(), disconnectedAt: null, lastError: null, developerConnection: true,
      },
    });
  });

  await signUp(page, "Dev Tester", uniqueEmail("devconnect"));
  await createClinic(page, "Developer Connect Clinic");
  await page.goto("/whatsapp");

  const form = page.getByRole("form", { name: "Developer test connection" });
  await expect(form).toBeVisible();
  await expect(page.getByText(/connect Meta’s developer test number below/)).toBeVisible();
  await expect(page.getByLabel("Access token")).toHaveAttribute("type", "password");
  await page.getByLabel("WhatsApp Business Account ID").fill("1000000010");
  await page.getByLabel("Phone number ID").fill("1000000011");
  await page.getByLabel("Access token").fill("EAAGplaceholder-expired");
  await form.getByRole("button", { name: "Connect test number" }).click();
  await expect(form.getByRole("alert").filter({ hasText: /Session has expired/ })).toBeVisible();
  await expect(form.getByRole("button", { name: "Connect test number" })).toBeEnabled();

  await page.getByLabel("Access token").fill("EAAGplaceholder-fresh");
  await form.getByRole("button", { name: "Connect test number" }).click();
  await expect(page.getByText("Developer test connection", { exact: true })).toBeVisible();
  await expect(page.getByText(/Only the recipient numbers you added in Meta’s API Setup/)).toBeVisible();
  expect(lastBody).toEqual({ wabaId: "1000000010", phoneNumberId: "1000000011", accessToken: "EAAGplaceholder-fresh" });
  await page.screenshot({ path: "test-results/shots/whatsapp-developer-connected.png", fullPage: true });
});
