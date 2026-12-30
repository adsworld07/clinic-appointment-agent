"use client";

import { useState } from "react";
import { formatLongDate } from "@/lib/format";
import type { DaySeries } from "@/lib/types";

/**
 * Daily appointments (excluding cancelled) for the past 23 days and next 7.
 * One series, so one colour and no legend; future days are shown lighter.
 * Hover or focus a bar for the breakdown; a table version is available to screen readers.
 */
export function AppointmentsChart({ series, today }: { series: DaySeries[]; today: string }) {
  const [active, setActive] = useState<number | null>(null);
  const max = Math.max(4, ...series.map((d) => d.booked));
  const ticks = [0, Math.round(max / 2), max];
  const H = 160;
  const shown = active !== null ? series[active] : null;

  return (
    <div>
      <div className="relative ml-7 h-[184px]">
        <div className="relative h-[160px]">
          {ticks.map((t) => (
            <div key={t} className="absolute inset-x-0" style={{ top: `${H - (t / max) * H}px` }}>
              <div className="border-t border-dashed border-border/70" />
              <span className="absolute -left-7 w-5 -translate-y-1/2 text-right text-[11px] text-muted-foreground tabular-nums">{t}</span>
            </div>
          ))}
          <div className="absolute inset-x-0 top-0 flex h-[160px] items-end gap-[2px]" role="img" aria-label="Appointments per day, past 23 days and next 7 days">
            {series.map((d, i) => {
              const future = d.date > today;
              const isToday = d.date === today;
              return (
                <button
                  key={d.date}
                  type="button"
                  className="group relative flex h-full flex-1 items-end outline-none"
                  onMouseEnter={() => setActive(i)}
                  onMouseLeave={() => setActive(null)}
                  onFocus={() => setActive(i)}
                  onBlur={() => setActive(null)}
                  aria-label={`${formatLongDate(d.date)}: ${d.booked} appointments`}
                >
                  <span
                    className={`block w-full rounded-t-[4px] transition-opacity ${future ? "bg-primary/35" : "bg-primary"} ${active !== null && active !== i ? "opacity-60" : ""}`}
                    style={{ height: d.booked ? `${Math.max(3, (d.booked / max) * H)}px` : "0px" }}
                  />
                  {isToday ? <span className="absolute -bottom-5 left-1/2 -translate-x-1/2 text-[11px] font-medium text-foreground">Today</span> : null}
                </button>
              );
            })}
          </div>
          {shown ? (
            <div
              className="pointer-events-none absolute -top-2 z-10 w-48 -translate-x-1/2 -translate-y-full rounded-lg border bg-popover p-2.5 text-xs shadow-md"
              style={{ left: `${Math.min(85, Math.max(15, ((active! + 0.5) / series.length) * 100))}%` }}
            >
              <p className="mb-1 font-medium">{formatLongDate(shown.date)}</p>
              <Row label="Appointments" value={shown.booked} />
              <Row label="Booked on WhatsApp" value={shown.viaWhatsApp} />
              <Row label="Completed" value={shown.completed} />
              <Row label="No-show" value={shown.noShow} />
              <Row label="Cancelled" value={shown.cancelled} />
            </div>
          ) : null}
        </div>
      </div>
      {/* A table ignores sr-only's 1px width and would widen the page, so the wrapper carries it. */}
      <div className="sr-only">
        <table>
          <caption>Daily appointment counts</caption>
          <thead>
            <tr>
              <th>Date</th>
              <th>Appointments</th>
              <th>On WhatsApp</th>
              <th>Completed</th>
              <th>No-show</th>
              <th>Cancelled</th>
            </tr>
          </thead>
          <tbody>
            {series.map((d) => (
              <tr key={d.date}>
                <td>{d.date}</td>
                <td>{d.booked}</td>
                <td>{d.viaWhatsApp}</td>
                <td>{d.completed}</td>
                <td>{d.noShow}</td>
                <td>{d.cancelled}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

const Row = ({ label, value }: { label: string; value: number }) => (
  <p className="flex justify-between text-muted-foreground">
    {label} <span className="font-medium text-foreground tabular-nums">{value}</span>
  </p>
);
