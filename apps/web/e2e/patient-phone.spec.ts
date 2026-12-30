/**
 * The main journey, seen from both sides: a patient books by tapping on their (simulated) phone,
 * staff see it in the inbox and the diary, and the assistant page shows which tools were used.
 */
import { expect, test } from "@playwright/test";
import { onboardClinic } from "./helpers";

test.use({ viewport: { width: 1440, height: 900 } });

test("a patient books on their phone and staff see it in the diary", async ({ page }) => {
  await onboardClinic(page, "Nisha Verma", "Lakeside Clinic", "Dr. Farah Khan");

  await page.getByRole("link", { name: "WhatsApp Integration" }).click();
  await page.getByRole("button", { name: "Use a test number" }).click();
  await expect(page.getByText("WhatsApp connected", { exact: true })).toBeVisible();

  // The assistant's test chat explains itself: which tools ran, and that nothing is booked without a tap.
  await page.getByRole("link", { name: "AI Assistant" }).click();
  await page.getByLabel("Message as a patient").fill("I want to book an appointment");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.getByText("find_available_slots").first()).toBeVisible();
  await page.getByLabel("Message as a patient").fill("I have severe chest pain and can't breathe");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.getByText(/before any AI model/).first()).toBeVisible();

  await page.getByRole("switch", { name: "Answer patients automatically" }).click();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Saved — the assistant is answering patients")).toBeVisible();

  await page.getByRole("link", { name: "Conversations" }).click();
  await page.getByRole("button", { name: "Message as a patient" }).click();
  const sim = page.getByRole("dialog");
  await sim.getByLabel("Patient name").fill("Ishaan Test");
  await sim.getByLabel("Message").fill("Hi, I want to book an appointment");
  await sim.getByRole("button", { name: "Send as patient" }).click();

  const phone = page.getByRole("region", { name: "Patient phone" });
  const thread = page.getByRole("region", { name: "Conversation", exact: true });
  await phone.getByRole("button", { name: /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun), / }).first().click({ timeout: 20_000 });
  await phone.getByRole("button", { name: "Confirm", exact: true }).click({ timeout: 20_000 });
  await expect(thread.getByText(/is confirmed|booked/i).last()).toBeVisible({ timeout: 20_000 });
  // Buttons the patient already answered can't be tapped again.
  await expect(phone.getByRole("button", { name: "Confirm", exact: true })).toBeDisabled();

  // Staff take over; the assistant stops answering.
  await page.getByLabel("Reply", { exact: true }).fill("Hello Ishaan, please bring your old reports.");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(phone.getByText("Hello Ishaan, please bring your old reports.")).toBeVisible();

  await page.getByRole("link", { name: "Patients" }).click();
  await page.getByRole("link", { name: /Ishaan Test/ }).first().click();
  await expect(page.getByText("Dr. Farah Khan").first()).toBeVisible();
});
