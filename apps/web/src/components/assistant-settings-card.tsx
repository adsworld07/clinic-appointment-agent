"use client";

import { useId, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { LoadingRows } from "@/components/page";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import type { AiSettings } from "@/lib/types";

const ENGINE_LABEL: Record<string, string> = { rules: "Built-in assistant (no AI model, free)", gemini: "Google Gemini", openai: "OpenAI" };

export function useAiSettings() {
  const { tenant } = useAuth();
  return useQuery({ queryKey: ["ai-settings", tenant?.id], queryFn: () => api<AiSettings>("/assistant/settings") });
}

export function AssistantSettingsCard() {
  const q = useAiSettings();
  return (
    <Card>
      <CardHeader>
        <CardTitle>Assistant settings</CardTitle>
        <CardDescription>How the WhatsApp receptionist introduces itself and when it answers.</CardDescription>
      </CardHeader>
      <CardContent>{q.data ? <SettingsForm key={q.dataUpdatedAt} initial={q.data} /> : <LoadingRows rows={3} />}</CardContent>
    </Card>
  );
}

function SettingsForm({ initial }: { initial: AiSettings }) {
  const { tenant } = useAuth();
  const qc = useQueryClient();
  const canEdit = tenant?.role === "OWNER" || tenant?.role === "ADMIN";
  const ids = { enabled: useId(), name: useId(), emergency: useId(), greeting: useId(), notes: useId(), handback: useId() };
  const [v, setV] = useState({
    enabled: initial.enabled,
    assistantName: initial.assistantName,
    emergencyNumber: initial.emergencyNumber,
    greeting: initial.greeting ?? "",
    extraInstructions: initial.extraInstructions ?? "",
    autoHandbackMinutes: initial.autoHandbackMinutes ?? 240,
  });
  const [busy, setBusy] = useState(false);
  const valid = v.assistantName.trim().length >= 2 && /^[0-9+ ]{3,20}$/.test(v.emergencyNumber.trim());

  return (
    <form
      className="grid gap-5"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!valid) return;
        setBusy(true);
        try {
          const s = await api<AiSettings>("/assistant/settings", {
            method: "PUT",
            body: { ...v, greeting: v.greeting.trim() || null, extraInstructions: v.extraInstructions.trim() || null },
          });
          qc.setQueryData(["ai-settings", tenant?.id], s);
          toast.success(s.enabled ? "Saved — the assistant is answering patients" : "Saved — the assistant is switched off");
        } catch (err) {
          toast.error(err instanceof Error ? err.message : "Could not save");
        } finally {
          setBusy(false);
        }
      }}
    >
      <div className="flex items-start justify-between gap-4 rounded-lg border p-4">
        <div>
          <FieldLabel htmlFor={ids.enabled}>Answer patients automatically</FieldLabel>
          <p className="mt-1 text-sm text-muted-foreground">
            {v.enabled ? "The assistant replies to new WhatsApp messages. Staff can take over any chat." : "New messages wait in Conversations for your team."}
          </p>
        </div>
        <Switch id={ids.enabled} checked={v.enabled} disabled={!canEdit} onCheckedChange={(c) => setV({ ...v, enabled: c })} />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field>
          <FieldLabel htmlFor={ids.name}>Assistant name</FieldLabel>
          <Input id={ids.name} value={v.assistantName} disabled={!canEdit} maxLength={60} onChange={(e) => setV({ ...v, assistantName: e.target.value })} />
        </Field>
        <Field>
          <FieldLabel htmlFor={ids.emergency}>Emergency number</FieldLabel>
          <Input id={ids.emergency} value={v.emergencyNumber} disabled={!canEdit} maxLength={20} onChange={(e) => setV({ ...v, emergencyNumber: e.target.value })} />
          <FieldDescription>Sent when a message matches a known emergency phrase (112 in India).</FieldDescription>
        </Field>
      </div>
      <Field>
        <FieldLabel htmlFor={ids.handback}>Give chats back to the assistant after</FieldLabel>
        <select
          id={ids.handback}
          className="h-9 rounded-md border bg-background px-3 text-sm"
          disabled={!canEdit}
          value={v.autoHandbackMinutes}
          onChange={(e) => setV({ ...v, autoHandbackMinutes: Number(e.target.value) })}
        >
          {[
            [60, "1 hour without staff activity"],
            [120, "2 hours without staff activity"],
            [240, "4 hours without staff activity (recommended)"],
            [480, "8 hours without staff activity"],
            [1440, "1 day without staff activity"],
            [0, "Never — staff always hand back by hand"],
          ].map(([m, label]) => (
            <option key={m} value={m}>
              {label}
            </option>
          ))}
        </select>
        <FieldDescription>When a chat has been handed to staff and nobody has replied or taken it over for this long, the assistant answers the patient’s next message again, so no one is left waiting. The chat stays marked “needs attention”.</FieldDescription>
      </Field>
      <Field>
        <FieldLabel htmlFor={ids.greeting}>Welcome line (optional, English)</FieldLabel>
        <Input
          id={ids.greeting}
          value={v.greeting}
          disabled={!canEdit}
          maxLength={500}
          placeholder={`Hello! You’re chatting with ${v.assistantName.trim() || "the assistant"}, the automated WhatsApp assistant for ${tenant?.name ?? "your clinic"}.`}
          onChange={(e) => setV({ ...v, greeting: e.target.value })}
        />
        <FieldDescription>
          Sent once, before the first reply to each new patient. Patients who write in Hindi or Hinglish get the built-in welcome in their language instead. It is always followed by: what the assistant can and can’t do, “Reply STAFF to talk to a person” and “Reply STOP to stop reminders”. Please say it’s automated.
        </FieldDescription>
      </Field>
      <Field>
        <FieldLabel htmlFor={ids.notes}>Notes for the assistant (optional)</FieldLabel>
        <Textarea
          id={ids.notes}
          rows={4}
          maxLength={2000}
          disabled={!canEdit}
          placeholder="e.g. Always mention that new patients should arrive 10 minutes early."
          value={v.extraInstructions}
          onChange={(e) => setV({ ...v, extraInstructions: e.target.value })}
        />
        <FieldDescription>Used by the AI models (Gemini/OpenAI). They can never override the safety rules: no diagnosis, no medicines, and known emergency phrases go to staff.</FieldDescription>
      </Field>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          Engine: <Badge variant="secondary">{ENGINE_LABEL[initial.engine.provider] ?? initial.engine.provider}</Badge>
          {initial.engine.paid ? <span className="text-xs">model {initial.engine.model}</span> : null}
        </p>
        {canEdit ? (
          <Button type="submit" disabled={busy || !valid}>
            {busy ? <Loader2 className="animate-spin" /> : null} Save
          </Button>
        ) : (
          <p className="text-sm text-muted-foreground">Only owners and admins can change these settings.</p>
        )}
      </div>
    </form>
  );
}

/** Today's notice for patients: a doctor running late, closing early, and so on. */
export function NoticeCard() {
  const q = useAiSettings();
  const { tenant } = useAuth();
  const qc = useQueryClient();
  const id = useId();
  const [text, setText] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const canEdit = tenant?.role !== "DOCTOR";
  const active = q.data?.notice && (!q.data.noticeUntil || new Date(q.data.noticeUntil) > new Date()) ? q.data.notice : null;
  const value = text ?? active ?? "";
  const save = async (notice: string | null) => {
    setBusy(true);
    try {
      const s = await api<AiSettings>("/assistant/notice", { method: "PUT", body: { notice } });
      qc.setQueryData(["ai-settings", tenant?.id], s);
      setText(null);
      toast.success(notice ? "Notice saved — the assistant will mention it until midnight" : "Notice cleared");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle>Today’s notice</CardTitle>
        <CardDescription>Something patients should know today. The assistant tells patients when it’s relevant, and it disappears at midnight.</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3">
        <Field>
          <FieldLabel htmlFor={id}>Notice</FieldLabel>
          <Textarea id={id} rows={2} maxLength={500} disabled={!canEdit} placeholder="e.g. Dr. Rao is running about 30 minutes late this evening." value={value} onChange={(e) => setText(e.target.value)} />
        </Field>
        {canEdit ? (
          <div className="flex gap-2">
            <Button size="sm" disabled={busy || !value.trim() || value === active} onClick={() => void save(value.trim())}>
              {busy ? <Loader2 className="animate-spin" /> : null} Save notice
            </Button>
            {active ? (
              <Button size="sm" variant="outline" disabled={busy} onClick={() => void save(null)}>
                Clear
              </Button>
            ) : null}
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
