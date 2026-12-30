"use client";

import { useId, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Download, Loader2 } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { NativeSelect } from "@/components/native-select";
import { api, downloadJson } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import type { Clinic } from "@/lib/types";

const OPTIONS = [
  { value: "", label: "Keep until deleted" },
  { value: "90", label: "3 months" },
  { value: "180", label: "6 months" },
  { value: "365", label: "1 year" },
  { value: "730", label: "2 years" },
  { value: "1825", label: "5 years" },
];

export function DataPrivacyCard({ clinic }: { clinic: Clinic }) {
  const { tenant } = useAuth();
  const qc = useQueryClient();
  const id = useId();
  const [days, setDays] = useState(clinic.messageRetentionDays ? String(clinic.messageRetentionDays) : "");
  const [busy, setBusy] = useState<"save" | "export" | null>(null);
  const known = OPTIONS.some((o) => o.value === days);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Data and privacy</CardTitle>
        <CardDescription>How long WhatsApp message text is kept, and a full copy of your clinic’s data.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <div className="flex flex-wrap items-end gap-3">
          <Field className="min-w-56 flex-1">
            <FieldLabel htmlFor={id}>Keep WhatsApp message text for</FieldLabel>
            <NativeSelect id={id} value={days} onChange={(e) => setDays(e.target.value)}>
              {OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
              {!known ? <option value={days}>{days} days</option> : null}
            </NativeSelect>
            <FieldDescription>Older message text is deleted every night. Appointments and patient records are not affected.</FieldDescription>
          </Field>
          <Button
            disabled={busy !== null || days === (clinic.messageRetentionDays ? String(clinic.messageRetentionDays) : "")}
            onClick={async () => {
              setBusy("save");
              try {
                await api("/tenants/current/retention", { method: "PUT", body: { messageRetentionDays: days ? Number(days) : null } });
                await qc.invalidateQueries({ queryKey: ["clinic", tenant?.id] });
                toast.success("Retention saved");
              } catch (e) {
                toast.error(e instanceof Error ? e.message : "Could not save");
              } finally {
                setBusy(null);
              }
            }}
          >
            {busy === "save" ? <Loader2 className="animate-spin" /> : null} Save
          </Button>
        </div>
        {tenant?.role === "OWNER" ? (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
            <p className="text-sm text-muted-foreground">Download everything: doctors, patients, appointments and messages (JSON).</p>
            <Button
              variant="outline"
              disabled={busy !== null}
              onClick={async () => {
                setBusy("export");
                try {
                  await downloadJson("/tenants/current/export", `clinic-export-${new Date().toISOString().slice(0, 10)}.json`);
                } catch (e) {
                  toast.error(e instanceof Error ? e.message : "Could not download");
                } finally {
                  setBusy(null);
                }
              }}
            >
              {busy === "export" ? <Loader2 className="animate-spin" /> : <Download />} Download clinic data
            </Button>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
