/**
 * Since when there are rows of what was counted. Of the time before nobody knows anything: a 0 there would be a wrong number (PRV-2, #2477), and a page keeps what it had counted before the source forgot
 * it (USE-3, #2467). The sources are asked by the question of a person like any other.
 */
import type { DaysAsked } from '@nexgile/shared/databases/answer-words'
import { memberNow } from '../../authz/own-roles.ts'
import type { DataEnv } from '../../data-connections/env.ts'
import type { AcrossAnswer } from '../across/ask.ts'
import { openMap } from '../across/map.ts'
import type { AskingMap } from './with-map.ts'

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

/** What was counted: the query, the numbers of the company in it, and the days that its words stood for. */
export interface Counted { question: string; numbers: readonly string[]; days: string }
/** The first day of which all of them have rows. Null: nobody can say. `ask` puts one small question. */
export async function firstDayOfAll(env: DataEnv, asking: AskingMap, { question, numbers }: Counted, ask: (query: string) => Promise<{ answer: AcrossAnswer | null }>): Promise<string | null> {
  const queries = await firstDaysOf(env, asking, question, numbers)
  if (!queries || queries.length === 0) return null
  const firsts = await Promise.all(queries.map(async (query) => (await ask(query)).answer?.rows[0]?.[0]))
  return firsts.every((day) => typeof day === 'string' && /^\d{4}-\d\d-\d\d/.test(day)) ? (firsts as string[]).sort().at(-1)!.slice(0, 10) : null
}
