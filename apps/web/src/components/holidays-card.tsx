"use client";

import { useId, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Plus, X } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, FieldLabel } from "@/components/ui/field";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatLongDate } from "@/lib/format";
import type { Holiday } from "@/lib/types";

/** Days the whole clinic is closed: no slots are offered on these dates. */
export function HolidaysCard() {
  const { tenant } = useAuth();
  const qc = useQueryClient();
  const ids = { date: useId(), name: useId() };
  const key = ["holidays", tenant?.id];
  const q = useQuery({ queryKey: key, queryFn: () => api<Holiday[]>("/tenants/current/holidays") });
  const [date, setDate] = useState("");
  const [name, setName] = useState("");

  return (
    <Card id="holidays">
      <CardHeader>
        <CardTitle>Holidays & closures</CardTitle>
        <CardDescription>No appointments are offered on these dates. Existing bookings are not cancelled automatically.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              await api("/tenants/current/holidays", { method: "POST", body: { date, name } });
              setDate("");
              setName("");
              await qc.invalidateQueries({ queryKey: key });
              await qc.invalidateQueries({ queryKey: ["slots"] });
            } catch (err) {
              toast.error(err instanceof Error ? err.message : "Could not add");
            }
          }}
        >
          <Field className="w-40">
            <FieldLabel htmlFor={ids.date}>Date</FieldLabel>
            <Input id={ids.date} type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
          </Field>
          <Field className="min-w-48 flex-1">
            <FieldLabel htmlFor={ids.name}>Name</FieldLabel>
            <Input id={ids.name} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Diwali" required minLength={2} maxLength={100} />
          </Field>
          <Button type="submit" variant="outline">
            <Plus /> Add
          </Button>
        </form>
        {q.data?.length ? (
          <ul className="divide-y text-sm">
            {q.data.map((h) => (
              <li key={h.id} className="flex items-center justify-between py-2">
                <span>
                  <span className="font-medium">{h.name}</span> <span className="text-muted-foreground">· {formatLongDate(h.date.slice(0, 10))}</span>
                </span>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={`Remove ${h.name}`}
                  onClick={async () => {
                    await api(`/tenants/current/holidays/${h.id}`, { method: "DELETE" });
                    await qc.invalidateQueries({ queryKey: key });
                    await qc.invalidateQueries({ queryKey: ["slots"] });
                  }}
                >
                  <X />
                </Button>
              </li>
            ))}
          </ul>
        ) : q.data ? (
          <p className="text-sm text-muted-foreground">No upcoming closures.</p>
        ) : null}
      </CardContent>
    </Card>
  );
}
