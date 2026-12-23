/**
 * IMP-8: the lines of a file with measurements put together by name (docs/specs/measurements.md): average, percentiles, the worst
 * day, whether the end of a month is in it, and what a later file says beside an earlier one. Pure and browser-safe.
 *
 * - **More is worse** for all that is measured here: longer, later, larger, more to do. The worst value is the largest one.
 * - **Times of day go round midnight.** The night's ends 23:50 and 00:10 are 20 minutes apart. The day of a series begins
 *   after its longest gap (`dayStart`), and its times are minutes from there on.
 * - **A percentile is one of the values** (nearest rank), and is said only of enough of them: 20 for the 95th of 100 places, 100
 *   for the 99th. Values that are percentiles already (`p95` in the name) are not taken apart again.
 * - **The end of a month** is its last working day or a day after it: many runs are slowest then, and a file without one says too
 *   little (`hasMonthEnd`).
 */
import { lastDayOfMonth, type MeasuredDimension, type MeasuredPeriod } from './measurement-values.ts';

export interface MeasuredRow extends MeasuredPeriod {
  name: string;
  dimension: MeasuredDimension;
  /** In the base unit. */
  value: number;
  source: string | null;
}

/** Of 100 values, how many are at most this one. */
export const MEASURED_SHARES = [50, 90, 95, 99] as const;
export type MeasuredShare = (typeof MEASURED_SHARES)[number];

export interface MeasuredSeries extends MeasuredPeriod {
  name: string;
  /** The same for the same name in another file (`measurementKey`). */
  key: string;
  dimension: MeasuredDimension;
  /** Values that went in, and the days or periods they are of. */
  values: number;
  periods: number;
  average: number;
  /** The middle value. */
  p50: number;
  /** Null: too few values to say it. */
  p95: number | null;
  p99: number | null;
  best: number;
  worst: number;
  worstAt: MeasuredPeriod;
  /** Each value is the value at this place already. */
  share: MeasuredShare | null;
  hasMonthEnd: boolean;
  /** Of times of day: the minute at which the day of the series begins; 0 for everything else. */
  dayStart: number;
  /** The first and the last value by their day, for what grows. */
  first: number;
  last: number;
  /** What the file names as its sources, at most five. */
  sources: string[];
}

const MIN_VALUES = { 95: 20, 99: 100 } as const;
const SOURCES = 5;
export const MINUTES_A_DAY = 1440;

/** `Nightly run: END ` and `nightly run: end` are the same measurement. */
export const measurementKey = (name: string): string => name.normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();

const PLACE = /(?<![\p{L}\p{N}])(?:p(50|90|95|99)|(50|90|95|99)(?:th|st|\.)?\s?(?:percentile|perzentil|centile)|(median|médiane))(?![\p{L}\p{N}])/iu;
/** The place of 100 that a name says its values stand at: `Search: answer time p95`. */
export function shareInName(name: string): MeasuredShare | null {
  const m = PLACE.exec(name);
  return m ? ((m[3] ? 50 : Number(m[1] ?? m[2])) as MeasuredShare) : null;
}

const dayMs = (day: string) => Date.parse(`${day}T00:00:00Z`);
const addDays = (day: string, days: number) => new Date(dayMs(day) + days * 86_400_000).toISOString().slice(0, 10);
/** The month's last Monday to Friday. */
export function lastWorkingDayOfMonth(day: string): string {
  const last = lastDayOfMonth(day);
  const weekday = new Date(dayMs(last)).getUTCDay();
  return weekday === 6 ? addDays(last, -1) : weekday === 0 ? addDays(last, -2) : last;
}

function coversMonthEnd(rows: readonly MeasuredPeriod[], from: string): boolean {
  return rows.some((r) => {
    if (r.to >= lastWorkingDayOfMonth(r.from) && r.from <= lastDayOfMonth(r.from)) return true;
    // a night's run that a program files under the next morning: only where the days before are there too
    return r.from.endsWith('-01') && r.from === r.to && from < r.from;
  });
}

/** Where the day of these times begins: after the longest time without any. */
function startOfDay(minutes: readonly number[]): number {
  const sorted = [...new Set(minutes)].sort((a, b) => a - b);
  let [start, longest] = [sorted[0]!, sorted[0]! + MINUTES_A_DAY - sorted.at(-1)!];
  for (let i = 1; i < sorted.length; i++) {
    const gap = sorted[i]! - sorted[i - 1]!;
    if (gap > longest) [start, longest] = [sorted[i]!, gap];
  }
  return start;
}
const fromStart = (minute: number, start: number) => (minute - start + MINUTES_A_DAY) % MINUTES_A_DAY;
const ofDay = (minutes: number) => ((minutes % MINUTES_A_DAY) + MINUTES_A_DAY) % MINUTES_A_DAY;

const atPlace = (sorted: readonly number[], share: number) => sorted[Math.max(0, Math.ceil((share / 100) * sorted.length) - 1)]!;

/** The rows of a file by their names, in the order of the file. The rows of one name have one dimension: `mixedRow` says which does not. */
export function seriesOf(rows: readonly MeasuredRow[]): MeasuredSeries[] {
  return [...Map.groupBy(rows, (r) => measurementKey(r.name))].map(([key, group]) => {
    const { name, dimension } = group[0]!;
    const dayStart = dimension === 'clock' ? startOfDay(group.map((r) => r.value)) : 0;
    const values = dimension === 'clock' ? group.map((r) => fromStart(r.value, dayStart)) : group.map((r) => r.value);
    const back = (v: number) => (dimension === 'clock' ? ofDay(v + dayStart) : v);
    const sorted = [...values].sort((a, b) => a - b);
    const share = shareInName(name);
    const place = (of: 95 | 99) => (share === null && sorted.length >= MIN_VALUES[of] ? back(atPlace(sorted, of)) : null);
    // of equal values the latest day: the one people remember
    let worst = 0;
    for (let i = 1; i < values.length; i++) if (values[i]! > values[worst]! || (values[i] === values[worst] && group[i]!.from > group[worst]!.from)) worst = i;
    const from = group.reduce((d, r) => (r.from < d ? r.from : d), group[0]!.from);
    const to = group.reduce((d, r) => (r.to > d ? r.to : d), group[0]!.to);
    const byDay = group.map((r, i) => ({ r, i })).sort((a, b) => (a.r.from < b.r.from ? -1 : a.r.from > b.r.from ? 1 : a.i - b.i));
    return {
      name: name.replace(/\s+/g, ' ').trim(),
      key,
      dimension,
      values: group.length,
      periods: new Set(group.map((r) => `${r.from}/${r.to}`)).size,
      average: back(values.reduce((sum, v) => sum + v, 0) / values.length),
      p50: back(atPlace(sorted, 50)),
      p95: place(95),
      p99: place(99),
      best: back(sorted[0]!),
      worst: back(sorted.at(-1)!),
      worstAt: { from: group[worst]!.from, to: group[worst]!.to },
      share,
      from,
      to,
      hasMonthEnd: coversMonthEnd(group, from),
      dayStart,
      first: byDay[0]!.r.value,
      last: byDay.at(-1)!.r.value,
      sources: [...new Set(group.flatMap((r) => (r.source ? [r.source] : [])))].slice(0, SOURCES),
    };
  });
}

/** The first row whose name was measured in another dimension before it, by its place; -1: none. */
export function mixedRow(rows: readonly MeasuredRow[]): number {
  const seen = new Map<string, MeasuredDimension>();
  return rows.findIndex((r) => {
    const key = measurementKey(r.name);
    const before = seen.get(key);
    seen.set(key, before ?? r.dimension);
    return before !== undefined && before !== r.dimension;
  });
}

/** How much a year adds, in percent, for a size or a number that was measured over eleven months or more; null: nobody can say. */
export function growthInAYear(s: Pick<MeasuredSeries, 'dimension' | 'first' | 'last' | 'from' | 'to' | 'periods'>): number | null {
  const days = (dayMs(s.to) - dayMs(s.from)) / 86_400_000;
  if ((s.dimension !== 'size' && s.dimension !== 'count') || s.periods < 2 || days < 330 || s.first <= 0) return null;
  return Math.round(((s.last / s.first) ** (365 / days) - 1) * 100);
}

// ── two files beside each other ─────────────────────────────────────────────

/** Minutes from the time of day `a` to `b`, the shorter way round. */
export const minutesFrom = (a: number, b: number): number => ofDay(b - a + MINUTES_A_DAY / 2) - MINUTES_A_DAY / 2;

/** The average of a later file beside the one of an earlier file: by how many percent it is more, or by how many minutes later. */
export type MeasuredChange = { percent: number } | { minutes: number };

/** Null when they do not measure the same, or the earlier average is nothing. */
export function changeBetween(before: Pick<MeasuredSeries, 'dimension' | 'average'>, after: Pick<MeasuredSeries, 'dimension' | 'average'>): MeasuredChange | null {
  if (before.dimension !== after.dimension) return null;
  if (before.dimension === 'clock') return { minutes: Math.round(minutesFrom(before.average, after.average)) };
  return before.average > 0 ? { percent: Math.round((after.average / before.average - 1) * 100) } : null;
}

/** From how much on a change for the worse is worth a look. */
export const WORTH_A_LOOK = { percent: 5, minutes: 15 } as const;
export const isWorse = (change: MeasuredChange | null): boolean => change !== null && ('percent' in change ? change.percent >= WORTH_A_LOOK.percent : change.minutes >= WORTH_A_LOOK.minutes);

/** The value that a target is held against: the one at its place of 100, else the worst. */
export function valueAt(s: MeasuredSeries, share: MeasuredShare | null): number {
  if (share === null || s.share !== null) return s.worst;
  return (share === 50 ? s.p50 : share === 95 ? s.p95 : share === 99 ? s.p99 : null) ?? s.worst;
}

/** Whether what was measured is beyond the limit of a target. */
export function isBeyond(s: MeasuredSeries, limit: number, share: MeasuredShare | null): boolean {
  const value = valueAt(s, share);
  return s.dimension === 'clock' ? minutesFrom(limit, value) > 0 : value > limit;
}

/**
 * Whether a target that was set with `seen` needs a look now that `now` was measured: people wait clearly longer than then, or
 * what was within the limit is beyond it. More records or a larger database alone is no reason while the limit holds.
 */
export function needsALook(seen: MeasuredSeries, now: MeasuredSeries, limit: number, share: MeasuredShare | null): boolean {
  if (seen.dimension !== now.dimension) return false;
  const isWait = now.dimension === 'duration' || now.dimension === 'clock';
  return (isWait && isWorse(changeBetween(seen, now))) || (isBeyond(now, limit, share) && !isBeyond(seen, limit, share));
}
