"use client";

import { useEffect, useId, useReducer, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { AlertTriangle, ArrowLeft, Bell, Bot, Check, CheckCheck, Clock, FileText, FlaskConical, Hand, ImageIcon, Loader2, Mic, MessageSquare, Search, Send, Smartphone, ThumbsDown, ThumbsUp, UserRound, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { PatientPhone } from "@/components/patient-phone";
import { normalisePhone } from "@clinic/shared";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { EmptyState, ErrorState, LoadingRows, PageHeader } from "@/components/page";
import { WaText } from "@/components/wa-text";
import { api, ApiError, fetchBlobUrl } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatDateTime, formatPhone, formatTime } from "@/lib/format";
import { choicesOf, structuredContent, type ChatMessage, type ConversationDetail, type ConversationItem, type MediaRef, type WhatsAppInfo } from "@/lib/types";
import { useMediaQuery } from "@/hooks/use-media-query";
import { cn } from "@/lib/utils";

const FILTERS = [
  { key: "all", label: "All open" },
  { key: "attention", label: "Needs attention" },
  { key: "human", label: "Staff handling" },
  { key: "ai", label: "AI handling" },
  { key: "closed", label: "Closed" },
] as const;

type Inbox = { items: ConversationItem[]; counts: { attention: number; unread: number } };

export default function ConversationsPage() {
  const { tenant } = useAuth();
  const tz = tenant?.timezone ?? "Asia/Kolkata";
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const selected = params.get("c");
  const filter = (params.get("filter") ?? "all") as (typeof FILTERS)[number]["key"];
  const [search, setSearch] = useState("");
  const [simOpen, setSimOpen] = useState(false);
  // The patient's side of the chat (simulated numbers only): beside the inbox on wide screens, a side sheet otherwise.
  const wide = useMediaQuery("(min-width: 1400px)");
  const [phoneHidden, setPhoneHidden] = useState(false);
  const [phoneSheet, setPhoneSheet] = useState(false);

  const setParam = (k: string, v: string | null) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    router.replace(`${pathname}?${next.toString()}`, { scroll: false });
  };

  const wa = useQuery({ queryKey: ["whatsapp", tenant?.id], queryFn: () => api<WhatsAppInfo>("/whatsapp/account") });
  const inbox = useQuery({
    queryKey: ["conversations", tenant?.id, filter, search],
    queryFn: () => api<Inbox>(`/conversations?filter=${filter}${search.trim() ? `&search=${encodeURIComponent(search.trim())}` : ""}`),
    refetchInterval: 4000,
  });
  const isTest = wa.data?.account?.status === "CONNECTED" && wa.data.account.provider === "MOCK";
  const notConnected = wa.data && wa.data.account?.status !== "CONNECTED";
  const phoneBeside = isTest && wide && !phoneHidden && !!selected;

  return (
    <>
      <PageHeader
        title="Conversations"
        description="WhatsApp chats with patients. The assistant answers automatically; step in any time."
        actions={
          <>
            <DesktopAlertsButton />
            {isTest && selected ? (
              <Button variant="outline" aria-pressed={wide ? !phoneHidden : undefined} onClick={() => (wide ? setPhoneHidden((h) => !h) : setPhoneSheet(true))}>
                <Smartphone /> {wide && !phoneHidden ? "Hide patient phone" : "Show patient phone"}
              </Button>
            ) : null}
            {isTest ? (
              <Button variant="outline" onClick={() => setSimOpen(true)}>
                <FlaskConical /> Message as a patient
              </Button>
            ) : null}
          </>
        }
      />
      {notConnected ? (
        <EmptyState
          icon={MessageSquare}
          title="WhatsApp is not connected"
          description="Connect your clinic’s WhatsApp number (or a test number) to start receiving patient messages."
          action={
            <Button nativeButton={false} render={<Link href="/whatsapp" />}>
              Connect WhatsApp
            </Button>
          }
        />
      ) : null}

      <div className={cn("grid gap-4", phoneBeside ? "grid-cols-[280px_minmax(0,1fr)_340px]" : "lg:grid-cols-[340px_minmax(0,1fr)]", notConnected && (inbox.data?.items.length ?? 0) === 0 && "hidden")}>
        <Card className={cn("flex h-[calc(100svh-210px)] min-h-[420px] flex-col gap-0 overflow-hidden py-0", selected && "hidden lg:flex")}>
          <div className="space-y-2 border-b p-3">
            <div className="relative">
              <Search className="absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input aria-label="Search conversations" className="pl-8" placeholder="Search name or phone" value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
            <div className="flex flex-wrap gap-1">
              {FILTERS.map((f) => (
                <Button key={f.key} size="xs" variant={filter === f.key ? "secondary" : "ghost"} onClick={() => setParam("filter", f.key === "all" ? null : f.key)}>
                  {f.label}
                  {f.key === "attention" && inbox.data?.counts.attention ? <Badge className="ml-1 h-4 bg-amber-500 px-1 text-[10px] text-white">{inbox.data.counts.attention}</Badge> : null}
                </Button>
              ))}
            </div>
          </div>
          <div className="flex-1 overflow-y-auto">
            {inbox.isPending ? <LoadingRows rows={4} /> : null}
            {inbox.isError ? <ErrorState error={inbox.error} /> : null}
            {inbox.data?.items.length === 0 ? <p className="p-6 text-center text-sm text-muted-foreground">No conversations here.</p> : null}
            <ul>
              {inbox.data?.items.map((c) => (
                <li key={c.id}>
                  <button
                    type="button"
                    onClick={() => setParam("c", c.id)}
                    className={cn("flex w-full gap-3 border-b px-3 py-3 text-left hover:bg-muted/60", selected === c.id && "bg-muted")}
                  >
                    <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-xs font-semibold text-emerald-800">
                      {(c.patient.name ?? "?").slice(0, 1).toUpperCase()}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2">
                        <span className={cn("truncate text-sm", c.unreadCount ? "font-semibold" : "font-medium")}>{c.patient.name ?? formatPhone(c.patient.phone)}</span>
                        <span className="ml-auto shrink-0 text-xs text-muted-foreground">{formatTime(c.lastMessageAt, tz)}</span>
                      </span>
                      <span className="mt-0.5 flex items-center gap-2">
                        <span className="truncate text-xs text-muted-foreground">{c.lastMessagePreview ?? ""}</span>
                        {c.unreadCount ? <Badge className="ml-auto h-4 shrink-0 bg-emerald-600 px-1.5 text-[10px] text-white">{c.unreadCount}</Badge> : null}
                      </span>
                      <span className="mt-1 flex gap-1">
                        {c.needsAttention ? (
                          <Badge variant="outline" className="h-5 border-amber-300 bg-amber-50 text-[10px] text-amber-800">
                            <AlertTriangle className="size-3" /> Needs attention
                          </Badge>
                        ) : null}
                        {c.mode === "HUMAN" ? (
                          <Badge variant="outline" className="h-5 text-[10px]">
                            <UserRound className="size-3" /> Staff
                          </Badge>
                        ) : null}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </Card>

        <Card className={cn("h-[calc(100svh-210px)] min-h-[420px] gap-0 overflow-hidden py-0", !selected && "hidden lg:flex")}>
          {selected ? (
            <Thread key={selected} id={selected} onBack={() => setParam("c", null)} />
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center p-8 text-center text-sm text-muted-foreground">
              <MessageSquare className="mb-3 size-8" />
              Select a conversation
            </div>
          )}
        </Card>
        {phoneBeside ? (
          <Card className="h-[calc(100svh-210px)] min-h-[420px] gap-0 overflow-hidden py-0">
            <PhoneFor key={selected} id={selected} clinicName={tenant?.name ?? ""} timeZone={tz} />
          </Card>
        ) : null}
      </div>
      {selected && isTest && !wide ? (
        <Sheet open={phoneSheet} onOpenChange={setPhoneSheet}>
          <SheetContent className="gap-0 p-0">
            <SheetHeader className="border-b">
              <SheetTitle>Patient phone</SheetTitle>
              <SheetDescription>What the patient sees on WhatsApp. Tap or type to answer as them.</SheetDescription>
            </SheetHeader>
            <PhoneFor key={selected} id={selected} clinicName={tenant?.name ?? ""} timeZone={tz} />
          </SheetContent>
        </Sheet>
      ) : null}
      <SimulatorDialog
        open={simOpen}
        onClose={() => setSimOpen(false)}
        onSent={(conversationId) => {
          setSimOpen(false);
          if (conversationId) setParam("c", conversationId);
          void inbox.refetch();
        }}
      />
    </>
  );
}

const conversationQuery = (id: string) => ({ queryKey: ["conversation", id], queryFn: () => api<ConversationDetail>(`/conversations/${id}`), refetchInterval: 2500 });

/** The patient's phone for the selected chat; shares the chat's data with the staff view. */
function PhoneFor({ id, clinicName, timeZone }: { id: string; clinicName: string; timeZone: string }) {
  const q = useQuery(conversationQuery(id));
  if (q.isError) return <div className="p-4"><ErrorState error={q.error} /></div>;
  if (!q.data) return <div className="p-4"><LoadingRows rows={4} /></div>;
  return <PatientPhone conversation={q.data} clinicName={clinicName} timeZone={timeZone} />;
}

const SENDER: Record<ChatMessage["senderType"], string> = { PATIENT: "", AI: "Assistant", STAFF: "Staff", SYSTEM: "Automatic" };

/** Message text; options the patient could tap are shown as chips rather than as text. */
function MessageBody({ m }: { m: ChatMessage }) {
  const content = structuredContent(m);
  return (
    <>
      <p className="whitespace-pre-wrap break-words">
        <WaText text={content ? content.text : (m.body ?? "")} />
      </p>
      {content ? (
        <ul aria-label="Options sent" className="mt-1.5 flex flex-wrap gap-1">
          {choicesOf(content).map((o) => (
            <li key={o.id} className="rounded-full border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-xs">
              {o.title}
            </li>
          ))}
        </ul>
      ) : null}
    </>
  );
}

function StatusIcon({ m }: { m: ChatMessage }) {
  if (m.direction === "INBOUND") return null;
  if (m.status === "FAILED") return <X className="size-3.5 text-destructive" aria-label="Failed" />;
  if (m.status === "QUEUED") return <Clock className="size-3.5" aria-label="Sending" />;
  if (m.status === "SENT") return <Check className="size-3.5" aria-label="Sent" />;
  return <CheckCheck className={cn("size-3.5", m.status === "READ" && "text-sky-500")} aria-label={m.status === "READ" ? "Read" : "Delivered"} />;
}

function Thread({ id, onBack }: { id: string; onBack: () => void }) {
  const { tenant } = useAuth();
  const tz = tenant?.timezone ?? "Asia/Kolkata";
  const qc = useQueryClient();
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const bottom = useRef<HTMLDivElement>(null);
  const q = useQuery(conversationQuery(id));
  const c = q.data;
  const lastId = c?.messages.at(-1)?.id;
  const unread = c?.unreadCount ?? 0;

  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [lastId]);
  useEffect(() => {
    if (unread > 0) void api(`/conversations/${id}/read`, { method: "POST" }).then(() => qc.invalidateQueries({ queryKey: ["conversations"] }));
  }, [id, unread, qc]);

  if (q.isError) return <div className="p-4"><ErrorState error={q.error} /></div>;
  if (!c) return <div className="p-4"><LoadingRows rows={4} /></div>;

  const refresh = () => Promise.all([q.refetch(), qc.invalidateQueries({ queryKey: ["conversations"] })]);
  const act = async (path: string, body?: unknown, ok?: string) => {
    try {
      await api(`/conversations/${id}/${path}`, { method: "POST", body });
      if (ok) toast.success(ok);
      await refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Something went wrong");
    }
  };

  async function send() {
    if (!text.trim()) return;
    setSending(true);
    try {
      await api(`/conversations/${id}/messages`, { method: "POST", body: { text } });
      setText("");
      await refresh();
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Could not send");
    } finally {
      setSending(false);
    }
  }

  const canReply = c.window.open && c.status === "OPEN" && c.account?.status === "CONNECTED";

  return (
    <section aria-label="Conversation" className="flex h-full min-h-0 flex-1 flex-col">
      <header className="flex flex-wrap items-center gap-2 border-b px-3 py-2.5">
        <Button size="icon-sm" variant="ghost" className="lg:hidden" aria-label="Back to list" onClick={onBack}>
          <ArrowLeft />
        </Button>
        <div className="min-w-0">
          <Link href={`/patients/${c.patient.id}`} className="font-medium hover:underline">
            {c.patient.name ?? "Unknown patient"}
          </Link>
          <p className="text-xs text-muted-foreground">
            {formatPhone(c.patient.phone)}
            {c.patient.optedOutAt ? " · opted out of reminders" : ""}
          </p>
        </div>
        <Badge variant="outline" className="ml-2">
          {c.mode === "AI" ? (
            <>
              <Bot className="size-3" /> Assistant replying
            </>
          ) : (
            <>
              <UserRound className="size-3" /> Staff handling
            </>
          )}
        </Badge>
        <div className="ml-auto flex flex-wrap gap-1">
          {c.mode === "AI" ? (
            <Button size="sm" variant="outline" onClick={() => act("takeover", undefined, "You’re handling this chat. The assistant will stay quiet.")}>
              <Hand /> Take over
            </Button>
          ) : (
            <Button size="sm" variant="outline" onClick={() => act("handback", undefined, "The assistant will answer new messages again")}>
              <Bot /> Hand back to assistant
            </Button>
          )}
          {c.needsAttention ? (
            <Button size="sm" variant="outline" onClick={() => act("resolve", undefined, "Marked as handled")}>
              <Check /> Mark handled
            </Button>
          ) : null}
          {c.status === "OPEN" ? (
            <Button size="sm" variant="ghost" onClick={() => act("status", { status: "CLOSED" }, "Conversation closed")}>
              Close
            </Button>
          ) : (
            <Button size="sm" variant="ghost" onClick={() => act("status", { status: "OPEN" }, "Conversation reopened")}>
              Reopen
            </Button>
          )}
        </div>
      </header>

      {c.needsAttention ? (
        <div className="flex items-center gap-2 border-b border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          <AlertTriangle className="size-4 shrink-0" /> {c.attentionReason ?? "This conversation needs a staff member."}
        </div>
      ) : null}
      {c.upcoming.length ? (
        <div className="border-b bg-muted/40 px-3 py-1.5 text-xs text-muted-foreground">
          Upcoming:{" "}
          {c.upcoming
            .map((u) => `${formatDateTime(u.startsAt, tz)} with ${u.doctor.name}${u.patient.id !== c.patient.id && u.patient.name ? ` for ${u.patient.name}` : ""}${u.status === "PENDING" ? " (awaiting approval)" : ""}`)
            .join(" · ")}
        </div>
      ) : null}

      <div className="flex-1 space-y-2 overflow-y-auto bg-[oklch(0.97_0.01_150)] p-4">
        {c.messages.map((m) => (
          <div key={m.id} className={cn("flex", m.direction === "OUTBOUND" ? "justify-end" : "justify-start")}>
            <div
              className={cn(
                "max-w-[78%] rounded-2xl px-3 py-2 text-sm shadow-sm",
                m.direction === "OUTBOUND" ? "rounded-br-sm bg-emerald-100 text-emerald-950" : "rounded-bl-sm bg-white",
                m.status === "FAILED" && "ring-1 ring-destructive",
              )}
            >
              {m.direction === "OUTBOUND" ? <p className="mb-0.5 text-[11px] font-medium text-emerald-800">{SENDER[m.senderType]}</p> : null}
              {m.direction === "INBOUND" && (m.payload as { media?: MediaRef } | null)?.media ? <MediaPreview conversationId={c.id} message={m} /> : null}
              <MessageBody m={m} />
              <p className="mt-1 flex items-center justify-end gap-1 text-[11px] text-muted-foreground">
                {formatTime(m.createdAt, tz)} <StatusIcon m={m} />
              </p>
              {m.status === "FAILED" && m.errorMessage ? <p className="mt-1 text-[11px] text-destructive">Not delivered: {m.errorMessage}</p> : null}
              {m.senderType === "AI" ? <ReviewButtons conversationId={c.id} message={m} onChange={() => void q.refetch()} /> : null}
            </div>
          </div>
        ))}
        <div ref={bottom} />
      </div>

      <footer className="border-t p-3">
        {!c.window.open ? (
          <p className="mb-2 text-xs text-muted-foreground">
            More than 24 hours have passed since the patient last wrote, so WhatsApp only allows approved template messages (such as reminders). You can reply as soon as they message again.
          </p>
        ) : null}
        <form
          className="flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          <Textarea
            aria-label="Reply"
            rows={1}
            className="max-h-40 min-h-9 flex-1 resize-none"
            placeholder={canReply ? (c.mode === "AI" ? "Type to reply (this takes over from the assistant)" : "Type a reply") : "Replies are not possible right now"}
            value={text}
            disabled={!canReply}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void send();
              }
            }}
          />
          <Button type="submit" disabled={!canReply || sending || !text.trim()} aria-label="Send">
            {sending ? <Loader2 className="animate-spin" /> : <Send />}
          </Button>
        </form>
      </footer>
    </section>
  );
}

/** Simulated messages are processed in the background like real ones: wait briefly for the chat to show this one. */
async function arrivedChat(phone: string, sentAt: number): Promise<string | null> {
  const digits = normalisePhone(phone);
  for (let i = 0; digits && i < 20; i++) {
    const { items } = await api<Inbox>(`/conversations?filter=all&search=${digits}`);
    const c = items.find((x) => x.patient.phone === digits);
    // WhatsApp send times have one-second resolution.
    if (c?.lastInboundAt && new Date(c.lastInboundAt).getTime() >= Math.floor(sentAt / 1000) * 1000 - 1000) return c.id;
    await new Promise((r) => setTimeout(r, 300));
  }
  return null;
}

function SimulatorDialog({ open, onClose, onSent }: { open: boolean; onClose: () => void; onSent: (conversationId: string | null) => void }) {
  const ids = { phone: useId(), name: useId(), text: useId() };
  const [phone, setPhone] = useState("+1 202 555 0150");
  const [name, setName] = useState("Test Patient");
  const [text, setText] = useState("Hi, I would like to book an appointment");
  const [busy, setBusy] = useState(false);
  // Closing the dialog abandons the wait for an earlier message, so it can't close or clear a reopened one.
  const attempt = useRef(0);
  const close = () => {
    attempt.current++;
    setBusy(false);
    onClose();
  };
  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Message as a patient</DialogTitle>
          <DialogDescription>Test number only. The message goes through the same steps as a real WhatsApp message, and the chat opens as soon as it arrives.</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-3"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            const sentAt = Date.now();
            const mine = ++attempt.current;
            try {
              await api("/whatsapp/simulate/inbound", { method: "POST", body: { from: phone, name, text } });
              toast.success("Message sent as patient");
              if (mine !== attempt.current) return;
              setText("");
              const id = await arrivedChat(phone, sentAt);
              if (mine === attempt.current) onSent(id);
            } catch (err) {
              toast.error(err instanceof Error ? err.message : "Could not send");
            } finally {
              if (mine === attempt.current) setBusy(false);
            }
          }}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor={ids.phone}>Patient phone</FieldLabel>
              <Input id={ids.phone} value={phone} onChange={(e) => setPhone(e.target.value)} />
            </Field>
            <Field>
              <FieldLabel htmlFor={ids.name}>Patient name</FieldLabel>
              <Input id={ids.name} value={name} onChange={(e) => setName(e.target.value)} />
            </Field>
          </div>
          <Field>
            <FieldLabel htmlFor={ids.text}>Message</FieldLabel>
            <Textarea id={ids.text} value={text} onChange={(e) => setText(e.target.value)} rows={3} />
          </Field>
          <DialogFooter>
            <Button type="submit" disabled={busy || !text.trim()}>
              {busy ? <Loader2 className="animate-spin" /> : <Send />} Send as patient
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const noSubscribe = () => () => {};

/** Lets staff allow desktop notifications for patients who need a person. */
function DesktopAlertsButton() {
  // The browser has no event for permission changes; re-render after asking so the snapshot is read again.
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  const perm = useSyncExternalStore(
    noSubscribe,
    () => (typeof Notification === "undefined" ? "unsupported" : Notification.permission),
    () => "unsupported",
  );
  if (perm !== "default") return null;
  return (
    <Button
      variant="outline"
      onClick={async () => {
        const p = await Notification.requestPermission();
        rerender();
        if (p === "granted") toast.success("Desktop alerts are on. You’ll be told when a patient needs a person.");
      }}
    >
      <Bell /> Turn on desktop alerts
    </Button>
  );
}

/** A patient's photo, document or voice note, loaded from WhatsApp when staff open it. */
function MediaPreview({ conversationId, message }: { conversationId: string; message: ChatMessage }) {
  const ref = (message.payload as { media?: MediaRef }).media!;
  const [url, setUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => () => (url ? URL.revokeObjectURL(url) : undefined), [url]);
  const load = async () => {
    setBusy(true);
    try {
      setUrl(await fetchBlobUrl(`/conversations/${conversationId}/messages/${message.id}/media`));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not open the file");
    } finally {
      setBusy(false);
    }
  };
  const kind = message.type === "audio" ? "voice" : message.type === "image" ? "photo" : message.type === "video" ? "video" : "document";
  if (url) {
    // A short-lived blob: URL of a private file; next/image cannot optimise it.
    // eslint-disable-next-line @next/next/no-img-element
    if (kind === "photo") return <img src={url} alt="Photo from the patient" className="mb-1 max-h-72 rounded-lg" />;
    if (kind === "voice") return <audio controls src={url} className="mb-1 h-9 max-w-full" />;
    if (kind === "video") return <video controls src={url} className="mb-1 max-h-72 rounded-lg" />;
    return (
      <a href={url} download={ref.filename ?? "document"} target="_blank" rel="noreferrer" className="mb-1 inline-flex items-center gap-1 text-sm font-medium underline">
        <FileText className="size-4" /> {ref.filename ?? "Open document"}
      </a>
    );
  }
  const Icon = kind === "voice" ? Mic : kind === "photo" ? ImageIcon : FileText;
  return (
    <div className="mb-1">
      <Button size="xs" variant="outline" disabled={busy} onClick={() => void load()}>
        {busy ? <Loader2 className="animate-spin" /> : <Icon />} {kind === "voice" ? "Play voice note" : `Open ${kind}`}
      </Button>
      {kind === "voice" && ref.transcriptError ? <p className="mt-1 text-[11px] text-muted-foreground">The assistant could not understand this voice note.</p> : null}
    </div>
  );
}

/** Staff rate an assistant reply; wrong ones are listed on the Assistant Review page. */
function ReviewButtons({ conversationId, message, onChange }: { conversationId: string; message: ChatMessage; onChange: () => void }) {
  const [noteOpen, setNoteOpen] = useState(false);
  const [note, setNote] = useState(message.reviewNote ?? "");
  const save = async (verdict: "GOOD" | "WRONG" | null, n?: string) => {
    try {
      await api(`/conversations/${conversationId}/messages/${message.id}/review`, { method: "POST", body: { verdict, note: n } });
      onChange();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save");
    }
  };
  return (
    <div className="mt-1 flex items-center justify-end gap-1">
      {message.reviewVerdict === "WRONG" && message.reviewNote ? <span className="mr-1 truncate text-[11px] text-destructive">“{message.reviewNote}”</span> : null}
      <button
        type="button"
        aria-label="Good reply"
        aria-pressed={message.reviewVerdict === "GOOD"}
        className={cn("rounded p-0.5 text-muted-foreground hover:text-emerald-700", message.reviewVerdict === "GOOD" && "text-emerald-700")}
        onClick={() => void save(message.reviewVerdict === "GOOD" ? null : "GOOD")}
      >
        <ThumbsUp className="size-3.5" />
      </button>
      <button
        type="button"
        aria-label="Wrong reply"
        aria-pressed={message.reviewVerdict === "WRONG"}
        className={cn("rounded p-0.5 text-muted-foreground hover:text-destructive", message.reviewVerdict === "WRONG" && "text-destructive")}
        onClick={() => (message.reviewVerdict === "WRONG" ? void save(null) : setNoteOpen(true))}
      >
        <ThumbsDown className="size-3.5" />
      </button>
      <Dialog open={noteOpen} onOpenChange={setNoteOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>What was wrong with this reply?</DialogTitle>
            <DialogDescription>Optional. It helps whoever tunes the assistant. Don’t include medical details.</DialogDescription>
          </DialogHeader>
          <Textarea aria-label="What was wrong" rows={3} value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Gave the wrong fee for Dr. Rao" />
          <DialogFooter>
            <Button
              onClick={async () => {
                await save("WRONG", note);
                setNoteOpen(false);
              }}
            >
              Mark as wrong
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
