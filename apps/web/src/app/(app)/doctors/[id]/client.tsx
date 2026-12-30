"use client";

import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { ErrorState, LoadingRows, PageHeader } from "@/components/page";
import { DoctorForm, doctorToForm } from "@/components/doctor-form";
import { WeeklyScheduleEditor, validateSchedule } from "@/components/weekly-schedule-editor";
import { api, ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import type { Doctor, TimeRange } from "@/lib/types";

function Availability({ doctor, canEdit }: { doctor: Doctor; canEdit: boolean }) {
  const qc = useQueryClient();
  const [edited, setValue] = useState<TimeRange[] | null>(null);
  const value = edited ?? doctor.availability;
  const [error, setError] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: (availability: TimeRange[]) => api<Doctor>(`/doctors/${doctor.id}/availability`, { method: "PUT", body: { availability } }),
    onSuccess: (d) => {
      qc.setQueryData(["doctor", doctor.id], d);
      qc.invalidateQueries({ queryKey: ["doctors"] });
      toast.success("Availability saved");
    },
    onError: (e: ApiError) => setError(e.message),
  });

  return (
    <Card id="availability">
      <CardHeader>
        <CardTitle>Weekly availability</CardTitle>
        <CardDescription>
          When {doctor.name} sees patients, in clinic time. Add a second range for evening sessions after a break.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {error ? (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}
        <WeeklyScheduleEditor value={value} onChange={canEdit ? setValue : () => undefined} />
        {canEdit ? (
          <Button
            disabled={save.isPending}
            onClick={() => {
              const problem = validateSchedule(value);
              setError(problem);
              if (!problem) save.mutate(value);
            }}
          >
            {save.isPending ? "Saving…" : "Save availability"}
          </Button>
        ) : null}
      </CardContent>
    </Card>
  );
}

function TimeOff({ doctor }: { doctor: Doctor }) {
  const qc = useQueryClient();
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [reason, setReason] = useState("");
  const refresh = () => qc.invalidateQueries({ queryKey: ["doctor", doctor.id] });

  const add = useMutation({
    mutationFn: () =>
      api(`/doctors/${doctor.id}/time-off`, {
        method: "POST",
        body: { startsAt: new Date(from).toISOString(), endsAt: new Date(to).toISOString(), reason: reason || undefined },
      }),
    onSuccess: () => {
      setFrom("");
      setTo("");
      setReason("");
      refresh();
      toast.success("Time off added");
    },
    onError: (e: ApiError) => toast.error(e.message),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api(`/doctors/${doctor.id}/time-off/${id}`, { method: "DELETE" }),
    onSuccess: refresh,
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>Leave & blocked time</CardTitle>
        <CardDescription>No appointments are offered during these periods.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {doctor.timeOff?.length ? (
          <ul className="divide-y rounded-lg border">
            {doctor.timeOff.map((t) => (
              <li key={t.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                <span className="tabular-nums">
                  {new Date(t.startsAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })} →{" "}
                  {new Date(t.endsAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}
                </span>
                <span className="text-muted-foreground">{t.reason}</span>
                <Button variant="ghost" size="icon-sm" className="ml-auto" aria-label="Remove time off" onClick={() => remove.mutate(t.id)}>
                  <X />
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">No upcoming leave.</p>
        )}
        <div className="flex flex-wrap items-end gap-2">
          <label className="grid gap-1 text-sm">
            From
            <Input type="datetime-local" value={from} onChange={(e) => setFrom(e.target.value)} />
          </label>
          <label className="grid gap-1 text-sm">
            To
            <Input type="datetime-local" value={to} onChange={(e) => setTo(e.target.value)} />
          </label>
          <label className="grid gap-1 text-sm">
            Reason (optional)
            <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Conference" />
          </label>
          <Button variant="outline" disabled={!from || !to || add.isPending} onClick={() => add.mutate()}>
            Add
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

/** Sudden absence: blocks the day and messages everyone booked with this doctor so they can pick a new time. */
function Unavailable({ doctor }: { doctor: Doctor }) {
  const qc = useQueryClient();
  const [date, setDate] = useState("");
  const [reason, setReason] = useState("");
  const mark = useMutation({
    mutationFn: () => api<{ notified: number }>(`/doctors/${doctor.id}/unavailable`, { method: "POST", body: { date, blockBookings: true, reason: reason.trim() || undefined } }),
    onSuccess: (r) => {
      toast.success(r.notified ? `Day blocked. ${r.notified} patient${r.notified === 1 ? "" : "s"} will get a WhatsApp message to pick a new time.` : "Day blocked. Nobody was booked that day.");
      setDate("");
      setReason("");
      qc.invalidateQueries({ queryKey: ["doctor", doctor.id] });
      qc.invalidateQueries({ queryKey: ["appointments"] });
    },
    onError: (e: ApiError) => toast.error(e.message),
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle>Doctor can&apos;t come in</CardTitle>
        <CardDescription>
          Blocks the whole day and sends each patient booked with {doctor.name} that day a WhatsApp message asking them to choose a new time. Their appointments stay
          booked until they reply or you cancel them.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-wrap items-end gap-2">
        <label className="grid gap-1 text-sm">
          Date
          <Input type="date" value={date} min={new Date().toLocaleDateString("en-CA")} onChange={(e) => setDate(e.target.value)} />
        </label>
        <label className="grid gap-1 text-sm">
          Reason (optional, not sent to patients)
          <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Unwell" maxLength={200} />
        </label>
        <AlertDialog>
          <AlertDialogTrigger render={<Button variant="outline" disabled={!date || mark.isPending} />}>Block day &amp; tell patients</AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Tell patients {doctor.name} is unavailable?</AlertDialogTitle>
              <AlertDialogDescription>
                Everyone booked with {doctor.name} on {date ? new Date(`${date}T00:00:00`).toLocaleDateString("en-IN", { dateStyle: "medium" }) : "this day"} gets a WhatsApp message now. This cannot be unsent.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction onClick={() => mark.mutate()}>Send messages</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </CardContent>
    </Card>
  );
}

export default function DoctorDetailPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const qc = useQueryClient();
  const { tenant } = useAuth();
  const canEdit = tenant?.role === "OWNER" || tenant?.role === "ADMIN";
  const q = useQuery({ queryKey: ["doctor", id], queryFn: () => api<Doctor>(`/doctors/${id}`) });

  if (q.isError) return <ErrorState error={q.error} />;
  if (!q.data) return <LoadingRows />;
  const d = q.data;

  const remove = async () => {
    await api(`/doctors/${id}`, { method: "DELETE" });
    await qc.invalidateQueries({ queryKey: ["doctors"] });
    toast.success(`${d.name} removed`);
    router.push("/doctors");
  };

  return (
    <div className="max-w-3xl space-y-6">
      <PageHeader
        title={d.name}
        description={d.specialisations.join(" · ")}
        actions={
          canEdit ? (
            <AlertDialog>
              <AlertDialogTrigger render={<Button variant="destructive" />}>
                <Trash2 /> Remove
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Remove {d.name}?</AlertDialogTitle>
                  <AlertDialogDescription>
                    Patients will no longer be able to book with this doctor. Past appointment history is kept.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Cancel</AlertDialogCancel>
                  <AlertDialogAction variant="destructive" onClick={remove}>
                    Remove doctor
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          ) : null
        }
      />
      {canEdit ? (
        <Card>
          <CardHeader>
            <CardTitle>Profile</CardTitle>
          </CardHeader>
          <CardContent>
            <DoctorForm
              key={d.id}
              initial={doctorToForm(d)}
              submitLabel="Save profile"
              onSubmit={async (v) => {
                await api(`/doctors/${id}`, { method: "PATCH", body: v });
                await qc.invalidateQueries({ queryKey: ["doctor", id] });
                await qc.invalidateQueries({ queryKey: ["doctors"] });
                toast.success("Profile saved");
              }}
            />
          </CardContent>
        </Card>
      ) : null}
      <Availability doctor={d} canEdit={canEdit} />
      <TimeOff doctor={d} />
      {tenant?.role !== "DOCTOR" ? <Unavailable doctor={d} /> : null}
    </div>
  );
}
