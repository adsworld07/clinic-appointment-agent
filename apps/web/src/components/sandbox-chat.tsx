"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, RotateCcw, Send, ShieldAlert, UserRound } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { WaText } from "@/components/wa-text";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { choicesOf, type OutgoingContent, type SandboxReply } from "@/lib/types";

type Turn =
  | { role: "patient"; text: string; display: string }
  | { role: "assistant"; content: OutgoingContent }
  | { role: "note"; text: string; urgent: boolean }
  | { role: "trace"; steps: SandboxReply["trace"]; byRule: string | null };

const SUGGESTIONS = ["Hi", "I want to book an appointment", "What are your timings?", "I need to cancel my appointment", "I have chest pain"];

const textOf = (c: OutgoingContent) => ("text" in c ? c.text : `[template ${c.name}]`);

/** Replies decided in code before any AI model is asked. */
const RULES: Record<string, string> = {
  EMERGENCY: "Emergency rule: answered in code, before any AI model",
  PATIENT_ASKED: "Hand-over rule: answered in code, before any AI model",
  SAFETY_FILTER: "Medical-safety filter: the AI’s reply was withheld",
};

function traceOf(r: SandboxReply): Turn[] {
  const byRule = RULES[r.escalate?.kind ?? ""] ?? null;
  return r.trace.length || byRule ? [{ role: "trace", steps: r.trace, byRule }] : [];
}

const short = (v: unknown) => {
  const s = typeof v === "string" ? v : JSON.stringify(v, null, 1);
  return s.length > 900 ? `${s.slice(0, 900)}…` : s;
};

/** The tool calls behind a reply: what the assistant looked up or proposed, and what came back. */
function Trace({ steps, byRule }: { steps: SandboxReply["trace"]; byRule: string | null }) {
  if (!steps.length) return <p className="ml-auto w-fit text-xs text-muted-foreground">{byRule}</p>;
  return (
    <details className="ml-auto w-fit max-w-[90%] rounded-lg border bg-background/70 px-2.5 py-1.5 text-xs open:w-[90%]">
      <summary className="cursor-pointer text-muted-foreground">
        {byRule ? `${byRule}. ` : null}
        Tools used: <span className="font-mono text-foreground">{steps.map((s) => s.tool).join(" → ")}</span>
      </summary>
      <ol className="mt-2 space-y-2">
        {steps.map((s, i) => (
          <li key={i} className="border-t pt-2">
            <p className="font-mono font-medium">{s.tool}</p>
            <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-all font-mono text-[11px] text-muted-foreground">{`input  ${short(s.args)}\nresult ${short(s.result)}`}</pre>
          </li>
        ))}
      </ol>
    </details>
  );
}

/**
 * Chat with the assistant as a pretend patient. Uses real clinic data (doctors, free times,
 * knowledge base) but never books, changes or sends anything.
 */
export function SandboxChat({ className }: { className?: string }) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [pending, setPending] = useState<Record<string, unknown> | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const bottom = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [turns.length]);

  const say = async (wire: string, display: string) => {
    if (busy) return;
    const next: Turn[] = [...turns, { role: "patient", text: wire, display }];
    setTurns(next);
    setText("");
    setBusy(true);
    try {
      const history = next
        .filter((t) => t.role === "patient" || t.role === "assistant")
        .slice(-20)
        .map((t) => (t.role === "patient" ? { role: "patient" as const, text: t.text } : { role: "assistant" as const, text: textOf(t.content) }));
      const r = await api<SandboxReply>("/assistant/sandbox", { method: "POST", body: { messages: history, pending: pending ?? undefined } });
      if (r.pending !== undefined) setPending(r.pending);
      setTurns((cur) => [
        ...cur,
        ...r.messages.map((content) => ({ role: "assistant" as const, content })),
        ...traceOf(r),
        ...(r.escalate ? [{ role: "note" as const, text: `Handed to staff: ${r.escalate.reason}`, urgent: r.escalate.urgent }] : []),
      ]);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "The assistant could not answer");
      setTurns(turns);
    } finally {
      setBusy(false);
    }
  };

  const lastAssistant = [...turns].reverse().find((t) => t.role === "assistant");

  return (
    <div className={cn("flex h-[560px] flex-col overflow-hidden rounded-xl border", className)}>
      <div className="flex items-center justify-between border-b bg-muted/40 px-3 py-2">
        <p className="text-xs text-muted-foreground">Test mode — uses your real doctors and times, but nothing is booked or sent.</p>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            setTurns([]);
            setPending(null);
          }}
          disabled={!turns.length || busy}
        >
          <RotateCcw /> Restart
        </Button>
      </div>
      <div className="flex-1 space-y-2 overflow-y-auto bg-[oklch(0.97_0.01_150)] p-4" aria-live="polite">
        {!turns.length ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
            <p className="text-sm text-muted-foreground">Write as a patient would. Try:</p>
            <div className="flex max-w-md flex-wrap justify-center gap-2">
              {SUGGESTIONS.map((s) => (
                <Button key={s} size="sm" variant="outline" className="bg-white" onClick={() => void say(s, s)}>
                  {s}
                </Button>
              ))}
            </div>
          </div>
        ) : null}
        {turns.map((t, i) =>
          t.role === "trace" ? (
            <Trace key={i} steps={t.steps} byRule={t.byRule} />
          ) : t.role === "note" ? (
            <p key={i} className={cn("mx-auto flex w-fit items-center gap-1.5 rounded-full px-3 py-1 text-xs", t.urgent ? "bg-destructive/10 text-destructive" : "bg-amber-100 text-amber-900")}>
              {t.urgent ? <ShieldAlert className="size-3.5" /> : <UserRound className="size-3.5" />} {t.text}
            </p>
          ) : (
            <div key={i} className={cn("flex", t.role === "assistant" ? "justify-end" : "justify-start")}>
              <div className={cn("max-w-[80%] rounded-2xl px-3 py-2 text-sm shadow-sm", t.role === "assistant" ? "rounded-br-sm bg-emerald-100 text-emerald-950" : "rounded-bl-sm bg-white")}>
                <p className="whitespace-pre-wrap break-words">{t.role === "assistant" ? <WaText text={textOf(t.content)} /> : t.display}</p>
                {t.role === "assistant" && choicesOf(t.content).length ? (
                  <div className="mt-2 flex flex-col gap-1">
                    {choicesOf(t.content).map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        disabled={busy || t !== lastAssistant}
                        onClick={() => void say(`[button: ${c.id}] ${c.title}`, c.title)}
                        className="rounded-lg border border-emerald-300 bg-white px-3 py-1.5 text-left text-sm font-medium text-emerald-800 enabled:hover:bg-emerald-50 disabled:opacity-60"
                      >
                        {c.title}
                        {"description" in c && typeof c.description === "string" && c.description ? (
                          <span className="block text-xs font-normal text-muted-foreground">{c.description}</span>
                        ) : null}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            </div>
          ),
        )}
        {busy ? (
          <div className="flex justify-end">
            <span className="rounded-2xl bg-emerald-100 px-3 py-2 text-emerald-900">
              <Loader2 className="size-4 animate-spin" aria-label="Assistant is typing" />
            </span>
          </div>
        ) : null}
        <div ref={bottom} />
      </div>
      <form
        className="flex gap-2 border-t p-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim()) void say(text.trim(), text.trim());
        }}
      >
        <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="Type as a patient…" aria-label="Message as a patient" maxLength={1000} />
        <Button type="submit" disabled={busy || !text.trim()} aria-label="Send">
          <Send />
        </Button>
      </form>
    </div>
  );
}
