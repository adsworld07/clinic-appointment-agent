"use client";

import { useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { CalendarPlus, Trash2, UserPlus, Users } from "lucide-react";
import { z } from "zod";
import { patientUpdateSchema } from "@clinic/shared";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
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
import { FormField } from "@/components/form-field";
import { AppointmentStatusBadge } from "@/components/appointment-status";
import { AppointmentActions } from "@/components/appointment-actions";
import { BookAppointmentDialog } from "@/components/book-appointment-dialog";
import { PatientPrivacyCard } from "@/components/patient-privacy-card";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatDateTime, formatPhone } from "@/lib/format";
import type { PatientDetail } from "@/lib/types";

type FormIn = z.input<typeof patientUpdateSchema>;
type FormOut = z.output<typeof patientUpdateSchema>;
type DialogMode = Parameters<typeof BookAppointmentDialog>[0]["mode"];

export default function PatientPage() {
  const { id } = useParams<{ id: string }>();
  const { tenant } = useAuth();
  const tz = tenant?.timezone ?? "Asia/Kolkata";
  const canDelete = tenant?.role === "OWNER" || tenant?.role === "ADMIN";
  const router = useRouter();
  const qc = useQueryClient();
  const [dialog, setDialog] = useState<DialogMode>(null);
  const q = useQuery({ queryKey: ["patient", id], queryFn: () => api<PatientDetail>(`/patients/${id}`) });

  if (q.isError) return <ErrorState error={q.error} />;
  if (!q.data) return <LoadingRows />;
  const p = q.data;
  const now = new Date();
  const upcoming = p.appointments.filter((a) => new Date(a.startsAt) >= now && (a.status === "PENDING" || a.status === "CONFIRMED")).reverse();
  const past = p.appointments.filter((a) => !upcoming.includes(a));

  return (
    <div className="max-w-4xl space-y-6">
      <PageHeader
        title={p.name ?? "Unnamed patient"}
        description={
          p.contact ? (
            <>
              {p.relation ? `${p.relation[0].toUpperCase()}${p.relation.slice(1)} of ` : "Family of "}
              <Link className="underline underline-offset-2" href={`/patients/${p.contact.id}`}>
                {p.contact.name ?? formatPhone(p.phone)}
              </Link>{" "}
              · reached on {formatPhone(p.phone)}
            </>
          ) : (
            `${formatPhone(p.phone)}${p.optedOutAt ? " · opted out of WhatsApp messages" : ""}`
          )
        }
        actions={
          <>
            <Button onClick={() => setDialog({ kind: "book", patient: p })}>
              <CalendarPlus /> Book appointment
            </Button>
            {canDelete ? (
              <AlertDialog>
                <AlertDialogTrigger render={<Button variant="outline" aria-label="Remove patient" />}>
                  <Trash2 />
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Remove this patient?</AlertDialogTitle>
                    <AlertDialogDescription>They will be hidden from lists. Past appointment history is kept for the clinic’s records.</AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Cancel</AlertDialogCancel>
                    <AlertDialogAction
                      variant="destructive"
                      onClick={async () => {
                        try {
                          await api(`/patients/${id}`, { method: "DELETE" });
                          toast.success("Patient removed");
                          await qc.invalidateQueries({ queryKey: ["patients"] });
                          router.replace("/patients");
                        } catch (e) {
                          toast.error(e instanceof Error ? e.message : "Could not remove");
                        }
                      }}
                    >
                      Remove
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            ) : null}
          </>
        }
      />

      <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
        <div className="space-y-6">
          <AppointmentList title="Upcoming" empty="No upcoming appointments." items={upcoming} tz={tz} onReschedule={(a) => setDialog({ kind: "reschedule", appointment: a })} />
          <AppointmentList title="History" empty="No past appointments." items={past} tz={tz} onReschedule={(a) => setDialog({ kind: "reschedule", appointment: a })} />
        </div>
        <Card>
          <CardHeader>
            <CardTitle>Details</CardTitle>
          </CardHeader>
          <CardContent>
            <PatientForm key={p.updatedAt} patient={p} />
          </CardContent>
        </Card>
      </div>
      {!p.contact ? (
        <div className="lg:ml-auto lg:w-[320px]">
          <FamilyCard patient={p} />
        </div>
      ) : null}
      {canDelete ? (
        <div className="lg:ml-auto lg:w-[320px]">
          <PatientPrivacyCard patientId={id} />
        </div>
      ) : null}
      <BookAppointmentDialog mode={dialog} onClose={() => setDialog(null)} />
    </div>
  );
}

function AppointmentList({ title, empty, items, tz, onReschedule }: { title: string; empty: string; items: PatientDetail["appointments"]; tz: string; onReschedule: (a: PatientDetail["appointments"][number]) => void }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      <CardContent>
        {items.length === 0 ? <p className="text-sm text-muted-foreground">{empty}</p> : null}
        <ul className="divide-y">
          {items.map((a) => (
            <li key={a.id} className="flex items-center gap-3 py-2.5 text-sm">
              <div className="min-w-0 flex-1">
                <p className="font-medium">{formatDateTime(a.startsAt, tz)}</p>
                <p className="truncate text-muted-foreground">
                  {a.doctor.name}
                  {a.reason ? ` · ${a.reason}` : ""}
                </p>
              </div>
              <AppointmentStatusBadge status={a.status} />
              <AppointmentActions appt={a} onReschedule={onReschedule} />
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

function PatientForm({ patient }: { patient: PatientDetail }) {
  const qc = useQueryClient();
  const form = useForm<FormIn, unknown, FormOut>({
    resolver: zodResolver(patientUpdateSchema),
    defaultValues: {
      name: patient.name ?? "",
      phone: `+${patient.phone}`,
      email: patient.email ?? "",
      dateOfBirth: patient.dateOfBirth ? patient.dateOfBirth.slice(0, 10) : "",
      notes: patient.notes ?? "",
    },
  });
  const e = form.formState.errors;
  return (
    <form
      className="grid gap-3"
      onSubmit={form.handleSubmit(async (v) => {
        try {
          const updated = await api<PatientDetail>(`/patients/${patient.id}`, { method: "PATCH", body: v });
          qc.setQueryData(["patient", patient.id], (old: PatientDetail | undefined) => (old ? { ...old, ...updated } : old));
          await qc.invalidateQueries({ queryKey: ["patients"] });
          toast.success("Saved");
        } catch (err) {
          form.setError("root", { message: err instanceof Error ? err.message : "Could not save" });
        }
      })}
    >
      <FormField label="Name" registration={form.register("name")} error={e.name} />
      <FormField label="Mobile (WhatsApp)" registration={form.register("phone")} error={e.phone} inputMode="tel" />
      <FormField label="Email" type="email" registration={form.register("email")} error={e.email} />
      <FormField label="Date of birth" type="date" registration={form.register("dateOfBirth")} error={e.dateOfBirth} />
      <FormField label="Notes" multiline registration={form.register("notes")} error={e.notes} description="Administrative notes only." />
      {e.root ? <p className="text-sm text-destructive">{e.root.message}</p> : null}
      <Button type="submit" disabled={form.formState.isSubmitting || !form.formState.isDirty}>
        Save changes
      </Button>
    </form>
  );
}

/** People booked through this patient's WhatsApp number (children, parents, spouse). */
function FamilyCard({ patient }: { patient: PatientDetail }) {
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const [relation, setRelation] = useState("");
  const [busy, setBusy] = useState(false);
  async function add() {
    setBusy(true);
    try {
      await api(`/patients/${patient.id}/family`, { method: "POST", body: { name: name.trim(), relation: relation.trim() || undefined } });
      toast.success(`${name.trim()} added`);
      setName("");
      setRelation("");
      await qc.invalidateQueries({ queryKey: ["patient", patient.id] });
      await qc.invalidateQueries({ queryKey: ["patients"] });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not add");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Users className="size-4" /> Family
        </CardTitle>
        <CardDescription>Booked through this WhatsApp number. Messages and reminders go to this number.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {patient.family.length ? (
          <ul className="divide-y rounded-lg border text-sm">
            {patient.family.map((f) => (
              <li key={f.id}>
                <Link href={`/patients/${f.id}`} className="flex items-center gap-2 px-3 py-2 hover:bg-muted/50">
                  <span className="font-medium">{f.name ?? "Unnamed"}</span>
                  {f.relation ? <span className="text-muted-foreground">{f.relation}</span> : null}
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">No family members yet. The assistant adds them when a patient books for someone else.</p>
        )}
        <form
          className="grid gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) void add();
          }}
        >
          <Input aria-label="Family member name" placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} maxLength={150} />
          <Input aria-label="Relation" placeholder="Relation, e.g. son, mother" value={relation} onChange={(e) => setRelation(e.target.value)} maxLength={40} />
          <Button type="submit" variant="outline" disabled={busy || !name.trim()}>
            <UserPlus /> Add family member
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
