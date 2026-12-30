"use client";

import Link from "next/link";
import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { passwordSchema } from "@clinic/shared";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { FieldGroup } from "@/components/ui/field";
import { FormField } from "@/components/form-field";
import { api, ApiError } from "@/lib/api";

const schema = z
  .object({ password: passwordSchema, confirm: z.string() })
  .refine((v) => v.password === v.confirm, { message: "Passwords do not match", path: ["confirm"] });

function ResetForm() {
  const token = useSearchParams().get("token") ?? "";
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const form = useForm<z.infer<typeof schema>>({ resolver: zodResolver(schema) });

  const onSubmit = form.handleSubmit(async (values) => {
    setError(null);
    try {
      await api("/auth/reset-password", { method: "POST", body: { token, password: values.password }, tenant: false });
      setDone(true);
    } catch (e) {
      setError((e as ApiError).message);
    }
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-xl">{done ? "Password updated" : "Choose a new password"}</CardTitle>
        <CardDescription>
          {done ? "You've been logged out of all devices. Log in with your new password." : "At least 10 characters."}
        </CardDescription>
      </CardHeader>
      <CardContent>
        {done ? (
          <Button className="w-full" nativeButton={false} render={<Link href="/login" />}>
            Go to log in
          </Button>
        ) : (
          <form onSubmit={onSubmit} noValidate>
            <FieldGroup>
              {error ? (
                <Alert variant="destructive">
                  <AlertDescription>
                    {error}{" "}
                    <Link href="/forgot-password" className="underline">
                      Request a new link
                    </Link>
                  </AlertDescription>
                </Alert>
              ) : null}
              <FormField label="New password" type="password" autoComplete="new-password" registration={form.register("password")} error={form.formState.errors.password} />
              <FormField label="Confirm password" type="password" autoComplete="new-password" registration={form.register("confirm")} error={form.formState.errors.confirm} />
              <Button type="submit" disabled={form.formState.isSubmitting || !token} className="w-full">
                Update password
              </Button>
            </FieldGroup>
          </form>
        )}
      </CardContent>
    </Card>
  );
}

export default function ResetPasswordPage() {
  return (
    <Suspense>
      <ResetForm />
    </Suspense>
  );
}
