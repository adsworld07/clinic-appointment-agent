"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { CalendarClock, CalendarPlus, Check, CheckCheck, MoreHorizontal, UserX, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import type { Appointment } from "@/lib/types";

const ACTIVE = ["PENDING", "CONFIRMED"];

/** The actions staff can take on one appointment, shown only when they make sense. */
export function AppointmentActions({ appt, onReschedule }: { appt: Appointment; onReschedule: (a: Appointment) => void }) {
  const qc = useQueryClient();
  const [cancelOpen, setCancelOpen] = useState(false);
  const [reason, setReason] = useState("");
  const active = ACTIVE.includes(appt.status);
  const started = new Date(appt.startsAt) <= new Date();
  if (appt.status === "COMPLETED") return <FollowUpAction appt={appt} />;
  if (!active) return null;

  const refresh = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ["appointments"] }),
      qc.invalidateQueries({ queryKey: ["appointment", appt.id] }),
      qc.invalidateQueries({ queryKey: ["overview"] }),
      qc.invalidateQueries({ queryKey: ["slots"] }),
      qc.invalidateQueries({ queryKey: ["patient"] }),
    ]);

  async function act(path: string, body: unknown, done: string) {
    try {
      await api(`/appointments/${appt.id}/${path}`, { method: "POST", body });
      toast.success(done);
      await refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not update the appointment");
    }
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Appointment actions" />}>
          <MoreHorizontal />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-48">
          {appt.status === "PENDING" ? (
            <DropdownMenuItem onClick={() => act("status", { status: "CONFIRMED" }, "Appointment confirmed")}>
              <Check /> Approve
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem onClick={() => onReschedule(appt)}>
            <CalendarClock /> Reschedule
          </DropdownMenuItem>
          {started && appt.status === "CONFIRMED" ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => act("status", { status: "COMPLETED" }, "Marked as completed")}>
                <CheckCheck /> Mark completed
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => act("status", { status: "NO_SHOW" }, "Marked as no-show")}>
                <UserX /> Mark no-show
              </DropdownMenuItem>
            </>
          ) : null}
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onClick={() => setCancelOpen(true)}>
            <X /> {appt.status === "PENDING" ? "Decline" : "Cancel"}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog open={cancelOpen} onOpenChange={setCancelOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{appt.status === "PENDING" ? "Decline this request?" : "Cancel this appointment?"}</DialogTitle>
            <DialogDescription>The time slot becomes free for other patients. The record is kept in the history.</DialogDescription>
          </DialogHeader>
          <Textarea placeholder="Reason (optional, for your records)" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} />
          <DialogFooter>
            <Button variant="outline" onClick={() => setCancelOpen(false)}>
              Keep it
            </Button>
            <Button
              variant="destructive"
              onClick={async () => {
                setCancelOpen(false);
                await act("cancel", { reason: reason.trim() || undefined }, "Appointment cancelled");
              }}
            >
              {appt.status === "PENDING" ? "Decline" : "Cancel appointment"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** After a completed visit: the date the doctor wants to see the patient again. The patient gets a WhatsApp reminder that day. */
function FollowUpAction({ appt }: { appt: Appointment }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState(appt.followUpOn ?? "");
  const [busy, setBusy] = useState(false);
  const visitDay = appt.startsAt.slice(0, 10);

  async function save(value: string | null) {
    setBusy(true);
    try {
      await api(`/appointments/${appt.id}/follow-up`, { method: "PUT", body: { date: value } });
      toast.success(value ? "Follow-up reminder set" : "Follow-up reminder removed");
      setOpen(false);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["appointments"] }),
        qc.invalidateQueries({ queryKey: ["appointment", appt.id] }),
        qc.invalidateQueries({ queryKey: ["patient"] }),
      ]);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save the follow-up date");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        onClick={() => {
          setDate(appt.followUpOn ?? "");
          setOpen(true);
        }}
      >
        <CalendarPlus /> {appt.followUpOn ? `Follow-up ${new Date(`${appt.followUpOn}T00:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "short" })}` : "Follow-up"}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Follow-up visit</DialogTitle>
            <DialogDescription>
              On this date the patient gets a WhatsApp message asking them to book their follow-up, unless they already have a visit with this doctor.
            </DialogDescription>
          </DialogHeader>
          <Input type="date" aria-label="Follow-up date" min={visitDay} value={date} onChange={(e) => setDate(e.target.value)} />
          <DialogFooter>
            {appt.followUpOn ? (
              <Button variant="outline" disabled={busy} onClick={() => save(null)}>
                Remove reminder
              </Button>
            ) : null}
            <Button disabled={busy || !date || date <= visitDay} onClick={() => save(date)}>
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
