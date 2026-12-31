/**
 * What is unusual in a time (SEE-6, "Worth a look"): plain rules over what looks.ts has read, each of which a person can check in the record. They say what is
 * unusual, and never that somebody did wrong. The numbers are those of Studio's audit log (`apps/platform-api/src/audit/overview/unusual.ts`), chosen so that
 * an ordinary month shows little, but for changes that another administrator refused: an area has few changes, so three on one day are many.
 */
import type { ActorDay, RefusedCaller } from '../store/index.ts'

/** How far back the usual is looked for. */
export const USUAL_DAYS = 28
/** Requests on one day below this are what everybody has whose page is a little old. */
const FEWEST_REQUESTS = 10
/** And they have to be so many times as many as on the worst day before. */
const REQUESTS_ABOVE_USUAL = 3
const FEWEST_REFUSED = 3
/** Between these hours nobody is at work who does not work at night. */
export const NIGHT = { from: 23, until: 5 } as const
/** Somebody who changed something in so many of the nights before works at night. */
const USUAL_NIGHTS = 3
/** So long after an area was made nobody can say when its people work. */
const FIRST_DAYS = 7
/** So many rights of one kind that one person gave on a day become one line. */
const ONE_BY_ONE = 5
/** A key that nobody used for so long is one that people have forgotten. */
export const RESTED_DAYS = 60

const DAY_MS = 86_400_000
const numberOf = (day: string): number => Date.parse(`${day}T00:00:00Z`) / DAY_MS
const keyOf = ({ kind, id }: RefusedCaller): string => `${kind}:${id}`

/** Each day of somebody with their days of the four weeks before it. */
function* besideBefore(days: readonly ActorDay[]): Generator<[ActorDay, ActorDay[]]> {
  for (const all of Map.groupBy(days, keyOf).values()) {
    const inOrder = all.map((one) => ({ one, number: numberOf(one.day) })).sort((a, b) => a.number - b.number)
    let first = 0
    for (const [at, { one, number }] of inOrder.entries()) {
      while (inOrder[first]!.number < number - USUAL_DAYS) first++
      yield [one, inOrder.slice(first, at).map((before) => before.one)]
    }
  }
}

export function unusualRequests(days: readonly ActorDay[]): Array<ActorDay & { usual: number }> {
  return [...besideBefore(days)].flatMap(([one, before]) => {
    const usual = Math.max(0, ...before.map(({ count }) => count))
    return one.count >= FEWEST_REQUESTS && one.count > usual * REQUESTS_ABOVE_USUAL ? [{ ...one, usual }] : []
  })
}

export const manyRefused = (days: readonly ActorDay[]): ActorDay[] => days.filter(({ count }) => count >= FEWEST_REFUSED)

/** `made`: when the area began. */
export function unusualNights(nights: readonly ActorDay[], made: Date): ActorDay[] {
  const since = made.getTime() + FIRST_DAYS * DAY_MS
  return [...besideBefore(nights)].flatMap(([one, before]) => (before.length < USUAL_NIGHTS && one.from.getTime() >= since ? [one] : []))
}

/** The days on which somebody took runs out who had taken out none in the four weeks before. */
export const unusualSaves = (days: readonly ActorDay[]): ActorDay[] => [...besideBefore(days)].flatMap(([one, before]) => (before.length === 0 ? [one] : []))

export interface GivenRight {
  number: number
  at: Date
  day: string
  /** What may be done now that could not be done before: a role that somebody has, a key that opens the area, a setting that allows more, or somebody from outside. */
  right: 'role' | 'key' | 'setting' | 'help'
  /** The role, or the name of the setting. */
  what: string | null
  /** Who or which key has it now. */
  to: RefusedCaller | null
  by: RefusedCaller | null
}

/** Each right by itself, and many of one kind that somebody gave on one day as one. */
export function givenRights(given: readonly GivenRight[]): Array<GivenRight & { count: number }> {
  return [...Map.groupBy(given, ({ day, right, what, by }) => JSON.stringify([day, right, right === 'setting' ? null : what, by && keyOf(by)])).values()].flatMap((all) => {
    const inOrder = all.toSorted((a, b) => a.number - b.number)
    return inOrder.length > ONE_BY_ONE ? [{ ...inOrder[0]!, to: null, ...(inOrder[0]!.right === 'setting' && { what: null }), count: inOrder.length }] : inOrder.map((one) => ({ ...one, count: 1 }))
  })
}

export interface Turn {
  /** What was turned: a webhook, a report. */
  id: string
  name: string | null
  at: Date
  isOn: boolean
}
/** From each stop to the next time that it went on. */
export function stopsIn(turns: readonly Turn[]): Array<{ id: string; name: string | null; at: Date; until: Date | null; count: number }> {
  return [...Map.groupBy(turns, ({ id }) => id).values()].flatMap((all) => {
    const stops: Array<{ id: string; name: string | null; at: Date; until: Date | null; count: number }> = []
    let open: (typeof stops)[number] | null = null
    for (const { id, name, at, isOn } of all.toSorted((a, b) => a.at.getTime() - b.at.getTime())) {
      if (isOn) {
        if (open) open.until = at
        open = null
      } else if (open) open.count++
      else stops.push((open = { id, name, at, until: null, count: 1 }))
    }
    return stops
  })
}
