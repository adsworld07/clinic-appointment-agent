"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { CalendarDays, CheckCircle2, Circle, MessageSquare, Stethoscope, BellRing } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { PageHeader, ErrorState, LoadingRows } from "@/components/page";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import type { Overview } from "@/lib/types";
import { localDate } from "@clinic/shared";
import { AppointmentsChart } from "@/components/appointments-chart";

function Stat({ label, value, hint, icon: Icon }: { label: string; value: React.ReactNode; hint: string; icon: typeof CalendarDays }) {
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
        <CardDescription>{label}</CardDescription>
        <Icon className="size-4 text-muted-foreground" />
      </CardHeader>
      <CardContent>
        <div className="text-2xl font-semibold tabular-nums">{value}</div>
        <p className="mt-1 text-xs text-muted-foreground">{hint}</p>
      </CardContent>
    </Card>
  );
}


export default function OverviewPage() {
  const { tenant } = useAuth();
  const q = useQuery({ queryKey: ["overview", tenant?.id], queryFn: () => api<Overview>("/dashboard/overview") });

  if (q.isError) return <ErrorState error={q.error} />;
  if (!q.data) return <LoadingRows rows={5} />;
  const o = q.data;

  const checklist = [
    { done: true, label: "Clinic details", href: "/settings" },
    { done: o.doctors.total > 0, label: "Add at least one doctor", href: "/doctors/new" },
    { done: o.setup.hoursConfigured, label: "Set clinic operating hours", href: "/settings#hours" },
    { done: o.doctors.total > 0 && o.doctors.withSchedule === o.doctors.total, label: "Set every doctor's weekly availability", href: "/doctors" },
    { done: o.setup.whatsappConnected, label: "Connect WhatsApp", href: "/whatsapp" },
    { done: o.setup.knowledgeItems > 0, label: "Add answers to common questions", href: "/knowledge-base" },
    { done: o.setup.assistantEnabled, label: "Switch on the AI assistant", href: o.clinic.status === "ACTIVE" ? "/ai-assistant" : "/onboarding" },
  ];
  const remaining = checklist.filter((c) => !c.done).length;

  return (
    <>
      <PageHeader title={`Good to see you`} description={`${o.clinic.name} · times shown in ${o.clinic.timezone}`} />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Doctors" value={o.doctors.total} hint={`${o.doctors.bookable} accepting appointments`} icon={Stethoscope} />
        <Stat
          label="Today's appointments"
          value={o.appointments.today}
          hint={`${o.appointments.leftToday} still to come · ${o.appointments.next7Days} in the next 7 days${o.appointments.pendingApproval ? ` · ${o.appointments.pendingApproval} awaiting approval` : ""}`}
          icon={CalendarDays}
        />
        <Stat
          label="Open conversations"
          value={o.conversations.open}
          hint={`${o.conversations.inboundToday} patient messages today${o.conversations.attention ? ` · ${o.conversations.attention} need attention` : ""}`}
          icon={MessageSquare}
        />
        <Stat label="Reminders sent this month" value={o.usage.remindersSent} hint={`${o.usage.assistantMessages} assistant replies this month`} icon={BellRing} />
      </div>

      {o.conversations.attention > 0 ? (
        <Card className="mt-6 border-amber-300 bg-amber-50/60">
          <CardContent className="flex flex-wrap items-center gap-3">
            <span className="text-sm">
              <strong>{o.conversations.attention}</strong> {o.conversations.attention === 1 ? "chat needs" : "chats need"} a person. The assistant handed {o.conversations.attention === 1 ? "it" : "them"} to your team.
            </span>
            <Button size="sm" className="ml-auto" nativeButton={false} render={<Link href="/conversations?filter=attention" />}>
              Answer now
            </Button>
          </CardContent>
        </Card>
      ) : null}

      {o.appointments.pendingApproval > 0 ? (
        <Card className="mt-6 border-amber-300 bg-amber-50/60">
          <CardContent className="flex flex-wrap items-center gap-3">
            <span className="text-sm">
              <strong>{o.appointments.pendingApproval}</strong> appointment request{o.appointments.pendingApproval === 1 ? " is" : "s are"} waiting for approval.
            </span>
            <Button size="sm" className="ml-auto" nativeButton={false} render={<Link href="/appointments?view=pending" />}>
              Review
            </Button>
          </CardContent>
        </Card>
      ) : null}

      <Card className="mt-6">
        <CardHeader>
          <CardTitle>Appointments per day</CardTitle>
          <CardDescription>
            Last 3 weeks and the coming week (lighter).{" "}
            {o.appointments.noShowRate !== null ? `No-show rate over this period: ${o.appointments.noShowRate}%.` : "No-show rate appears once visits are marked completed or no-show."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <AppointmentsChart series={o.appointments.series} today={localDate(new Date(), o.clinic.timezone)} />
        </CardContent>
      </Card>

      {remaining > 0 ? (
        <Card className="mt-6">
          <CardHeader>
            <CardTitle>Finish setting up</CardTitle>
            <CardDescription>
              {remaining} step{remaining === 1 ? "" : "s"} left before your assistant can take bookings.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="divide-y">
              {checklist.map((c) => (
                <li key={c.label} className="flex items-center gap-3 py-3">
                  {c.done ? <CheckCircle2 className="size-5 text-emerald-600" /> : <Circle className="size-5 text-muted-foreground" />}
                  <span className={c.done ? "text-muted-foreground line-through" : ""}>{c.label}</span>
                  {!c.done ? (
                    <Button variant="outline" size="sm" className="ml-auto" nativeButton={false} render={<Link href={c.href} />}>
                      Open
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ) : null}
    </>
  );
}
