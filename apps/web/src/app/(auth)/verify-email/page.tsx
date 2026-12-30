"use client";

import Link from "next/link";
import { Suspense, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { CheckCircle2, XCircle, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { api, ApiError } from "@/lib/api";

function Verify() {
  const token = useSearchParams().get("token");
  const [state, setState] = useState<{ kind: "loading" | "ok" | "error"; message?: string }>(() =>
    token ? { kind: "loading" } : { kind: "error", message: "This link is missing its code." },
  );
  const started = useRef(false);

  useEffect(() => {
    if (started.current || !token) return; // links work once, so never call twice
    started.current = true;
    api("/auth/verify-email", { method: "POST", body: { token }, tenant: false })
      .then(() => setState({ kind: "ok" }))
      .catch((e: ApiError) => setState({ kind: "error", message: e.message }));
  }, [token]);

  return (
    <Card>
      <CardHeader>
        {state.kind === "loading" ? <Loader2 className="mb-2 size-8 animate-spin text-muted-foreground" /> : null}
        {state.kind === "ok" ? <CheckCircle2 className="mb-2 size-8 text-emerald-600" /> : null}
        {state.kind === "error" ? <XCircle className="mb-2 size-8 text-destructive" /> : null}
        <CardTitle className="text-xl">
          {state.kind === "loading" ? "Verifying…" : state.kind === "ok" ? "Email verified" : "Verification failed"}
        </CardTitle>
        <CardDescription>
          {state.kind === "ok" ? "Your account is active. Log in to set up your clinic." : state.message}
        </CardDescription>
      </CardHeader>
      {state.kind !== "loading" ? (
        <CardContent>
          <Button className="w-full" nativeButton={false} render={<Link href="/login" />}>
            Go to log in
          </Button>
        </CardContent>
      ) : null}
    </Card>
  );
}

export default function VerifyEmailPage() {
  return (
    <Suspense>
      <Verify />
    </Suspense>
  );
}
