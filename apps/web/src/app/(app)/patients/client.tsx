"use client";

import { useDeferredValue, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { Plus, Search, Users } from "lucide-react";
import { patientCreateSchema } from "@clinic/shared";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { EmptyState, ErrorState, LoadingRows, PageHeader } from "@/components/page";
import { FormField } from "@/components/form-field";
import { api, ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatDateTime, formatPhone } from "@/lib/format";
import type { Patient, PatientList } from "@/lib/types";

const PAGE_SIZE = 25;

export default function PatientsPage() {
  const { tenant } = useAuth();
  const tz = tenant?.timezone ?? "Asia/Kolkata";
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [adding, setAdding] = useState(false);
  const term = useDeferredValue(search.trim());
  const q = useQuery({
    queryKey: ["patients", tenant?.id, term, page],
    queryFn: () => api<PatientList>(`/patients?page=${page}&pageSize=${PAGE_SIZE}${term ? `&search=${encodeURIComponent(term)}` : ""}`),
    placeholderData: keepPreviousData,
  });
  const pages = q.data ? Math.max(1, Math.ceil(q.data.total / PAGE_SIZE)) : 1;

  return (
    <>
      <PageHeader
        title="Patients"
        description="Everyone who has booked or messaged the clinic. Patients who book on WhatsApp are added automatically."
        actions={
          <Button onClick={() => setAdding(true)}>
            <Plus /> Add patient
          </Button>
        }
      />
      <div className="relative mb-4 max-w-sm">
        <Search className="absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          aria-label="Search patients"
          className="pl-8"
          placeholder="Search name or phone"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
        />
      </div>
      {q.isError ? <ErrorState error={q.error} /> : null}
      {q.isPending ? <LoadingRows /> : null}
      {q.data && q.data.total === 0 ? (
        <EmptyState
          icon={Users}
          title={term ? "No patients match" : "No patients yet"}
          description={term ? "Try a different name or part of the phone number." : "Patients appear here when they book on WhatsApp or when you add them."}
        />
      ) : null}
      {q.data && q.data.total > 0 ? (
        <>
          <Card className="py-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Name</TableHead>
                  <TableHead>Phone</TableHead>
                  <TableHead>Next appointment</TableHead>
                  <TableHead className="text-right">Appointments</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {q.data.items.map((p) => (
                  <TableRow key={p.id}>
                    <TableCell className="font-medium">
                      <Link href={`/patients/${p.id}`} className="hover:underline">
                        {p.name ?? "Unnamed"}
                      </Link>
                      {p.optedOutAt ? <span className="ml-2 text-xs text-muted-foreground">(opted out of messages)</span> : null}
                    </TableCell>
                    <TableCell className="tabular-nums">{formatPhone(p.phone)}</TableCell>
                    <TableCell className="text-muted-foreground">{p.nextAppointmentAt ? formatDateTime(p.nextAppointmentAt, tz) : "—"}</TableCell>
                    <TableCell className="text-right tabular-nums">{p.appointmentCount}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>
          {pages > 1 ? (
            <div className="mt-4 flex items-center justify-end gap-2 text-sm">
              <span className="text-muted-foreground">
                Page {page} of {pages} · {q.data.total} patients
              </span>
              <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                Previous
              </Button>
              <Button size="sm" variant="outline" disabled={page >= pages} onClick={() => setPage(page + 1)}>
                Next
              </Button>
            </div>
          ) : null}
        </>
      ) : null}
      <AddPatientDialog open={adding} onClose={() => setAdding(false)} />
    </>
  );
}

type FormIn = z.input<typeof patientCreateSchema>;
type FormOut = z.output<typeof patientCreateSchema>;

function AddPatientDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const router = useRouter();
  const form = useForm<FormIn, unknown, FormOut>({ resolver: zodResolver(patientCreateSchema), defaultValues: { name: "", phone: "", email: "", dateOfBirth: "", notes: "" } });
  const e = form.formState.errors;
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) {
          form.reset();
          onClose();
        }
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Add patient</DialogTitle>
          <DialogDescription>Use the number the patient uses on WhatsApp.</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-3"
          onSubmit={form.handleSubmit(async (v) => {
            try {
              const p = await api<Patient>("/patients", { method: "POST", body: v });
              toast.success("Patient added");
              onClose();
              router.push(`/patients/${p.id}`);
            } catch (err) {
              if (err instanceof ApiError && err.code === "PATIENT_EXISTS") form.setError("phone", { message: "A patient with this number already exists" });
              else form.setError("root", { message: err instanceof Error ? err.message : "Could not save" });
            }
          })}
        >
          <FormField label="Name" registration={form.register("name")} error={e.name} autoComplete="off" />
          <FormField label="Mobile (WhatsApp)" registration={form.register("phone")} error={e.phone} inputMode="tel" placeholder="+91 98765 43210" autoComplete="off" />
          <FormField label="Email (optional)" type="email" registration={form.register("email")} error={e.email} autoComplete="off" />
          <FormField label="Date of birth (optional)" type="date" registration={form.register("dateOfBirth")} error={e.dateOfBirth} />
          <FormField label="Notes (optional)" multiline registration={form.register("notes")} error={e.notes} description="Administrative notes only. Do not record diagnoses here." />
          {e.root ? <p className="text-sm text-destructive">{e.root.message}</p> : null}
          <DialogFooter>
            <Button type="submit" disabled={form.formState.isSubmitting}>
              Add patient
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
