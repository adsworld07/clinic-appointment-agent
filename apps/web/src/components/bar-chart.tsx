"use client";

import { useState } from "react";
import { cn } from "@/lib/utils";

/** Categorical slots 1 and 2 (validated for colour-blind separation, light and dark). */
export const SERIES_COLORS = ["bg-[#257de0] dark:bg-[#338ced]", "bg-[#f47230] dark:bg-[#e76624]"] as const;

export interface BarSeries {
  name: string;
  /** Tailwind background classes; defaults to the categorical slot for its position. */
  className?: string;
}

export interface BarDatum {
  key: string;
  /** Shown in the tooltip and table. */
  label: string;
  /** Short axis label; empty to skip. */
  tick?: string;
  values: number[];
}

/**
 * Vertical bars, stacked when there is more than one series. Thin marks with a 2px gap between
 * stacked segments, a recessive grid, a legend for 2+ series, a hover/focus tooltip and a
 * screen-reader table.
 */
export function BarChart({ data, series, ariaLabel, height = 160, caption }: { data: BarDatum[]; series: BarSeries[]; ariaLabel: string; height?: number; caption: string }) {
  const [active, setActive] = useState<number | null>(null);
  const totals = data.map((d) => d.values.reduce((a, b) => a + b, 0));
  const max = Math.max(4, ...totals);
  const niceMax = max <= 4 ? 4 : Math.ceil(max / 4) * 4;
  const ticks = [0, niceMax / 2, niceMax];
  const shown = active !== null ? data[active] : null;
  const color = (i: number) => series[i]?.className ?? SERIES_COLORS[i % SERIES_COLORS.length];

  return (
    <div>
      {series.length > 1 ? (
        <ul className="mb-3 flex flex-wrap gap-4 text-xs text-muted-foreground">
          {series.map((s, i) => (
            <li key={s.name} className="flex items-center gap-1.5">
              <span className={cn("size-2.5 rounded-[3px]", color(i))} aria-hidden /> {s.name}
            </li>
          ))}
        </ul>
      ) : null}
      <div className="relative ml-7" style={{ height: height + 22 }}>
        <div className="relative" style={{ height }}>
          {ticks.map((t) => (
            <div key={t} className="absolute inset-x-0" style={{ top: height - (t / niceMax) * height }}>
              <div className="border-t border-dashed border-border/70" />
              <span className="absolute -left-7 w-5 -translate-y-1/2 text-right text-[11px] text-muted-foreground tabular-nums">{t}</span>
            </div>
          ))}
          <div className="absolute inset-x-0 top-0 flex items-end gap-[2px]" style={{ height }} role="img" aria-label={ariaLabel}>
            {data.map((d, i) => (
              <button
                key={d.key}
                type="button"
                className="relative flex h-full flex-1 flex-col-reverse items-stretch outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                onMouseEnter={() => setActive(i)}
                onMouseLeave={() => setActive(null)}
                onFocus={() => setActive(i)}
                onBlur={() => setActive(null)}
                aria-label={`${d.label}: ${series.map((s, j) => `${s.name} ${d.values[j]}`).join(", ")}`}
              >
                {d.values.map((v, j) => {
                  if (!v) return null;
                  const isTop = d.values.slice(j + 1).every((x) => !x);
                  return (
                    <span
                      key={j}
                      className={cn("block w-full transition-opacity", color(j), isTop ? "rounded-t-[4px]" : "", active !== null && active !== i ? "opacity-50" : "")}
                      style={{ height: Math.max(2, (v / niceMax) * height), marginTop: isTop ? 0 : 2 }}
                    />
                  );
                })}
                {d.tick ? <span className="absolute -bottom-5 left-1/2 -translate-x-1/2 whitespace-nowrap text-[11px] text-muted-foreground">{d.tick}</span> : null}
              </button>
            ))}
          </div>
          {shown ? (
            <div
              className="pointer-events-none absolute -top-2 z-10 w-44 -translate-x-1/2 -translate-y-full rounded-lg border bg-popover p-2.5 text-xs shadow-md"
              style={{ left: `${Math.min(85, Math.max(15, ((active! + 0.5) / data.length) * 100))}%` }}
            >
              <p className="mb-1 font-medium">{shown.label}</p>
              {series.map((s, j) => (
                <p key={s.name} className="flex items-center justify-between gap-2 text-muted-foreground">
                  <span className="flex items-center gap-1.5">
                    {series.length > 1 ? <span className={cn("size-2 rounded-[2px]", color(j))} aria-hidden /> : null}
                    {s.name}
                  </span>
                  <span className="font-medium text-foreground tabular-nums">{shown.values[j]}</span>
                </p>
              ))}
            </div>
          ) : null}
        </div>
      </div>
      {/* A table ignores sr-only's 1px width and would widen the page, so the wrapper carries it. */}
      <div className="sr-only">
        <table>
          <caption>{caption}</caption>
          <thead>
            <tr>
              <th>Period</th>
              {series.map((s) => (
                <th key={s.name}>{s.name}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.map((d) => (
              <tr key={d.key}>
                <td>{d.label}</td>
                {d.values.map((v, j) => (
                  <td key={j}>{v}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
