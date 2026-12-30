"use client";

import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Send, Smartphone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { WaText } from "@/components/wa-text";
import { api } from "@/lib/api";
import { formatPhone, formatTime } from "@/lib/format";
import { choicesOf, structuredContent, type ConversationDetail } from "@/lib/types";
import { cn } from "@/lib/utils";

/** How long to show "typing…" for a patient message before assuming no automatic answer is coming. */
const TYPING_MS = 45_000;

/**
 * The patient's side of a chat on a simulated number: what they see on WhatsApp, with buttons and
 * lists they can tap. Everything sent here goes through the same webhook processing as a real message.
 */
export function PatientPhone({ conversation: c, clinicName, timeZone, className }: { conversation: ConversationDetail; clinicName: string; timeZone: string; className?: string }) {
  const qc = useQueryClient();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const bottom = useRef<HTMLDivElement>(null);
  const last = c.messages.at(-1);
  const lastInbound = c.messages.findLastIndex((m) => m.direction === "INBOUND");
  const typing = c.mode === "AI" && last?.direction === "INBOUND" && now - new Date(last.createdAt).getTime() < TYPING_MS;

  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [last?.id, typing]);
  useEffect(() => {
    if (!typing) return;
    const t = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(t);
  }, [typing]);

  const send = async (body: { text: string } | { replyId: string; replyTitle: string }) => {
    setBusy(true);
    try {
      await api("/whatsapp/simulate/inbound", { method: "POST", body: { from: `+${c.patient.phone}`, name: c.patient.name ?? "Test Patient", ...body } });
      if ("text" in body) setText("");
      await Promise.all([qc.invalidateQueries({ queryKey: ["conversation", c.id] }), qc.invalidateQueries({ queryKey: ["conversations"] })]);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not send");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-label="Patient phone" className={cn("flex h-full min-h-0 flex-1 flex-col", className)}>
      <header className="flex items-center gap-2.5 bg-emerald-800 px-3 py-2.5 text-white">
        <Smartphone className="size-4 shrink-0" aria-hidden />
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{clinicName}</p>
          <p className="truncate text-xs text-emerald-100">
            {typing ? "typing…" : `Patient’s view · ${formatPhone(c.patient.phone)}`}
          </p>
        </div>
      </header>
      <div className="flex-1 space-y-2 overflow-y-auto bg-[oklch(0.95_0.015_90)] p-3">
        {c.messages.map((m, i) => {
          const mine = m.direction === "INBOUND";
          const content = structuredContent(m);
          // WhatsApp keeps old buttons on screen; only those after the patient's last message are still useful.
          const active = i > lastInbound && !busy;
          return (
            <div key={m.id} className={cn("flex flex-col", mine ? "items-end" : "items-start")}>
              <div className={cn("max-w-[88%] rounded-lg px-2.5 py-1.5 text-sm shadow-sm", mine ? "bg-emerald-100 text-emerald-950" : "bg-white text-foreground")}>
                <p className="whitespace-pre-wrap break-words">
                  <WaText text={content ? content.text : (m.body ?? "")} />
                </p>
                <p className="mt-0.5 text-right text-[10px] text-muted-foreground">{formatTime(m.createdAt, timeZone)}</p>
              </div>
              {content ? (
                <div className="mt-1 grid w-[88%] gap-1">
                  {choicesOf(content).map((o) => (
                    <button
                      key={o.id}
                      type="button"
                      disabled={!active}
                      onClick={() => void send({ replyId: o.id, replyTitle: o.title })}
                      className="min-h-9 rounded-lg bg-white px-3 py-1.5 text-center text-sm font-medium text-emerald-800 shadow-sm outline-none enabled:hover:bg-emerald-50 focus-visible:ring-2 focus-visible:ring-ring disabled:text-muted-foreground"
                    >
                      {o.title}
                      {o.description ? <span className="block text-xs font-normal text-muted-foreground">{o.description}</span> : null}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          );
        })}
        <div ref={bottom} />
      </div>
      <form
        className="flex gap-2 border-t bg-background p-2.5"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim()) void send({ text: text.trim() });
        }}
      >
        <Input aria-label="Write as the patient" placeholder="Write as the patient" value={text} maxLength={1000} onChange={(e) => setText(e.target.value)} />
        <Button type="submit" size="icon" className="bg-emerald-700 hover:bg-emerald-800" disabled={busy || !text.trim()} aria-label="Send from the patient’s phone">
          <Send />
        </Button>
      </form>
    </section>
  );
}
