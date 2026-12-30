/**
 * Two-step login through the real UI: set up with an authenticator key, save recovery codes,
 * then log in again with a code (and with a recovery code).
 */
import { expect, test } from "@playwright/test";
import { createHmac } from "node:crypto";
import { PASSWORD, signUp, uniqueEmail } from "./helpers";

/** Minimal authenticator (RFC 6238), standing in for the phone app. */
function totp(secret: string, offsetSteps = 0): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = 0, value = 0;
  const bytes: number[] = [];
  for (const ch of secret.replace(/\s/g, "")) {
    value = (value << 5) | alphabet.indexOf(ch);
    bits += 5;
    if (bits >= 8) { bytes.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000) + offsetSteps));
  const mac = createHmac("sha1", Buffer.from(bytes)).update(counter).digest();
  const o = mac[mac.length - 1]! & 15;
  return String((mac.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

test("two-step login: set up, then log in with a code or a recovery code", async ({ page, browser }) => {
  const email = uniqueEmail("tara");
  await signUp(page, "Tara Shah", email);

  await page.goto("/account");
  await expect(page.getByRole("heading", { name: "Account security" })).toBeVisible();
  await page.getByRole("button", { name: "Set up two-step login" }).click();
  await expect(page.getByRole("img", { name: /QR code/ })).toBeVisible();
  const secret = (await page.getByLabel("Set-up key").textContent())!;
  await page.getByLabel("6-digit code").fill(totp(secret));
  await page.getByRole("button", { name: "Turn on" }).click();
  await expect(page.getByRole("list", { name: "Recovery codes" }).getByRole("listitem")).toHaveCount(8);
  const codes = (await page.getByRole("list", { name: "Recovery codes" }).getByRole("listitem").allTextContents()).map((c) => c.trim());
  expect(codes).toHaveLength(8);
  await page.screenshot({ path: "test-results/shots/two-step-recovery-codes.png", fullPage: true });
  await page.getByRole("button", { name: "I’ve saved them" }).click();
  await expect(page.getByText("On. Recovery codes left: 8")).toBeVisible();

  // A fresh browser: password, then the code from the app.
  const fresh = await browser.newContext();
  const p2 = await fresh.newPage();
  await p2.goto("/login");
  await p2.getByLabel("Email").fill(email);
  await p2.getByLabel("Password").fill(PASSWORD);
  await p2.getByRole("button", { name: "Log in" }).click();
  const codeField = p2.getByLabel("Code from your authenticator app");
  await expect(codeField).toBeVisible();
  await codeField.fill(totp(secret, 1)); // the next code (the current one was used to turn it on)
  await p2.getByRole("button", { name: "Log in" }).click();
  await expect(p2).toHaveURL(/\/onboarding/);
  await fresh.close();

  // Another fresh browser: a recovery code instead of the app.
  const third = await browser.newContext();
  const p3 = await third.newPage();
  await p3.goto("/login");
  await p3.getByLabel("Email").fill(email);
  await p3.getByLabel("Password").fill(PASSWORD);
  await p3.getByRole("button", { name: "Log in" }).click();
  await p3.getByLabel("Code from your authenticator app").fill(codes[0]!);
  await p3.getByRole("button", { name: "Log in" }).click();
  await expect(p3).toHaveURL(/\/onboarding/);
  await p3.goto("/account");
  await expect(p3.getByText("On. Recovery codes left: 7")).toBeVisible();
  await third.close();
});
