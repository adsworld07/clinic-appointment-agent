"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Loader2, RefreshCw } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { LoadingRows } from "@/components/page";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import type { WaTemplateInfo } from "@/lib/types";

const TITLE: Record<string, string> = {
  appointment_reminder: "Appointment reminder",
  appointment_confirmed: "Appointment confirmed",
  appointment_rescheduled: "Appointment moved",
  appointment_cancelled: "Appointment cancelled",
  follow_up_reminder: "Follow-up reminder",
  missed_appointment: "Missed appointment",
  doctor_unavailable: "Doctor unavailable",
  visit_feedback: "Visit feedback",
};

function StatusBadge({ status }: { status: string }) {
  if (status === "APPROVED") return <Badge className="bg-emerald-100 text-emerald-900 hover:bg-emerald-100">Approved</Badge>;
  if (status === "PENDING" || status === "IN_APPEAL") return <Badge variant="secondary">Waiting for WhatsApp review</Badge>;
  if (status === "NOT_SUBMITTED") return <Badge variant="outline">Not submitted</Badge>;
  return <Badge variant="destructive">{status === "ERROR" ? "Could not submit" : status.charAt(0) + status.slice(1).toLowerCase()}</Badge>;
}

/** Status of the message templates used for reminders (only shown once WhatsApp is connected). */
export function TemplatesCard() {
  const { tenant } = useAuth();
  const qc = useQueryClient();
  const canEdit = tenant?.role === "OWNER" || tenant?.role === "ADMIN";
  const q = useQuery({ queryKey: ["wa-templates", tenant?.id], queryFn: () => api<WaTemplateInfo[]>("/whatsapp/templates"),
    // Keep checking while WhatsApp is still reviewing (or the first submission is still running).
    refetchInterval: (query) => (query.state.data?.every((t) => t.status === "APPROVED") ? false : 10_000),
  });
  const [busy, setBusy] = useState(false);
  const notReady = q.data?.filter((t) => t.status !== "APPROVED").length ?? 0;
  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-4 space-y-0">
        <div>
          <CardTitle>Reminder message templates</CardTitle>
          <CardDescription className="mt-1.5">
            WhatsApp must approve these before reminders can reach patients who haven&apos;t written in the last 24 hours. Review usually takes minutes, sometimes up to a day.
          </CardDescription>
        </div>
        {canEdit ? (
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                qc.setQueryData(["wa-templates", tenant?.id], await api<WaTemplateInfo[]>("/whatsapp/templates/sync", { method: "POST" }));
                toast.success("Template status refreshed");
              } catch (e) {
                toast.error(e instanceof Error ? e.message : "Could not refresh");
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? <Loader2 className="animate-spin" /> : <RefreshCw />} {notReady ? "Submit and refresh" : "Refresh"}
          </Button>
        ) : null}
      </CardHeader>
      <CardContent>
        {!q.data ? (
          <LoadingRows rows={4} />
        ) : (
          <ul className="divide-y">
            {q.data.map((t) => (
              <li key={t.name} className="py-3 first:pt-0 last:pb-0">
                <div className="flex items-center justify-between gap-3">
                  <p className="font-medium">{TITLE[t.name] ?? t.name}</p>
                  <StatusBadge status={t.status} />
                </div>
                <p className="mt-1 text-sm text-muted-foreground">{t.body.replace("{{1}}", "[patient]").replace("{{2}}", "[doctor]").replace("{{3}}", "[clinic]").replace("{{4}}", "[date and time]")}</p>
                {t.reason ? <p className="mt-1 text-xs text-destructive">Reason: {t.reason}</p> : null}
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
