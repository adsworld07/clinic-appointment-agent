"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ErrorState, LoadingRows, PageHeader } from "@/components/page";
import { ClinicForm, clinicToForm } from "@/components/clinic-form";
import { ClinicHoursCard } from "@/components/clinic-hours-card";
import { AppointmentSettingsCard } from "@/components/appointment-settings-card";
import { HolidaysCard } from "@/components/holidays-card";
import { TeamCard } from "@/components/team-card";
import { MyAlertsCard } from "@/components/my-alerts-card";
import { DataPrivacyCard } from "@/components/data-privacy-card";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import type { Clinic } from "@/lib/types";

export default function SettingsPage() {
  const { tenant, reloadUser } = useAuth();
  const qc = useQueryClient();
  const canEdit = tenant?.role === "OWNER" || tenant?.role === "ADMIN";
  const q = useQuery({ queryKey: ["clinic", tenant?.id], queryFn: () => api<Clinic>("/tenants/current") });

  if (q.isError) return <ErrorState error={q.error} />;
  if (!q.data) return <LoadingRows />;

  if (!canEdit) {
    return (
      <>
        <PageHeader title="Settings" />
        <p className="mb-6 text-sm text-muted-foreground">Only clinic owners and admins can change clinic settings.</p>
        <div className="max-w-3xl space-y-6">
          <MyAlertsCard />
          <TeamCard />
        </div>
      </>
    );
  }

  return (
    <div className="max-w-3xl space-y-6">
      <PageHeader title="Settings" description="Clinic details, hours, appointment rules and team." />
      <Card>
        <CardHeader>
          <CardTitle>Clinic details</CardTitle>
        </CardHeader>
        <CardContent>
          <ClinicForm
            key={q.data.id}
            initial={clinicToForm(q.data)}
            submitLabel="Save details"
            onSubmit={async (v) => {
              const c = await api<Clinic>("/tenants/current", { method: "PATCH", body: v });
              qc.setQueryData(["clinic", tenant?.id], c);
              await reloadUser();
              toast.success("Clinic details saved");
            }}
          />
        </CardContent>
      </Card>
      <ClinicHoursCard />
      <AppointmentSettingsCard />
      <HolidaysCard />
      <MyAlertsCard />
      <TeamCard />
      <DataPrivacyCard clinic={q.data} />
    </div>
  );
}
