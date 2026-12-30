/**
 * Phase 6 acceptance test: billing page, message retention, and erasing a patient.
 */
import { expect, test } from "@playwright/test";
import { onboardClinic } from "./helpers";

test("billing, retention and patient erasure", async ({ page }) => {
  await onboardClinic(page, "Tara Shah", "Bayview Clinic", "Dr. Anil Joshi");

  await page.getByRole("link", { name: "Billing" }).click();
  await expect(page.getByText("No plan assigned")).toBeVisible();
  await expect(page.getByText("Patient conversations this month")).toBeVisible();
  await page.screenshot({ path: "test-results/shots/billing.png", fullPage: true });

  await page.goto("/settings");
  await page.getByLabel("Keep WhatsApp message text for").selectOption("365");
  await page.getByText("Data and privacy").locator("..").locator("..").getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Retention saved")).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Keep WhatsApp message text for")).toHaveValue("365");

  // A patient writes in, then asks to be forgotten.
  await page.getByRole("link", { name: "WhatsApp Integration" }).click();
  await page.getByRole("button", { name: "Use a test number" }).click();
  await page.getByRole("button", { name: "Open conversations" }).click();
  await page.getByRole("button", { name: "Message as a patient" }).click();
  const sim = page.getByRole("dialog");
  await sim.getByLabel("Patient name").fill("Forget Me");
  await sim.getByLabel("Message").fill("Please delete my data");
  await sim.getByRole("button", { name: "Send as patient" }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: /Forget Me/ })).toBeVisible({ timeout: 15_000 });

  await page.getByRole("link", { name: "Patients" }).click();
  await page.getByRole("link", { name: "Forget Me" }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download their data" }).click();
  expect((await download).suggestedFilename()).toMatch(/^patient-data-.*\.json$/);

  await page.getByRole("button", { name: "Erase permanently" }).click();
  const dlg = page.getByRole("dialog");
  await expect(dlg.getByRole("button", { name: "Erase patient" })).toBeDisabled();
  await dlg.getByLabel("Type ERASE to confirm").fill("ERASE");
  await dlg.getByRole("button", { name: "Erase patient" }).click();
  await expect(page).toHaveURL(/\/patients$/);
  await expect(page.getByText("Forget Me").filter({ visible: true })).toHaveCount(0);
  await page.getByRole("link", { name: "Conversations" }).click();
  await expect(page.getByText("Please delete my data").filter({ visible: true })).toHaveCount(0);
});
