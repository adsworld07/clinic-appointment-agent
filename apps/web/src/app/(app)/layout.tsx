import { Suspense } from "react";
import { AppShell } from "@/components/app-shell";
import { FullPageSpinner } from "@/components/full-page-spinner";

/**
 * Every page in this area needs a logged-in user, which is only known in the browser,
 * so the shell renders a spinner until then. Opt out of instant-navigation prerender validation.
 */
export const instant = false;

export default function ClinicAppLayout({ children }: { children: React.ReactNode }) {
  return (
    <Suspense fallback={<FullPageSpinner />}>
      <AppShell>{children}</AppShell>
    </Suspense>
  );
}
