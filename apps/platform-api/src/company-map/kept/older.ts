/**
 * USE-3 (#2467): a source can keep only its last rows, such as those of 90 days. What a page over the company map had counted before stands on it then with the numbers of that time, and the card says
 * so (`withOlder`). Whether rows are gone, or are only counted in another way now, no number says. So the sources are asked for the first day of which they have rows, by the question of a person like
 * any other, and only where something can be lost.
 */
import type { DataAnswerCard } from '@nexgile/platform-client'
import type { DataEnv } from '../../data-connections/env.ts'
import type { KeptCard } from '../../data-connections/pages.ts'
import { type DaysAsked, mayHaveLost, withOlder } from '@nexgile/shared/databases/answer-words'
import { memberNow } from '../../authz/own-roles.ts'
import { openMap } from '../across/map.ts'
import { type AskingMap, lookInMap } from '../ask/with-map.ts'

/** The program writes for each time in a question `"last 90 days" is 2026-10-03 to 2026-12-31.` */
export const daysOfFacts = (facts: string): DaysAsked => [...facts.matchAll(/" is (\d{4}-\d\d-\d\d)(?: to (\d{4}-\d\d-\d\d))?\./g)].map(([, from, to]) => ({ from: from!, to: to ?? from! }))

/** At most so many tables are looked at: a number of more of them says nothing about the time before. */
const MOST_TABLES = 6
const quoted = (name: string): string => name.split('.').map((one) => `"${one.replaceAll('"', '""')}"`).join('.')

/** The tables of the numbers that a question rests on, each with the field by which its rows have a day. Of one without a number, what it says itself. Null: not to be told. */
async function firstDaysOf(env: DataEnv, { orgId, userId }: AskingMap, question: string, numbers: readonly string[]): Promise<string[] | null> {
  const ask = (day: string, from: string) => `SELECT min(${day}) AS first_day FROM ${from}`
  if (numbers.length === 0) {
    const from = /\bfrom\b([\s\S]+?)(?=\bwhere\b|\bgroup\s+by\b|\border\s+by\b|\bhaving\b|\blimit\b|;|$)/i.exec(question)?.[1]?.trim()
    const day = /\b(?:during\s*\(|date_trunc\s*\(\s*'[^']*'\s*,)\s*([\w".]+)\s*[,)]/i.exec(question)?.[1]
    return from && day ? [ask(day, from)] : null
  }
  return env.db.withOrg(orgId, async (tx) => {
    const standing = await memberNow(tx, userId)
    if (!standing) return null
    const { askable: { tables, numbers: own, overThings } } = await openMap(tx, { userId, standing, isPerson: false }, env.now())
    const days = numbers.flatMap((id) => {
      const one = own.find((number) => number.id === id)
      return one ? [{ object: one.table, field: one.day }] : (overThings?.numbers.find((number) => number.id === id)?.number?.parts.map(({ day }) => ({ object: day?.object ?? '', field: day?.field ?? null })) ?? [{ object: '', field: null }])
    })
    const asked = days.map(({ object, field }) => { const table = tables.find(({ id }) => id === object); return table && field !== null ? ask(`${quoted(table.name)}.${quoted(field)}`, quoted(table.name)) : null })
    return asked.every((one) => one !== null) && asked.length <= MOST_TABLES ? [...new Set(asked)] : null
  }, { name: 'data.page_days' })
}

/** `kept`: numbers of then that this person may see. What cannot be looked at stays as it was counted now. */
export async function withThoseOfThen(env: DataEnv, asking: AskingMap, { title, question, numbers, days }: { title: string; question: string; numbers: readonly string[]; days: string }, card: DataAnswerCard, kept: KeptCard, signal: AbortSignal): Promise<DataAnswerCard> {
  const asked = daysOfFacts(days)
  if (!mayHaveLost(card, kept, asked)) return card
  const queries = await firstDaysOf(env, asking, question, numbers)
  if (!queries || queries.length === 0) return card
  const firsts = await Promise.all(queries.map(async (query) => (await lookInMap(env, asking, { title: `${title} (since when there are rows)`, query }, signal)).answer?.rows[0]?.[0]))
  // a time is whole only when all of them have it
  return firsts.every((day) => typeof day === 'string' && /^\d{4}-\d\d-\d\d/.test(day)) ? withOlder(card, kept, asked, (firsts as string[]).sort().at(-1)!) : card
}
