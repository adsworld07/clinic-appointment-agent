import { minutesOf, zonedToUtc, type TimeRange } from '@clinic/shared';

export interface Interval {
  start: number; // minutes since local midnight
  end: number;
}

export interface BusyRange {
  startsAt: Date;
  endsAt: Date;
}

export interface SlotInput {
  date: string; // local YYYY-MM-DD
  timeZone: string;
  /** The doctor's hours for this weekday. */
  doctorHours: Pick<TimeRange, 'startTime' | 'endTime'>[];
  /** The clinic's opening hours for this weekday (empty = clinic closed). */
  clinicHours: Pick<TimeRange, 'startTime' | 'endTime'>[];
  isHoliday: boolean;
  slotDurationMin: number;
  bufferMin: number;
  /** Time off and already-booked appointments. */
  busy: BusyRange[];
  /** Earliest bookable instant (now + minimum notice). */
  earliest: Date;
  /** Latest bookable instant (now + booking horizon). */
  latest: Date;
}

export interface Slot {
  startsAt: Date;
  endsAt: Date;
}

/** Overlap of two lists of intervals. */
export function intersect(a: Interval[], b: Interval[]): Interval[] {
  const out: Interval[] = [];
  for (const x of a)
    for (const y of b) {
      const start = Math.max(x.start, y.start);
      const end = Math.min(x.end, y.end);
      if (start < end) out.push({ start, end });
    }
  return out.sort((p, q) => p.start - q.start);
}

const toIntervals = (rs: Pick<TimeRange, 'startTime' | 'endTime'>[]) => rs.map((r) => ({ start: minutesOf(r.startTime), end: minutesOf(r.endTime) }));

/**
 * The bookable slots for one doctor on one local date. Pure function: all inputs are passed in,
 * which keeps it easy to test. Slots start at the beginning of each working window and repeat
 * every (duration + buffer) minutes. A slot is offered only if it fits entirely inside both the
 * doctor's hours and the clinic's opening hours and does not touch any busy range.
 */
export function computeSlots(i: SlotInput): Slot[] {
  if (i.isHoliday) return [];
  const windows = intersect(toIntervals(i.doctorHours), toIntervals(i.clinicHours));
  const step = i.slotDurationMin + i.bufferMin;
  const slots: Slot[] = [];
  for (const w of windows) {
    for (let m = w.start; m + i.slotDurationMin <= w.end; m += step) {
      const hhmm = `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
      const startsAt = zonedToUtc(i.date, hhmm, i.timeZone);
      const endsAt = new Date(startsAt.getTime() + i.slotDurationMin * 60_000);
      if (startsAt < i.earliest || startsAt > i.latest) continue;
      if (i.busy.some((b) => b.startsAt < endsAt && b.endsAt > startsAt)) continue;
      slots.push({ startsAt, endsAt });
    }
  }
  return slots;
}
