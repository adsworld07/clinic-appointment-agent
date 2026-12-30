import Link from "next/link";
import { Stethoscope } from "lucide-react";
import { APP_NAME, CONTACT_EMAIL, LEGAL_REVIEWED } from "@/lib/config";

/** Public pages (no sign-in): privacy policy and terms. */
export default function LegalLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-svh bg-muted/40 px-4 py-10">
      <div className="mx-auto max-w-2xl">
        <Link href="/" className="mb-8 flex items-center gap-2 font-semibold tracking-tight">
          <span className="flex size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <Stethoscope className="size-4" />
          </span>
          {APP_NAME}
        </Link>
        {LEGAL_REVIEWED ? null : (
          <p role="note" className="mb-6 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
            Draft, pending legal review. This text describes how the service works today but has not yet been approved by a lawyer.
          </p>
        )}
        <article className="space-y-4 rounded-xl border bg-background p-6 text-sm leading-6 sm:p-8 [&_h1]:text-2xl [&_h1]:font-semibold [&_h1]:tracking-tight [&_h2]:pt-2 [&_h2]:text-base [&_h2]:font-semibold [&_li]:ml-5 [&_li]:list-disc">
          {children}
          <h2>Contact</h2>
          <p>
            {CONTACT_EMAIL ? (
              <>
                Questions, requests or complaints: <a className="underline" href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>.
              </>
            ) : (
              "Contact details will be published here before launch."
            )}
          </p>
        </article>
        <p className="mt-6 flex gap-4 text-xs text-muted-foreground">
          <Link className="underline" href="/privacy">Privacy policy</Link>
          <Link className="underline" href="/terms">Terms of service</Link>
          <Link className="underline" href="/login">Sign in</Link>
        </p>
      </div>
    </div>
  );
}
