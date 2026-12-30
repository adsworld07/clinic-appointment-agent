"use client";

import { useId, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { AlertTriangle, Loader2, RotateCcw, Trash2 } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { LoadingRows } from "@/components/page";
import { api } from "@/lib/api";
import type { Plan } from "@/lib/types";

interface Rate {
  key: string;
  label: string;
  unitPrice: number;
  currency: string;
}
interface UsageRow {
  tenant: { id: string; name: string; status: string };
  conversations: number;
  messages: { inbound: number; outbound: number; byAssistant: number; templates: number };
  whatsapp: { category: string; messages: number; cost: number | null }[];
  ai: { model: string; inputTokens: number; outputTokens: number; cost: number | null }[];
  estimatedCost: { total: number; currency: string; complete: boolean; missingRates: string[] };
}
interface QueueHealth {
  stats: Record<string, Record<string, number>>;
  failed: { queue: string; id?: string; name: string; failedReason: string; attemptsMade: number; finishedOn?: number }[];
}

const money = (n: number, currency: string) => new Intl.NumberFormat("en-IN", { style: "currency", currency, maximumFractionDigits: 2 }).format(n);
const thisMonth = () => new Date().toISOString().slice(0, 7);

/** Platform costs: usage per clinic priced with the admin-maintained rate card. */
export function AdminCosts() {
  const [month, setMonth] = useState(thisMonth());
  const usage = useQuery({ queryKey: ["admin-usage", month], queryFn: () => api<{ month: string; rows: UsageRow[]; total: number; missingRates: string[] }>(`/admin/usage?month=${month}`, { tenant: false }) });
  const rates = useQuery({ queryKey: ["admin-rates"], queryFn: () => api<Rate[]>("/admin/rate-cards", { tenant: false }) });
  const currency = rates.data?.[0]?.currency ?? "INR";
  return (
    <div className="space-y-6">
      <Card>
        <CardHeader className="flex flex-row items-start justify-between gap-4 space-y-0">
          <div>
            <CardTitle>Messaging and AI cost by clinic</CardTitle>
            <CardDescription className="mt-1.5">Estimated from Meta’s pricing data on each delivered message and from AI token counts, using your price list below.</CardDescription>
          </div>
          <Input type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} className="w-40" aria-label="Month" />
        </CardHeader>
        <CardContent>
          {usage.data?.missingRates.length ? (
            <p className="mb-4 flex items-start gap-2 rounded-md bg-amber-50 p-3 text-sm text-amber-900">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" />
              <span>Some usage has no price yet, so totals are incomplete. Add prices for: {usage.data.missingRates.join(", ")}</span>
            </p>
          ) : null}
          {!usage.data ? (
            <LoadingRows rows={3} />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Clinic</TableHead>
                  <TableHead className="text-right">Conversations</TableHead>
                  <TableHead className="text-right">Messages in / out</TableHead>
                  <TableHead className="text-right">Paid WhatsApp messages</TableHead>
                  <TableHead className="text-right">AI tokens</TableHead>
                  <TableHead className="text-right">Estimated cost</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {usage.data.rows.map((r) => (
                  <TableRow key={r.tenant.id}>
                    <TableCell className="font-medium">{r.tenant.name}</TableCell>
                    <TableCell className="text-right tabular-nums">{r.conversations}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {r.messages.inbound} / {r.messages.outbound}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{r.whatsapp.reduce((a, w) => a + w.messages, 0)}</TableCell>
                    <TableCell className="text-right tabular-nums">{r.ai.reduce((a, x) => a + x.inputTokens + x.outputTokens, 0).toLocaleString("en-IN")}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {money(r.estimatedCost.total, r.estimatedCost.currency)}
                      {!r.estimatedCost.complete ? <span className="text-amber-700"> *</span> : null}
                    </TableCell>
                  </TableRow>
                ))}
                <TableRow>
                  <TableCell className="font-medium" colSpan={5}>
                    Total
                  </TableCell>
                  <TableCell className="text-right font-semibold tabular-nums">{money(usage.data.total, currency)}</TableCell>
                </TableRow>
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
      <RateCardEditor rates={rates.data} />
    </div>
  );
}

function RateCardEditor({ rates }: { rates?: Rate[] }) {
  const qc = useQueryClient();
  const ids = { key: useId(), label: useId(), price: useId(), cur: useId() };
  const [v, setV] = useState({ key: "whatsapp:utility:IN", label: "WhatsApp utility message (India)", unitPrice: "", currency: "INR" });
  const [busy, setBusy] = useState(false);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Price list</CardTitle>
        <CardDescription>
          Enter the prices you actually pay: copy them from Meta’s WhatsApp pricing page and your AI provider’s price page. WhatsApp prices are per delivered message;
          AI prices are per 1 million tokens.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {!rates ? (
          <LoadingRows rows={2} />
        ) : rates.length ? (
          <ul className="divide-y rounded-lg border">
            {rates.map((r) => (
              <li key={r.key} className="flex items-center gap-3 px-3 py-2 text-sm">
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{r.label}</p>
                  <p className="font-mono text-xs text-muted-foreground">{r.key}</p>
                </div>
                <span className="tabular-nums">
                  {r.unitPrice} {r.currency}
                </span>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={`Delete ${r.label}`}
                  onClick={async () => {
                    await api(`/admin/rate-cards/${encodeURIComponent(r.key)}`, { method: "DELETE", tenant: false });
                    await qc.invalidateQueries({ queryKey: ["admin-rates"] });
                    await qc.invalidateQueries({ queryKey: ["admin-usage"] });
                  }}
                >
                  <Trash2 />
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">No prices yet. Costs show as incomplete until you add them.</p>
        )}
        <form
          className="grid gap-3 sm:grid-cols-[1.3fr_1.5fr_0.7fr_0.5fr_auto] sm:items-end"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            try {
              await api("/admin/rate-cards", { method: "PUT", body: { ...v, unitPrice: Number(v.unitPrice) }, tenant: false });
              await qc.invalidateQueries({ queryKey: ["admin-rates"] });
              await qc.invalidateQueries({ queryKey: ["admin-usage"] });
              toast.success("Price saved");
            } catch (err) {
              toast.error(err instanceof Error ? err.message : "Could not save");
            } finally {
              setBusy(false);
            }
          }}
        >
          <Field>
            <FieldLabel htmlFor={ids.key}>Key</FieldLabel>
            <Input id={ids.key} value={v.key} onChange={(e) => setV({ ...v, key: e.target.value })} className="font-mono text-xs" />
          </Field>
          <Field>
            <FieldLabel htmlFor={ids.label}>Name</FieldLabel>
            <Input id={ids.label} value={v.label} onChange={(e) => setV({ ...v, label: e.target.value })} />
          </Field>
          <Field>
            <FieldLabel htmlFor={ids.price}>Price</FieldLabel>
            <Input id={ids.price} inputMode="decimal" value={v.unitPrice} onChange={(e) => setV({ ...v, unitPrice: e.target.value })} />
          </Field>
          <Field>
            <FieldLabel htmlFor={ids.cur}>Currency</FieldLabel>
            <Input id={ids.cur} value={v.currency} maxLength={3} onChange={(e) => setV({ ...v, currency: e.target.value.toUpperCase() })} />
          </Field>
          <Button type="submit" disabled={busy || v.unitPrice === "" || Number.isNaN(Number(v.unitPrice))}>
            {busy ? <Loader2 className="animate-spin" /> : null} Save price
          </Button>
          <FieldDescription className="sm:col-span-5">
            Keys: <code>whatsapp:utility:IN</code>, <code>whatsapp:marketing:IN</code>, <code>whatsapp:authentication:IN</code> (category and country), or <code>ai:&lt;model&gt;:input</code> /{" "}
            <code>ai:&lt;model&gt;:output</code>.
          </FieldDescription>
        </form>
      </CardContent>
    </Card>
  );
}

/** Background job health: counts per queue and the latest failures, with a retry button. */
export function AdminQueues() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["admin-queues"], queryFn: () => api<QueueHealth>("/admin/queues", { tenant: false }), refetchInterval: 15_000 });
  return (
    <Card>
      <CardHeader>
        <CardTitle>Background jobs</CardTitle>
        <CardDescription>Webhook processing, outgoing messages, assistant replies and reminders. Failed jobs were retried automatically first.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {!q.data ? (
          <LoadingRows rows={3} />
        ) : (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Queue</TableHead>
                  <TableHead className="text-right">Waiting</TableHead>
                  <TableHead className="text-right">Running</TableHead>
                  <TableHead className="text-right">Scheduled</TableHead>
                  <TableHead className="text-right">Failed</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {Object.entries(q.data.stats).map(([name, s]) => (
                  <TableRow key={name}>
                    <TableCell className="font-medium capitalize">{name}</TableCell>
                    <TableCell className="text-right tabular-nums">{s.waiting ?? 0}</TableCell>
                    <TableCell className="text-right tabular-nums">{s.active ?? 0}</TableCell>
                    <TableCell className="text-right tabular-nums">{s.delayed ?? 0}</TableCell>
                    <TableCell className="text-right tabular-nums">{s.failed ? <Badge variant="destructive">{s.failed}</Badge> : 0}</TableCell>
                    <TableCell className="text-right">
                      {s.failed ? (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={async () => {
                            const r = await api<{ retried: number }>(`/admin/queues/${name}/retry-failed`, { method: "POST", tenant: false });
                            toast.success(`Retrying ${r.retried} job${r.retried === 1 ? "" : "s"}`);
                            await qc.invalidateQueries({ queryKey: ["admin-queues"] });
                          }}
                        >
                          <RotateCcw /> Retry
                        </Button>
                      ) : null}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {q.data.failed.length ? (
              <div>
                <h3 className="mb-2 text-sm font-medium">Latest failures</h3>
                <ul className="space-y-2 text-sm">
                  {q.data.failed.map((f) => (
                    <li key={`${f.queue}-${f.id}`} className="rounded-md border p-2">
                      <p className="font-mono text-xs text-muted-foreground">
                        {f.queue} · {f.name} · {f.attemptsMade} attempts{f.finishedOn ? ` · ${new Date(f.finishedOn).toLocaleString("en-IN")}` : ""}
                      </p>
                      <p className="mt-1">{f.failedReason}</p>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </>
        )}
      </CardContent>
    </Card>
  );
}

const limitText = (n: number | null) => (n == null ? "Unlimited" : n.toLocaleString("en-IN"));
const EMPTY = { code: "", name: "", priceMonthly: "", currency: "INR", maxDoctors: "", maxTeamMembers: "", maxConversationsPerMonth: "", isActive: true };

/** Subscription plans: prices and limits are set by the platform admin; nothing is pre-filled. */
export function AdminPlans() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["admin-plans"], queryFn: () => api<Plan[]>("/admin/plans", { tenant: false }) });
  const [editing, setEditing] = useState<string | null>(null);
  const [v, setV] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const ids = { code: useId(), name: useId(), price: useId(), doc: useId(), team: useId(), conv: useId() };
  const num = (s: string) => (s.trim() === "" ? null : Number(s));
  const valid = v.code && v.name && v.priceMonthly !== "" && [v.priceMonthly, v.maxDoctors, v.maxTeamMembers, v.maxConversationsPerMonth].every((x) => x === "" || !Number.isNaN(Number(x)));

  return (
    <Card>
      <CardHeader>
        <CardTitle>Plans</CardTitle>
        <CardDescription>Assign a plan to a clinic in the table above. Clinics without a plan have no limits. Leave a limit empty for unlimited.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {!q.data ? (
          <LoadingRows rows={2} />
        ) : q.data.length ? (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Plan</TableHead>
                <TableHead className="text-right">Price / month</TableHead>
                <TableHead className="text-right">Doctors</TableHead>
                <TableHead className="text-right">Team</TableHead>
                <TableHead className="text-right">Conversations / month</TableHead>
                <TableHead className="text-right">Clinics</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {q.data.map((p) => (
                <TableRow key={p.id}>
                  <TableCell>
                    <span className="font-medium">{p.name}</span> <span className="font-mono text-xs text-muted-foreground">{p.code}</span>
                    {!p.isActive ? <Badge variant="outline" className="ml-2">Retired</Badge> : null}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{money(p.priceMonthly, p.currency)}</TableCell>
                  <TableCell className="text-right tabular-nums">{limitText(p.maxDoctors)}</TableCell>
                  <TableCell className="text-right tabular-nums">{limitText(p.maxTeamMembers)}</TableCell>
                  <TableCell className="text-right tabular-nums">{limitText(p.maxConversationsPerMonth)}</TableCell>
                  <TableCell className="text-right tabular-nums">{p.clinics ?? 0}</TableCell>
                  <TableCell className="text-right">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        setEditing(p.id);
                        setV({
                          code: p.code,
                          name: p.name,
                          priceMonthly: String(p.priceMonthly),
                          currency: p.currency,
                          maxDoctors: p.maxDoctors?.toString() ?? "",
                          maxTeamMembers: p.maxTeamMembers?.toString() ?? "",
                          maxConversationsPerMonth: p.maxConversationsPerMonth?.toString() ?? "",
                          isActive: p.isActive,
                        });
                      }}
                    >
                      Edit
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : (
          <p className="text-sm text-muted-foreground">No plans yet.</p>
        )}
        <form
          className="grid gap-3 rounded-lg border p-4 sm:grid-cols-3"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!valid) return;
            setBusy(true);
            try {
              const body = {
                code: v.code.trim(),
                name: v.name.trim(),
                priceMonthly: Number(v.priceMonthly),
                currency: v.currency,
                maxDoctors: num(v.maxDoctors),
                maxTeamMembers: num(v.maxTeamMembers),
                maxConversationsPerMonth: num(v.maxConversationsPerMonth),
                isActive: v.isActive,
              };
              await api(editing ? `/admin/plans/${editing}` : "/admin/plans", { method: editing ? "PUT" : "POST", body, tenant: false });
              await qc.invalidateQueries({ queryKey: ["admin-plans"] });
              toast.success(editing ? "Plan updated" : "Plan created");
              setEditing(null);
              setV(EMPTY);
            } catch (err) {
              toast.error(err instanceof Error ? err.message : "Could not save");
            } finally {
              setBusy(false);
            }
          }}
        >
          <p className="font-medium sm:col-span-3">{editing ? "Edit plan" : "New plan"}</p>
          <Field>
            <FieldLabel htmlFor={ids.name}>Name</FieldLabel>
            <Input id={ids.name} value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} />
          </Field>
          <Field>
            <FieldLabel htmlFor={ids.code}>Code</FieldLabel>
            <Input id={ids.code} value={v.code} onChange={(e) => setV({ ...v, code: e.target.value.toLowerCase() })} className="font-mono" placeholder="e.g. starter" />
          </Field>
          <Field>
            <FieldLabel htmlFor={ids.price}>Price per month ({v.currency})</FieldLabel>
            <Input id={ids.price} inputMode="decimal" value={v.priceMonthly} onChange={(e) => setV({ ...v, priceMonthly: e.target.value })} />
          </Field>
          <Field>
            <FieldLabel htmlFor={ids.doc}>Max doctors</FieldLabel>
            <Input id={ids.doc} inputMode="numeric" value={v.maxDoctors} onChange={(e) => setV({ ...v, maxDoctors: e.target.value })} placeholder="Unlimited" />
          </Field>
          <Field>
            <FieldLabel htmlFor={ids.team}>Max team members</FieldLabel>
            <Input id={ids.team} inputMode="numeric" value={v.maxTeamMembers} onChange={(e) => setV({ ...v, maxTeamMembers: e.target.value })} placeholder="Unlimited" />
          </Field>
          <Field>
            <FieldLabel htmlFor={ids.conv}>Max conversations / month</FieldLabel>
            <Input id={ids.conv} inputMode="numeric" value={v.maxConversationsPerMonth} onChange={(e) => setV({ ...v, maxConversationsPerMonth: e.target.value })} placeholder="Unlimited" />
          </Field>
          <div className="flex items-center gap-2 sm:col-span-3">
            {editing ? (
              <label className="mr-auto flex items-center gap-2 text-sm">
                <input type="checkbox" checked={v.isActive} onChange={(e) => setV({ ...v, isActive: e.target.checked })} /> Available for new clinics
              </label>
            ) : (
              <span className="mr-auto" />
            )}
            {editing ? (
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setEditing(null);
                  setV(EMPTY);
                }}
              >
                Cancel
              </Button>
            ) : null}
            <Button type="submit" disabled={busy || !valid}>
              {busy ? <Loader2 className="animate-spin" /> : null} {editing ? "Save plan" : "Create plan"}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
