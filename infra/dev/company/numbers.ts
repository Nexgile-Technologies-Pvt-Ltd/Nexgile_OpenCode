/** Numbers, days and times of the made-up company. Nothing here looks at the clock: the same fixed number gives the same company on every machine. */

/** Nobody has to choose one: every known answer in the repository belongs to this one. */
export const FIXED_NUMBER = 20_270_101
/** The last day of its data. A question that says "today" means the morning after it. */
export const LAST_DAY = '2026-12-31'
export const FIRST_ORDER_DAY = '2024-01-01'

export interface Dice {
  /** From 0 to `n` - 1. */
  upTo(n: number): number
  /** True in so many of 1,000 cases. */
  in1000(n: number): boolean
  one<T>(parts: readonly T[]): T
  /** One of them, by how often each comes. */
  of<T>(parts: ReadonlyArray<readonly [T, number]>): T
  /** All of them in another order. */
  mixed<T>(parts: readonly T[]): T[]
}

/** The same throws each time (mulberry32). Each part of the company has dice of its own, so that a new column here changes no row there. */
export function dice(seed: number, part: string): Dice {
  let state = seed | 0
  for (const sign of part) state = Math.imul(state ^ sign.codePointAt(0)!, 0x01000193)
  const next = (): number => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
  }
  const upTo = (n: number): number => Math.floor(next() * n)
  return {
    upTo,
    in1000: (n) => upTo(1_000) < n,
    one: (parts) => parts[upTo(parts.length)]!,
    of: (parts) => {
      let left = next() * parts.reduce((sum, [, weight]) => sum + weight, 0)
      for (const [part, weight] of parts) if ((left -= weight) < 0) return part
      return parts.at(-1)![0]
    },
    mixed: (parts) => {
      const all = [...parts]
      for (let at = all.length - 1; at > 0; at--) {
        const other = upTo(at + 1)
        ;[all[at], all[other]] = [all[other]!, all[at]!]
      }
      return all
    },
  }
}

// ── days: how many since 1 January 1970 ──
export const dayOf = (text: string): number => Date.parse(`${text}T00:00:00Z`) / 86_400_000
export const textOfDay = (day: number): string => new Date(day * 86_400_000).toISOString().slice(0, 10)
/** `2026-11`. */
export const monthOfDay = (day: number): string => textOfDay(day).slice(0, 7)

// ── times: minutes since 1 January 1970, as the clock on the wall in Berlin shows them, or in UTC ──
export const DAY_MINUTES = 1_440
const sundayAtTheEndOf = (year: number, month: number): number => {
  const last = Date.UTC(year, month + 1, 0) / 86_400_000
  return last - new Date(last * 86_400_000).getUTCDay()
}
const summers = new Map<number, readonly [from: number, until: number]>()
/** How many minutes the clock in Berlin is before UTC: two hours from the last Sunday of March to the last one of October, at 01:00 UTC. */
export function berlinAhead(utcMinutes: number): number {
  const year = new Date(utcMinutes * 60_000).getUTCFullYear()
  let summer = summers.get(year)
  if (!summer) summers.set(year, (summer = [sundayAtTheEndOf(year, 2) * DAY_MINUTES + 60, sundayAtTheEndOf(year, 9) * DAY_MINUTES + 60]))
  return utcMinutes >= summer[0] && utcMinutes < summer[1] ? 120 : 60
}
export const berlinOf = (utcMinutes: number): number => utcMinutes + berlinAhead(utcMinutes)
export const utcOf = (berlinMinutes: number): number => {
  const guess = berlinMinutes - 60
  return berlinOf(guess) === berlinMinutes ? guess : berlinMinutes - 120
}
/** `2026-11-30 23:30:00`. */
export const textOfTime = (minutes: number): string => new Date(minutes * 60_000).toISOString().slice(0, 19).replace('T', ' ')

/** `1234` cents as `12.34`. */
export const money = (cents: number): string => {
  const whole = Math.abs(cents)
  return `${cents < 0 ? '-' : ''}${Math.trunc(whole / 100)}.${String(whole % 100).padStart(2, '0')}`
}
export const filled = (value: number, width: number): string => String(value).padStart(width, '0')
