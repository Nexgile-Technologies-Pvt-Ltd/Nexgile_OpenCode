/**
 * What is unusual in a time (SEE-6, "Worth a look"): plain rules, partly over what look.ts has read and partly in its queries, each of which a person can check in the log. They say what is
 * unusual, and never that somebody did wrong. The numbers are chosen so that an ordinary month shows little: `__tests__/look.integration.ts` plays one.
 */
import type { AuditActorTypeName } from '@nexgile/platform-client'

/** How far back the usual is looked for. */
export const USUAL_DAYS = 28
/** Refusals on one day below this are what everybody has who presses a button too much. */
export const FEWEST_REFUSALS = 10
/** And they have to be so many times as many as on the worst day before. */
export const REFUSALS_ABOVE_USUAL = 3
/** Somebody who changed something in so many of the nights before works at night. */
export const USUAL_NIGHTS = 3
/** So long after an organisation was made nobody can say when its people work. */
export const FIRST_DAYS = 7
/** A program that follows the log has stopped after so long, and after so many times its usual pause. */
const SHORTEST_STOP_SECONDS = 15 * 60
const STOP_ABOVE_USUAL = 3
/** Below it, somebody tried it out. */
const FEWEST_CALLS = 3
/** So many rights of one kind that one person gave on a day become one line. */
const RIGHTS_ONE_BY_ONE = 5

export interface PersonDay {
  person: string
  /** `2026-12-31` in the time zone of the organisation. For a night, the day on which it began. */
  day: string
  count: number
  /** When it began and was over. */
  from: Date
  until: Date
  /** Refusals: the most on one of the days of the four weeks before. */
  usual: number
}
export interface Unusual<Facts> {
  subject: string
  at: Date
  count: number
  facts: Facts
}

export interface SeenCountry {
  person: string
  country: string
  first: Date
}

/** Somebody who was never here before has no usual country: their first one is no news. */
export function newCountries(seen: readonly SeenCountry[]): Array<Unusual<{ country: string; others: string[] }>> {
  return [...Map.groupBy(seen, ({ person }) => person)].flatMap(([person, all]) =>
    all.flatMap(({ country, first }) => {
      const others = all.filter((one) => one.first < first).sort((a, b) => a.first.getTime() - b.first.getTime()).map((one) => one.country)
      return others.length > 0 ? [{ subject: person, at: first, count: 1, facts: { country, others: others.slice(0, 20) } }] : []
    }))
}

export interface GivenRight {
  id: string
  at: Date
  day: string
  action: string
  right: string
  /** Null: everybody, or a program. */
  to: string | null
  type: AuditActorTypeName
  actor: string | null
}

/** Each right by itself, and many of one kind that somebody gave on one day as one. */
export function givenRights(given: readonly GivenRight[]): Array<Unusual<Omit<GivenRight, 'id' | 'at' | 'day'>>> {
  return [...Map.groupBy(given, ({ day, action, right, type, actor }) => JSON.stringify([day, action, right, type, actor])).values()].flatMap((all) => {
    const inOrder = all.toSorted((a, b) => a.at.getTime() - b.at.getTime())
    const line = ({ id, at, action, right, to, type, actor }: GivenRight, count: number) => ({ subject: id, at, count, facts: { action, right, to: count > 1 ? null : to, type, actor } })
    return inOrder.length > RIGHTS_ONE_BY_ONE ? [line(inOrder[0]!, inOrder.length)] : inOrder.map((one) => line(one, 1))
  })
}

export interface Reader {
  token: string
  last: Date
  calls: number
  usualSeconds: number | null
  awayFrom: Date | null
  awayUntil: Date | null
}

/** How long a program may be silent before it has stopped, in seconds. */
export const longestPause = (usualSeconds: number | null): number => Math.max(SHORTEST_STOP_SECONDS, STOP_ABOVE_USUAL * (usualSeconds ?? 0))

export function stoppedReaders(readers: readonly Reader[], now: Date): Array<Unusual<{ until: Date | null; usualSeconds: number }>> {
  return readers.flatMap(({ token, last, calls, usualSeconds, awayFrom, awayUntil }) => {
    if (calls < FEWEST_CALLS) return []
    const usual = { usualSeconds: usualSeconds ?? 0 }
    return [
      ...(awayFrom && awayUntil ? [{ subject: token, at: awayFrom, count: 1, facts: { until: awayUntil, ...usual } }] : []),
      ...(now.getTime() - last.getTime() > longestPause(usualSeconds) * 1000 ? [{ subject: token, at: last, count: 1, facts: { until: null, ...usual } }] : []),
    ]
  })
}
