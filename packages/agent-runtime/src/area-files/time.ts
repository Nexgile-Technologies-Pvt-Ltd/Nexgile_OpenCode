/** For how long files stay after the end of their case, and until when one file does. */
import type { AreaFile, FileTime } from '../store/index.ts'

const DAY_MS = 86_400_000
/** A shorter time holds so much later, and so does the first one of an area: somebody has these days to see a mistake. The records of an area have the same. */
export const GRACE_MS = 7 * DAY_MS
/** A try of a draft goes with everything that belongs to it. */
const TRY_MS = 30 * DAY_MS

/** `said`: what the record of the area says since a week and the last one before, the newest first. `wanted`: what the settings say now, which is not in the record until the next round. Undefined: nothing. */
export function fileTimeOf(said: ReadonlyArray<{ days: number | null; at: Date }>, wanted: number | null | undefined, now: Date): FileTime {
  const all = wanted === undefined || (said[0]?.days ?? null) === wanted ? said : [{ days: wanted, at: now }, ...said]
  const [newest] = all
  if (!newest || newest.days === null) return { days: null, next: null }
  const start = now.getTime() - GRACE_MS
  // everything that held at some moment of the last week. Before the first line, files stayed as long as their record
  const isKnown = all.some(({ at }) => at.getTime() <= start)
  const held = all.slice(0, all.findIndex(({ at }) => at.getTime() <= start) + 1 || undefined).map(({ days }) => days)
  const days = !isKnown || held.includes(null) ? null : Math.max(...(held as number[]))
  return days === newest.days ? { days, next: null } : { days, next: { days: newest.days, from: new Date(newest.at.getTime() + GRACE_MS) } }
}

/**
 * Until when a file stays, or what it waits for.
 *
 * - `day`: it goes then, by the next round
 * - `hold`: its case has to stay for a legal case
 * - `open`: its case is not over
 * - `base`: a knowledge base has it, and whoever looks after that one takes it out
 * - `always`: nobody has said when it goes
 * - `deleting`: nobody can open it any more, and its bytes go now
 */
export type KeptUntil = { why: 'day'; at: Date } | { why: 'hold' | 'open' | 'base' | 'always' | 'deleting' }

type About = Pick<AreaFile, 'state' | 'isHeld' | 'baseId' | 'until' | 'endedAt' | 'runEndedAt' | 'packageDays' | 'isTry' | 'addedAt' | 'caseId'>
export function keptUntil(file: About, { time, recordDays }: { time: FileTime; recordDays: number | null }): KeptUntil {
  if (file.state === 'gone') return { why: 'deleting' }
  if (file.isHeld) return { why: 'hold' }
  if (file.baseId !== null) return { why: 'base' }
  if (file.until !== null) return { why: 'day', at: file.until }
  if (file.isTry) return { why: 'day', at: new Date(file.addedAt.getTime() + TRY_MS) }
  if (file.endedAt === null) return { why: 'open' }
  const after = (end: Date, days: number): number => end.getTime() + days * DAY_MS
  const ends = [
    ...(time.days === null ? [] : [after(file.endedAt, time.days)]),
    ...(time.next === null ? [] : [Math.max(after(file.endedAt, time.next.days), time.next.from.getTime())]),
    ...(file.packageDays === null ? [] : [after(file.endedAt, file.packageDays)]),
    ...(recordDays === null || file.runEndedAt === null ? [] : [after(file.runEndedAt, recordDays)]),
  ]
  return ends.length === 0 ? { why: 'always' } : { why: 'day', at: new Date(Math.min(...ends)) }
}
