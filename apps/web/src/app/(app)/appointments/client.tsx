"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { CalendarDays, ChevronLeft, ChevronRight, MessageCircle, Plus, UserRound } from "lucide-react";
import { addDays, localDate, zonedToUtc } from "@clinic/shared";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { EmptyState, ErrorState, LoadingRows, PageHeader } from "@/components/page";
import { NativeSelect } from "@/components/native-select";
import { AppointmentStatusBadge } from "@/components/appointment-status";
import { AppointmentActions } from "@/components/appointment-actions";
import { BookAppointmentDialog } from "@/components/book-appointment-dialog";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatDateTime, formatLongDate, formatPhone, formatTime, STATUS_LABEL } from "@/lib/format";
import type { Appointment, AppointmentDetail, AppointmentNotificationInfo, Doctor } from "@/lib/types";

type DialogMode = Parameters<typeof BookAppointmentDialog>[0]["mode"];

export default function AppointmentsPage() {
  const { tenant } = useAuth();
  const tz = tenant?.timezone ?? "Asia/Kolkata";
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const today = localDate(new Date(), tz);
  const date = params.get("date") ?? today;
  const doctorId = params.get("doctor") ?? "";
  const view = params.get("view") === "pending" ? "pending" : "day";
  const [showInactive, setShowInactive] = useState(false);
  const [dialog, setDialog] = useState<DialogMode>(null);
  const [openId, setOpenId] = useState<string | null>(null);

  const setParam = (k: string, v: string | null) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    router.replace(`${pathname}?${next.toString()}`, { scroll: false });
  };

  const doctors = useQuery({ queryKey: ["doctors", tenant?.id], queryFn: () => api<Doctor[]>("/doctors") });
  const from = view === "pending" ? new Date().toISOString() : zonedToUtc(date, "00:00", tz).toISOString();
  const to = view === "pending" ? undefined : zonedToUtc(addDays(date, 1), "00:00", tz).toISOString();
  const q = useQuery({
    queryKey: ["appointments", tenant?.id, view, date, doctorId],
    queryFn: () => {
      const s = new URLSearchParams({ from });
      if (to) s.set("to", to);
      if (doctorId) s.set("doctorId", doctorId);
      if (view === "pending") s.set("status", "PENDING");
      return api<Appointment[]>(`/appointments?${s.toString()}`);
    },
  });
  const pending = useQuery({
    queryKey: ["appointments", tenant?.id, "pending-count"],
    queryFn: () => api<Appointment[]>(`/appointments?status=PENDING&from=${encodeURIComponent(new Date().toISOString())}`),
  });

  const rows = (q.data ?? []).filter((a) => showInactive || (a.status !== "RESCHEDULED" && a.status !== "CANCELLED"));
  const hidden = (q.data?.length ?? 0) - rows.length;
  const noDoctors = doctors.data && doctors.data.length === 0;

  return (
    <>
      <PageHeader
        title="Appointments"
        description={`Times in ${tz}. Bookings from WhatsApp appear here automatically.`}
        actions={
          <Button onClick={() => setDialog({ kind: "book", date: view === "day" ? date : undefined, doctorId: doctorId || undefined })} disabled={!!noDoctors}>
            <Plus /> New appointment
          </Button>
        }
      />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="flex rounded-lg border p-0.5">
          <Button size="sm" variant={view === "day" ? "secondary" : "ghost"} onClick={() => setParam("view", null)}>
            Day
          </Button>
          <Button size="sm" variant={view === "pending" ? "secondary" : "ghost"} onClick={() => setParam("view", "pending")}>
            Awaiting approval
            {pending.data?.length ? <Badge className="ml-1 bg-amber-500 text-white">{pending.data.length}</Badge> : null}
          </Button>
        </div>
        {view === "day" ? (
          <div className="flex items-center gap-1">
            <Button size="icon-sm" variant="outline" aria-label="Previous day" onClick={() => setParam("date", addDays(date, -1))}>
              <ChevronLeft />
            </Button>
            <Input type="date" aria-label="Date" className="w-40" value={date} onChange={(e) => e.target.value && setParam("date", e.target.value)} />
            <Button size="icon-sm" variant="outline" aria-label="Next day" onClick={() => setParam("date", addDays(date, 1))}>
              <ChevronRight />
            </Button>
            {date !== today ? (
              <Button size="sm" variant="ghost" onClick={() => setParam("date", null)}>
                Today
              </Button>
            ) : null}
          </div>
        ) : null}
        <NativeSelect aria-label="Doctor" className="w-48" value={doctorId} onChange={(e) => setParam("doctor", e.target.value || null)}>
          <option value="">All doctors</option>
          {doctors.data?.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </NativeSelect>
        <div className="ml-auto flex items-center gap-2">
          <Switch id="show-inactive" checked={showInactive} onCheckedChange={setShowInactive} />
          <Label htmlFor="show-inactive" className="text-sm font-normal text-muted-foreground">
            Show cancelled & moved
          </Label>
        </div>
      </div>

      {view === "day" ? <h2 className="mb-3 text-sm font-medium text-muted-foreground">{formatLongDate(date)}</h2> : null}

      {q.isError ? <ErrorState error={q.error} /> : null}
      {q.isPending ? <LoadingRows /> : null}
      {noDoctors ? (
        <EmptyState
          icon={CalendarDays}
          title="Add a doctor first"
          description="Appointments are booked against a doctor’s working hours."
          action={
            <Button nativeButton={false} render={<Link href="/doctors/new" />}>
              Add doctor
            </Button>
          }
        />
      ) : q.data && rows.length === 0 ? (
        <EmptyState
          icon={CalendarDays}
          title={view === "pending" ? "Nothing waiting for approval" : "No appointments on this day"}
          description={hidden ? `${hidden} cancelled or moved appointment${hidden === 1 ? " is" : "s are"} hidden.` : "Book a walk-in or phone appointment with “New appointment”."}
        />
      ) : null}

      {rows.length > 0 ? (
        <Card className="gap-0 divide-y py-0">
          {rows.map((a) => (
            <div key={a.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 sm:flex-nowrap">
              <button type="button" className="flex min-w-0 flex-1 basis-full items-center gap-3 text-left sm:basis-auto sm:gap-4" onClick={() => setOpenId(a.id)}>
                <div className="w-16 shrink-0 tabular-nums sm:w-20">
                  <p className="font-medium">{formatTime(a.startsAt, tz)}</p>
                  {view === "pending" ? <p className="text-xs text-muted-foreground">{formatDateTime(a.startsAt, tz).split(",").slice(0, 2).join(",")}</p> : null}
                </div>
                <div className="min-w-0 flex-1">
                  <p className={`truncate font-medium ${a.status === "CANCELLED" || a.status === "RESCHEDULED" ? "text-muted-foreground line-through" : ""}`}>
                    {a.patient.name ?? "Unnamed patient"} <span className="hidden font-normal text-muted-foreground sm:inline">· {formatPhone(a.patient.phone)}</span>
                  </p>
                  <p className="truncate text-sm text-muted-foreground">
                    {a.doctor.name}
                    {a.reason ? ` · ${a.reason}` : ""}
                  </p>
                </div>
                <span className="hidden sm:inline-flex" title={a.source === "WHATSAPP_AI" ? "Booked by the WhatsApp assistant" : "Booked by staff"}>
                  {a.source === "WHATSAPP_AI" ? <MessageCircle className="size-4 text-emerald-600" /> : <UserRound className="size-4 text-muted-foreground" />}
                </span>
                <AppointmentStatusBadge status={a.status} />
              </button>
              <AppointmentActions appt={a} onReschedule={(x) => setDialog({ kind: "reschedule", appointment: x })} />
            </div>
          ))}
        </Card>
      ) : null}

      <BookAppointmentDialog mode={dialog} onClose={() => setDialog(null)} />
      <AppointmentSheet id={openId} onClose={() => setOpenId(null)} onReschedule={(x) => setDialog({ kind: "reschedule", appointment: x })} />
    </>
  );
}

const NOTICE_LABEL: Record<AppointmentNotificationInfo["kind"], string> = {
  CONFIRMED: "Confirmation",
  RESCHEDULED: "New time notice",
  CANCELLED: "Cancellation notice",
  REMINDER_24H: "Reminder (a day before)",
  REMINDER_2H: "Reminder (2 hours before)",
  FOLLOW_UP: "Follow-up reminder",
  NO_SHOW: "Missed-appointment message",
  FEEDBACK: "Feedback request",
  DOCTOR_UNAVAILABLE: "Doctor unavailable notice",
};

const EVENT_LABEL: Record<string, string> = {
  booked: "Booked",
  rescheduled: "Moved to a new time",
  cancelled: "Cancelled",
  confirmed: "Approved",
  completed: "Marked completed",
  no_show: "Marked no-show",
  follow_up_set: "Follow-up date set",
  follow_up_cleared: "Follow-up date removed",
};
const ACTOR_LABEL = { PATIENT: "by the patient", AI: "by the WhatsApp assistant", STAFF: "by staff", SYSTEM: "automatically" };

function AppointmentSheet({ id, onClose, onReschedule }: { id: string | null; onClose: () => void; onReschedule: (a: Appointment) => void }) {
  const { tenant } = useAuth();
  const tz = tenant?.timezone ?? "Asia/Kolkata";
  const q = useQuery({ queryKey: ["appointment", id], queryFn: () => api<AppointmentDetail>(`/appointments/${id}`), enabled: !!id });
  const a = q.data;
  return (
    <Sheet open={!!id} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-full sm:max-w-md">
        <SheetHeader>
          <SheetTitle>{a ? (a.patient.name ?? "Unnamed patient") : "Appointment"}</SheetTitle>
          <SheetDescription>{a ? `${formatDateTime(a.startsAt, tz)} – ${formatTime(a.endsAt, tz)} · ${a.doctor.name}` : null}</SheetDescription>
        </SheetHeader>
        {q.isPending ? <LoadingRows rows={3} /> : null}
        {a ? (
          <div className="space-y-5 px-4 text-sm">
            <div className="flex items-center gap-2">
              <AppointmentStatusBadge status={a.status} />
              <span className="text-muted-foreground">{a.source === "WHATSAPP_AI" ? "Booked on WhatsApp" : "Booked by staff"}</span>
              <span className="ml-auto">
                <AppointmentActions appt={a} onReschedule={onReschedule} />
              </span>
            </div>
            <dl className="grid grid-cols-[110px_1fr] gap-y-2">
              <dt className="text-muted-foreground">Phone</dt>
              <dd>{formatPhone(a.patient.phone)}</dd>
              <dt className="text-muted-foreground">Reason</dt>
              <dd>{a.reason ?? "—"}</dd>
              {a.cancelledReason ? (
                <>
                  <dt className="text-muted-foreground">Cancel reason</dt>
                  <dd>{a.cancelledReason}</dd>
                </>
              ) : null}
              {a.rescheduledTo ? (
                <>
                  <dt className="text-muted-foreground">Moved to</dt>
                  <dd>{formatDateTime(a.rescheduledTo.startsAt, tz)}</dd>
                </>
              ) : null}
            </dl>
            <Button variant="outline" size="sm" nativeButton={false} render={<Link href={`/patients/${a.patient.id}`} />}>
              Open patient record
            </Button>
            <div>
              <h3 className="mb-2 font-medium">History</h3>
              <ol className="space-y-2 border-l pl-4">
                {a.events.map((e) => (
                  <li key={e.id}>
                    <p>
                      {EVENT_LABEL[e.type] ?? e.type} <span className="text-muted-foreground">{ACTOR_LABEL[e.actorType]}</span>
                      {e.toStatus && e.type === "booked" ? <span className="text-muted-foreground"> · {STATUS_LABEL[e.toStatus]}</span> : null}
                    </p>
                    <p className="text-xs text-muted-foreground">{formatDateTime(e.createdAt, tz)}</p>
                  </li>
                ))}
              </ol>
            </div>
            {a.notifications.length ? (
              <div>
                <h3 className="mb-2 font-medium">WhatsApp messages to the patient</h3>
                <ul className="space-y-2">
                  {a.notifications.map((n, i) => (
                    <li key={i} className="flex items-start justify-between gap-3">
                      <div>
                        <p>{NOTICE_LABEL[n.kind]}</p>
                        <p className="text-xs text-muted-foreground">
                          {formatDateTime(n.createdAt, tz)}
                          {n.detail ? ` · ${n.detail}` : ""}
                        </p>
                      </div>
                      <Badge variant={n.status === "SENT" ? "secondary" : n.status === "FAILED" ? "destructive" : "outline"} className="shrink-0">
                        {n.status === "SENT" ? "Sent" : n.status === "FAILED" ? "Failed" : "Not sent"}
                      </Badge>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}
