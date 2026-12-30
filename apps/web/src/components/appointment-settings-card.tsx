"use client";

import { useId, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { NativeSelect } from "@/components/native-select";
import { LoadingRows } from "@/components/page";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import type { Clinic } from "@/lib/types";

interface Values {
  bookingMode: Clinic["bookingMode"];
  bookingHorizonDays: number;
  minNoticeMinutes: number;
  reminder24h: boolean;
  reminder2h: boolean;
  notifyOnChanges: boolean;
  noShowMessage: boolean;
  followUpMessage: boolean;
  feedbackMessage: boolean;
  feedbackLink: string;
}

/** How patients may book through WhatsApp: instant confirmation or staff approval, notice and horizon. */
export function AppointmentSettingsCard({ saveLabel = "Save", onSaved }: { saveLabel?: string; onSaved?: () => void }) {
  const { tenant } = useAuth();
  const q = useQuery({ queryKey: ["clinic", tenant?.id], queryFn: () => api<Clinic>("/tenants/current") });
  return (
    <Card id="appointments">
      <CardHeader>
        <CardTitle>Appointment rules</CardTitle>
        <CardDescription>Applies to bookings made by patients on WhatsApp. Staff can always book any free slot.</CardDescription>
      </CardHeader>
      <CardContent>
        {q.data ? (
          <SettingsForm key={q.data.id} initial={{
              bookingMode: q.data.bookingMode,
              bookingHorizonDays: q.data.bookingHorizonDays,
              minNoticeMinutes: q.data.minNoticeMinutes,
              reminder24h: q.data.reminder24h,
              reminder2h: q.data.reminder2h,
              notifyOnChanges: q.data.notifyOnChanges,
              noShowMessage: q.data.noShowMessage,
              followUpMessage: q.data.followUpMessage,
              feedbackMessage: q.data.feedbackMessage,
              feedbackLink: q.data.feedbackLink ?? "",
            }} saveLabel={saveLabel} onSaved={onSaved} />
        ) : (
          <LoadingRows rows={2} />
        )}
      </CardContent>
    </Card>
  );
}

function SettingsForm({ initial, saveLabel, onSaved }: { initial: Values; saveLabel: string; onSaved?: () => void }) {
  const { tenant } = useAuth();
  const qc = useQueryClient();
  const ids = { mode: useId(), notice: useId(), horizon: useId(), link: useId() };
  const [v, setV] = useState(initial);
  const [busy, setBusy] = useState(false);
  const linkOk = !v.feedbackLink.trim() || /^https?:\/\/\S+$/.test(v.feedbackLink.trim());
  const valid = v.bookingHorizonDays >= 1 && v.bookingHorizonDays <= 365 && v.minNoticeMinutes >= 0 && v.minNoticeMinutes <= 10080 && linkOk;

  return (
    <form
      className="grid gap-4"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!valid) return;
        setBusy(true);
        try {
          const c = await api<Clinic>("/tenants/current/appointment-settings", { method: "PUT", body: { ...v, feedbackLink: v.feedbackLink.trim() || null } });
          qc.setQueryData(["clinic", tenant?.id], c);
          toast.success("Appointment rules saved");
          onSaved?.();
        } catch (err) {
          toast.error(err instanceof Error ? err.message : "Could not save");
        } finally {
          setBusy(false);
        }
      }}
    >
      <Field>
        <FieldLabel htmlFor={ids.mode}>When a patient books on WhatsApp</FieldLabel>
        <NativeSelect id={ids.mode} value={v.bookingMode} onChange={(e) => setV({ ...v, bookingMode: e.target.value as Values["bookingMode"] })}>
          <option value="AUTO_CONFIRM">Confirm instantly</option>
          <option value="STAFF_APPROVAL">Hold the slot and wait for staff approval</option>
        </NativeSelect>
        <FieldDescription>
          {v.bookingMode === "AUTO_CONFIRM"
            ? "The patient gets a confirmation straight away."
            : "The slot is reserved and appears under “Awaiting approval”; the patient is told the clinic will confirm."}
        </FieldDescription>
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field>
          <FieldLabel htmlFor={ids.notice}>Minimum notice (hours)</FieldLabel>
          <Input
            id={ids.notice}
            type="number"
            min={0}
            max={168}
            step="0.5"
            value={v.minNoticeMinutes / 60}
            onChange={(e) => setV({ ...v, minNoticeMinutes: Math.round(Number(e.target.value) * 60) })}
          />
          <FieldDescription>Patients can’t book a slot starting sooner than this.</FieldDescription>
        </Field>
        <Field>
          <FieldLabel htmlFor={ids.horizon}>Book up to (days ahead)</FieldLabel>
          <Input id={ids.horizon} type="number" min={1} max={365} value={v.bookingHorizonDays} onChange={(e) => setV({ ...v, bookingHorizonDays: Number(e.target.value) })} />
          <FieldDescription>How far into the future patients can book.</FieldDescription>
        </Field>
      </div>
      <fieldset className="grid gap-3 rounded-lg border p-4">
        <legend className="px-1 text-sm font-medium">WhatsApp messages to patients</legend>
        {(
          [
            ["reminder24h", "Reminder a day before the appointment"],
            ["reminder2h", "Reminder 2 hours before"],
            ["notifyOnChanges", "Tell the patient when staff confirm, move or cancel an appointment"],
            ["noShowMessage", "Message patients marked as no-show, offering a new time"],
            ["followUpMessage", "Message patients on the follow-up date a doctor sets after a visit"],
            ["feedbackMessage", "Ask for feedback 3 hours after a completed visit"],
          ] as const
        ).map(([k, label]) => (
          <label key={k} className="flex items-center justify-between gap-4 text-sm">
            {label}
            <Switch checked={v[k]} onCheckedChange={(c) => setV({ ...v, [k]: c })} aria-label={label} />
          </label>
        ))}
        {v.feedbackMessage ? (
          <Field>
            <FieldLabel htmlFor={ids.link}>Review link (optional)</FieldLabel>
            <Input id={ids.link} type="url" placeholder="https://g.page/r/your-clinic/review" value={v.feedbackLink} onChange={(e) => setV({ ...v, feedbackLink: e.target.value })} />
            <FieldDescription>{linkOk ? "Added to the feedback message when the patient wrote in the last 24 hours." : "Enter a full link starting with https://"}</FieldDescription>
          </Field>
        ) : null}
        <p className="text-xs text-muted-foreground">Patients who reply STOP never get these. Messages sent more than 24 hours after the patient last wrote use templates approved by WhatsApp.</p>
      </fieldset>
      <div>
        <Button type="submit" disabled={busy || !valid}>
          {busy ? <Loader2 className="animate-spin" /> : null}
          {saveLabel}
        </Button>
      </div>
    </form>
  );
}
