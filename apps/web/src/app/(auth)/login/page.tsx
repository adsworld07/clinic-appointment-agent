"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { loginSchema, type LoginInput } from "@clinic/shared";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { FieldGroup } from "@/components/ui/field";
import { FormField } from "@/components/form-field";
import { useAuth } from "@/lib/auth";
import { api, ApiError } from "@/lib/api";
import { homeFor } from "@/lib/routes";
import { DEMO_LOGIN, DEMO_MODE } from "@/lib/config";

export default function LoginPage() {
  const { login } = useAuth();
  const router = useRouter();
  const [error, setError] = useState<{ message: string; unverified?: boolean } | null>(null);
  const [resent, setResent] = useState(false);
  const [needCode, setNeedCode] = useState(false);
  const form = useForm<LoginInput>({ resolver: zodResolver(loginSchema) });

  const onSubmit = form.handleSubmit(async (values) => {
    setError(null);
    try {
      const me = await login(values.email, values.password, needCode ? values.code : undefined);
      router.replace(homeFor(me));
    } catch (e) {
      const err = e as ApiError;
      if (err.code === "TWO_FACTOR_REQUIRED") {
        setNeedCode(true);
        return;
      }
      setError({ message: err.message, unverified: err.code === "EMAIL_NOT_VERIFIED" });
    }
  });

  const resend = async () => {
    await api("/auth/resend-verification", { method: "POST", body: { email: form.getValues("email") }, tenant: false });
    setResent(true);
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-xl">Log in</CardTitle>
        <CardDescription>Welcome back. Log in to manage your clinic.</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={onSubmit} noValidate>
          <FieldGroup>
            {DEMO_MODE ? (
              <div className="rounded-lg border bg-muted/40 p-3 text-sm">
                <p className="font-medium">Demo clinic</p>
                <p className="mt-0.5 text-muted-foreground">Every patient and message is made up. Look around and change anything.</p>
                <Button
                  type="button"
                  variant="outline"
                  className="mt-3 w-full"
                  disabled={form.formState.isSubmitting}
                  onClick={() => {
                    form.reset(DEMO_LOGIN);
                    void onSubmit();
                  }}
                >
                  Open the demo clinic
                </Button>
              </div>
            ) : null}
            {error ? (
              <Alert variant="destructive">
                <AlertDescription>
                  {error.message}
                  {error.unverified ? (
                    resent ? (
                      <span className="mt-1 block">A new verification link is on its way.</span>
                    ) : (
                      <button type="button" onClick={resend} className="mt-1 block underline underline-offset-4">
                        Resend verification email
                      </button>
                    )
                  ) : null}
                </AlertDescription>
              </Alert>
            ) : null}
            <FormField label="Email" type="email" autoComplete="email" registration={form.register("email")} error={form.formState.errors.email} />
            <FormField
              label="Password"
              type="password"
              autoComplete="current-password"
              registration={form.register("password")}
              error={form.formState.errors.password}
            />
            {needCode ? (
              <FormField
                label="Code from your authenticator app"
                description="Open your authenticator app and enter the 6-digit code for ClinicDesk. Lost your phone? Enter one of your recovery codes."
                autoComplete="one-time-code"
                inputMode="text"
                autoFocus
                registration={form.register("code")}
                error={form.formState.errors.code}
              />
            ) : null}
            <Button type="submit" disabled={form.formState.isSubmitting} className="w-full">
              {form.formState.isSubmitting ? "Logging in…" : "Log in"}
            </Button>
            <div className="flex justify-between text-sm">
              <Link href="/forgot-password" className="text-muted-foreground hover:text-foreground">
                Forgot password?
              </Link>
              <Link href="/register" className="font-medium hover:underline">
                Create an account
              </Link>
            </div>
          </FieldGroup>
        </form>
      </CardContent>
    </Card>
  );
}
