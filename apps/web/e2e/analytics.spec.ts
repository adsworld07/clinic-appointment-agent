/**
 * Phase 5 acceptance test: reminder settings, reminder templates, and the analytics page.
 */
import { expect, test } from "@playwright/test";
import { onboardClinic } from "./helpers";

test("reminder settings, templates and analytics", async ({ page }) => {
  await onboardClinic(page, "Sara Mathew", "Greenfield Clinic", "Dr. Vivek Nair");

  // Reminders are on by default and can be switched off per clinic.
  await page.goto("/settings");
  const r24 = page.getByRole("switch", { name: "Reminder a day before the appointment" });
  await expect(r24).toBeChecked();
  await r24.click();
  await page.locator("#appointments").getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Appointment rules saved")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("switch", { name: "Reminder a day before the appointment" })).not.toBeChecked();

  // A test number gets its reminder templates approved at once.
  await page.getByRole("link", { name: "WhatsApp Integration" }).click();
  await page.getByRole("button", { name: "Use a test number" }).click();
  await expect(page.getByText("Reminder message templates")).toBeVisible();
  await expect(page.getByText("Approved", { exact: true })).toHaveCount(8, { timeout: 20_000 });
  await page.screenshot({ path: "test-results/shots/templates.png", fullPage: true });

  // A patient writes in, so the charts have something to show.
  await page.getByRole("button", { name: "Open conversations" }).click();
  for (const text of ["Hello", "What are your timings?"]) {
    await page.getByRole("button", { name: "Message as a patient" }).click();
    await page.getByRole("dialog").getByLabel("Message").fill(text);
    await page.getByRole("dialog").getByRole("button", { name: "Send as patient" }).click();
    await page.keyboard.press("Escape");
  }
  await expect(page.getByRole("button", { name: /Test Patient/ })).toBeVisible({ timeout: 15_000 });

  // Analytics
  await page.getByRole("link", { name: "Analytics" }).click();
  await expect(page.getByText("Appointments booked per day")).toBeVisible();
  await expect(page.getByText("When patients message")).toBeVisible();
  await expect(page.getByText("WhatsApp usage this month")).toBeVisible();
  await page.getByRole("button", { name: "7 days" }).click();
  await expect(page.getByRole("button", { name: "7 days" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("img", { name: /over the last 7 days/ })).toBeVisible();
  await page.screenshot({ path: "test-results/shots/analytics.png", fullPage: true });
});
