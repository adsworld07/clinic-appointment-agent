"use client";

import { useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { CheckCircle2, FlaskConical, Loader2, MessageCircle, TerminalSquare, Unplug } from "lucide-react";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { LoadingRows } from "@/components/page";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatDateTime } from "@/lib/format";
import type { WhatsAppAccount, WhatsAppInfo } from "@/lib/types";
import { loadFacebookSdk, runEmbeddedSignup } from "@/lib/embedded-signup";

export function WhatsAppConnectCard({ onConnected }: { onConnected?: () => void }) {
  const { tenant } = useAuth();
  const qc = useQueryClient();
  const canManage = tenant?.role === "OWNER" || tenant?.role === "ADMIN";
  const key = ["whatsapp", tenant?.id];
  const q = useQuery({ queryKey: key, queryFn: () => api<WhatsAppInfo>("/whatsapp/account") });
  const [busy, setBusy] = useState<"meta" | "test" | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!q.data) return <LoadingRows rows={3} />;
  const { account, embeddedSignup, testNumberAllowed, developerConnect } = q.data;
  const connected = account?.status === "CONNECTED";

  const done = async (a: WhatsAppAccount) => {
    qc.setQueryData(key, { ...q.data, account: a });
    await qc.invalidateQueries({ queryKey: ["overview"] });
    toast.success(`WhatsApp connected: ${a.displayPhoneNumber}`);
    onConnected?.();
  };

  async function connectMeta() {
    if (!embeddedSignup) return;
    setBusy("meta");
    setError(null);
    try {
      await loadFacebookSdk(embeddedSignup);
      const result = await runEmbeddedSignup(embeddedSignup);
      await done(await api<WhatsAppAccount>("/whatsapp/connect/embedded-signup", { method: "POST", body: result }));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not connect WhatsApp");
      await qc.invalidateQueries({ queryKey: key });
    } finally {
      setBusy(null);
    }
  }

  async function connectTest() {
    setBusy("test");
    setError(null);
    try {
      await done(await api<WhatsAppAccount>("/whatsapp/connect/test-number", { method: "POST" }));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not create a test number");
    } finally {
      setBusy(null);
    }
  }

  if (connected && account) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <CheckCircle2 className="size-5 text-emerald-600" /> WhatsApp connected
          </CardTitle>
          <CardDescription>
            {account.provider === "MOCK"
              ? "This is a test number. No real WhatsApp messages are sent. Use “Message as a patient” in Conversations to try the receptionist."
              : account.developerConnection
                ? "Developer test connection: real WhatsApp messages through Meta’s developer setup. Only the recipient numbers you added in Meta’s API Setup can receive messages. Not for real patients."
                : "Patients who message this number are answered by your receptionist."}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {account.lastError ? (
            <Alert>
              <AlertTitle>Message from Meta</AlertTitle>
              <AlertDescription>{account.lastError}</AlertDescription>
            </Alert>
          ) : null}
          <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[160px_1fr]">
            <dt className="text-muted-foreground">Number</dt>
            <dd className="font-medium">
              {account.displayPhoneNumber} {account.provider === "MOCK" ? <Badge variant="outline">Test number</Badge> : null}
              {account.developerConnection ? <Badge variant="outline">Developer test connection</Badge> : null}
            </dd>
            <dt className="text-muted-foreground">Business name</dt>
            <dd>{account.verifiedName ?? "—"}</dd>
            <dt className="text-muted-foreground">Quality rating</dt>
            <dd>{account.qualityRating ?? "—"}</dd>
            <dt className="text-muted-foreground">Connected</dt>
            <dd>{account.connectedAt ? formatDateTime(account.connectedAt, tenant?.timezone ?? "Asia/Kolkata") : "—"}</dd>
          </dl>
        </CardContent>
        <CardFooter className="gap-2">
          <Button nativeButton={false} render={<Link href="/conversations" />}>
            <MessageCircle /> Open conversations
          </Button>
          {canManage ? (
            <AlertDialog>
              <AlertDialogTrigger render={<Button variant="outline" />}>
                <Unplug /> Disconnect
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Disconnect WhatsApp?</AlertDialogTitle>
                  <AlertDialogDescription>
                    Messages to {account.displayPhoneNumber} will no longer reach this dashboard and the assistant stops replying. Conversation history is kept.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Cancel</AlertDialogCancel>
                  <AlertDialogAction
                    variant="destructive"
                    onClick={async () => {
                      await api("/whatsapp/account", { method: "DELETE" });
                      await qc.invalidateQueries({ queryKey: key });
                      toast.success("WhatsApp disconnected");
                    }}
                  >
                    Disconnect
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          ) : null}
        </CardFooter>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{account?.status === "NEEDS_RECONNECT" ? "Reconnect your WhatsApp number" : "Connect your WhatsApp Business number"}</CardTitle>
        <CardDescription>
          You sign in with Facebook, choose (or create) your clinic’s WhatsApp Business account and number, and approve access. The number shows as connected only after Meta
          confirms it.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {account?.status === "NEEDS_RECONNECT" ? (
          <Alert variant="destructive">
            <AlertTitle>WhatsApp needs reconnecting ({account.displayPhoneNumber})</AlertTitle>
            <AlertDescription>
              {account.lastError ?? "Meta no longer accepts ClinicDesk's access to this number."} Patients’ messages still appear in Conversations, but no replies or reminders
              can be sent until you reconnect below with the same number.
              {canManage ? (
                <button
                  type="button"
                  className="mt-2 block underline underline-offset-4"
                  onClick={async () => {
                    try {
                      await api("/whatsapp/account", { method: "DELETE" });
                      await qc.invalidateQueries({ queryKey: key });
                      toast.success("WhatsApp disconnected");
                    } catch (e) {
                      toast.error(e instanceof Error ? e.message : "Could not disconnect");
                    }
                  }}
                >
                  Stop using this number instead
                </button>
              ) : null}
            </AlertDescription>
          </Alert>
        ) : null}
        {account?.status === "ERROR" && account.lastError ? (
          <Alert variant="destructive">
            <AlertTitle>The last connection attempt failed</AlertTitle>
            <AlertDescription>{account.lastError}</AlertDescription>
          </Alert>
        ) : null}
        {error ? (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}
        {!embeddedSignup ? (
          <Alert>
            <AlertTitle>Real WhatsApp connection is not set up on this server yet</AlertTitle>
            <AlertDescription>
              {developerConnect
                ? "Connect with Facebook needs Meta’s approval and an Embedded Signup configuration. For development, connect Meta’s developer test number below."
                : "The platform needs its Meta app credentials (App ID, App secret and Embedded Signup configuration) before clinics can connect real numbers. Until then you can use a test number."}
            </AlertDescription>
          </Alert>
        ) : null}
        <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
          <li>Use a number that is not already active on the WhatsApp or WhatsApp Business app, or one you are ready to move.</li>
          <li>Keep the number’s phone nearby: Meta sends a verification code by SMS or call.</li>
          <li>WhatsApp message charges are included in your plan.</li>
        </ul>
        {developerConnect && canManage ? <DeveloperConnectForm disabled={!!busy} onConnected={done} /> : null}
      </CardContent>
      {canManage ? (
        <CardFooter className="flex flex-wrap gap-2">
          {embeddedSignup ? (
            <Button onClick={connectMeta} disabled={!!busy}>
              {busy === "meta" ? <Loader2 className="animate-spin" /> : <MessageCircle />} Connect with Facebook
            </Button>
          ) : null}
          {testNumberAllowed ? (
            <Button variant="outline" onClick={connectTest} disabled={!!busy}>
              {busy === "test" ? <Loader2 className="animate-spin" /> : <FlaskConical />} Use a test number
            </Button>
          ) : null}
        </CardFooter>
      ) : (
        <CardFooter>
          <p className="text-sm text-muted-foreground">Ask the clinic owner or an admin to connect WhatsApp.</p>
        </CardFooter>
      )}
    </Card>
  );
}

/**
 * Development servers only (WHATSAPP_DEV_CONNECT): connect Meta's developer test number with the IDs and a token
 * from the App Dashboard (WhatsApp → API Setup). The token goes to our server once, is stored encrypted for this
 * clinic and is never shown again.
 */
function DeveloperConnectForm({ disabled, onConnected }: { disabled: boolean; onConnected: (a: WhatsAppAccount) => Promise<void> }) {
  const [wabaId, setWabaId] = useState("");
  const [phoneNumberId, setPhoneNumberId] = useState("");
  const [accessToken, setAccessToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const a = await api<WhatsAppAccount>("/whatsapp/connect/developer", { method: "POST", body: { wabaId, phoneNumberId, accessToken } });
      setAccessToken("");
      await onConnected(a);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not connect");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-3 rounded-lg border border-dashed p-4" aria-label="Developer test connection">
      <div>
        <p className="flex items-center gap-2 text-sm font-medium">
          <TerminalSquare className="size-4" /> Developer test connection
        </p>
        <p className="text-sm text-muted-foreground">
          For development only. Copy these from your Meta app: WhatsApp → API Setup. Use a system user token for longer testing; the temporary token expires within hours.
        </p>
      </div>
      {error ? (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="dev-waba">WhatsApp Business Account ID</Label>
          <Input id="dev-waba" inputMode="numeric" autoComplete="off" value={wabaId} onChange={(e) => setWabaId(e.target.value)} required />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="dev-phone">Phone number ID</Label>
          <Input id="dev-phone" inputMode="numeric" autoComplete="off" value={phoneNumberId} onChange={(e) => setPhoneNumberId(e.target.value)} required />
        </div>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="dev-token">Access token</Label>
        <Input id="dev-token" type="password" autoComplete="off" spellCheck={false} value={accessToken} onChange={(e) => setAccessToken(e.target.value)} required />
      </div>
      <Button type="submit" variant="outline" disabled={disabled || busy}>
        {busy ? <Loader2 className="animate-spin" /> : <TerminalSquare />} Connect test number
      </Button>
    </form>
  );
}
