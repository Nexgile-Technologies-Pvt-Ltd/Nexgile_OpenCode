/**
 * Since when there are rows of what was counted. Of the time before nobody knows anything: a 0 there would be a wrong number (PRV-2, #2477), and a page keeps what it had counted before the source forgot
 * it (USE-3, #2467). The sources are asked by the question of a person like any other.
 */
import { saidOfReach } from '@nexgile/agent-ontology/questions'
import type { DaysAsked } from '@nexgile/shared/databases/answer-words'
import { memberNow } from '../../authz/own-roles.ts'
import type { DataEnv } from '../../data-connections/env.ts'
import type { AcrossAnswer } from '../across/ask.ts'
import { openMap } from '../across/map.ts'
import type { AskingMap } from './with-map.ts'

/** The program writes for each time in a question `"last 90 days" is 2026-10-03 to 2026-12-31.` */
export const daysOfFacts = (facts: string): DaysAsked => [...facts.matchAll(/" is (\d{4}-\d\d-\d\d)(?: to (\d{4}-\d\d-\d\d))?\./g)].map(([, from, to]) => ({ from: from!, to: to ?? from! }))

/** What ends the days of a query that are written out: `< '2023-01-01'`, `between '2022-01-01' and '2022-12-31'`, `year(ordered_on) = 2022`. */
const ENDS_AT = /(<=?|(?<![<>!])=|\bbetween\s+(?:(?:date|timestamp)\s*)?'[^']*'\s+and)\s*(?:(?:date|timestamp)\s*)?'((?:19|20)\d\d-\d\d-\d\d)|\b(?:year\s*\([^()]*\)|extract\s*\(\s*year\s+from\s[^()]*\)(?:::\w+)?)\s*(?:(?:<=?|=)\s*|between\s+\d{4}\s+and\s+|in\s*\([\d\s,]*?)((?:19|20)\d\d)(?!\d)(?!\s*,)/gi
const dayAfter = (day: string, by = 1): string => { const at = Date.parse(`${day}T00:00:00Z`); return Number.isNaN(at) ? day : new Date(at + by * 86_400_000).toISOString().slice(0, 10) }
const dayBefore = (day: string): string => dayAfter(day, -1)
/** The last day that a question counts, as far as it names one. Null: none, or it goes on until today. */
export function lastDayOf({ question, days }: Pick<Counted, 'question' | 'days'>): string | null {
  // "before the first of January" ends with the day before it
  const written = [...question.matchAll(ENDS_AT)].map(([, how, day, year]) => (day === undefined ? `${year}-12-31` : how === '<' ? dayBefore(day) : day))
  return [...daysOfFacts(days).map(({ to }) => to), ...written].sort().at(-1) ?? null
}

/** The columns by whose days a question chooses, as it writes them. None: by the own day of its numbers, or by none. */
const BY_DAY = /\b(?:during|year|extract)\s*\(\s*(?:year\s+from\s+)?([\w".]+)\s*[,)]|\bdate_trunc\s*\(\s*'[^']*'\s*,\s*([\w".]+)\s*\)|([\w".]+)\s*(?:[<>]=?|=|\bbetween\b)\s*(?:(?:date|timestamp)\s*)?'(?:19|20)\d\d-\d\d-\d\d/gi
export const dayColumnsOf = (question: string): string[] => [...new Set([...question.matchAll(BY_DAY)].map((found) => (found[1] ?? found[2] ?? found[3])!))]

/** What begins the days of a query that are written out: `>= '2026-12-30'`, `= '2026-12-30'`, `between '2026-12-01' and …`. */
const BEGINS_AT = /(>=?|(?<![<>!])=|\bbetween)\s*(?:(?:date|timestamp)\s*)?'((?:19|20)\d\d-\d\d-\d\d)/gi

export interface DaysOfRows {
  /** The last day that it asks for. Null: it goes on until today. */
  last: string | null
  /** Gives the first day of the rows that it counts, and the last one. */
  asks: string
  /** What is said when its rows end before the days that it asks for. Null: they do not, or nobody can read which days it asks for. */
  saysEnd: (end: string, today: string, isPartly: boolean) => string | null
}
/**
 * The same for a statement in the SQL of one source: what gives the first and the last day of the rows that it counts, and the last day that it asks for. Null: it names no day, or more than one SELECT
 * stands in it, and then nobody can read out of its words which rows are counted.
 */
export function daysOfRows(statement: string): DaysOfRows | null {
  const [last, [day, ...others]] = [lastDayOf({ question: statement, days: '' }), dayColumnsOf(statement)]
  const from = fromIn(statement)
  if (day === undefined || others.length > 0 || from === null || (statement.match(/\bselect\b/gi) ?? []).length !== 1) return null
  const first = [...statement.matchAll(BEGINS_AT)].map(([, how, on]) => (how === '>' ? dayAfter(on!) : on!)).sort().at(-1)
  const plain = (name: string): string => name.replaceAll('"', '')
  const column = plain(day)
  return {
    last, asks: `SELECT min(${day}) AS first_day, max(${day}) AS last_day FROM ${from}`,
    saysEnd: (end, today, isPartly) => {
      const until = last === null || last > today ? today : last
      if (first === undefined || first > until || end >= first) return null
      return saidOfReach({ id: plain(/^[\w".]+/.exec(from)?.[0] ?? from), field: column.slice(column.lastIndexOf('.') + 1) }, { newest: end, minutes: 0, isAll: { first, last: until } }, { isPartly })
    },
  }
}
const firstDayIn = (day: string, from: string): string => `SELECT min(${day}) AS first_day FROM ${from}`
const fromIn = (question: string): string | null => /\bfrom\b(?!\s+[\w".]+\s*\))([\s\S]+?)(?=\bwhere\b|\bgroup\s+by\b|\border\s+by\b|\bhaving\b|\blimit\b|;|$)/i.exec(question)?.[1]?.trim() || null
/** What is said in the place of a 0. */
export const notKnownBefore = (first: string): string => `The first row of what was counted is of ${first}. Nothing is known here of the time before, so there is no number of it. 0 would be a wrong one.`
/** The day at the beginning of what a source gives. Null: it gives none. */
export const dayIn = (value: unknown): string | null => (typeof value === 'string' && /^\d{4}-\d\d-\d\d/.test(value) ? value.slice(0, 10) : null)

/** At most so many tables are looked at: a number of more of them says nothing about the time before. */
const MOST_TABLES = 6
const quoted = (name: string): string => name.split('.').map((one) => `"${one.replaceAll('"', '""')}"`).join('.')

/** The tables of the numbers that a question rests on, each with the field by which its rows have a day. Of one without a number, what it says itself. Null: not to be told. */
async function firstDaysOf(env: DataEnv, { orgId, userId }: AskingMap, question: string, numbers: readonly string[]): Promise<string[] | null> {
  if (numbers.length === 0) {
    const from = fromIn(question)
    const [day] = dayColumnsOf(question)
    return from && day ? [firstDayIn(day, from)] : null
  }
  return env.db.withOrg(orgId, async (tx) => {
    const standing = await memberNow(tx, userId)
    if (!standing) return null
    const { askable: { tables, numbers: own, overThings } } = await openMap(tx, { userId, standing, isPerson: false }, env.now())
    const days = numbers.flatMap((id) => {
      const one = own.find((number) => number.id === id)
      return one ? [{ object: one.table, field: one.day }] : (overThings?.numbers.find((number) => number.id === id)?.number?.parts.map(({ day }) => ({ object: day?.object ?? '', field: day?.field ?? null })) ?? [{ object: '', field: null }])
    })
    // turnover of customers who came before 2024: that there is none says nothing about the time of the orders
    const by = dayColumnsOf(question).map((column) => column.slice(column.lastIndexOf('.') + 1).replaceAll('"', '').toLowerCase())
    if (by.length > 0 && !days.some(({ field }) => field !== null && by.includes(field.toLowerCase()))) return null
    const asked = days.map(({ object, field }) => { const table = tables.find(({ id }) => id === object); return table && field !== null ? firstDayIn(`${quoted(table.name)}.${quoted(field)}`, quoted(table.name)) : null })
    return asked.every((one) => one !== null) && asked.length <= MOST_TABLES ? [...new Set(asked)] : null
  }, { name: 'data.page_days' })
}

/** What was counted: the query, the numbers of the company in it, and the days that its words stood for. */
export interface Counted { question: string; numbers: readonly string[]; days: string }
/** The first day of which all of them have rows. Null: nobody can say. `ask` puts one small question. */
export async function firstDayOfAll(env: DataEnv, asking: AskingMap, { question, numbers }: Counted, ask: (query: string) => Promise<{ answer: AcrossAnswer | null }>): Promise<string | null> {
  const queries = await firstDaysOf(env, asking, question, numbers)
  if (!queries || queries.length === 0) return null
  const firsts = await Promise.all(queries.map(async (query) => dayIn((await ask(query)).answer?.rows[0]?.[0])))
  return firsts.every((day) => day !== null) ? firsts.sort().at(-1)! : null
}
