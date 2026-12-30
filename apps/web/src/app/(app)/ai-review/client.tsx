"use client";

import Link from "next/link";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Bot, ChevronLeft, ChevronRight, ThumbsDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { EmptyState, ErrorState, LoadingRows, PageHeader } from "@/components/page";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatPhone } from "@/lib/format";
import type { AssistantReview } from "@/lib/types";

/** Why a chat went to staff, in the clinic's words. */
const KIND_LABEL: Record<string, string> = {
  EMERGENCY: "Possible emergency",
  PATIENT_ASKED: "Patient asked for a person",
  ASSISTANT: "Assistant could not help",
  SAFETY_FILTER: "Reply held back for safety",
  PROVIDER_ERROR: "AI service not answering",
  VOICE: "Voice note not understood",
  MEDIA: "Photo or document sent",
  LIMIT: "Message limit reached",
  NOT_CONNECTED: "WhatsApp not connected",
  ASSISTANT_OFF: "Assistant turned off",
};

function localToday(tz: string) {
  return new Date().toLocaleDateString("en-CA", { timeZone: tz });
}
function shift(ymd: string, days: number) {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
const who = (p: { name: string | null; phone: string }) => p.name ?? formatPhone(p.phone);

export default function AssistantReviewPage() {
  const { tenant } = useAuth();
  const tz = tenant?.timezone ?? "Asia/Kolkata";
  const today = localToday(tz);
  const [date, setDate] = useState(today);
  const q = useQuery({ queryKey: ["assistant-review", tenant?.id, date], queryFn: () => api<AssistantReview>(`/assistant/review?date=${date}`) });
  const time = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { timeZone: tz, hour: "numeric", minute: "2-digit" });

  return (
    <div className="max-w-5xl space-y-6">
      <PageHeader
        title="Assistant Review"
        description="How the WhatsApp assistant did, one day at a time. Read a few chats each day for the first weeks and mark replies that were wrong."
        actions={
          <div className="flex items-center gap-1">
            <Button variant="outline" size="icon-sm" aria-label="Previous day" onClick={() => setDate(shift(date, -1))}>
              <ChevronLeft />
            </Button>
            <Input type="date" aria-label="Day" className="w-40" value={date} max={today} onChange={(e) => e.target.value && setDate(e.target.value)} />
            <Button variant="outline" size="icon-sm" aria-label="Next day" disabled={date >= today} onClick={() => setDate(shift(date, 1))}>
              <ChevronRight />
            </Button>
          </div>
        }
      />
      {q.isError ? <ErrorState error={q.error} /> : !q.data ? <LoadingRows /> : <Review r={q.data} time={time} />}
    </div>
  );
}

function Review({ r, time }: { r: AssistantReview; time: (iso: string) => string }) {
  const pct = r.conversations ? Math.round((r.handledWithoutStaff / r.conversations) * 100) : 0;
  const kinds = Object.entries(r.handovers.byKind).sort((a, b) => b[1] - a[1]);
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Chats the assistant answered" value={r.conversations} />
        <Stat label="Handled without staff" value={r.conversations ? `${r.handledWithoutStaff} (${pct}%)` : "—"} />
        <Stat label="Bookings by the assistant" value={r.bookings.assistant} hint={`${r.bookings.staff} by staff`} />
        <Stat label="Handed to staff" value={r.handovers.total} />
      </div>

      {r.conversations === 0 && r.handovers.total === 0 ? (
        <EmptyState icon={Bot} title="No assistant chats on this day" description="Pick another day, or try the assistant from the AI Assistant page." />
      ) : (
        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>Chats to read</CardTitle>
              <CardDescription>A random sample, unread first. Open one and use 👍 / 👎 on the assistant&apos;s replies.</CardDescription>
            </CardHeader>
            <CardContent>
              {r.sample.length ? (
                <ul className="divide-y text-sm">
                  {r.sample.map((c) => (
                    <li key={c.id}>
                      <Link href={`/conversations?c=${c.id}`} className="flex items-start gap-3 py-2.5 hover:bg-muted/40">
                        <div className="min-w-0 flex-1">
                          <p className="font-medium">{who(c.patient)}</p>
                          <p className="truncate text-muted-foreground">{c.lastMessagePreview ?? "—"}</p>
                        </div>
                        <div className="flex shrink-0 flex-col items-end gap-1">
                          {c.reviewed ? <Badge variant="secondary">Reviewed</Badge> : <Badge variant="outline">To read</Badge>}
                          {c.handedOver ? <span className="text-xs text-muted-foreground">went to staff</span> : null}
                        </div>
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">No chats on this day.</p>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Why chats went to staff</CardTitle>
              <CardDescription>Emergencies and requests for a person are expected. Lots of &ldquo;could not help&rdquo; means the knowledge base is missing something.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {kinds.length ? (
                <ul className="space-y-1.5 text-sm">
                  {kinds.map(([k, n]) => (
                    <li key={k} className="flex justify-between gap-3">
                      <span>{KIND_LABEL[k] ?? k}</span>
                      <span className="tabular-nums font-medium">{n}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">None.</p>
              )}
              {r.handovers.recent.length ? (
                <ul className="divide-y border-t text-sm">
                  {r.handovers.recent.map((h) => (
                    <li key={h.id}>
                      <Link href={`/conversations?c=${h.conversationId}`} className="flex gap-3 py-2 hover:bg-muted/40">
                        <span className="w-16 shrink-0 tabular-nums text-muted-foreground">{time(h.createdAt)}</span>
                        <span className="min-w-0 flex-1">
                          <span className="font-medium">{who(h.conversation.patient)}</span>
                          <span className="block truncate text-muted-foreground">{h.reason}</span>
                        </span>
                        {h.urgent ? <Badge variant="destructive">Urgent</Badge> : null}
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : null}
            </CardContent>
          </Card>
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ThumbsDown className="size-4" /> Replies marked wrong (last 30 days)
          </CardTitle>
          <CardDescription>Fix these by adding or correcting a knowledge-base answer, or the assistant&apos;s extra instructions.</CardDescription>
        </CardHeader>
        <CardContent>
          {r.flagged.length ? (
            <ul className="divide-y text-sm">
              {r.flagged.map((f) => (
                <li key={f.id}>
                  <Link href={`/conversations?c=${f.conversationId}`} className="block py-2.5 hover:bg-muted/40">
                    <p className="line-clamp-2">{f.body ?? "—"}</p>
                    {f.reviewNote ? <p className="mt-0.5 text-muted-foreground">Note: {f.reviewNote}</p> : null}
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">Nothing marked wrong.</p>
          )}
        </CardContent>
      </Card>
    </>
  );
}

function Stat({ label, value, hint }: { label: string; value: number | string; hint?: string }) {
  return (
    <Card>
      <CardContent className="pt-1">
        <p className="text-sm text-muted-foreground">{label}</p>
        <p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p>
        {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
      </CardContent>
    </Card>
  );
}
