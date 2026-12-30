"use client";

import { useState } from "react";
import { useForm, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { doctorCreateSchema } from "@clinic/shared";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { FormField } from "@/components/form-field";
import type { Doctor } from "@/lib/types";

type FormIn = z.input<typeof doctorCreateSchema>;
type FormOut = z.output<typeof doctorCreateSchema>;

export function doctorToForm(d: Doctor): FormIn {
  return {
    name: d.name,
    specialisations: d.specialisations,
    qualifications: d.qualifications ?? "",
    bio: d.bio ?? "",
    consultationFee: d.consultationFeeMinor / 100,
    slotDurationMin: d.slotDurationMin,
    bufferMin: d.bufferMin,
    isBookable: d.isBookable,
  };
}

/** Add or edit a doctor's profile. Fees are typed in rupees and stored in paise by the server. */
export function DoctorForm({ initial, submitLabel, onSubmit }: { initial?: FormIn; submitLabel: string; onSubmit: (v: FormOut) => Promise<void> }) {
  const [error, setError] = useState<string | null>(null);
  const form = useForm<FormIn, unknown, FormOut>({
    resolver: zodResolver(doctorCreateSchema),
    defaultValues: initial ?? { name: "", specialisations: [], consultationFee: 0, slotDurationMin: 15, bufferMin: 0, isBookable: true },
  });
  const errs = form.formState.errors;

  const submit = form.handleSubmit(async (v) => {
    setError(null);
    try {
      await onSubmit(v);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save");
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
        <FormField label="Full name" placeholder="Dr. Priya Sharma" registration={form.register("name")} error={errs.name} />
        <Controller
          control={form.control}
          name="specialisations"
          render={({ field, fieldState }) => (
            <Field data-invalid={!!fieldState.error}>
              <FieldLabel htmlFor="specialisations">Specialisations</FieldLabel>
              <Input
                id="specialisations"
                placeholder="General Physician, Diabetology"
                defaultValue={(field.value ?? []).join(", ")}
                onBlur={(e) => {
                  field.onChange(
                    e.target.value
                      .split(",")
                      .map((s) => s.trim())
                      .filter(Boolean),
                  );
                  field.onBlur();
                }}
                aria-invalid={!!fieldState.error}
              />
              <FieldDescription>Separate with commas. Patients can ask for a doctor by speciality.</FieldDescription>
              <FieldError errors={[fieldState.error]} />
            </Field>
          )}
        />
        <FormField label="Qualifications (optional)" placeholder="MBBS, MD" registration={form.register("qualifications")} error={errs.qualifications} />
        <div className="grid gap-4 sm:grid-cols-3">
          <FormField
            label="Consultation fee (₹)"
            type="number"
            inputMode="decimal"
            step="1"
            registration={form.register("consultationFee", { valueAsNumber: true })}
            error={errs.consultationFee}
          />
          <FormField
            label="Slot length (min)"
            type="number"
            inputMode="numeric"
            registration={form.register("slotDurationMin", { valueAsNumber: true })}
            error={errs.slotDurationMin}
          />
          <FormField
            label="Gap between slots (min)"
            type="number"
            inputMode="numeric"
            registration={form.register("bufferMin", { valueAsNumber: true })}
            error={errs.bufferMin}
          />
        </div>
        <FormField label="Short bio (optional)" multiline registration={form.register("bio")} error={errs.bio} />
        <Controller
          control={form.control}
          name="isBookable"
          render={({ field }) => (
            <Field orientation="horizontal">
              <Switch id="isBookable" checked={!!field.value} onCheckedChange={field.onChange} />
              <FieldLabel htmlFor="isBookable" className="font-normal">
                Accepting appointments
              </FieldLabel>
            </Field>
          )}
        />
        <Button type="submit" disabled={form.formState.isSubmitting} className="w-fit">
          {form.formState.isSubmitting ? "Saving…" : submitLabel}
        </Button>
      </FieldGroup>
    </form>
  );
}
