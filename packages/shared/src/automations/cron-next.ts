/**
 * The next time of a 5-field cron expression in a time zone, on every day of the year.
 *
 * croner reads the expression, on a clock that never changes. What a wall-clock time means where the clock changes is
 * decided here, once for the scheduler (`matchesCron`), the runner's wake, the platform's automations and the times the
 * forms show, so what is announced is what runs:
 *
 * - **Clocks go forward** (02:00 becomes 03:00): a time in the hour that does not exist runs as much later as the clock
 *   jumped, so 02:30 runs at 03:30. It is not left out.
 * - **Clocks go back** (03:00 becomes 02:00): a time in the hour that comes twice runs the first time only. A schedule
 *   for every hour (`*` as the hour) goes on through both.
 *
 * croner alone answers from inside the repeated hour with a time that has passed, and leaves its runs out.
 *
 * No Node imports: the web app and the desktop's renderer read it too.
 */

import { Cron } from 'croner';

/** How near a change of the clock is looked for: more than any zone's clock ever jumps (two hours). */
const NEAR = 4 * 60 * 60_000;

const formats = new Map<string, Intl.DateTimeFormat>();

/** How far a zone's clock is ahead of UTC at `time` (ms). No zone: this computer's. Throws for a name nobody knows. */
function offsetAt(time: number, timezone: string | undefined): number {
  if (!timezone) return -new Date(time).getTimezoneOffset() * 60_000;
  let format = formats.get(timezone);
  if (!format) {
    format = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone, hourCycle: 'h23',
      year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
    });
    formats.set(timezone, format);
  }
  const at: Record<string, number> = {};
  for (const part of format.formatToParts(time)) at[part.type] = Number(part.value);
  return Date.UTC(at.year!, at.month! - 1, at.day!, at.hour!, at.minute!, at.second!) - Math.floor(time / 1000) * 1000;
}

/**
 * The moments at which a clock in the zone shows `wall`, a wall-clock time written as if it were UTC: one; two in the hour that comes twice; none in the
 * missing one, and then `moved` is the time as much later as the clock jumped.
 */
function momentsOf(wall: number, timezone: string | undefined): { real: number[]; moved: number; offsets: [number, number] } {
  const about = wall - offsetAt(wall, timezone);
  const before = offsetAt(about - NEAR, timezone);
  const later = offsetAt(about + NEAR, timezone);
  const real = [...new Set([wall - before, wall - later])].filter((time) => time + offsetAt(time, timezone) === wall).sort((a, b) => a - b);
  return { real, moved: wall - before, offsets: [before, later] };
}

/** The moment that somebody means with a date and time by the clock of their zone (`wall`, written as if it were UTC), by the same rule as a schedule's. */
export function timeOfWallClock(wall: number, timezone: string | undefined): number {
  const { real, moved } = momentsOf(wall, timezone);
  return real[0] ?? moved;
}

/** Whether the hour is left open, so that the schedule follows the time that passes rather than the clock on the wall. */
function runsEveryHour(cron: string): boolean {
  const fields = cron.trim().split(/\s+/);
  return fields.length === 5 && (fields[1] === '*' || fields[1] === '*/1');
}

/**
 * The next time `cron` runs strictly after `from`, or null when it never does. `timezone` is an IANA name; without one
 * it is this computer's. Throws for an expression or a zone that cannot be read.
 */
export function nextCronTime(cron: string, timezone: string | undefined, from: Date): Date | null {
  const after = from.getTime();
  const wallClock = new Cron(cron, { utcOffset: 0, paused: true });
  const everyHour = runsEveryHour(cron);

  // A wall-clock time is written as if it were UTC. Where the clock changes near `from`, the search starts early enough
  // to meet a time that was moved out of the missing hour or that comes a second time.
  const before = offsetAt(after - NEAR, timezone);
  const later = offsetAt(after + NEAR, timezone);
  let wall = after + Math.min(before, later) - Math.abs(before - later);
  let soonest: number | null = null;
  for (;;) {
    const next = wallClock.nextRun(new Date(wall));
    if (!next) break;
    wall = next.getTime();
    const { real, moved, offsets: [offsetBefore, offsetLater] } = momentsOf(wall, timezone);
    if (soonest !== null && wall - Math.max(offsetBefore, offsetLater) >= soonest) break;
    // The missing hour: as much later as the clock jumped. The repeated one: its first pass, or both.
    const times = real.length === 0 ? [moved] : everyHour ? real : real.slice(0, 1);
    for (const time of times) if (time > after && (soonest === null || time < soonest)) soonest = time;
    if (soonest !== null && offsetBefore === offsetLater) break;
  }
  return soonest === null ? null : new Date(soonest);
}

/** The next `count` times, fewer when it stops before. For whoever asks how often a schedule runs: croner names one time twice, or an earlier one, where the clock changes. */
export function nextCronTimes(cron: string, timezone: string | undefined, from: Date, count: number): Date[] {
  const times: Date[] = [];
  for (let next = nextCronTime(cron, timezone, from); next && times.length < count; next = nextCronTime(cron, timezone, next)) times.push(next);
  return times;
}
