"use client";

import Link from "next/link";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { emailOnlySchema } from "@clinic/shared";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { FieldGroup } from "@/components/ui/field";
import { FormField } from "@/components/form-field";
import { api } from "@/lib/api";

export default function ForgotPasswordPage() {
  const [done, setDone] = useState(false);
  const form = useForm<z.infer<typeof emailOnlySchema>>({ resolver: zodResolver(emailOnlySchema) });

  const onSubmit = form.handleSubmit(async (values) => {
    await api("/auth/forgot-password", { method: "POST", body: values, tenant: false }).catch(() => undefined);
    setDone(true);
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-xl">Reset your password</CardTitle>
        <CardDescription>
          {done
            ? "If an account exists for that email, a reset link is on its way. The link is valid for 1 hour."
            : "Enter your email and we'll send you a link to choose a new password."}
        </CardDescription>
      </CardHeader>
      <CardContent>
        {done ? (
          <Button variant="outline" className="w-full" nativeButton={false} render={<Link href="/login" />}>
            Back to log in
          </Button>
        ) : (
          <form onSubmit={onSubmit} noValidate>
            <FieldGroup>
              <FormField label="Email" type="email" autoComplete="email" registration={form.register("email")} error={form.formState.errors.email} />
              <Button type="submit" disabled={form.formState.isSubmitting} className="w-full">
                Send reset link
              </Button>
              <Link href="/login" className="text-center text-sm text-muted-foreground hover:text-foreground">
                Back to log in
              </Link>
            </FieldGroup>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
