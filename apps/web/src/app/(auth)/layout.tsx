import Link from "next/link";
import { Stethoscope } from "lucide-react";
import { APP_NAME } from "@/lib/config";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-svh flex-col items-center justify-center bg-muted/40 px-4 py-10">
      <Link href="/" className="mb-8 flex items-center gap-2 font-semibold tracking-tight">
        <span className="flex size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
          <Stethoscope className="size-4" />
        </span>
        {APP_NAME}
      </Link>
      <div className="w-full max-w-sm">{children}</div>
      <p className="mt-8 max-w-sm text-center text-xs text-muted-foreground">
        The WhatsApp receptionist for clinics. It handles admin queries and appointments, never medical advice.
      </p>
      <p className="mt-3 flex gap-4 text-xs text-muted-foreground">
        <Link className="underline" href="/privacy">Privacy policy</Link>
        <Link className="underline" href="/terms">Terms of service</Link>
      </p>
    </div>
  );
}
