"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { LoadingRows } from "@/components/page";
import { WeeklyScheduleEditor, validateSchedule } from "@/components/weekly-schedule-editor";
import { api, ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import type { TimeRange } from "@/lib/types";

const TYPICAL: TimeRange[] = [1, 2, 3, 4, 5, 6].flatMap((d) => [
  { weekday: d, startTime: "09:00", endTime: "13:00" },
  { weekday: d, startTime: "17:00", endTime: "20:00" },
]);

export function ClinicHoursCard({ onSaved, saveLabel = "Save hours" }: { onSaved?: () => void; saveLabel?: string }) {
  const { tenant } = useAuth();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["hours", tenant?.id], queryFn: () => api<TimeRange[]>("/tenants/current/hours") });
  // Unsaved edits; until the user changes something, show what's saved (or typical hours if none).
  const [edited, setValue] = useState<TimeRange[] | null>(null);
  const value = edited ?? (q.data ? (q.data.length ? q.data : TYPICAL) : null);
  const [error, setError] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: (hours: TimeRange[]) => api<TimeRange[]>("/tenants/current/hours", { method: "PUT", body: { hours } }),
    onSuccess: (h) => {
      qc.setQueryData(["hours", tenant?.id], h);
      qc.invalidateQueries({ queryKey: ["overview"] });
      toast.success("Operating hours saved");
      onSaved?.();
    },
    onError: (e: ApiError) => setError(e.message),
  });

  return (
    <Card id="hours">
      <CardHeader>
        <CardTitle>Operating hours</CardTitle>
        <CardDescription>
          When the clinic is open. The assistant shares these with patients. Individual doctors&apos; hours are set on each doctor.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {error ? (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}
        {value === null ? <LoadingRows rows={3} /> : <WeeklyScheduleEditor value={value} onChange={setValue} />}
        {q.data && q.data.length === 0 ? (
          <p className="text-xs text-muted-foreground">Pre-filled with typical clinic hours. Adjust them, then save.</p>
        ) : null}
        <Button
          disabled={save.isPending || value === null}
          onClick={() => {
            if (!value) return;
            const problem = validateSchedule(value);
            setError(problem);
            if (!problem) save.mutate(value);
          }}
        >
          {save.isPending ? "Saving…" : saveLabel}
        </Button>
      </CardContent>
    </Card>
  );
}
