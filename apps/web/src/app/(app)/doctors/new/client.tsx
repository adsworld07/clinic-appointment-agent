"use client";

import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Card, CardContent } from "@/components/ui/card";
import { PageHeader } from "@/components/page";
import { DoctorForm } from "@/components/doctor-form";
import { api } from "@/lib/api";
import type { Doctor } from "@/lib/types";

export default function NewDoctorPage() {
  const router = useRouter();
  const qc = useQueryClient();
  return (
    <div className="max-w-2xl">
      <PageHeader title="Add doctor" description="Next you'll set their weekly working hours." />
      <Card>
        <CardContent>
          <DoctorForm
            submitLabel="Save and set hours"
            onSubmit={async (v) => {
              const d = await api<Doctor>("/doctors", { method: "POST", body: v });
              await qc.invalidateQueries({ queryKey: ["doctors"] });
              toast.success(`${d.name} added`);
              router.push(`/doctors/${d.id}#availability`);
            }}
          />
        </CardContent>
      </Card>
    </div>
  );
}
