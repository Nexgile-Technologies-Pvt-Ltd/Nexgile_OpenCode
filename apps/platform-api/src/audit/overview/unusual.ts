/**
 * What is unusual in a time (SEE-6, "Worth a look"): plain rules over what look.ts has read, each of which a person can check in the log. They say what is
 * unusual, and never that somebody did wrong. The numbers are chosen so that an ordinary month shows little: `__tests__/look.integration.ts` plays one.
 */
import type { AuditActorTypeName } from '@nexgile/platform-client'

/** How far back the usual is looked for. */
export const USUAL_DAYS = 28
/** Refusals on one day below this are what everybody has who presses a button too much. */
const FEWEST_REFUSALS = 10
/** And they have to be so many times as many as on the worst day before. */
const REFUSALS_ABOVE_USUAL = 3
/** Somebody who changed something in so many of the nights before works at night. */
const USUAL_NIGHTS = 3
/** So long after an organisation was made nobody can say when its people work. */
const FIRST_DAYS = 7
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
}
export interface Unusual<Facts> {
  subject: string
  at: Date
  count: number
  facts: Facts
}

const DAY_MS = 86_400_000
const numberOf = (day: string): number => Date.parse(`${day}T00:00:00Z`) / DAY_MS

/** Each day of a person with the days of the four weeks before it. */
function* besideBefore(days: readonly PersonDay[]): Generator<[PersonDay, PersonDay[]]> {
  const byPerson = Map.groupBy(days, ({ person }) => person)
  for (const all of byPerson.values()) {
    const inOrder = all.map((one) => ({ one, number: numberOf(one.day) })).sort((a, b) => a.number - b.number)
    let first = 0
    for (const [at, { one, number }] of inOrder.entries()) {
      while (inOrder[first]!.number < number - USUAL_DAYS) first++
      yield [one, inOrder.slice(first, at).flatMap((before) => (before.number < number ? [before.one] : []))]
    }
  }
}

export function unusualRefusals(days: readonly PersonDay[]): Array<Unusual<{ day: string; usual: number }>> {
  return [...besideBefore(days)].flatMap(([{ person, day, count, from }, before]) => {
    const usual = Math.max(0, ...before.map((one) => one.count))
    return count >= FEWEST_REFUSALS && count > usual * REFUSALS_ABOVE_USUAL ? [{ subject: person, at: from, count, facts: { day, usual } }] : []
  })
}

/** `made`: when the organisation began. */
export function unusualNights(nights: readonly PersonDay[], made: Date): Array<Unusual<{ day: string; until: Date }>> {
  const since = made.getTime() + FIRST_DAYS * DAY_MS
  return [...besideBefore(nights)].flatMap(([{ person, day, count, from, until }, before]) => (before.length < USUAL_NIGHTS && from.getTime() >= since ? [{ subject: person, at: from, count, facts: { day, until } }] : []))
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

export interface Taken {
  type: AuditActorTypeName
  actor: string
  at: Date
  day: string
  action: string
}

/** The first of a day in which somebody took data out who had taken out none in the four weeks before. */
export function unusualExports(taken: readonly Taken[]): Array<Unusual<{ day: string; type: AuditActorTypeName; actor: string; action: string }>> {
  return [...Map.groupBy(taken, ({ type, actor }) => `${type}:${actor}`)].flatMap(([, all]) => {
    const inOrder = all.toSorted((a, b) => a.at.getTime() - b.at.getTime())
    const days = Map.groupBy(inOrder, ({ day }) => day)
    return [...days].flatMap(([day, [first, ...rest]]) => {
      const isUsual = inOrder.some((one) => numberOf(one.day) < numberOf(day) && numberOf(one.day) >= numberOf(day) - USUAL_DAYS)
      return isUsual ? [] : [{ subject: first!.actor || first!.type, at: first!.at, count: rest.length + 1, facts: { day, type: first!.type, actor: first!.actor, action: first!.action } }]
    })
  })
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
