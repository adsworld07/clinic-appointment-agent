import { describe, expect, it } from 'vitest';
import { computeSlots, intersect } from './slots.js';

const base = {
  date: '2027-01-04', // a Monday
  timeZone: 'Asia/Kolkata',
  doctorHours: [{ startTime: '09:00', endTime: '11:00' }],
  clinicHours: [{ startTime: '08:00', endTime: '20:00' }],
  isHoliday: false,
  slotDurationMin: 30,
  bufferMin: 0,
  busy: [],
  earliest: new Date('2027-01-01T00:00:00Z'),
  latest: new Date('2027-02-01T00:00:00Z'),
};

describe('computeSlots', () => {
  it('splits working hours into slots in the clinic time zone', () => {
    const s = computeSlots(base);
    expect(s.map((x) => x.startsAt.toISOString())).toEqual([
      '2027-01-04T03:30:00.000Z',
      '2027-01-04T04:00:00.000Z',
      '2027-01-04T04:30:00.000Z',
      '2027-01-04T05:00:00.000Z',
    ]);
  });

  it('respects buffers between appointments', () => {
    expect(computeSlots({ ...base, bufferMin: 10 })).toHaveLength(3); // 9:00, 9:40, 10:20
  });

  it('only offers time when the clinic is open too', () => {
    expect(computeSlots({ ...base, clinicHours: [{ startTime: '10:00', endTime: '13:00' }] })).toHaveLength(2);
    expect(computeSlots({ ...base, clinicHours: [] })).toHaveLength(0);
  });

  it('offers nothing on a holiday', () => {
    expect(computeSlots({ ...base, isHoliday: true })).toHaveLength(0);
  });

  it('skips busy time and enforces notice and horizon', () => {
    const busy = [{ startsAt: new Date('2027-01-04T04:10:00Z'), endsAt: new Date('2027-01-04T04:20:00Z') }];
    expect(computeSlots({ ...base, busy })).toHaveLength(3);
    expect(computeSlots({ ...base, earliest: new Date('2027-01-04T04:15:00Z') })).toHaveLength(2);
    expect(computeSlots({ ...base, latest: new Date('2027-01-04T03:45:00Z') })).toHaveLength(1);
  });

  it('intersects split shifts', () => {
    expect(intersect([{ start: 0, end: 100 }, { start: 200, end: 300 }], [{ start: 50, end: 250 }])).toEqual([
      { start: 50, end: 100 },
      { start: 200, end: 250 },
    ]);
  });
});

describe('spread', () => {
  it('keeps short lists and spaces picks across longer ones', async () => {
    const { spread } = await import('./appointments.service.js');
    expect(spread([1, 2], 3)).toEqual([1, 2]);
    expect(spread([1, 2, 3, 4, 5, 6, 7, 8, 9], 3)).toEqual([1, 5, 9]);
    expect(spread([1, 2, 3, 4], 1)).toEqual([1]);
  });
});
