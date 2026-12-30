/**
 * Phase 3 acceptance test: connect a test WhatsApp number, receive a patient message through
 * the simulator, reply as staff (which takes over from the assistant), then hand back.
 */
import { expect, test } from "@playwright/test";
import { onboardClinic } from "./helpers";

test("a patient message arrives in the inbox and staff can reply", async ({ page }) => {
  await onboardClinic(page, "Farah Khan", "Seaside Clinic", "Dr. Omar Shaikh");

  await page.getByRole("link", { name: "WhatsApp Integration" }).click();
  await expect(page.getByText("Real WhatsApp connection is not set up on this server yet")).toBeVisible();
  await page.getByRole("button", { name: "Use a test number" }).click();
  await expect(page.getByText("WhatsApp connected", { exact: true })).toBeVisible();
  await expect(page.getByText("Test number", { exact: true })).toBeVisible();
  await page.screenshot({ path: "test-results/shots/whatsapp-connected.png", fullPage: true });

  await page.getByRole("button", { name: "Open conversations" }).click();
  await page.getByRole("button", { name: "Message as a patient" }).click();
  const sim = page.getByRole("dialog");
  await sim.getByLabel("Patient name").fill("Rohan Test");
  await sim.getByLabel("Message").fill("Do you have parking at the clinic?");
  await sim.getByRole("button", { name: "Send as patient" }).click();
  await expect(page.getByText("Message sent as patient")).toBeVisible();
  await page.keyboard.press("Escape");

  const item = page.getByRole("button", { name: /Rohan Test/ });
  await expect(item).toBeVisible({ timeout: 15_000 });
  await expect(item.getByText("Needs attention")).toBeVisible();
  await item.click();
  await expect(page.getByText("Do you have parking at the clinic?").last()).toBeVisible();

  await page.getByLabel("Reply").fill("Yes, free parking is available behind the building.");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.getByText("Yes, free parking is available behind the building.")).toBeVisible();
  await expect(page.getByLabel("Delivered").last()).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("Staff handling").first()).toBeVisible();
  await page.screenshot({ path: "test-results/shots/conversation.png" });

  await page.getByRole("button", { name: "Hand back to assistant" }).click();
  await expect(page.getByText("Assistant replying")).toBeVisible();
});
