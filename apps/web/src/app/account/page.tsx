"use client";

import Link from "next/link";
import { useEffect, useId, useState } from "react";
import { useRouter } from "next/navigation";
import QRCode from "qrcode";
import { toast } from "sonner";
import { KeyRound, Loader2, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { PageHeader } from "@/components/page";
import { FullPageSpinner } from "@/components/full-page-spinner";
import { api, ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";

/** The signed-in person's own account settings (works with or without a clinic). */
export default function AccountPage() {
  const { status, user } = useAuth();
  const router = useRouter();
  useEffect(() => {
    if (status === "anonymous") router.replace("/login");
  }, [status, router]);
  if (status !== "authenticated" || !user) return <FullPageSpinner />;

  return (
    <div className="mx-auto max-w-2xl p-4 md:p-8">
      <div className="mb-2 flex gap-4 text-sm text-muted-foreground">
        {user.memberships.length ? <Link href="/overview" className="hover:text-foreground">← Back to clinic</Link> : null}
        {user.platformRole === "SUPER_ADMIN" ? <Link href="/admin" className="hover:text-foreground">Platform admin</Link> : null}
      </div>
      <PageHeader title="Account security" description={`Signed in as ${user.name} (${user.email}).`} />
      <TwoFactorCard />
    </div>
  );
}

function TwoFactorCard() {
  const { user, reloadUser } = useAuth();
  const [setup, setSetup] = useState<{ secret: string; qr: string } | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [disabling, setDisabling] = useState(false);
  const enabled = !!user?.twoFactor?.enabled;

  const start = async () => {
    try {
      const r = await api<{ secret: string; otpauthUrl: string }>("/auth/2fa/setup", { method: "POST", tenant: false });
      setSetup({ secret: r.secret, qr: await QRCode.toDataURL(r.otpauthUrl, { margin: 1, width: 200 }) });
    } catch (e) {
      toast.error((e as ApiError).message);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          Two-step login {enabled ? <Badge variant="secondary">On</Badge> : <Badge variant="outline">Off</Badge>}
        </CardTitle>
        <CardDescription>
          After your password, you also enter a code from an authenticator app on your phone (such as Google Authenticator, Microsoft Authenticator or Authy). Someone who
          learns your password still cannot get in. Strongly recommended for clinic owners and the platform administrator.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        {codes ? (
          <RecoveryCodes codes={codes} onDone={() => setCodes(null)} />
        ) : enabled ? (
          disabling ? (
            <DisableForm onDone={() => setDisabling(false)} />
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="flex items-center gap-2 text-sm">
                <ShieldCheck className="size-4 text-primary" aria-hidden /> On. Recovery codes left: {user?.twoFactor.recoveryCodesLeft ?? 0}
              </p>
              <Button variant="outline" onClick={() => setDisabling(true)}>
                Turn off
              </Button>
            </div>
          )
        ) : setup ? (
          <EnableForm
            setup={setup}
            onEnabled={async (c) => {
              setSetup(null);
              setCodes(c);
              await reloadUser();
            }}
          />
        ) : (
          <div>
            <Button onClick={start}>
              <KeyRound /> Set up two-step login
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function EnableForm({ setup, onEnabled }: { setup: { secret: string; qr: string }; onEnabled: (codes: string[]) => void }) {
  const id = useId();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="grid gap-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          const r = await api<{ recoveryCodes: string[] }>("/auth/2fa/enable", { method: "POST", body: { code }, tenant: false });
          onEnabled(r.recoveryCodes);
        } catch (err) {
          setError((err as ApiError).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <ol className="ml-5 list-decimal space-y-1 text-sm">
        <li>Open your authenticator app and add an account by scanning this code.</li>
        <li>Enter the 6-digit code the app shows.</li>
      </ol>
      <div className="flex flex-wrap items-center gap-6">
        {/* eslint-disable-next-line @next/next/no-img-element -- a generated data: URL, not a remote image */}
        <img src={setup.qr} alt="QR code to add ClinicDesk to your authenticator app" width={200} height={200} className="rounded-md border bg-white p-1" />
        <div className="grid gap-1 text-sm">
          <span className="text-muted-foreground">Can’t scan? Enter this key in the app:</span>
          <code className="break-all rounded bg-muted px-2 py-1 font-mono text-xs" aria-label="Set-up key">
            {setup.secret.match(/.{1,4}/g)?.join(" ")}
          </code>
        </div>
      </div>
      {error ? (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      <Field>
        <FieldLabel htmlFor={id}>6-digit code</FieldLabel>
        <Input id={id} value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" autoComplete="one-time-code" maxLength={7} className="max-w-40" />
      </Field>
      <div>
        <Button type="submit" disabled={busy || code.replace(/\s/g, "").length !== 6}>
          {busy ? <Loader2 className="animate-spin" /> : null} Turn on
        </Button>
      </div>
    </form>
  );
}

function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  return (
    <div className="grid gap-3">
      <Alert>
        <AlertDescription>
          Two-step login is on. Save these recovery codes somewhere safe (a password manager, or printed and locked away). Each one works once if you lose your phone.
          <strong> They will not be shown again.</strong>
        </AlertDescription>
      </Alert>
      <ul aria-label="Recovery codes" className="grid grid-cols-2 gap-2 rounded-md border bg-muted p-3 font-mono text-sm">
        {codes.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ul>
      <div className="flex gap-2">
        <Button
          variant="outline"
          onClick={async () => {
            await navigator.clipboard.writeText(codes.join("\n"));
            toast.success("Copied");
          }}
        >
          Copy codes
        </Button>
        <Button onClick={onDone}>I’ve saved them</Button>
      </div>
    </div>
  );
}

function DisableForm({ onDone }: { onDone: () => void }) {
  const { reloadUser } = useAuth();
  const ids = { pw: useId(), code: useId() };
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="grid gap-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          await api("/auth/2fa/disable", { method: "POST", body: { password, code }, tenant: false });
          await reloadUser();
          toast.success("Two-step login is off");
          onDone();
        } catch (err) {
          setError((err as ApiError).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      {error ? (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      <Field>
        <FieldLabel htmlFor={ids.pw}>Your password</FieldLabel>
        <Input id={ids.pw} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
      </Field>
      <Field>
        <FieldLabel htmlFor={ids.code}>Code from your app, or a recovery code</FieldLabel>
        <Input id={ids.code} autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} className="max-w-48" />
        <FieldDescription>Turning this off makes your account easier to break into.</FieldDescription>
      </Field>
      <div className="flex gap-2">
        <Button type="submit" variant="destructive" disabled={busy || !password || code.trim().length < 6}>
          {busy ? <Loader2 className="animate-spin" /> : null} Turn off two-step login
        </Button>
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
