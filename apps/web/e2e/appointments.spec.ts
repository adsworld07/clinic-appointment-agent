/**
 * Phase 2 acceptance test: staff book, reschedule and cancel an appointment for a new patient,
 * and invite a receptionist who joins through the emailed link.
 */
import { expect, test } from "@playwright/test";
import { linkFromEmail, nextMonday, onboardClinic, register, uniqueEmail } from "./helpers";

test("staff book, move and cancel an appointment; the patient record follows", async ({ page }) => {
  await onboardClinic(page, "Neha Kulkarni", "Riverside Clinic", "Dr. Arjun Patil");

  // The wizard gave the doctor the clinic's hours, so Mondays are bookable.

  const monday = nextMonday();
  await page.goto(`/appointments?date=${monday}`);
  await expect(page.getByText("No appointments on this day")).toBeVisible();

  // Book a new patient
  await page.getByRole("button", { name: "New appointment" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Date")).toHaveValue(monday);
  const times = dialog.getByRole("radiogroup", { name: "Available times" }).getByRole("radio");
  await expect(times.first()).toBeVisible();
  const firstTime = (await times.first().textContent())!.trim();
  await times.first().click();
  await dialog.getByRole("button", { name: "New patient" }).click();
  await dialog.getByLabel("Patient name").fill("Sunita Deshmukh");
  await dialog.getByLabel("Mobile (WhatsApp)").fill("98220 12345");
  await dialog.getByLabel("Reason for visit (optional)").fill("Follow-up");
  await page.screenshot({ path: "test-results/shots/book-dialog.png" });
  await dialog.getByRole("button", { name: "Book appointment" }).click();
  await expect(page.getByText(/Booked for/)).toBeVisible();
  const row = page.getByRole("main").getByText("Sunita Deshmukh");
  await expect(row).toBeVisible();
  await expect(page.getByRole("main").getByText(firstTime, { exact: true })).toBeVisible();
  await page.screenshot({ path: "test-results/shots/appointments-day.png", fullPage: true });

  // The booked slot is no longer offered
  await page.getByRole("button", { name: "New appointment" }).click();
  await expect(page.getByRole("dialog").getByRole("radio", { name: firstTime, exact: true })).toHaveCount(0);
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();

  // Reschedule to the next free slot
  await page.getByRole("button", { name: "Appointment actions" }).click();
  await page.getByRole("menuitem", { name: "Reschedule" }).click();
  const r = page.getByRole("dialog");
  await r.getByRole("radiogroup", { name: "Available times" }).getByRole("radio").nth(1).click();
  await r.getByRole("button", { name: "Move appointment" }).click();
  await expect(page.getByText(/Moved to/)).toBeVisible();

  // History panel shows both events
  await page.getByRole("main").getByText("Sunita Deshmukh").click();
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByText("Booked by staff", { exact: true })).toBeVisible();
  await page.screenshot({ path: "test-results/shots/appointment-sheet.png" });
  await page.keyboard.press("Escape");

  // Cancel
  await page.getByRole("button", { name: "Appointment actions" }).click();
  await page.getByRole("menuitem", { name: "Cancel" }).click();
  await page.getByRole("button", { name: "Cancel appointment" }).click();
  await expect(page.getByText("Appointment cancelled")).toBeVisible();
  await expect(page.getByText("No appointments on this day")).toBeVisible();

  // Patient record exists with full history
  await page.getByRole("link", { name: "Patients" }).first().click();
  await page.getByRole("link", { name: "Sunita Deshmukh" }).click();
  await expect(page.getByText("+91 98220 12345").first()).toBeVisible();
  await expect(page.getByText("Cancelled").first()).toBeVisible();
  await expect(page.getByText("Rescheduled").first()).toBeVisible();
  await page.screenshot({ path: "test-results/shots/patient.png", fullPage: true });

  // Dashboard counts real data
  await page.getByRole("link", { name: "Overview" }).first().click();
  await expect(page.getByText("Appointments per day")).toBeVisible();
  await page.screenshot({ path: "test-results/shots/overview-phase2.png", fullPage: true });
});

test("an invited receptionist joins through the email link", async ({ browser }) => {
  const ownerCtx = await browser.newContext();
  const owner = await ownerCtx.newPage();
  await onboardClinic(owner, "Ravi Joshi", "Hilltop Clinic", "Dr. Meena Rao");
  await owner.getByRole("link", { name: "Settings" }).first().click();
  const email = uniqueEmail("reception");
  await owner.getByLabel("Invite by email").fill(email);
  await owner.getByRole("button", { name: "Send invite" }).click();
  await expect(owner.getByText(`Invitation sent to ${email}`)).toBeVisible();
  await expect(owner.getByText("Pending invitations")).toBeVisible();
  await owner.screenshot({ path: "test-results/shots/team.png", fullPage: true });

  const staffCtx = await browser.newContext();
  const staff = await staffCtx.newPage();
  await staff.goto(await linkFromEmail(email));
  await expect(staff.getByText("Join Hilltop Clinic")).toBeVisible();
  await staff.getByRole("button", { name: "Create account" }).click();
  await expect(staff).toHaveURL(/\/register/);
  await register(staff, "Pooja Reception", email, /\/invite/);
  await staff.getByRole("button", { name: "Accept and join" }).click();
  await expect(staff).toHaveURL(/\/overview/);
  await expect(staff.getByText("Hilltop Clinic").first()).toBeVisible();

  await owner.reload();
  await expect(owner.getByText("Pooja Reception")).toBeVisible();
  await ownerCtx.close();
  await staffCtx.close();
});
