"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Plus, Stethoscope } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { EmptyState, ErrorState, LoadingRows, PageHeader } from "@/components/page";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatINR, summariseSchedule } from "@/lib/format";
import type { Doctor } from "@/lib/types";

export default function DoctorsPage() {
  const { tenant } = useAuth();
  const canEdit = tenant?.role === "OWNER" || tenant?.role === "ADMIN";
  const q = useQuery({ queryKey: ["doctors", tenant?.id], queryFn: () => api<Doctor[]>("/doctors") });

  const addButton = canEdit ? (
    <Button nativeButton={false} render={<Link href="/doctors/new" />}>
      <Plus /> Add doctor
    </Button>
  ) : null;

  return (
    <>
      <PageHeader title="Doctors" description="Profiles, fees and weekly availability. The assistant books only from what's set here." actions={addButton} />
      {q.isError ? <ErrorState error={q.error} /> : null}
      {q.isPending ? <LoadingRows /> : null}
      {q.data && q.data.length === 0 ? (
        <EmptyState
          icon={Stethoscope}
          title="No doctors yet"
          description="Add your first doctor with their speciality, fee and working hours so patients can book."
          action={addButton}
        />
      ) : null}
      {q.data && q.data.length > 0 ? (
        <Card className="py-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Speciality</TableHead>
                <TableHead className="text-right">Fee</TableHead>
                <TableHead>Slot</TableHead>
                <TableHead>Working days</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {q.data.map((d) => (
                <TableRow key={d.id}>
                  <TableCell className="font-medium">
                    <Link href={`/doctors/${d.id}`} className="hover:underline">
                      {d.name}
                    </Link>
                  </TableCell>
                  <TableCell className="text-muted-foreground">{d.specialisations.join(", ")}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatINR(d.consultationFeeMinor)}</TableCell>
                  <TableCell className="tabular-nums">{d.slotDurationMin} min</TableCell>
                  <TableCell className={d.availability.length ? "" : "text-amber-700"}>{summariseSchedule(d.availability)}</TableCell>
                  <TableCell>
                    {d.isBookable ? <Badge variant="secondary">Accepting</Badge> : <Badge variant="outline">Paused</Badge>}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      ) : null}
    </>
  );
}
