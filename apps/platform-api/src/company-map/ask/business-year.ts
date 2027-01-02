/**
 * A question of a business year that is counted by the calendar: "turnover in fiscal 2026" as `during('2026')`. Where the map says when the year of the company begins, a model hears its days, and where
 * nobody has said it, that it has to ask. What is counted by the calendar all the same says so beside the number.
 */
import { callYear, isOfBusinessYear, periodOf, type SaidYear, speaksOfYear, tellYear, usesYearOfCompany, yearOf } from '@nexgile/agent-spec/asked'
import { daysIn } from '@nexgile/shared/databases/model-words'
import { memberNow } from '../../authz/own-roles.ts'
import type { DataEnv } from '../../data-connections/env.ts'
import { openMap } from '../across/map.ts'
import type { AskingMap } from './with-map.ts'

/** `query` and the `days` of its answer, and whether the program worked some of them out from the business year (`uses` of the question). */
interface Counted { query: string; days: string; isOfYear: boolean }
const IN_QUOTES = /'([^']*)'/g
/** Days in words that go by the year or the quarter of the calendar: `'this year'`, `'2026'`, `'2026-Q1'`. */
const isOfCalendar = (query: string): boolean => [...query.matchAll(IN_QUOTES)].some(([, words]) => !isOfBusinessYear(words!) && /\b(?:years?|quarters?)\b|^\d{4}(?:-?q[1-4])?$/i.test(words!.trim()))

/** Whether the question speaks of a business year, and what was counted are the days of another one. */
export function isOfOtherKind(question: string, { query, days, isOfYear }: Counted, years: readonly SaidYear[]): boolean {
  if (isOfYear || !speaksOfYear(question) || usesYearOfCompany(query)) return false
  const year = yearOf(years)
  const all = `${daysIn(query)} ${days}`
  if (year?.begins === 1) return false
  // somebody wrote the right days by themselves
  if (year && new RegExp(`\\d{4}-${String(year.begins).padStart(2, '0')}(?:-01)?(?!\\d)`).test(all)) return false
  return year !== null || isOfCalendar(query) || all.trim() === ''
}

/** What the model hears of it, once. */
export function byCalendar(question: string, counted: Counted, years: readonly SaidYear[], today: string): string | null {
  if (!isOfOtherKind(question, counted, years)) return null
  const year = yearOf(years)
  if (year === null) return `The question speaks of a business year, and query does not count the days of one. ${tellYear(years)} When the person has said from when to when it goes, write these days. When nobody has, use ask_back and ask for it. Only when the person means the year of the calendar, count again as it is.`
  const now = periodOf('this business year', today, year)!
  return `The question speaks of a business year, and query counts other days. ${tellYear(years)} Today is in the business year ${callYear(Number(now.from.slice(0, 4)), year)} (${now.from} to ${now.to}). Write the one that the question means with these words. Only when the person means the year of the calendar, count again as it is.`
}

/** Beside the number, for whoever reads it (`SAID` in packages/shared/src/databases/answer-notes.ts). */
export const COUNTED_BY_CALENDAR = 'The question speaks of a business year, and this is counted by the calendar: the company map does not say when the business year begins.'
export const OTHER_THAN_YEAR = 'The question speaks of a business year, and these are not the days of one.'
/** What stands beside a number that was counted by the calendar all the same. */
export async function saysByCalendar(env: DataEnv, { orgId, userId, mapAt }: Pick<AskingMap, 'orgId' | 'userId' | 'mapAt'>, question: string, counted: Counted): Promise<string[]> {
  if (!isOfOtherKind(question, counted, [])) return []
  const years = await env.db.withOrg(orgId, async (tx) => { const standing = await memberNow(tx, userId); return (standing && (await openMap(tx, { userId, standing, isPerson: false }, env.now(), mapAt)).askable.businessYears) || [] }, { name: 'map_ask.business_year' })
  return !isOfOtherKind(question, counted, years) ? [] : [yearOf(years) === null ? COUNTED_BY_CALENDAR : OTHER_THAN_YEAR]
}
