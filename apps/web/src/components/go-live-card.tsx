"use client";

import Link from "next/link";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { CheckCircle2, CircleAlert, Loader2, Rocket } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { LoadingRows } from "@/components/page";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";

const FIX: { match: RegExp; href: string }[] = [
  { match: /opening hours/i, href: "/settings#hours" },
  { match: /doctor/i, href: "/doctors" },
  { match: /WhatsApp/i, href: "/whatsapp" },
];

/** Final onboarding step: shows what is missing, then switches the assistant on. */
export function GoLiveCard({ onLive }: { onLive: () => void }) {
  const { tenant } = useAuth();
  const q = useQuery({ queryKey: ["launch-checklist", tenant?.id], queryFn: () => api<{ missing: string[] }>("/tenants/current/launch-checklist") });
  const [busy, setBusy] = useState(false);
  const ready = q.data && q.data.missing.length === 0;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Go live</CardTitle>
        <CardDescription>The assistant starts answering patients on your WhatsApp number. Your team can take over any conversation at any time.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {!q.data ? (
          <LoadingRows rows={3} />
        ) : ready ? (
          <p className="flex items-center gap-2 text-sm">
            <CheckCircle2 className="size-4 text-emerald-600" /> Everything needed is in place.
          </p>
        ) : (
          <ul className="space-y-2">
            {q.data.missing.map((m) => (
              <li key={m} className="flex items-center gap-2 text-sm">
                <CircleAlert className="size-4 shrink-0 text-amber-600" />
                <span className="flex-1">{m}</span>
                <Button size="sm" variant="outline" nativeButton={false} render={<Link href={FIX.find((f) => f.match.test(m))?.href ?? "/settings"} />}>
                  Fix
                </Button>
              </li>
            ))}
          </ul>
        )}
        <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
          <li>The assistant never diagnoses or suggests medicines.</li>
          <li>Messages that match a fixed list of emergency phrases get the emergency number and are flagged to your team. Other wordings can be missed, so do not rely on it to notice an emergency.</li>
          <li>Bookings are only made after the patient taps Confirm.</li>
        </ul>
        <Button
          disabled={!ready || busy}
          onClick={async () => {
            setBusy(true);
            try {
              await api("/tenants/current/activate", { method: "POST" });
              toast.success("You’re live! The assistant is now answering patients.");
              onLive();
            } catch (e) {
              toast.error(e instanceof Error ? e.message : "Could not go live");
              void q.refetch();
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? <Loader2 className="animate-spin" /> : <Rocket />} Switch on the assistant
        </Button>
      </CardContent>
    </Card>
  );
}
