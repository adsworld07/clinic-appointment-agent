"use client";

import { useQuery } from "@tanstack/react-query";
import { AlertTriangle } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ErrorState, LoadingRows, PageHeader } from "@/components/page";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/utils";
import type { Billing } from "@/lib/types";

function Meter({ label, used, max }: { label: string; used: number; max: number | null }) {
  const ratio = max ? Math.min(1, used / max) : 0;
  const near = max != null && used >= max * 0.8;
  return (
    <div>
      <div className="mb-1.5 flex items-baseline justify-between text-sm">
        <span>{label}</span>
        <span className="tabular-nums text-muted-foreground">
          <span className="font-medium text-foreground">{used}</span>
          {max != null ? ` of ${max}` : " · unlimited"}
        </span>
      </div>
      {max != null ? (
        <div className="h-2 overflow-hidden rounded-full bg-muted" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={used}>
          <div className={cn("h-full rounded-full", near ? "bg-amber-500" : "bg-primary")} style={{ width: `${Math.max(ratio * 100, used ? 2 : 0)}%` }} />
        </div>
      ) : null}
      {near ? (
        <p className="mt-1 flex items-center gap-1 text-xs text-amber-800">
          <AlertTriangle className="size-3.5" /> {used >= max! ? "Limit reached" : "Close to the limit"}
        </p>
      ) : null}
    </div>
  );
}

export default function BillingPage() {
  const { tenant } = useAuth();
  const canSee = tenant?.role === "OWNER" || tenant?.role === "ADMIN";
  const q = useQuery({ queryKey: ["billing", tenant?.id], queryFn: () => api<Billing>("/billing"), enabled: canSee });

  if (!canSee) return <ErrorState error={new Error("Only clinic owners and admins can see billing.")} />;
  if (q.isError) return <ErrorState error={q.error} />;
  if (!q.data) return <LoadingRows rows={3} />;
  const { plan, usage } = q.data;
  const price = plan ? new Intl.NumberFormat("en-IN", { style: "currency", currency: plan.currency, maximumFractionDigits: 0 }).format(plan.priceMonthly) : null;

  return (
    <div className="max-w-3xl space-y-6">
      <PageHeader title="Billing" description="Your plan’s limits and how much of them you are using." />
      <Card>
        <CardHeader>
          <CardTitle>{plan ? plan.name : "No plan assigned"}</CardTitle>
          <CardDescription>
            {plan ? `${price} per month` : "This clinic has no plan, so nothing is limited. A platform admin can create plans and assign one."}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <Meter label="Doctors" used={usage.doctors} max={plan?.maxDoctors ?? null} />
          <Meter label="Team members (including invitations)" used={usage.teamMembers} max={plan?.maxTeamMembers ?? null} />
          <Meter label="Patient conversations this month" used={usage.conversationsThisMonth} max={plan?.maxConversationsPerMonth ?? null} />
          {plan?.maxConversationsPerMonth ? (
            <p className="text-xs text-muted-foreground">
              When the monthly allowance is used up, conversations already under way continue; new ones go to your team in Conversations instead of the assistant.
            </p>
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}
