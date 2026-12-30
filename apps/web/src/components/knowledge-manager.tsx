"use client";

import { useId, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { BookOpen, Loader2, Pencil, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { NativeSelect } from "@/components/native-select";
import { EmptyState, ErrorState, LoadingRows } from "@/components/page";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import type { KnowledgeCategory, KnowledgeItem } from "@/lib/types";

export const CATEGORY_LABEL: Record<KnowledgeCategory, string> = {
  FAQ: "Common question",
  SERVICES: "Services",
  POLICY: "Policy",
  INSURANCE: "Insurance & payment",
  DIRECTIONS: "Directions & parking",
  OTHER: "Other",
};

/** Topics most clinics should answer. The clinic writes the answer; nothing is pre-filled. */
const STARTERS: { category: KnowledgeCategory; title: string; hint: string }[] = [
  { category: "SERVICES", title: "Services we offer", hint: "List consultations, procedures, tests and vaccinations you provide." },
  { category: "INSURANCE", title: "Payment and insurance", hint: "Accepted payment methods, insurance/TPA partners, cashless options." },
  { category: "DIRECTIONS", title: "How to reach us and parking", hint: "Landmarks, floor, parking, nearest metro or bus stop." },
  { category: "POLICY", title: "Cancellation and late arrival", hint: "How much notice you need, what happens if a patient is late." },
  { category: "FAQ", title: "What to bring to the first visit", hint: "ID, previous reports, prescriptions, insurance card…" },
  { category: "FAQ", title: "Walk-ins and waiting time", hint: "Do you see patients without an appointment? Usual wait, busiest hours." },
  { category: "FAQ", title: "Test reports", hint: "When reports are ready, how patients collect them (WhatsApp, email, front desk)." },
  { category: "POLICY", title: "Prescription repeats", hint: "Can patients get a repeat prescription without a visit? Usually: book a short follow-up." },
  { category: "SERVICES", title: "Home visits and teleconsultation", hint: "Do doctors visit homes or consult by video? Charges and areas covered." },
  { category: "SERVICES", title: "Lab tests and sample collection", hint: "Tests done here, fasting instructions, home sample collection." },
];

type Draft = { id?: string; category: KnowledgeCategory; title: string; content: string; isPublished: boolean; hint?: string };

export function KnowledgeManager({ compact = false }: { compact?: boolean }) {
  const { tenant } = useAuth();
  const canEdit = tenant?.role === "OWNER" || tenant?.role === "ADMIN";
  const q = useQuery({ queryKey: ["knowledge", tenant?.id], queryFn: () => api<KnowledgeItem[]>("/assistant/knowledge") });
  const [draft, setDraft] = useState<Draft | null>(null);
  const qc = useQueryClient();

  if (q.error) return <ErrorState error={q.error} />;
  if (!q.data) return <LoadingRows rows={4} />;
  const have = new Set(q.data.map((k) => k.title.toLowerCase()));
  const starters = STARTERS.filter((s) => !have.has(s.title.toLowerCase()));

  return (
    <div className="space-y-4">
      {canEdit && starters.length ? (
        <div className="rounded-lg border border-dashed p-4">
          <p className="text-sm font-medium">Suggested topics</p>
          <p className="mb-3 text-sm text-muted-foreground">Patients ask about these often. Write the answers in your own words.</p>
          <div className="flex flex-wrap gap-2">
            {starters.map((s) => (
              <Button key={s.title} size="sm" variant="outline" onClick={() => setDraft({ category: s.category, title: s.title, content: "", isPublished: true, hint: s.hint })}>
                <Plus /> {s.title}
              </Button>
            ))}
          </div>
        </div>
      ) : null}

      {q.data.length ? (
        <Card>
          <CardContent className="divide-y p-0">
            {q.data.map((k) => (
              <div key={k.id} className="flex items-start gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-medium">{k.title}</p>
                    <Badge variant="secondary" className="text-[10px]">
                      {CATEGORY_LABEL[k.category]}
                    </Badge>
                    {!k.isPublished ? (
                      <Badge variant="outline" className="text-[10px]">
                        Hidden from assistant
                      </Badge>
                    ) : null}
                  </div>
                  <p className={`mt-1 whitespace-pre-wrap text-sm text-muted-foreground ${compact ? "line-clamp-2" : "line-clamp-4"}`}>{k.content}</p>
                </div>
                {canEdit ? (
                  <div className="flex shrink-0 gap-1">
                    <Button size="icon-sm" variant="ghost" aria-label={`Edit ${k.title}`} onClick={() => setDraft({ ...k })}>
                      <Pencil />
                    </Button>
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label={`Delete ${k.title}`}
                      onClick={async () => {
                        if (!window.confirm(`Delete “${k.title}”?`)) return;
                        try {
                          await api(`/assistant/knowledge/${k.id}`, { method: "DELETE" });
                          await qc.invalidateQueries({ queryKey: ["knowledge"] });
                          toast.success("Deleted");
                        } catch (e) {
                          toast.error(e instanceof Error ? e.message : "Could not delete");
                        }
                      }}
                    >
                      <Trash2 />
                    </Button>
                  </div>
                ) : null}
              </div>
            ))}
          </CardContent>
        </Card>
      ) : (
        <EmptyState
          icon={BookOpen}
          title="No answers yet"
          description="The assistant already knows your doctors, fees, hours and free times. Add anything else patients ask about."
        />
      )}

      {canEdit ? (
        <Button variant={q.data.length ? "outline" : "default"} onClick={() => setDraft({ category: "FAQ", title: "", content: "", isPublished: true })}>
          <Plus /> Add an answer
        </Button>
      ) : null}

      <KnowledgeDialog draft={draft} onClose={() => setDraft(null)} />
    </div>
  );
}

function KnowledgeDialog({ draft, onClose }: { draft: Draft | null; onClose: () => void }) {
  return (
    <Dialog open={!!draft} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">{draft ? <KnowledgeForm key={draft.id ?? draft.title} draft={draft} onClose={onClose} /> : null}</DialogContent>
    </Dialog>
  );
}

function KnowledgeForm({ draft, onClose }: { draft: Draft; onClose: () => void }) {
  const qc = useQueryClient();
  const ids = { cat: useId(), title: useId(), content: useId(), pub: useId() };
  const [v, setV] = useState(draft);
  const [busy, setBusy] = useState(false);
  const valid = v.title.trim().length >= 3 && v.content.trim().length >= 5;
  return (
    <form
      className="grid gap-4"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!valid) return;
        setBusy(true);
        try {
          const body = { category: v.category, title: v.title.trim(), content: v.content.trim(), isPublished: v.isPublished };
          await api(v.id ? `/assistant/knowledge/${v.id}` : "/assistant/knowledge", { method: v.id ? "PATCH" : "POST", body });
          await qc.invalidateQueries({ queryKey: ["knowledge"] });
          toast.success("Saved");
          onClose();
        } catch (err) {
          toast.error(err instanceof Error ? err.message : "Could not save");
        } finally {
          setBusy(false);
        }
      }}
    >
      <DialogHeader>
        <DialogTitle>{v.id ? "Edit answer" : "Add an answer"}</DialogTitle>
        <DialogDescription>The assistant quotes this to patients, so write it the way you would say it.</DialogDescription>
      </DialogHeader>
      <div className="grid gap-4 sm:grid-cols-[1fr_180px]">
        <Field>
          <FieldLabel htmlFor={ids.title}>Topic</FieldLabel>
          <Input id={ids.title} value={v.title} maxLength={200} onChange={(e) => setV({ ...v, title: e.target.value })} placeholder="e.g. Parking" />
        </Field>
        <Field>
          <FieldLabel htmlFor={ids.cat}>Category</FieldLabel>
          <NativeSelect id={ids.cat} value={v.category} onChange={(e) => setV({ ...v, category: e.target.value as KnowledgeCategory })}>
            {Object.entries(CATEGORY_LABEL).map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </NativeSelect>
        </Field>
      </div>
      <Field>
        <FieldLabel htmlFor={ids.content}>Answer</FieldLabel>
        <Textarea id={ids.content} rows={6} maxLength={8000} value={v.content} onChange={(e) => setV({ ...v, content: e.target.value })} placeholder={v.hint} />
        <FieldDescription>Facts only: never medical advice. Doctors, fees and hours are already known to the assistant.</FieldDescription>
      </Field>
      <div className="flex items-center gap-2">
        <Switch id={ids.pub} checked={v.isPublished} onCheckedChange={(c) => setV({ ...v, isPublished: c })} />
        <FieldLabel htmlFor={ids.pub}>Assistant can use this answer</FieldLabel>
      </div>
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy || !valid}>
          {busy ? <Loader2 className="animate-spin" /> : null} Save
        </Button>
      </DialogFooter>
    </form>
  );
}
