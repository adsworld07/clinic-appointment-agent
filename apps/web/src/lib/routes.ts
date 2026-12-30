import type { Me } from "./types";

const PENDING_INVITE_KEY = "clinic.pendingInvite";

/** Remembers an invite link across sign-up and email verification, so the person lands back on it. */
export const pendingInvite = {
  get: () => (typeof window === "undefined" ? null : window.localStorage.getItem(PENDING_INVITE_KEY)),
  set: (token: string) => window.localStorage.setItem(PENDING_INVITE_KEY, token),
  clear: () => window.localStorage.removeItem(PENDING_INVITE_KEY),
};

/** Where a user should land after logging in. */
export function homeFor(me: Me): string {
  const invite = pendingInvite.get();
  if (invite) return `/invite?token=${encodeURIComponent(invite)}`;
  if (me.memberships.length === 0) return me.platformRole === "SUPER_ADMIN" ? "/admin" : "/onboarding";
  const current = me.memberships[0]!;
  // Only owners and admins run the setup wizard; invited doctors and staff go straight in.
  const setsUp = current.role === "OWNER" || current.role === "ADMIN";
  return setsUp && current.onboardingStep < 5 ? "/onboarding" : "/overview";
}
