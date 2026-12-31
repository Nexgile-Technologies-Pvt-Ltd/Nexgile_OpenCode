/**
 * The rule by which the uptime of a hosted Runtime is counted (RDY-8, docs/agents/hosted-runtime.md#uptime). Nothing here asks a database or a clock, so every case can be tried, and
 * `scripts/hosted-uptime.py` does the same once more, from the file that the page gives away.
 *
 * - Time is cut into whole minutes of UTC. Each place looks once in a minute, at most three times when something does not answer, and says one letter.
 * - A minute is **up** when at least one place that is in order got every answer. It is **down** when every place in order that looked got none. It is **silent** when no place in order looked: it counts neither way.
 * - A good minute in which another place in order got no answer is up, and is also counted as **partly**: the page says how many there were.
 * - A minute in a window (planned, asked for by the customer, or while it stood still because of the customer) counts neither way either, whatever was measured.
 * - A **break** begins with a minute that is down and ends with the first of three good ones after it. What counts neither way changes nothing in between; only when the customer stops the Runtime, a break is over too.
 * - The uptime of a month is up / (up + down), cut after two decimals and never made nicer. Without a minute that counts, there is none.
 */

export const MINUTE = 60_000
export const HOUR = 60 * MINUTE
export const DAY = 24 * HOUR

/** `u`: everything answered. `n`: everything, and the customer has no check package. `p`, `h`, `c`: the page, the health or the small run did not. `x`: the place itself was not in order. `.`: it did not look. */
export type Look = 'u' | 'n' | 'p' | 'h' | 'c' | 'x' | '.'
export const NOTHING: string = '.'.repeat(60)
export type Verdict = 'up' | 'down' | 'silent'
export const isGood = (look: string): boolean => look === 'u' || look === 'n'
export const isBad = (look: string): boolean => look === 'p' || look === 'h' || look === 'c'

/** Of one minute, from what each place said. */
export function verdictOf(looks: readonly string[]): Verdict {
  if (looks.some(isGood)) return 'up'
  return looks.some(isBad) ? 'down' : 'silent'
}

export type WindowKind = 'planned' | 'asked' | 'stopped'
export interface Span {
  kind: WindowKind
  from: number
  /** Null: it goes on. */
  until: number | null
}
/** The first one in this order holds when two cover the same minute. */
export const KINDS: readonly WindowKind[] = ['stopped', 'planned', 'asked']

/** Whether the minute that begins at `at` belongs to it: a minute that is touched is. */
const covers = ({ from, until }: Span, at: number): boolean => at + MINUTE > from && (until === null || at < until)
export const kindAt = (spans: readonly Span[], at: number): WindowKind | null => KINDS.find((kind) => spans.some((one) => one.kind === kind && covers(one, at))) ?? null

/** What a place said in an hour: `results[m]` of its minute m. */
export interface LooksOfHour {
  hour: number
  place: string
  results: string
}

export interface Counted {
  up: number
  down: number
  /** Among the good ones: another place got no answer. */
  partly: number
}
function byHour(rows: readonly LooksOfHour[]): Map<number, LooksOfHour[]> {
  const hours = new Map<number, LooksOfHour[]>()
  for (const row of rows) {
    const all = hours.get(row.hour)
    if (all) all.push(row)
    else hours.set(row.hour, [row])
  }
  return hours
}

/** Those minutes between two moments that count, from the raw rows. */
export function count(rows: readonly LooksOfHour[], spans: readonly Span[], from: number, until: number): Counted {
  const counted: Counted = { up: 0, down: 0, partly: 0 }
  for (const [hour, all] of byHour(rows)) {
    // nearly every hour lies in no window
    const near = spans.filter((one) => one.from < hour + HOUR && (one.until === null || one.until > hour))
    for (let m = 0; m < 60; m++) {
      const at = hour + m * MINUTE
      if (at < from || at >= until) continue
      const looks = all.map(({ results }) => results[m]!)
      const verdict = verdictOf(looks)
      if (verdict === 'silent' || (near.length > 0 && kindAt(near, at) !== null)) continue
      counted[verdict]++
      if (verdict === 'up' && looks.some(isBad)) counted.partly++
    }
  }
  return counted
}

/** How many whole minutes between two moments lie in a window of each kind. Each minute counts once. */
export function minutesIn(spans: readonly Span[], from: number, until: number): Record<WindowKind, number> {
  const found: Record<WindowKind, number> = { planned: 0, asked: 0, stopped: 0 }
  const near = spans.filter((one) => one.from < until && (one.until === null || one.until > from))
  // between two of these moments nothing changes
  const cuts = [...new Set([from, until, ...near.flatMap((one) => [floor(one.from), one.until === null ? until : ceil(one.until)])])].filter((at) => at >= from && at <= until).sort((a, b) => a - b)
  for (let i = 0; i + 1 < cuts.length; i++) {
    const kind = kindAt(near, cuts[i]!)
    if (kind) found[kind] += Math.round((cuts[i + 1]! - cuts[i]!) / MINUTE)
  }
  return found
}

export const floor = (at: number, size = MINUTE): number => Math.floor(at / size) * size
export const ceil = (at: number, size = MINUTE): number => Math.ceil(at / size) * size

/** So many good minutes one after the other end a break. */
export const GOOD_ENDS = 3
export interface Break {
  began: number
  /** Null: it goes on. */
  ended: number | null
  /** How many minutes of it count. */
  minutes: number
  what: 'p' | 'h' | 'c'
  places: string[]
  /** It ended because the customer stopped the Runtime, and not because it was there again. */
  isStopped: boolean
}

/** Every break that begins between two moments. At `from` there must be none under way. */
export function breaksOf(rows: readonly LooksOfHour[], spans: readonly Span[], from: number, until: number): Break[] {
  const hours = byHour(rows)
  const found: Break[] = []
  let open: Break | null = null
  let good: number[] = []
  for (let at = ceil(from); at < until; at += MINUTE) {
    const hour = floor(at, HOUR)
    const all = hours.get(hour)
    if (!all) {
      at = Math.min(until, hour + HOUR) - MINUTE
      continue
    }
    const said = all.map(({ place, results }) => ({ place, look: results[(at - hour) / MINUTE]! }))
    const verdict = verdictOf(said.map(({ look }) => look))
    const kind = kindAt(spans, at)
    if (open && kind === 'stopped') {
      Object.assign(open, { ended: at, isStopped: true })
      open = null
    }
    if (verdict === 'silent' || kind !== null) continue
    if (verdict === 'up') {
      if (!open) continue
      good.push(at)
      if (good.length < GOOD_ENDS) continue
      open.ended = good[0]!
      open = null
      continue
    }
    good = []
    const bad = said.filter(({ look }) => isBad(look))
    if (!open) {
      open = { began: at, ended: null, minutes: 0, what: bad[0]!.look as Break['what'], places: [], isStopped: false }
      found.push(open)
    }
    open.minutes++
    for (const { place } of bad) if (!open.places.includes(place)) open.places.push(place)
  }
  return found
}

/**
 * Until when it is known what the minutes were: a minute is once each place has said something about it. A place that said nothing for three minutes is not waited for, and no place longer than `LATE_MS`.
 * What comes later is counted all the same (`store.ts`).
 */
export const LATE_MS = 75_000
export function knownUntil(rows: readonly LooksOfHour[], places: readonly string[], from: number, readyAt: number, now: number): number {
  const said = new Map(rows.map(({ hour, place, results }) => [`${hour} ${place}`, results]))
  const has = (place: string, at: number): boolean => (said.get(`${floor(at, HOUR)} ${place}`)?.[(at - floor(at, HOUR)) / MINUTE] ?? '.') !== '.'
  for (let at = Math.max(ceil(from), floor(now - LATE_MS) + MINUTE); ; at += MINUTE) {
    if (at > now || !places.some((place) => has(place, at))) return at
    const isNew = at - readyAt < 3 * MINUTE
    if (places.some((place) => !has(place, at) && (isNew || [1, 2, 3].some((n) => has(place, at - n * MINUTE))))) return at
  }
}

/** `99.97`, in hundredths of a percent: 9997. Null: nothing counted. */
export const uptimeOf = ({ up, down }: Pick<Counted, 'up' | 'down'>): number | null => (up + down === 0 ? null : Math.floor((up * 10_000) / (up + down)))

// ── days and months, in UTC ──────────────────────────────────────────────────

/** `2026-12-30` */
export const dayOf = (at: number): string => new Date(at).toISOString().slice(0, 10)
export const startOfDay = (day: string): number => Date.parse(`${day}T00:00:00Z`)
/** `2026-12` */
export const monthOf = (at: number): string => new Date(at).toISOString().slice(0, 7)
export const startOfMonth = (month: string): number => Date.parse(`${month}-01T00:00:00Z`)
export function monthAfter(month: string, n = 1): string {
  const [year, index] = month.split('-').map(Number) as [number, number]
  return monthOf(Date.UTC(year, index - 1 + n, 1))
}
