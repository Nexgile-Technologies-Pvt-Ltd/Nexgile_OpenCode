/**
 * DBR-8: whether a piece of code is used, by what the code graph found and what the lists of calls say. Pure.
 *
 * - `used`: a list has seen it, whenever that was and however often. A program that ran once in a year is used.
 * - `not_seen`: no list has seen it, and one says so of a period.
 * - `candidate`: nothing in the code uses it, and no list says anything of it.
 * - `probably_unused`: nothing in the code uses it, and no list has seen it. Only this one is called so, and left out of a run.
 *
 * What runs once a year may not be in a period of less than 13 months: such a period is `short`.
 */
import { UNUSED_CODE_LIMITS, type UnusedCodeClass, type UnusedCodeReason } from '@nexgile/platform-client'
import { NOTHING_SAID, type Thing } from './said.ts'

const DAY_MS = 24 * 3_600_000
const dayAfter = (day: string) => new Date(Date.parse(day) + DAY_MS).toISOString().slice(0, 10)

/** `2025-01-31` and 13 months more is the last day of February 2026. */
export function addMonths(day: string, months: number): string {
  const [year, month, date] = day.split('-').map(Number) as [number, number, number]
  const last = new Date(Date.UTC(year, month - 1 + months + 1, 0))
  last.setUTCDate(Math.min(date, last.getUTCDate()))
  return last.toISOString().slice(0, 10)
}

export interface Period {
  from: string
  to: string
}
/** The days from the first to the last, both of them counted, are less than 13 months. */
export const isShort = ({ from, to }: Period): boolean => dayAfter(to) < addMonths(from, UNUSED_CODE_LIMITS.wholeYearMonths)

/** The longest time without a gap that these periods cover together. */
export function longestOf(periods: readonly Period[]): Period | null {
  const joined: Period[] = []
  for (const { from, to } of [...periods].sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0))) {
    const last = joined.at(-1)
    if (!last || from > dayAfter(last.to)) joined.push({ from, to })
    else if (to > last.to) last.to = to
  }
  const length = (of: Period) => Date.parse(of.to) - Date.parse(of.from)
  return joined.reduce<Period | null>((best, of) => (best && length(best) >= length(of) ? best : of), null)
}

export interface FoundThing extends Thing {
  line: number
  /** Null of what is not on the list of what nothing uses. */
  lines: number | null
  why: Exclude<UnusedCodeReason, 'started_outside'> | null
  by: string | null
  /** Everything in its file is on that list. */
  whole: boolean
  /** Something in the code uses it, or its name stands somewhere. */
  used: boolean
  runs: { name: string; file: string; line: number } | null
}

export interface ListSaid extends Period {
  name: string
  /** By the position of the piece of code (said.ts). */
  calls: readonly number[]
}

export interface Classified {
  thing: FoundThing
  why: UnusedCodeReason | null
  class: UnusedCodeClass
  seen: { calls: number; list: string } | null
  notSeen: (Period & { short: boolean }) | null
  leftOut: boolean
  isKept: boolean
}

/** What puts a piece of code back: the name stays when the lines above it change. */
export const keptId = (of: { file: string; in: string | null; name: string }): string => JSON.stringify([of.file, of.in, of.name])

/** Every piece of code that something can be said of, in the order of `things`. */
export function classify(things: readonly FoundThing[], lists: readonly ListSaid[], kept: ReadonlySet<string>): Classified[] {
  const out: Classified[] = []
  things.forEach((thing, at) => {
    // a route that nobody here asks for, a job that nothing here starts: the code cannot say whether somebody does
    const why = thing.why ?? (thing.used || thing.sort === null ? null : 'started_outside')
    const said = lists.filter((list) => (list.calls[at] ?? NOTHING_SAID) !== NOTHING_SAID)
    const seeing = said.filter((list) => list.calls[at]! > 0)
    if (said.length === 0 && thing.why === null) return
    const period = seeing.length > 0 ? null : longestOf(said)
    out.push({
      thing,
      why,
      class: seeing.length > 0 ? 'used' : said.length === 0 ? 'candidate' : why === null ? 'not_seen' : 'probably_unused',
      seen: seeing.length > 0 ? { calls: seeing.reduce((sum, list) => sum + list.calls[at]!, 0), list: seeing[0]!.name } : null,
      notSeen: period && { ...period, short: isShort(period) },
      leftOut: false,
      isKept: kept.has(keptId(thing)),
    })
  })
  // a file is left out when nothing in it is worth a word: all of it is unused, and nobody put a part of it back
  const stays = new Set(out.filter((of) => of.class !== 'probably_unused' || of.isKept || !of.thing.whole).map((of) => of.thing.file))
  for (const of of out) of.leftOut = !stays.has(of.thing.file)
  return out
}

/** The files that a run leaves out, with their lines and what is in them. */
export function filesLeftOut(all: readonly Classified[]): Array<{ file: string; lines: number; names: string[]; short: boolean }> {
  const files = Map.groupBy(all.filter((of) => of.leftOut), (of) => of.thing.file)
  return [...files].map(([file, of]) => ({
    file,
    lines: of.reduce((sum, one) => sum + (one.thing.lines ?? 0), 0),
    names: of.map(({ thing }) => (thing.in === null ? thing.name : `${thing.in}.${thing.name}`)),
    short: of.some((one) => one.notSeen!.short),
  }))
}
