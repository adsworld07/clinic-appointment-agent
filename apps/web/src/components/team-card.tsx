"use client";

import { useId, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { MailPlus, X } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, FieldLabel } from "@/components/ui/field";
import { NativeSelect } from "@/components/native-select";
import { LoadingRows } from "@/components/page";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import type { Invitation, Member, TenantRole } from "@/lib/types";

const ROLE_HELP: Record<string, string> = {
  ADMIN: "Admin: everything except removing the owner",
  DOCTOR: "Doctor: appointments, patients and conversations",
  STAFF: "Staff (receptionist): appointments, patients and conversations",
};

/** Members of the clinic, invitations and role management. */
export function TeamCard() {
  const { tenant, user } = useAuth();
  const qc = useQueryClient();
  const isOwner = tenant?.role === "OWNER";
  const canManage = isOwner || tenant?.role === "ADMIN";
  const members = useQuery({ queryKey: ["members", tenant?.id], queryFn: () => api<Member[]>("/team/members") });
  const invites = useQuery({ queryKey: ["invitations", tenant?.id], queryFn: () => api<Invitation[]>("/team/invitations"), enabled: canManage });
  const ids = { email: useId(), role: useId() };
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<TenantRole>("STAFF");
  const [sending, setSending] = useState(false);
  const roles: TenantRole[] = isOwner ? ["ADMIN", "DOCTOR", "STAFF"] : ["DOCTOR", "STAFF"];
  const canTouch = (r: TenantRole) => r !== "OWNER" && (isOwner || r === "DOCTOR" || r === "STAFF");

  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: ["members", tenant?.id] }), qc.invalidateQueries({ queryKey: ["invitations", tenant?.id] })]);

  return (
    <Card id="team">
      <CardHeader>
        <CardTitle>Team</CardTitle>
        <CardDescription>People who can sign in to this clinic. Invitations are sent by email and expire after 7 days.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {canManage ? (
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={async (e) => {
              e.preventDefault();
              setSending(true);
              try {
                await api("/team/invitations", { method: "POST", body: { email, role } });
                toast.success(`Invitation sent to ${email}`);
                setEmail("");
                await refresh();
              } catch (err) {
                toast.error(err instanceof Error ? err.message : "Could not send the invitation");
              } finally {
                setSending(false);
              }
            }}
          >
            <Field className="min-w-56 flex-1">
              <FieldLabel htmlFor={ids.email}>Invite by email</FieldLabel>
              <Input id={ids.email} type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="receptionist@example.com" />
            </Field>
            <Field className="w-36">
              <FieldLabel htmlFor={ids.role}>Role</FieldLabel>
              <NativeSelect id={ids.role} value={role} onChange={(e) => setRole(e.target.value as TenantRole)} title={ROLE_HELP[role]}>
                {roles.map((r) => (
                  <option key={r} value={r}>
                    {r.charAt(0) + r.slice(1).toLowerCase()}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <Button type="submit" disabled={sending}>
              <MailPlus /> Send invite
            </Button>
            <p className="w-full text-xs text-muted-foreground">{ROLE_HELP[role]}</p>
          </form>
        ) : null}

        {members.isPending ? <LoadingRows rows={2} /> : null}
        <ul className="divide-y">
          {members.data?.map((m) => (
            <li key={m.membershipId} className="flex flex-wrap items-center gap-3 py-3 text-sm">
              <div className="min-w-0 flex-1">
                <p className="font-medium">
                  {m.name} {m.userId === user?.id ? <span className="font-normal text-muted-foreground">(you)</span> : null}
                </p>
                <p className="truncate text-muted-foreground">{m.email}</p>
              </div>
              {canManage && canTouch(m.role) && m.userId !== user?.id ? (
                <>
                  <NativeSelect
                    aria-label={`Role for ${m.name}`}
                    className="w-28"
                    value={m.role}
                    onChange={async (e) => {
                      try {
                        await api(`/team/members/${m.membershipId}`, { method: "PATCH", body: { role: e.target.value } });
                        toast.success("Role updated");
                      } catch (err) {
                        toast.error(err instanceof Error ? err.message : "Could not change role");
                      }
                      await refresh();
                    }}
                  >
                    {(roles.includes(m.role) ? roles : [m.role, ...roles]).map((r) => (
                      <option key={r} value={r}>
                        {r.charAt(0) + r.slice(1).toLowerCase()}
                      </option>
                    ))}
                  </NativeSelect>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={`Remove ${m.name}`}
                    onClick={async () => {
                      if (!window.confirm(`Remove ${m.name} from the clinic? They will lose access immediately.`)) return;
                      try {
                        await api(`/team/members/${m.membershipId}`, { method: "DELETE" });
                        toast.success(`${m.name} removed`);
                      } catch (err) {
                        toast.error(err instanceof Error ? err.message : "Could not remove");
                      }
                      await refresh();
                    }}
                  >
                    <X />
                  </Button>
                </>
              ) : (
                <Badge variant="outline" className="capitalize">
                  {m.role.toLowerCase()}
                </Badge>
              )}
            </li>
          ))}
        </ul>

        {invites.data?.length ? (
          <div>
            <h3 className="mb-1 text-sm font-medium">Pending invitations</h3>
            <ul className="divide-y text-sm">
              {invites.data.map((i) => (
                <li key={i.id} className="flex items-center gap-3 py-2">
                  <span className="min-w-0 flex-1 truncate">{i.email}</span>
                  <Badge variant="outline" className="capitalize">
                    {i.role.toLowerCase()}
                  </Badge>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={async () => {
                      await api(`/team/invitations/${i.id}`, { method: "DELETE" });
                      toast.success("Invitation withdrawn");
                      await refresh();
                    }}
                  >
                    Withdraw
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
