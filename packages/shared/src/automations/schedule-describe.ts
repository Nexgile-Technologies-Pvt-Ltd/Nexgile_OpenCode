/**
 * A scheduled task's schedule in words (PRJ-06): "Every weekday at 09:00".
 *
 * Pure and renderer-safe. Returns a description the UI translates, so the wording
 * stays in the locale files; a cron expression no rule covers comes back as `custom`
 * and is shown as it is.
 */

export type ScheduleDescription =
  | { kind: 'everyMinute' }
  | { kind: 'everyMinutes'; minutes: number }
  | { kind: 'hourly'; minute: number }
  | { kind: 'daily'; time: string }
  | { kind: 'weekdays'; time: string }
  | { kind: 'weekly'; days: number[]; time: string }
  | { kind: 'monthly'; day: number; time: string }
  | { kind: 'once'; at: number }
  /** AUT-2: no times of its own; it runs when something starts it. */
  | { kind: 'none' }
  | { kind: 'custom'; cron: string };

const INT = /^\d+$/;

function intIn(value: string, min: number, max: number): number | null {
  if (!INT.test(value)) return null;
  const n = Number(value);
  return n >= min && n <= max ? n : null;
}

/** "9", "5" → "09:05". */
function clock(hour: number, minute: number): string {
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

/** Day-of-week field → sorted days (0 = Sunday), or null when it is not a plain list/range. */
function parseDays(field: string): number[] | null {
  const days = new Set<number>();
  for (const part of field.split(',')) {
    const range = /^(\d)-(\d)$/.exec(part);
    if (range) {
      const from = Number(range[1]);
      const to = Number(range[2]);
      if (from > to || to > 7) return null;
      for (let d = from; d <= to; d++) days.add(d % 7);
      continue;
    }
    const day = intIn(part, 0, 7);
    if (day === null) return null;
    days.add(day % 7);
  }
  return [...days].sort((a, b) => a - b);
}

export function describeSchedule(cron: string | undefined, runAt?: string): ScheduleDescription {
  if (runAt) {
    const at = Date.parse(runAt);
    if (!Number.isNaN(at)) return { kind: 'once', at };
  }
  const expr = (cron ?? '').trim();
  if (!expr) return { kind: 'none' };
  const fields = expr.split(/\s+/);
  if (fields.length !== 5) return { kind: 'custom', cron: expr };
  const [min, hour, dom, month, dow] = fields as [string, string, string, string, string];

  if (dom === '*' && month === '*' && dow === '*') {
    if (min === '*' && hour === '*') return { kind: 'everyMinute' };
    const step = /^\*\/(\d+)$/.exec(min);
    if (step && hour === '*') {
      const minutes = Number(step[1]);
      if (minutes === 1) return { kind: 'everyMinute' };
      if (minutes >= 2 && minutes <= 59) return { kind: 'everyMinutes', minutes };
    }
    const m = intIn(min, 0, 59);
    if (m !== null && hour === '*') return { kind: 'hourly', minute: m };
  }

  const m = intIn(min, 0, 59);
  const h = intIn(hour, 0, 23);
  if (m === null || h === null || month !== '*') return { kind: 'custom', cron: expr };
  const time = clock(h, m);

  if (dom === '*' && dow === '*') return { kind: 'daily', time };
  if (dom === '*') {
    const days = parseDays(dow);
    if (!days || days.length === 0) return { kind: 'custom', cron: expr };
    if (days.length === 7) return { kind: 'daily', time };
    if (days.join(',') === '1,2,3,4,5') return { kind: 'weekdays', time };
    return { kind: 'weekly', days, time };
  }
  const day = intIn(dom, 1, 31);
  if (day !== null && dow === '*') return { kind: 'monthly', day, time };
  return { kind: 'custom', cron: expr };
}
