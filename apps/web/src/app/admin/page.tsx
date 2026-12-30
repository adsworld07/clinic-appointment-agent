"use client";

import Link from "next/link";
import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Shield, Building2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { EmptyState, ErrorState, LoadingRows, PageHeader } from "@/components/page";
import { FullPageSpinner } from "@/components/full-page-spinner";
import { AdminCosts, AdminPlans, AdminQueues } from "@/components/admin-operations";
import { api, ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import type { AdminTenant, Plan } from "@/lib/types";
import { NativeSelect } from "@/components/native-select";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

interface Stats {
  tenants: number;
  active: number;
  suspended: number;
  onboarding: number;
  users: number;
}

const statusBadge = (s: AdminTenant["status"]) =>
  s === "ACTIVE" ? <Badge variant="secondary">Active</Badge> : s === "SUSPENDED" ? <Badge variant="destructive">Suspended</Badge> : <Badge variant="outline">Onboarding</Badge>;

export default function AdminPage() {
  const { status, user } = useAuth();
  const router = useRouter();
  const qc = useQueryClient();
  const isAdmin = user?.platformRole === "SUPER_ADMIN";

  useEffect(() => {
    if (status === "anonymous") router.replace("/login");
  }, [status, router]);

  const stats = useQuery({ queryKey: ["admin-stats"], queryFn: () => api<Stats>("/admin/stats", { tenant: false }), enabled: isAdmin });
  const tenants = useQuery({ queryKey: ["admin-tenants"], queryFn: () => api<AdminTenant[]>("/admin/tenants", { tenant: false }), enabled: isAdmin });
  const plans = useQuery({ queryKey: ["admin-plans"], queryFn: () => api<Plan[]>("/admin/plans", { tenant: false }), enabled: isAdmin });
  const setStatus = useMutation({
    mutationFn: ({ id, status }: { id: string; status: "ACTIVE" | "SUSPENDED" }) =>
      api(`/admin/tenants/${id}/status`, { method: "PATCH", body: { status }, tenant: false }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["admin-tenants"] });
      qc.invalidateQueries({ queryKey: ["admin-stats"] });
      toast.success("Clinic status updated");
    },
    onError: (e: ApiError) => toast.error(e.message),
  });

  if (status !== "authenticated") return <FullPageSpinner />;
  if (!isAdmin) {
    return (
      <div className="p-8">
        <ErrorState error={new Error("This area is only for the platform administrator.")} />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl p-4 md:p-8">
      <div className="mb-2 flex items-center gap-2 text-sm text-muted-foreground">
        <Shield className="size-4" /> Platform administration
        <Link href="/account" className={user.twoFactor?.enabled ? "hover:text-foreground" : "font-medium text-amber-700 hover:underline dark:text-amber-400"}>
          {user.twoFactor?.enabled ? "Account security" : "Turn on two-step login (recommended)"}
        </Link>
        {user.memberships.length ? (
          <Link href="/overview" className="ml-auto hover:text-foreground">
            Back to clinic →
          </Link>
        ) : null}
      </div>
      <PageHeader title="All clinics" description="Every clinic on the platform. Suspending a clinic blocks its staff immediately." />
      {(() => {
        const broken = (tenants.data ?? []).filter((t) => t.whatsapp?.status === "NEEDS_RECONNECT");
        return broken.length ? (
          <Alert variant="destructive" className="mb-4">
            <AlertTitle>
              {broken.length === 1 ? "1 clinic needs" : `${broken.length} clinics need`} to reconnect WhatsApp
            </AlertTitle>
            <AlertDescription>
              {broken.map((t) => t.name).join(", ")}: Meta no longer accepts our access, so no replies or reminders are being sent. The clinic owner sees a reconnect banner.
            </AlertDescription>
          </Alert>
        ) : null;
      })()}

      <div className="mb-6 grid gap-4 sm:grid-cols-4">
        {(
          [
            ["Clinics", stats.data?.tenants],
            ["Active", stats.data?.active],
            ["Onboarding", stats.data?.onboarding],
            ["Suspended", stats.data?.suspended],
          ] as const
        ).map(([label, v]) => (
          <Card key={label}>
            <CardHeader className="pb-1">
              <CardDescription>{label}</CardDescription>
            </CardHeader>
            <CardContent className="text-2xl font-semibold tabular-nums">{v ?? "–"}</CardContent>
          </Card>
        ))}
      </div>

      {tenants.isError ? <ErrorState error={tenants.error} /> : null}
      {tenants.isPending ? <LoadingRows /> : null}
      {tenants.data?.length === 0 ? <EmptyState icon={Building2} title="No clinics yet" description="Clinics appear here as soon as they register." /> : null}
      {tenants.data?.length ? (
        <Card className="py-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Clinic</TableHead>
                <TableHead>Owner</TableHead>
                <TableHead>City</TableHead>
                <TableHead className="text-right">Doctors</TableHead>
                <TableHead>Plan</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>WhatsApp</TableHead>
                <TableHead>Joined</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {tenants.data.map((t) => (
                <TableRow key={t.id}>
                  <TableCell className="font-medium">{t.name}</TableCell>
                  <TableCell>
                    <div>{t.owner?.name}</div>
                    <div className="text-xs text-muted-foreground">{t.owner?.email}</div>
                  </TableCell>
                  <TableCell>{t.city ?? "–"}</TableCell>
                  <TableCell className="text-right tabular-nums">{t.doctorCount}</TableCell>
                  <TableCell>
                    <NativeSelect
                      aria-label={`Plan for ${t.name}`}
                      value={t.plan?.id ?? ""}
                      onChange={async (e) => {
                        try {
                          await api(`/admin/tenants/${t.id}/plan`, { method: "PATCH", body: { planId: e.target.value || null }, tenant: false });
                          await qc.invalidateQueries({ queryKey: ["admin-tenants"] });
                          await qc.invalidateQueries({ queryKey: ["admin-plans"] });
                          toast.success("Plan updated");
                        } catch (err) {
                          toast.error(err instanceof Error ? err.message : "Could not change the plan");
                        }
                      }}
                    >
                      <option value="">No plan (no limits)</option>
                      {plans.data?.map((p) => (
                        <option key={p.id} value={p.id} disabled={!p.isActive && p.id !== t.plan?.id}>
                          {p.name}
                        </option>
                      ))}
                    </NativeSelect>
                  </TableCell>
                  <TableCell>{statusBadge(t.status)}</TableCell>
                  <TableCell>{whatsappBadge(t.whatsapp)}</TableCell>
                  <TableCell className="tabular-nums">{new Date(t.createdAt).toLocaleDateString("en-IN")}</TableCell>
                  <TableCell className="text-right">
                    {t.status === "SUSPENDED" ? (
                      <Button size="sm" variant="outline" onClick={() => setStatus.mutate({ id: t.id, status: "ACTIVE" })}>
                        Reactivate
                      </Button>
                    ) : (
                      <Button size="sm" variant="ghost" onClick={() => setStatus.mutate({ id: t.id, status: "SUSPENDED" })}>
                        Suspend
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      ) : null}
      <div className="mt-10 space-y-6">
        <AdminPlans />
        <AdminCosts />
        <AdminQueues />
      </div>
    </div>
  );
}

function whatsappBadge(w: AdminTenant["whatsapp"]) {
  if (!w || w.status === "DISCONNECTED") return <span className="text-muted-foreground">Not connected</span>;
  if (w.status === "NEEDS_RECONNECT") return <Badge variant="destructive">Needs reconnecting</Badge>;
  if (w.status === "ERROR") return <Badge variant="outline">Connection failed</Badge>;
  return <Badge variant="secondary">{w.provider === "MOCK" ? "Test number" : "Connected"}</Badge>;
}
