import { WEEKDAYS } from "@clinic/shared";
import type { TimeRange } from "./types";

export const formatINR = (minor: number) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: minor % 100 ? 2 : 0 }).format(minor / 100);

/** "Mon 09:00–13:00, 17:00–20:00 · Tue …" in a compact form. */
export function summariseSchedule(ranges: TimeRange[]): string {
  if (!ranges.length) return "No hours set";
  const days = [1, 2, 3, 4, 5, 6, 0].filter((d) => ranges.some((r) => r.weekday === d));
  return days.map((d) => WEEKDAYS[d]!.slice(0, 3)).join(", ");
}

/** Time zones offered in clinic settings (all IANA zones the browser knows, India first). */
export function timeZones(): string[] {
  const all = typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : ["Asia/Kolkata"];
  return ["Asia/Kolkata", ...all.filter((z) => z !== "Asia/Kolkata" && z !== "Asia/Calcutta")];
}

/** "Mon, 14 Dec" in the clinic's time zone. */
export const formatDay = (iso: string | Date, timeZone: string) =>
  new Intl.DateTimeFormat("en-IN", { timeZone, weekday: "short", day: "numeric", month: "short" }).format(new Date(iso));

/** "9:30 am" in the clinic's time zone. */
export const formatTime = (iso: string | Date, timeZone: string) =>
  new Intl.DateTimeFormat("en-IN", { timeZone, hour: "numeric", minute: "2-digit" }).format(new Date(iso));

/** "Mon, 14 Dec, 9:30 am" in the clinic's time zone. */
export const formatDateTime = (iso: string | Date, timeZone: string) => `${formatDay(iso, timeZone)}, ${formatTime(iso, timeZone)}`;

/** "+91 98765 43210" from the stored "919876543210" (best effort; other countries shown with +). */
export function formatPhone(digits: string): string {
  if (digits.startsWith("91") && digits.length === 12) return `+91 ${digits.slice(2, 7)} ${digits.slice(7)}`;
  if (digits.startsWith("1") && digits.length === 11) return `+1 ${digits.slice(1, 4)} ${digits.slice(4, 7)} ${digits.slice(7)}`;
  return `+${digits}`;
}

/** Long date label for a local YYYY-MM-DD, e.g. "Monday, 14 December 2026". */
export function formatLongDate(ymd: string): string {
  const [y, m, d] = ymd.split("-").map(Number) as [number, number, number];
  return new Intl.DateTimeFormat("en-IN", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(new Date(Date.UTC(y, m - 1, d)));
}

export const STATUS_LABEL: Record<string, string> = {
  PENDING: "Awaiting approval",
  CONFIRMED: "Confirmed",
  RESCHEDULED: "Rescheduled",
  CANCELLED: "Cancelled",
  COMPLETED: "Completed",
  NO_SHOW: "No-show",
};
