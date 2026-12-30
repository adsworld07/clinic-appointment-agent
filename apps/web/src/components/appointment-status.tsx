import { Badge } from "@/components/ui/badge";
import { STATUS_LABEL } from "@/lib/format";
import type { AppointmentStatus } from "@/lib/types";

const STYLE: Record<AppointmentStatus, string> = {
  PENDING: "border-amber-300 bg-amber-50 text-amber-800",
  CONFIRMED: "border-emerald-300 bg-emerald-50 text-emerald-800",
  RESCHEDULED: "border-slate-300 bg-slate-50 text-slate-600",
  CANCELLED: "border-slate-300 bg-slate-50 text-slate-500 line-through",
  COMPLETED: "border-sky-300 bg-sky-50 text-sky-800",
  NO_SHOW: "border-rose-300 bg-rose-50 text-rose-800",
};

export function AppointmentStatusBadge({ status }: { status: AppointmentStatus }) {
  return (
    <Badge variant="outline" className={STYLE[status]}>
      {STATUS_LABEL[status]}
    </Badge>
  );
}
