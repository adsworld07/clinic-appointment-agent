"use client";

import { useId } from "react";
import type { FieldError as RHFFieldError, UseFormRegisterReturn } from "react-hook-form";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

interface Props {
  label: string;
  registration: UseFormRegisterReturn;
  error?: RHFFieldError;
  description?: string;
  type?: string;
  placeholder?: string;
  autoComplete?: string;
  multiline?: boolean;
  inputMode?: React.HTMLAttributes<HTMLInputElement>["inputMode"];
  step?: string;
  autoFocus?: boolean;
}

/** Labelled input wired to react-hook-form, with accessible error text. */
export function FormField({ label, registration, error, description, multiline, ...rest }: Props) {
  const id = useId();
  return (
    <Field data-invalid={!!error}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      {multiline ? (
        <Textarea id={id} aria-invalid={!!error} rows={3} placeholder={rest.placeholder} {...registration} />
      ) : (
        <Input id={id} aria-invalid={!!error} {...rest} {...registration} />
      )}
      {description && !error ? <FieldDescription>{description}</FieldDescription> : null}
      <FieldError errors={[error]} />
    </Field>
  );
}
