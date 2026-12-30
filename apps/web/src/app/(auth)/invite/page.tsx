"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { FullPageSpinner } from "@/components/full-page-spinner";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { pendingInvite } from "@/lib/routes";

interface Preview {
  clinicName: string;
  email: string;
  role: string;
  expiresAt: string;
}

function Invite() {
  const token = useSearchParams().get("token") ?? "";
  const { status, user, reloadUser, selectTenant, logout } = useAuth();
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const q = useQuery({
    queryKey: ["invite", token],
    queryFn: () =>
      api<Preview>(`/invitations/preview?token=${encodeURIComponent(token)}`, { tenant: false }).catch((e: unknown) => {
        // Forget a remembered invite only when the server says it is no longer valid.
        if (pendingInvite.get() === token) pendingInvite.clear();
        throw e;
      }),
    enabled: token.length >= 20,
    retry: false,
  });

  if (!token || q.isError) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="text-xl">Invitation not valid</CardTitle>
          <CardDescription>{q.error instanceof Error ? q.error.message : "This link is incomplete. Open the link from the email again."}</CardDescription>
        </CardHeader>
        <CardFooter>
          <Button variant="outline" nativeButton={false} render={<Link href="/login" />}>
            Go to log in
          </Button>
        </CardFooter>
      </Card>
    );
  }
  if (!q.data || status === "loading") return <FullPageSpinner />;
  const inv = q.data;
  const role = inv.role.toLowerCase();

  async function accept() {
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ tenantId: string }>("/invitations/accept", { method: "POST", body: { token }, tenant: false });
      pendingInvite.clear();
      await reloadUser();
      selectTenant(res.tenantId);
      router.replace("/overview");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not accept the invitation");
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-xl">Join {inv.clinicName}</CardTitle>
        <CardDescription>
          You have been invited as <strong className="text-foreground">{role}</strong>. This invitation is for <strong className="text-foreground">{inv.email}</strong>.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {error ? (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}
        {status === "authenticated" && user && user.email.toLowerCase() !== inv.email.toLowerCase() ? (
          <Alert>
            <AlertDescription>
              You are signed in as {user.email}. Log out and sign in as {inv.email} to accept.
            </AlertDescription>
          </Alert>
        ) : null}
        {status !== "authenticated" ? (
          <p className="text-sm text-muted-foreground">
            Log in with {inv.email}, or create an account with that email address. You will come back here to finish joining.
          </p>
        ) : null}
      </CardContent>
      <CardFooter className="flex flex-wrap gap-2">
        {status === "authenticated" && user ? (
          user.email.toLowerCase() === inv.email.toLowerCase() ? (
            <Button onClick={accept} disabled={busy} className="w-full">
              {busy ? <Loader2 className="animate-spin" /> : null} Accept and join
            </Button>
          ) : (
            <Button
              variant="outline"
              onClick={async () => {
                pendingInvite.set(token);
                await logout();
                router.replace("/login");
              }}
            >
              Log out and switch account
            </Button>
          )
        ) : (
          <>
            <Button
              className="flex-1"
              onClick={() => {
                pendingInvite.set(token);
                router.push("/login");
              }}
            >
              Log in
            </Button>
            <Button
              className="flex-1"
              variant="outline"
              onClick={() => {
                pendingInvite.set(token);
                router.push("/register");
              }}
            >
              Create account
            </Button>
          </>
        )}
      </CardFooter>
    </Card>
  );
}

export default function InvitePage() {
  return (
    <Suspense fallback={<FullPageSpinner />}>
      <Invite />
    </Suspense>
  );
}
