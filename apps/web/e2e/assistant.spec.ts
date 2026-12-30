/**
 * Phase 4 acceptance test: a clinic connects a test number, teaches the assistant one answer,
 * tries it in the sandbox, goes live, and a patient books an appointment on (simulated) WhatsApp.
 */
import { expect, test } from "@playwright/test";
import { addDoctorInWizard, createClinic, signUp, uniqueEmail } from "./helpers";

test("set up the assistant, go live, and a patient books on WhatsApp", async ({ page }) => {
  await signUp(page, "Meera Joshi", uniqueEmail("meera"));
  await createClinic(page, "Hilltop Clinic");
  await addDoctorInWizard(page, "Dr. Arjun Rao", "General Physician", "600");
  await page.getByRole("button", { name: "Continue to hours" }).click();
  await page.getByRole("button", { name: "Save and continue" }).click();
  await expect(page.getByText("Dr. Arjun Rao will see patients during clinic hours")).toBeVisible();

  await page.getByRole("button", { name: "Use a test number" }).click();
  await expect(page.getByText("Appointment rules")).toBeVisible();
  await page.getByRole("button", { name: "Save and continue" }).click();

  // Step 7: knowledge base
  await page.getByRole("button", { name: "How to reach us and parking" }).click();
  const dlg = page.getByRole("dialog");
  await dlg.getByRole("textbox", { name: "Answer" }).fill("We are on the first floor above City Pharmacy. Free parking behind the building.");
  await dlg.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("main").getByText("Free parking behind the building.")).toBeVisible();
  await page.screenshot({ path: "test-results/shots/onboarding-knowledge.png", fullPage: true });
  await page.getByRole("button", { name: "Continue", exact: true }).click();

  // Step 8: sandbox
  await page.getByRole("button", { name: "I want to book an appointment" }).click();
  const firstSlot = page.getByRole("button", { name: /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun), / }).first();
  await expect(firstSlot).toBeVisible();
  await firstSlot.click();
  await expect(page.getByText(/Tap Confirm to book it/)).toBeVisible();
  await page.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(page.getByText(/Test mode — nothing was changed/)).toBeVisible();
  await page.getByLabel("Message as a patient").fill("where can I park?");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  // The reply itself; the same text also appears in the collapsed tool trace.
  await expect(page.locator("p", { hasText: "We are on the first floor above City Pharmacy. Free parking behind the building." }).last()).toBeVisible();
  await page.screenshot({ path: "test-results/shots/onboarding-sandbox.png", fullPage: true });
  await page.getByRole("button", { name: "Looks good — continue" }).click();

  // Step 9: go live
  await expect(page.getByText("Everything needed is in place.")).toBeVisible();
  await page.getByRole("button", { name: "Switch on the assistant" }).click();
  await expect(page).toHaveURL(/\/overview/);

  // A patient books over (simulated) WhatsApp.
  await page.getByRole("link", { name: "Conversations" }).click();
  await page.getByRole("button", { name: "Message as a patient" }).click();
  const sim = page.getByRole("dialog");
  await sim.getByLabel("Patient name").fill("Kavya Test");
  await sim.getByLabel("Message").fill("Hi, I want to book an appointment");
  await sim.getByRole("button", { name: "Send as patient" }).click();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: /Kavya Test/ }).click();
  await expect(page.getByText("Here are the next free times with Dr. Arjun Rao").last()).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("Assistant replying")).toBeVisible();
  // The patient was first told they are talking to an automated assistant.
  await expect(page.getByText(/automated WhatsApp assistant for Hilltop Clinic/).last()).toBeVisible();
  await page.screenshot({ path: "test-results/shots/assistant-conversation.png" });

  await page.getByRole("link", { name: "AI Assistant" }).click();
  await expect(page.getByRole("switch", { name: "Answer patients automatically" })).toBeChecked();
  // Settings save with empty optional fields, and with a custom welcome line.
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Saved — the assistant is answering patients")).toBeVisible();
  await page.getByLabel("Welcome line (optional, English)").fill("Welcome to Hilltop Clinic! This is our automated assistant.");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Saved — the assistant is answering patients").last()).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Welcome line (optional, English)")).toHaveValue("Welcome to Hilltop Clinic! This is our automated assistant.");
  await page.screenshot({ path: "test-results/shots/ai-assistant.png", fullPage: true });
});
