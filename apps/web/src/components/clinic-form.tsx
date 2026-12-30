"use client";

import { useId, useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { createTenantSchema } from "@clinic/shared";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { FormField } from "@/components/form-field";
import { timeZones } from "@/lib/format";
import type { Clinic } from "@/lib/types";

type In = z.input<typeof createTenantSchema>;
type Out = z.output<typeof createTenantSchema>;

export function clinicToForm(c: Clinic): In {
  return {
    name: c.name,
    timezone: c.timezone,
    phone: c.phone ?? undefined,
    email: c.email ?? undefined,
    addressLine: c.addressLine ?? "",
    city: c.city ?? "",
    state: c.state ?? "",
    postalCode: c.postalCode ?? "",
    description: c.description ?? "",
  };
}

/** Empty optional inputs are sent as "not provided" rather than as invalid empty strings. */
const blankToUndefined = (v: In): In =>
  Object.fromEntries(Object.entries(v).map(([k, val]) => [k, val === "" ? undefined : val])) as In;

export function ClinicForm({ initial, submitLabel, onSubmit }: { initial?: In; submitLabel: string; onSubmit: (v: Out) => Promise<void> }) {
  const [error, setError] = useState<string | null>(null);
  const tzId = useId();
  const zones = useMemo(() => timeZones(), []);
  const form = useForm<In, unknown, Out>({
    resolver: async (values, ctx, opts) => zodResolver(createTenantSchema)(blankToUndefined(values), ctx, opts),
    defaultValues: initial ?? { name: "", timezone: "Asia/Kolkata" },
  });
  const e = form.formState.errors;

  const submit = form.handleSubmit(async (v) => {
    setError(null);
    try {
      await onSubmit(v);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save");
    }
  });

  return (
    <form onSubmit={submit} noValidate>
      <FieldGroup>
        {error ? (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}
        <FormField label="Clinic name" placeholder="Sunrise Family Clinic" registration={form.register("name")} error={e.name} />
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField label="Clinic phone" type="tel" placeholder="+91 98765 43210" registration={form.register("phone")} error={e.phone} />
          <FormField label="Clinic email (optional)" type="email" registration={form.register("email")} error={e.email} />
        </div>
        <FormField label="Address" placeholder="12 MG Road, near City Mall" registration={form.register("addressLine")} error={e.addressLine} />
        <div className="grid gap-4 sm:grid-cols-3">
          <FormField label="City" registration={form.register("city")} error={e.city} />
          <FormField label="State" registration={form.register("state")} error={e.state} />
          <FormField label="PIN code" inputMode="numeric" registration={form.register("postalCode")} error={e.postalCode} />
        </div>
        <Field>
          <FieldLabel htmlFor={tzId}>Time zone</FieldLabel>
          <select
            id={tzId}
            {...form.register("timezone")}
            className="h-8 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            {zones.map((z) => (
              <option key={z} value={z}>
                {z === "Asia/Kolkata" ? "India (Asia/Kolkata)" : z}
              </option>
            ))}
          </select>
          <FieldDescription>Appointment times are shown and booked in this time zone.</FieldDescription>
        </Field>
        <FormField
          label="About the clinic (optional)"
          multiline
          description="A short description the assistant can share with patients."
          registration={form.register("description")}
          error={e.description}
        />
        <Button type="submit" disabled={form.formState.isSubmitting} className="w-fit">
          {form.formState.isSubmitting ? "Saving…" : submitLabel}
        </Button>
      </FieldGroup>
    </form>
  );
}
