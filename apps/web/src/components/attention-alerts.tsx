"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { api } from "@/lib/api";
import type { AttentionSummary } from "@/lib/types";

/** How often the dashboard checks for chats that need a person. */
const POLL_MS = 15_000;

/** A short two-tone chime, made in the browser (no sound file to load). */
function chime(urgent: boolean) {
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const notes = urgent ? [880, 660, 880, 660] : [660, 880];
    notes.forEach((freq, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = freq;
      g.gain.setValueAtTime(0.0001, ctx.currentTime + i * 0.18);
      g.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + i * 0.18 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + i * 0.18 + 0.16);
      o.connect(g).connect(ctx.destination);
      o.start(ctx.currentTime + i * 0.18);
      o.stop(ctx.currentTime + i * 0.18 + 0.17);
    });
    setTimeout(() => void ctx.close(), 1500);
  } catch {
    /* sound is a nice-to-have */
  }
}

/** The number of chats needing a person, shared by the sidebar badge and the alerts. */
export function useAttention(tenantId: string) {
  return useQuery({
    queryKey: ["attention", tenantId],
    queryFn: () => api<AttentionSummary>("/conversations/summary"),
    refetchInterval: POLL_MS,
    refetchIntervalInBackground: true,
  });
}

/**
 * Alerts staff, on any page of the dashboard, when a patient starts needing a person: a toast,
 * a chime, and a desktop notification if allowed. Staff also get an email (sent by the server).
 */
export function AttentionAlerts({ tenantId }: { tenantId: string }) {
  const q = useAttention(tenantId);
  const router = useRouter();
  const seen = useRef<{ count: number; latest: string | null } | null>(null);

  useEffect(() => {
    const d = q.data;
    if (!d) return;
    const latestKey = d.latest ? `${d.latest.id}|${d.latest.updatedAt}` : null;
    const before = seen.current;
    seen.current = { count: d.attention, latest: latestKey };
    if (!before || !d.latest) return; // first load: don't alert for what was already waiting
    if (d.attention <= before.count && latestKey === before.latest) return;
    if (d.attention < before.count) return;
    const urgent = (d.latest.attentionReason ?? "").startsWith("URGENT");
    const who = d.latest.patient.name ?? "A patient";
    const reason = d.latest.attentionReason ?? "needs a person";
    const open = () => router.push(`/conversations?c=${d.latest!.id}`);
    chime(urgent);
    (urgent ? toast.error : toast.warning)(`${who} needs a person`, { description: reason, duration: urgent ? Infinity : 15_000, action: { label: "Open chat", onClick: open } });
    if (typeof Notification !== "undefined" && Notification.permission === "granted" && document.visibilityState !== "visible") {
      const n = new Notification(`${urgent ? "URGENT: " : ""}${who} needs a person`, { body: reason, tag: d.latest.id, requireInteraction: urgent });
      n.onclick = () => {
        window.focus();
        open();
        n.close();
      };
    }
  }, [q.data, router]);

  return null;
}
