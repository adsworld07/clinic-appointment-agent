import { expect, type Page } from "@playwright/test";
import { readdirSync, readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { OUTBOX } from "../playwright.config";

export const PASSWORD = "correct-horse-battery-staple";
export const uniqueEmail = (p: string) => `${p}.${randomBytes(3).toString("hex")}@example.test`;

/** Waits for the newest email to `to` and returns the first link in it. */
export async function linkFromEmail(to: string): Promise<string> {
  let link: string | undefined;
  await expect
    .poll(
      () => {
        if (!existsSync(OUTBOX)) return undefined;
        const mails = readdirSync(OUTBOX)
          .sort()
          .reverse()
          .map((f) => JSON.parse(readFileSync(path.join(OUTBOX, f), "utf8")) as { to: string; text: string });
        link = mails.find((m) => m.to === to)?.text.match(/https?:\/\/\S+/)?.[0];
        return link;
      },
      { message: `waiting for an email to ${to}` },
    )
    .toBeTruthy();
  return link!;
}

/** Register → verify via the emailed link → log in. Ends on the onboarding wizard. */
export async function signUp(page: Page, name: string, email: string, landsOn: RegExp = /\/onboarding/) {
  await page.goto("/register");
  await register(page, name, email, landsOn);
}

/** Fills the registration form already on screen, verifies the email and logs in. */
export async function register(page: Page, name: string, email: string, landsOn: RegExp) {
  await page.getByLabel("Your name").fill(name);
  await page.getByLabel("Work email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("Check your email")).toBeVisible();

  await page.goto(await linkFromEmail(email));
  await expect(page.getByText("Email verified")).toBeVisible();

  await page.getByRole("button", { name: "Go to log in" }).click();
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page).toHaveURL(landsOn);
}

/** Full owner setup through the wizard, ending on the dashboard. */
export async function onboardClinic(page: Page, owner: string, clinic: string, doctor: string) {
  await signUp(page, owner, uniqueEmail(owner.split(" ")[0]!.toLowerCase()));
  await createClinic(page, clinic);
  await addDoctorInWizard(page, doctor, "General Physician", "500");
  await page.getByRole("button", { name: "Continue to hours" }).click();
  await page.getByRole("button", { name: "Save and continue" }).click();
  await page.getByRole("button", { name: "Skip for now" }).click();
  await page.getByRole("button", { name: "Save and continue" }).click();
  await page.getByRole("button", { name: "Continue", exact: true }).click(); // knowledge base
  await page.getByRole("button", { name: "Looks good — continue" }).click(); // sandbox
  await page.getByRole("button", { name: "Not yet — go to the dashboard" }).click();
  await expect(page).toHaveURL(/\/overview/);
}

/** The next Monday at least 2 days away, as YYYY-MM-DD in India time. */
export function nextMonday(): string {
  const ist = new Date(Date.now() + 330 * 60_000);
  const d = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate() + 2));
  while (d.getUTCDay() !== 1) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

export async function createClinic(page: Page, clinicName: string) {
  await page.getByLabel("Clinic name").fill(clinicName);
  await page.getByLabel("Clinic phone").fill("+91 98765 43210");
  await page.getByLabel("City").fill("Pune");
  await page.getByRole("button", { name: "Create clinic" }).click();
  await expect(page.getByText("Add your doctors")).toBeVisible();
  await page.screenshot({ path: "test-results/shots/onboarding-doctors.png", fullPage: true });
}

export async function addDoctorInWizard(page: Page, name: string, speciality: string, fee: string) {
  await page.getByLabel("Full name").fill(name);
  await page.getByLabel("Specialisations").fill(speciality);
  await page.getByLabel("Consultation fee (₹)").fill(fee);
  await page.getByRole("button", { name: /^Add (another )?doctor$/ }).click();
  // Scope to the page body: the "added" toast is also a list item.
  await expect(page.getByRole("main").getByRole("listitem").filter({ hasText: name })).toBeVisible();
}
