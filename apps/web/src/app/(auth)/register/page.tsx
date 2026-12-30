"use client";

import Link from "next/link";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { MailCheck } from "lucide-react";
import { registerSchema, type RegisterInput } from "@clinic/shared";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { FieldGroup } from "@/components/ui/field";
import { FormField } from "@/components/form-field";
import { api, ApiError } from "@/lib/api";

export default function RegisterPage() {
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const form = useForm<RegisterInput>({ resolver: zodResolver(registerSchema) });

  const onSubmit = form.handleSubmit(async (values) => {
    setError(null);
    try {
      await api("/auth/register", { method: "POST", body: values, tenant: false });
      setSentTo(values.email);
    } catch (e) {
      setError((e as ApiError).message);
    }
  });

  if (sentTo) {
    return (
      <Card>
        <CardHeader>
          <MailCheck className="mb-2 size-8 text-muted-foreground" />
          <CardTitle className="text-xl">Check your email</CardTitle>
          <CardDescription>
            We sent a verification link to <span className="font-medium text-foreground">{sentTo}</span>. Open it to activate your account, then log
            in.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button variant="outline" className="w-full" nativeButton={false} render={<Link href="/login" />}>
            Go to log in
          </Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-xl">Create your account</CardTitle>
        <CardDescription>Step 1 of setting up your clinic. It takes about 10 minutes in total.</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={onSubmit} noValidate>
          <FieldGroup>
            {error ? (
              <Alert variant="destructive">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            ) : null}
            <FormField label="Your name" autoComplete="name" registration={form.register("name")} error={form.formState.errors.name} />
            <FormField label="Work email" type="email" autoComplete="email" registration={form.register("email")} error={form.formState.errors.email} />
            <FormField
              label="Password"
              type="password"
              autoComplete="new-password"
              description="At least 10 characters."
              registration={form.register("password")}
              error={form.formState.errors.password}
            />
            <Button type="submit" disabled={form.formState.isSubmitting} className="w-full">
              {form.formState.isSubmitting ? "Creating account…" : "Create account"}
            </Button>
            <p className="text-center text-sm text-muted-foreground">
              Already have an account?{" "}
              <Link href="/login" className="font-medium text-foreground hover:underline">
                Log in
              </Link>
            </p>
          </FieldGroup>
        </form>
      </CardContent>
    </Card>
  );
}
