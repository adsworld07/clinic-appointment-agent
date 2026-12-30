"use client";

import { useId, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Loader2, Search, UserPlus } from "lucide-react";
import { localDate, normalisePhone } from "@clinic/shared";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { NativeSelect } from "@/components/native-select";
import { api, ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatDateTime, formatPhone, formatTime } from "@/lib/format";
import type { Appointment, Doctor, PatientList, Slot } from "@/lib/types";

type Mode =
  | { kind: "book"; doctorId?: string; date?: string; patient?: { id: string; name: string | null; phone: string } }
  | { kind: "reschedule"; appointment: Appointment };

interface Props {
  mode: Mode | null;
  onClose: () => void;
  onDone?: (a: Appointment) => void;
}

/** Book a new appointment (walk-in / phone call) or move an existing one to another free slot. */
export function BookAppointmentDialog({ mode, onClose, onDone }: Props) {
  return (
    <Dialog open={!!mode} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-xl">{mode ? <Inner key={JSON.stringify(mode)} mode={mode} onClose={onClose} onDone={onDone} /> : null}</DialogContent>
    </Dialog>
  );
}

function Inner({ mode, onClose, onDone }: { mode: Mode; onClose: () => void; onDone?: (a: Appointment) => void }) {
  const { tenant } = useAuth();
  const tz = tenant?.timezone ?? "Asia/Kolkata";
  const qc = useQueryClient();
  const ids = { doctor: useId(), date: useId(), search: useId(), name: useId(), phone: useId(), reason: useId() };
  const reschedule = mode.kind === "reschedule" ? mode.appointment : null;

  const [doctorId, setDoctorId] = useState(reschedule?.doctor.id ?? (mode.kind === "book" ? mode.doctorId : undefined) ?? "");
  const [date, setDate] = useState((mode.kind === "book" ? mode.date : undefined) ?? (reschedule ? localDate(new Date(reschedule.startsAt), tz) : localDate(new Date(), tz)));
  const [slot, setSlot] = useState<string | null>(null);
  const [patientTab, setPatientTab] = useState<"existing" | "new">("existing");
  const [search, setSearch] = useState("");
  const [picked, setPicked] = useState(mode.kind === "book" ? (mode.patient ?? null) : null);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const doctors = useQuery({ queryKey: ["doctors", tenant?.id], queryFn: () => api<Doctor[]>("/doctors") });
  const bookable = doctors.data?.filter((d) => d.isBookable) ?? [];
  const effectiveDoctor = doctorId || bookable[0]?.id || "";

  const slots = useQuery({
    queryKey: ["slots", tenant?.id, effectiveDoctor, date],
    queryFn: () => api<Slot[]>(`/appointments/slots?doctorId=${effectiveDoctor}&date=${date}`),
    enabled: !!effectiveDoctor && /^\d{4}-\d{2}-\d{2}$/.test(date),
  });
  const patients = useQuery({
    queryKey: ["patients", tenant?.id, "search", search],
    queryFn: () => api<PatientList>(`/patients?search=${encodeURIComponent(search)}&pageSize=6`),
    enabled: !reschedule && patientTab === "existing" && search.trim().length >= 2 && !picked,
  });

  const phoneOk = !phone || !!normalisePhone(phone);

  async function submit() {
    setError(null);
    if (!slot) return setError("Choose a time slot.");
    if (!reschedule) {
      if (patientTab === "existing" && !picked) return setError("Search for and select a patient, or add a new one.");
      if (patientTab === "new" && (!name.trim() || !phone || !phoneOk)) return setError("Enter the patient’s name and a valid mobile number.");
    }
    setBusy(true);
    try {
      const a = reschedule
        ? await api<Appointment>(`/appointments/${reschedule.id}/reschedule`, {
            method: "POST",
            body: { startsAt: slot, ...(effectiveDoctor !== reschedule.doctor.id ? { doctorId: effectiveDoctor } : {}) },
          })
        : await api<Appointment>("/appointments", {
            method: "POST",
            body: {
              doctorId: effectiveDoctor,
              startsAt: slot,
              ...(patientTab === "existing" && picked ? { patientId: picked.id } : { patient: { name: name.trim(), phone } }),
              reason: reason.trim() || undefined,
            },
          });
      toast.success(reschedule ? `Moved to ${formatDateTime(a.startsAt, tz)}` : `Booked for ${formatDateTime(a.startsAt, tz)}`);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["appointments"] }),
        qc.invalidateQueries({ queryKey: ["slots"] }),
        qc.invalidateQueries({ queryKey: ["overview"] }),
        qc.invalidateQueries({ queryKey: ["patients"] }),
        qc.invalidateQueries({ queryKey: ["patient"] }),
      ]);
      onDone?.(a);
      onClose();
    } catch (e) {
      if (e instanceof ApiError && e.code === "SLOT_TAKEN") {
        setSlot(null);
        void slots.refetch();
      }
      setError(e instanceof Error ? e.message : "Could not save. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>{reschedule ? "Reschedule appointment" : "New appointment"}</DialogTitle>
        <DialogDescription>
          {reschedule
            ? `${reschedule.patient.name ?? formatPhone(reschedule.patient.phone)} · now ${formatDateTime(reschedule.startsAt, tz)}`
            : "Only free slots from the doctor’s working hours are shown."}
        </DialogDescription>
      </DialogHeader>

      <div className="grid gap-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field>
            <FieldLabel htmlFor={ids.doctor}>Doctor</FieldLabel>
            <NativeSelect
              id={ids.doctor}
              value={effectiveDoctor}
              onChange={(e) => {
                setDoctorId(e.target.value);
                setSlot(null);
              }}
            >
              {bookable.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field>
            <FieldLabel htmlFor={ids.date}>Date</FieldLabel>
            <Input
              id={ids.date}
              type="date"
              value={date}
              min={localDate(new Date(), tz)}
              onChange={(e) => {
                setDate(e.target.value);
                setSlot(null);
              }}
            />
          </Field>
        </div>

        <div>
          <p className="mb-2 text-sm font-medium">Time</p>
          {doctors.data && bookable.length === 0 ? <p className="text-sm text-muted-foreground">No doctors are accepting appointments.</p> : null}
          {slots.isFetching ? <Loader2 className="size-4 animate-spin text-muted-foreground" /> : null}
          {slots.data && !slots.isFetching && slots.data.length === 0 ? (
            <p className="text-sm text-muted-foreground">No free slots on this day. Try another date.</p>
          ) : null}
          {slots.data && !slots.isFetching ? (
            <div className="grid max-h-40 grid-cols-4 gap-2 overflow-y-auto sm:grid-cols-6" role="radiogroup" aria-label="Available times">
              {slots.data.map((s) => (
                <Button
                  key={s.startsAt}
                  type="button"
                  size="sm"
                  role="radio"
                  aria-checked={slot === s.startsAt}
                  variant={slot === s.startsAt ? "default" : "outline"}
                  onClick={() => setSlot(s.startsAt)}
                >
                  {formatTime(s.startsAt, tz)}
                </Button>
              ))}
            </div>
          ) : null}
        </div>

        {!reschedule ? (
          <div className="grid gap-3">
            <div className="flex gap-2">
              <Button type="button" size="sm" variant={patientTab === "existing" ? "secondary" : "ghost"} onClick={() => setPatientTab("existing")}>
                <Search /> Existing patient
              </Button>
              <Button type="button" size="sm" variant={patientTab === "new" ? "secondary" : "ghost"} onClick={() => setPatientTab("new")}>
                <UserPlus /> New patient
              </Button>
            </div>
            {patientTab === "existing" ? (
              picked ? (
                <div className="flex items-center justify-between rounded-lg border px-3 py-2 text-sm">
                  <span>
                    <span className="font-medium">{picked.name ?? "Unnamed"}</span> <span className="text-muted-foreground">{formatPhone(picked.phone)}</span>
                  </span>
                  <Button type="button" size="sm" variant="ghost" onClick={() => setPicked(null)}>
                    Change
                  </Button>
                </div>
              ) : (
                <Field>
                  <FieldLabel htmlFor={ids.search}>Search by name or phone</FieldLabel>
                  <Input id={ids.search} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="e.g. Asha or 98765" autoComplete="off" />
                  {patients.data ? (
                    <ul className="mt-1 divide-y rounded-lg border text-sm">
                      {patients.data.items.length === 0 ? <li className="px-3 py-2 text-muted-foreground">No match. Use “New patient”.</li> : null}
                      {patients.data.items.map((p) => (
                        <li key={p.id}>
                          <button type="button" className="flex w-full justify-between px-3 py-2 text-left hover:bg-muted" onClick={() => setPicked(p)}>
                            <span className="font-medium">{p.name ?? "Unnamed"}</span>
                            <span className="text-muted-foreground">{formatPhone(p.phone)}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </Field>
              )
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor={ids.name}>Patient name</FieldLabel>
                  <Input id={ids.name} value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" />
                </Field>
                <Field data-invalid={!phoneOk}>
                  <FieldLabel htmlFor={ids.phone}>Mobile (WhatsApp)</FieldLabel>
                  <Input id={ids.phone} value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" placeholder="+91 98765 43210" autoComplete="off" />
                  {phoneOk ? <FieldDescription>10-digit Indian numbers get +91 added.</FieldDescription> : <FieldError>Enter a valid mobile number</FieldError>}
                </Field>
              </div>
            )}
            <Field>
              <FieldLabel htmlFor={ids.reason}>Reason for visit (optional)</FieldLabel>
              <Textarea id={ids.reason} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} />
            </Field>
          </div>
        ) : null}

        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
      </div>

      <DialogFooter>
        <Button variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button onClick={submit} disabled={busy}>
          {busy ? <Loader2 className="animate-spin" /> : null}
          {reschedule ? "Move appointment" : "Book appointment"}
        </Button>
      </DialogFooter>
    </>
  );
}
