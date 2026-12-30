"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { BarChart } from "@/components/bar-chart";
import { ErrorState, LoadingRows, PageHeader } from "@/components/page";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatLongDate } from "@/lib/format";
import type { Analytics, Usage } from "@/lib/types";

const RANGES = [7, 30, 90] as const;
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "—");

function Tile({ label, value, hint }: { label: string; value: React.ReactNode; hint?: string }) {
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardDescription>{label}</CardDescription>
      </CardHeader>
      <CardContent>
        <div className="text-2xl font-semibold tabular-nums">{value}</div>
        {hint ? <p className="mt-1 text-xs text-muted-foreground">{hint}</p> : null}
      </CardContent>
    </Card>
  );
}

const shortDay = (iso: string) => new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));
const hourLabel = (h: number) => `${h % 12 || 12} ${h < 12 ? "am" : "pm"}`;

export default function AnalyticsPage() {
  const { tenant } = useAuth();
  const [days, setDays] = useState<(typeof RANGES)[number]>(30);
  const canSeeUsage = tenant?.role === "OWNER" || tenant?.role === "ADMIN";
  const q = useQuery({ queryKey: ["analytics", tenant?.id, days], queryFn: () => api<Analytics>(`/analytics?days=${days}`), placeholderData: (prev) => prev });
  const usage = useQuery({ queryKey: ["usage", tenant?.id], queryFn: () => api<Usage>("/usage"), enabled: canSeeUsage });

  const filters = (
    <div className="flex gap-1 rounded-lg border p-1" role="group" aria-label="Time range">
      {RANGES.map((r) => (
        <Button key={r} size="sm" variant={r === days ? "secondary" : "ghost"} aria-pressed={r === days} onClick={() => setDays(r)}>
          {r} days
        </Button>
      ))}
    </div>
  );

  if (q.isError) return <ErrorState error={q.error} />;
  const a = q.data;
  const every = days === 7 ? 1 : days === 30 ? 7 : 14;

  return (
    <>
      <PageHeader title="Analytics" description={a ? `How the clinic and the assistant are doing · times in ${a.timezone}` : undefined} actions={filters} />
      {!a ? (
        <LoadingRows rows={6} />
      ) : (
        <div className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Tile label="Appointments booked" value={a.totals.booked} hint={`${a.totals.bookedByAssistant} by the assistant (${pct(a.totals.bookedByAssistant, a.totals.booked)})`} />
            <Tile label="Patient conversations" value={a.totals.conversations} hint={`${pct(a.totals.handledByAssistant, a.totals.conversations)} handled by the assistant alone${a.totals.unanswered ? ` · ${a.totals.unanswered} without a reply` : ""}`} />
            <Tile
              label="No-show rate"
              value={pct(a.visits.noShow, a.visits.completed + a.visits.noShow)}
              hint={`${a.visits.completed} completed · ${a.visits.noShow} no-show${a.visits.confirmedNotRecorded ? ` · ${a.visits.confirmedNotRecorded} not recorded yet` : ""}`}
            />
            <Tile label="Reminders and notices sent" value={a.notifications.sent} hint={a.notifications.skipped || a.notifications.failed ? `${a.notifications.skipped} skipped · ${a.notifications.failed} failed` : "None skipped"} />
          </div>

          <Card>
            <CardHeader>
              <CardTitle>Appointments booked per day</CardTitle>
              <CardDescription>By the day the booking was made.</CardDescription>
            </CardHeader>
            <CardContent>
              <BarChart
                ariaLabel={`Appointments booked per day over the last ${days} days, by the assistant and by staff`}
                caption="Bookings per day, by the assistant and by staff"
                series={[{ name: "By the assistant" }, { name: "By staff" }]}
                data={a.series.map((s, i) => ({
                  key: s.date,
                  label: formatLongDate(s.date),
                  tick: (i % every === 0 && a.series.length - 1 - i >= every / 2) || i === a.series.length - 1 ? shortDay(s.date) : "",
                  values: [s.byAssistant, s.byStaff],
                }))}
              />
            </CardContent>
          </Card>

          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>When patients message</CardTitle>
                <CardDescription>Patient messages by hour of day. Useful for planning reception cover.</CardDescription>
              </CardHeader>
              <CardContent>
                <BarChart
                  ariaLabel="Patient messages by hour of day"
                  caption="Patient messages by hour"
                  height={120}
                  series={[{ name: "Messages", className: "bg-primary" }]}
                  data={a.busiestHours.map((h) => ({ key: String(h.hour), label: `${hourLabel(h.hour)}–${hourLabel((h.hour + 1) % 24)}`, tick: h.hour % 6 === 0 ? hourLabel(h.hour) : "", values: [h.messages] }))}
                />
              </CardContent>
            </Card>
            {canSeeUsage ? (
              <Card>
                <CardHeader>
                  <CardTitle>WhatsApp usage this month</CardTitle>
                  <CardDescription>Messages in and out of this clinic’s number since the 1st.</CardDescription>
                </CardHeader>
                <CardContent>
                  {usage.data ? (
                    <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm">
                      {[
                        ["Conversations", usage.data.conversations],
                        ["Messages from patients", usage.data.messages.inbound],
                        ["Replies by the assistant", usage.data.messages.byAssistant],
                        ["Replies by staff", usage.data.messages.byStaff],
                        ["Reminders and notices", usage.data.messages.automated],
                        ["Template messages", usage.data.messages.templates],
                      ].map(([k, v]) => (
                        <div key={k as string} className="flex justify-between border-b pb-2">
                          <dt className="text-muted-foreground">{k}</dt>
                          <dd className="font-medium tabular-nums">{v}</dd>
                        </div>
                      ))}
                    </dl>
                  ) : (
                    <LoadingRows rows={3} />
                  )}
                </CardContent>
              </Card>
            ) : null}
          </div>
        </div>
      )}
    </>
  );
}
