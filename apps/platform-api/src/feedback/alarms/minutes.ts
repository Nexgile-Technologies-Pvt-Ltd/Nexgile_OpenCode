/** How often an alarm came in the last hour (BTN-4): 60 counts, one for each minute, the last one for the minute `to`. */
export const MINUTE = 60_000
const LENGTH = 60

export interface Minutes {
  counts: number[]
  to: number
}

const minuteOf = (ms: number): number => Math.floor(ms / MINUTE) * MINUTE

export const noMinutes = (now: number): Minutes => ({ counts: Array<number>(LENGTH).fill(0), to: minuteOf(now) })

/** The hour up to `now`: what is older falls out, the minutes since are empty. A clock that went back changes nothing. */
export function upTo(m: Minutes, now: number): Minutes {
  const gone = Math.round((minuteOf(now) - m.to) / MINUTE)
  if (gone <= 0) return m
  return { counts: [...m.counts.slice(gone), ...Array<number>(Math.min(gone, LENGTH)).fill(0)], to: minuteOf(now) }
}

export function countOne(m: Minutes, now: number): Minutes {
  const { counts, to } = upTo(m, now)
  return { counts: counts.with(-1, counts.at(-1)! + 1), to }
}

/** The hour in `parts` equal parts, the oldest first. */
export function inParts(m: Minutes, now: number, parts: number): number[] {
  const { counts } = upTo(m, now)
  const size = LENGTH / parts
  return Array.from({ length: parts }, (_, i) => counts.slice(i * size, (i + 1) * size).reduce((a, b) => a + b, 0))
}
