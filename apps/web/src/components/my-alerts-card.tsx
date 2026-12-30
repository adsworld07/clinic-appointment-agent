"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";

interface MyAlerts {
  role: string;
  handoverAlerts: boolean;
  alertsAvailable: boolean;
}

/** Each team member's own choice: an email when a WhatsApp chat needs a person. */
export function MyAlertsCard() {
  const { tenant } = useAuth();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["team-me", tenant?.id], queryFn: () => api<MyAlerts>("/team/me") });
  if (!q.data?.alertsAvailable) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>My alerts</CardTitle>
        <CardDescription>
          The app also chimes and shows a pop-up while it is open. Emails reach you when it is closed. They include the patient&apos;s name and the reason,
          never the message itself.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <label className="flex items-center justify-between gap-4 text-sm">
          Email me when a patient needs a person (emergency, asked for staff, the assistant could not help)
          <Switch
            checked={q.data.handoverAlerts}
            aria-label="Email me when a patient needs a person"
            onCheckedChange={async (on) => {
              try {
                const r = await api<MyAlerts>("/team/me/alerts", { method: "PUT", body: { handoverAlerts: on } });
                qc.setQueryData(["team-me", tenant?.id], r);
                toast.success(on ? "Alert emails on" : "Alert emails off");
              } catch (e) {
                toast.error(e instanceof Error ? e.message : "Could not save");
              }
            }}
          />
        </label>
      </CardContent>
    </Card>
  );
}
