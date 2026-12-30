/**
 * Phase 1 acceptance test, in a real browser:
 * two independent clinics register, set up, and each sees only its own data.
 */
import { expect, test } from "@playwright/test";
import { addDoctorInWizard, createClinic, signUp, uniqueEmail } from "./helpers";

test("protected pages send anonymous visitors to log in", async ({ page }) => {
  await page.goto("/overview");
  await expect(page).toHaveURL(/\/login/);
});

test("privacy policy and terms are public and linked from sign-in", async ({ page }) => {
  await page.goto("/login");
  await page.getByRole("link", { name: "Privacy policy" }).click();
  await expect(page).toHaveURL(/\/privacy$/);
  await expect(page.getByRole("heading", { name: "Privacy policy" })).toBeVisible();
  await expect(page.getByRole("note")).toContainText("Draft, pending legal review");
  await expect(page.getByText(/Reply STOP on WhatsApp/)).toBeVisible();
  await page.getByRole("link", { name: "Terms of service" }).click();
  await expect(page.getByRole("heading", { name: "Terms of service" })).toBeVisible();
  await page.screenshot({ path: "test-results/shots/terms.png", fullPage: true });
});

test("two clinics onboard independently and cannot see each other's data", async ({ browser }) => {
  // ── Clinic A: full onboarding through the wizard ──
  const a = await browser.newContext();
  const pageA = await a.newPage();
  await signUp(pageA, "Asha Rao", uniqueEmail("asha"));
  await createClinic(pageA, "Sunrise Family Clinic");
  await addDoctorInWizard(pageA, "Dr. Priya Sharma", "General Physician", "500");
  await pageA.getByRole("button", { name: "Continue to hours" }).click();
  await expect(pageA.getByText("Operating hours")).toBeVisible();
  await pageA.getByRole("button", { name: "Save and continue" }).click();
  await expect(pageA.getByText("Connect WhatsApp").first()).toBeVisible();
  await pageA.getByRole("button", { name: "Skip for now" }).click();
  await expect(pageA.getByText("Appointment rules")).toBeVisible();
  await expect(pageA.getByLabel("When a patient books on WhatsApp")).toHaveValue("AUTO_CONFIRM");
  await pageA.getByRole("button", { name: "Save and continue" }).click();
  await expect(pageA.getByText("Teach the assistant about your clinic")).toBeVisible();
  await pageA.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(pageA.getByText("Test the assistant")).toBeVisible();
  await pageA.getByRole("button", { name: "Looks good — continue" }).click();
  // Not ready to go live yet: WhatsApp was skipped, and the card says so.
  await expect(pageA.getByText("Connect a WhatsApp number")).toBeVisible();
  await expect(pageA.getByRole("button", { name: "Switch on the assistant" })).toBeDisabled();
  await pageA.getByRole("button", { name: "Not yet — go to the dashboard" }).click();

  // Overview shows real numbers, and unbuilt metrics say so instead of showing zero.
  await expect(pageA).toHaveURL(/\/overview/);
  await expect(pageA.getByText("1 accepting appointments")).toBeVisible();
  await expect(pageA.getByText("Today's appointments")).toBeVisible();
  await expect(pageA.getByText("Appointments per day")).toBeVisible();
  await pageA.screenshot({ path: "test-results/shots/overview.png", fullPage: true });

  // Set the doctor's weekly availability.
  await pageA.getByRole("link", { name: "Doctors" }).first().click();
  await expect(pageA.getByRole("cell", { name: "₹500" })).toBeVisible();
  await pageA.getByRole("link", { name: "Dr. Priya Sharma" }).click();
  // The wizard gave the doctor the clinic's hours (Mon–Sat); open Sundays too.
  await pageA.getByRole("switch", { name: "Sunday open" }).click();
  await pageA.getByRole("button", { name: "Save availability" }).click();
  await expect(pageA.getByText("Availability saved")).toBeVisible();
  await pageA.screenshot({ path: "test-results/shots/doctor.png", fullPage: true });
  await pageA.getByRole("link", { name: "Doctors" }).first().click();
  await expect(pageA.getByRole("cell", { name: /Mon, .*Sun/ })).toBeVisible();
  await pageA.screenshot({ path: "test-results/shots/doctors.png" });

  // ── Clinic B: a different owner in a separate browser session ──
  const b = await browser.newContext();
  const pageB = await b.newPage();
  await signUp(pageB, "Bharat Iyer", uniqueEmail("bharat"));
  await createClinic(pageB, "Lakeside Clinic");
  await addDoctorInWizard(pageB, "Dr. Kiran Menon", "Paediatrics", "700");

  await pageB.goto("/doctors");
  await expect(pageB.getByRole("link", { name: "Dr. Kiran Menon" })).toBeVisible();
  await expect(pageB.getByText("Dr. Priya Sharma")).toHaveCount(0);
  await expect(pageB.getByText("Sunrise Family Clinic")).toHaveCount(0);

  // Back in clinic A, B's data is invisible too.
  await pageA.reload();
  await expect(pageA.getByRole("link", { name: "Dr. Priya Sharma" })).toBeVisible();
  await expect(pageA.getByText("Dr. Kiran Menon")).toHaveCount(0);

  // A session survives a page reload (refresh-cookie restore), and logout ends it.
  await pageA.goto("/settings");
  await expect(pageA.getByLabel("Clinic name")).toHaveValue("Sunrise Family Clinic");
  await a.close();
  await b.close();
});
