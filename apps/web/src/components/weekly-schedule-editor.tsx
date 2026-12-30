"use client";

import { Plus, X } from "lucide-react";
import { WEEKDAYS, weeklyScheduleSchema } from "@clinic/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import type { TimeRange } from "@/lib/types";

/** Monday-first, as clinics in India usually think about their week. */
const ORDER = [1, 2, 3, 4, 5, 6, 0];

export function validateSchedule(ranges: TimeRange[]): string | null {
  const r = weeklyScheduleSchema.safeParse(ranges);
  return r.success ? null : (r.error.issues[0]?.message ?? "Please check the times");
}

/**
 * Edits a weekly schedule: each day is open or closed, and can have several time ranges
 * (for example 09:00–13:00 and 17:00–20:00, with a lunch break between).
 */
export function WeeklyScheduleEditor({ value, onChange, defaultRange = { startTime: "09:00", endTime: "17:00" } }: {
  value: TimeRange[];
  onChange: (next: TimeRange[]) => void;
  defaultRange?: { startTime: string; endTime: string };
}) {
  const forDay = (d: number) => value.map((r, i) => ({ ...r, i })).filter((r) => r.weekday === d);

  const update = (i: number, patch: Partial<TimeRange>) => onChange(value.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const remove = (i: number) => onChange(value.filter((_, j) => j !== i));
  const add = (d: number) => {
    const last = forDay(d).at(-1);
    const start = last ? last.endTime : defaultRange.startTime;
    const end = last ? (last.endTime < "20:00" ? "20:00" : "23:59") : defaultRange.endTime;
    onChange([...value, { weekday: d, startTime: start, endTime: end }]);
  };
  const toggle = (d: number, open: boolean) =>
    onChange(open ? [...value, { weekday: d, ...defaultRange }] : value.filter((r) => r.weekday !== d));

  return (
    <div className="divide-y rounded-lg border">
      {ORDER.map((d) => {
        const ranges = forDay(d);
        const open = ranges.length > 0;
        return (
          <div key={d} className="flex flex-col gap-3 p-3 sm:flex-row sm:items-start">
            <label className="flex w-40 shrink-0 items-center gap-3 pt-1.5 text-sm font-medium">
              <Switch checked={open} onCheckedChange={(c) => toggle(d, c)} aria-label={`${WEEKDAYS[d]} open`} />
              {WEEKDAYS[d]}
            </label>
            <div className="flex flex-1 flex-col gap-2">
              {!open ? <span className="pt-1.5 text-sm text-muted-foreground">Closed</span> : null}
              {ranges.map((r) => (
                <div key={r.i} className="flex items-center gap-2">
                  <Input
                    type="time"
                    value={r.startTime}
                    onChange={(e) => update(r.i, { startTime: e.target.value })}
                    className="w-32"
                    aria-label={`${WEEKDAYS[d]} start`}
                  />
                  <span className="text-sm text-muted-foreground">to</span>
                  <Input
                    type="time"
                    value={r.endTime}
                    onChange={(e) => update(r.i, { endTime: e.target.value })}
                    className="w-32"
                    aria-label={`${WEEKDAYS[d]} end`}
                  />
                  <Button type="button" variant="ghost" size="icon-sm" onClick={() => remove(r.i)} aria-label="Remove time range">
                    <X />
                  </Button>
                </div>
              ))}
              {open ? (
                <Button type="button" variant="ghost" size="sm" className="w-fit text-muted-foreground" onClick={() => add(d)}>
                  <Plus /> Add hours (after a break)
                </Button>
              ) : null}
            </div>
          </div>
        );
      })}
    </div>
  );
}
