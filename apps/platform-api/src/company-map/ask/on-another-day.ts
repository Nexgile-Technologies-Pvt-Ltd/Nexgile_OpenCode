/**
 * "How many open claims did we have at the end of June?" (#2481). The line of such a number in the map says that it is about today, and how it reads for another day (`on-another-day.ts` of
 * `@nexgile/agent-spec/asked`). A small model puts the end of June beside it all the same, or says that nobody knows. Here it hears once which question that is.
 */
import { AS_OF_ONE_DAY, DAY_AFTER_IT, FROM_THERE_ON, NO_DAY_SAYS, ON_ANOTHER_DAY, TOLD_OF_TODAY } from '@nexgile/agent-spec/asked'
import { monthsIn, saidAsToday, timeIn } from '@nexgile/shared/databases/asked-in'
import type { TableNames } from '../across/told.ts'
import { closedAt } from './its-time.ts'
import { callsNumber } from './named-in-map.ts'

/** What a line of the map says of today and of another day. Null: it is a number of each month, or none. */
const todayIn = (line: string | undefined): string | null => line?.match(TOLD_OF_TODAY)?.[0] ?? null
/** A line of the map without it: the days in it are those of an example. */
export const withoutToday = (line: string): string => line.replace(TOLD_OF_TODAY, '').trimEnd()
/** `of`: what is counted, such as `count(DISTINCT claim_no)`. A model that read `count(*)` here counted the letters about claims, and not the claims. */
const eachOf = (of: string): string => `write one column for each of these days, and no GROUP BY: ${of} FILTER (WHERE began < '2026-02-01' AND (ended IS NULL OR ended >= '2026-02-01')) AS january, and so on, with the two columns for began and ended.`
/** What a line of the map counts for another day. */
const countedIn = (says: string): string => /: SELECT ([\p{L}_]+\([^()]*\)) FROM /u.exec(says)?.[1] ?? 'the same count or sum with'
const countIt = (says: string): string => `Count it so, with the day that the question means. When it means several days, such as the end of each month, ${eachOf(countedIn(says))}`
/** `date_trunc('month', written_at)` */
const BY_TIME = /\b(?:date_trunc|extract|year|quarter|month|week|day)\s*\(/i
const IN_LINES = 'So each line is of what began in that time, and not of how many there were at its end.'
const NOBODY = 'When the question asks how many there were at that time, nobody knows it: end with cannot_answer, missing.'
const howItWas = (says: string): string => (says.includes(ON_ANOTHER_DAY) ? `${says} When the question asks how it was at that time: ${countIt(says)}` : `${says} ${NOBODY}`)

/** `lines`: those of the numbers in the query, which has no time. */
export function asksForAnotherDay(meant: string, numbers: ReadonlyArray<{ name: string; line: string | undefined }>): string | null {
  const [found] = numbers.flatMap(({ name, line }) => { const says = todayIn(line); return says === null ? [] : [{ name, says }] })
  // "the cancelled ones of June" have a day of June
  const choose = found?.says.includes(ON_ANOTHER_DAY) ? '' : " When what is counted has a day of that time, choose it in WHERE, such as during(its_day, '2026-06')."
  return found === undefined ? null : `The question names a time ("${meant}"), and ${found.name} has none.${choose} ${howItWas(found.says)} When it is about today after all, count again as it is.`
}
/** What stands in each `EXISTS (…)` of a query, and the query without them. */
function aroundExists(query: string): { inside: string[]; outside: string } {
  const inside = [...query.matchAll(/\bexists\s*\(/gi)].map(({ index, 0: begins }) => query.slice(index, closedAt(query, index + begins.length - 1)))
  return { inside, outside: inside.reduce((rest, one) => rest.replace(one, ' '), query) }
}
/** `note`: what the answer says of a time beside it. */
export function goesByToday(note: string, query: string, lines: ReadonlyArray<string | undefined>): string {
  const { outside } = aroundExists(query)
  if (/\btoday\s*\(/i.test(query) && !/\btoday\s*\(/i.test(outside)) return `${note} ${LOOKED_TODAY}`
  const says = lines.flatMap((line) => todayIn(line) ?? [])[0]
  const how = says === undefined ? `What had begun by a day and had not ended by then was so on that day. When the question asks how it was at that time, look at both days: the first one < the day after it, and (the last one IS NULL OR the last one >= the day after it). For the end of each month ${eachOf('the same count or sum with')}` : howItWas(says)
  return `${note}${BY_TIME.test(query) ? ` ${IN_LINES}` : ''} ${how} When it asks for what is of that time and still so today, count again as it is.`
}
/** `note`: what the answer says of a query that takes those who began in some time and had not ended by a day. */
export const wasThereBefore = (note: string): string => (
  `${note} When the question asks how many there were on that day, take all that had begun by then, whenever that was: began < the day after it AND (ended IS NULL OR ended >= the day after it), with no other condition on the day on which it began. When it asks for those of that time which had not ended, count again as it is.`
)
/** "Customers who rented a crane" are not only those who have one today. */
const LOOKED_TODAY = 'Inside of EXISTS only what runs today is found, and whoever had one before and has none now is missing. "Who rented one" or "with one" takes all of them: leave out there what is held against today(), and keep the other conditions. For those who had one in the time of the question, hold both days against that time: the first one < the day after its end, and (the last one IS NULL OR the last one >= its first day). When the question asks for those who have one now, count again as it is.'
/** `ended IS NULL OR ended >= '2026-02-01'`, in the words of a question or of the map. */
const NOT_ENDED = /\bis\s+null\s*\)?\s*or\b|\bis_missing\s*\([^()]*\)\s*or\b|\bor\s*\(?\s*(?:[\w."]+\s+is\s+null\b|is_missing\s*\()/i
/** It looks at the day on which something ended, as the line of this number says it for another day. Then the number itself is not what it has to take. */
export const isForAnotherDay = (query: string, line: string | undefined): boolean => NOT_ENDED.test(query) && todayIn(line)?.includes(ON_ANOTHER_DAY) === true
/** `SELECT open_claims FILTER (WHERE written_at < '2026-02-01' AND (closed_at IS NULL OR closed_at >= '2026-02-01'))`: what has ended since is in no number of today, whatever stands beside it. */
export function takesItTwice(query: string, numbers: ReadonlyArray<{ name: string; line: string | undefined }>): string | null {
  const found = numbers.find(({ line }) => isForAnotherDay(query, line))
  return found === undefined ? null : `${found.name} takes only what has not ended until today, also with these conditions beside it, so what ended since then is missing. Write no ${found.name} in query, and count the rows themselves in its place: ${ofEach(todayIn(found.line)!)}`
}
const ofEach = (says: string): string => says.slice(says.indexOf(ON_ANOTHER_DAY) + ON_ANOTHER_DAY.length).trim()
const namesTime = (question: string): boolean => timeIn(question) !== null || monthsIn(question).length > 0
/** "Open opportunities that close after September": what is open today is meant, and the time chooses among them. */
const SINCE = /(?<!\p{L})(?:since|after|from|later than|seit|nach|ab|später als|depuis|après|à partir d[eu]|dès|desde|después del?|tras|a partir d[aeo]|dopo|dal?|dall['’]|sinds|na|vanaf|após|depois d[aeo])(?: \p{L}{1,10}){0,3} ?$/iu
const SINCE_BEHIND = /^(?:の?末)?\s?(?:以降|以来|より後|から|부터|이후|之后|以后|之後|以後|以來|起)/u
function isSinceThen(question: string): boolean {
  const plain = question.normalize('NFC').replace(/\s+/g, ' ')
  return [timeIn(plain) ?? [], ...monthsIn(plain).map(({ said }) => said)].flat().some((time) => { const at = plain.indexOf(time); return at >= 0 && (SINCE.test(plain.slice(0, at)) || SINCE_BEHIND.test(plain.slice(at + time.length))) })
}
/** "How much is overdue for more than 30 days?" moves the first of the two days, and it is about today all the same. */
export function isAboutToday(note: string, question: string): boolean {
  const [by, time] = note.split(AS_OF_ONE_DAY)
  if (time?.endsWith(`${FROM_THERE_ON}.`)) return !namesTime(question) || isSinceThen(question)
  return time !== undefined && by!.includes(time.trim().slice(0, -1)) && !namesTime(question)
}
/** `GROUP BY 1` with the month in front, or the month itself behind it: each line is of what began in it. */
const SPLIT_BY_TIME = new RegExp(String.raw`\bgroup\s+by\b[^)]*${BY_TIME.source}|${BY_TIME.source}.*\bgroup\s+by\s+\d`, 'is')
/** Without `written_at < '2026-10-01'` what came after that day counts too. */
const HAS_BEGUN = /<=?\s*(?:date\s*)?'\d{4}-/i
/**
 * "How many claims were open on 1 October?" came as the claims that were written on that day, and "open claims month by month" as those of each month that were closed in a later one. Neither has anything in
 * it that says how things are today, so no note of the query tells it: the question does. Null: query looks at both days, or the question is about no time, or about none of these numbers.
 */
export function notCountedThen(told: string, things: readonly TableNames[], question: string, query: string, today: string): string | null {
  if (saidAsToday(question, today) !== null || (NOT_ENDED.test(query) && HAS_BEGUN.test(query) && !SPLIT_BY_TIME.test(query))) return null
  if (isOfOthersUntilToday(query, today)) return null
  // "open claims" and "overdue" say how it stood, and "customers" stand in "how many customers ordered in 2025" too
  const how = canBeCounted(told, question, things)
  return how === null ? null : `${how} When the question asks for what is of that time and is still so today, or for something else than how many there were then, count again as it is.`
}
/**
 * "Who has an open claim, and nobody of us called them in the last 90 days?": the only days in the query are those of the calls, and they go on until today. So the claims are those of today, and a model that
 * heard how they were 90 days ago counted them for that day. In June it can mean both, and it hears so.
 */
function isOfOthersUntilToday(query: string, today: string): boolean {
  const { inside, outside } = aroundExists(query)
  const others = inside.filter((one) => A_DAY.test(one))
  // a day beside `closed_at IS NULL` is one of the claims themselves
  if (others.length === 0 || A_DAY.test(outside) || others.some((one) => /\bis\s+null\b|\bis_missing\b/i.test(one))) return false
  const days = others.flatMap((one) => [...one.matchAll(/(>=?\s*(?:date\s*)?)?'(?:\d{4}-\d\d-\d\d to )?(\d{4}-\d\d-\d\d)'/gi)])
  return days.some(([, , day]) => day! >= today) || (days.length > 0 && days.every(([, from]) => from !== undefined))
}
const A_DAY = /\bduring\s*\(|'\d{4}-\d\d/i
/** `closed_at IS NULL` with nothing behind it: what had not ended until now. */
const NOT_ENDED_NOW = /\bis\s+null\s*\)?(?!\s*\)?\s*or\b)|\bis_missing\s*\([^()]*\)(?!\s*\)?\s*or\b)/gi
/** "More open claims now than three months ago?" as 47 then and 1,884 now: the second one counts every claim that there ever was. `lines`: those of the numbers in the query. */
export function countsAllForNow(query: string, lines: ReadonlyArray<string | undefined>, today: string): string | null {
  const isNow = (query.replace(/\bor\s*\(?\s*[\w."]+\s+is\s+null/gi, '').match(NOT_ENDED_NOW)?.length ?? 0) > 0 || lines.some((line) => todayIn(line) !== null) || [...query.matchAll(/>=?\s*'(\d{4}-\d\d-\d\d)/g)].some(([, day]) => day! >= today)
  return !NOT_ENDED.test(query) || isNow ? null : 'One number in query looks at the day on which something ended, and the other one counts everything that there ever was. For now that is only what has not ended: the same count or sum with FILTER (WHERE ended IS NULL). When everything was asked for, count again as it is.'
}
/**
 * `began < '2026-01-31' AND (ended IS NULL OR ended >= '2026-01-31')` for the end of January is the evening before. And `began < '2026-01-01' AND (ended IS NULL OR ended >= '2025-12-31')` counts who was
 * there at any time of that day: 9,236 products in place of 9,234, and the same question came with both. `told`: the map. It says how the number of the company reads for another day, and a contract whose
 * last day is 31 December still runs on it: of such a column nothing is said.
 */
export function endsTooEarly(told: string, query: string): string | null {
  if (!NOT_ENDED.test(query)) return null
  const pairs = [...query.matchAll(/<\s*(?:date\s*)?'(\d{4}-\d\d-\d\d)'[^<]{0,200}?([\p{L}_][\p{L}\p{N}_]*)"?\s*>=\s*(?:date\s*)?'(\d{4}-\d\d-\d\d)'/giu)]
    .flatMap(([, first, column, last]) => (new RegExp(`(?<![\\p{L}\\p{N}_])${column!} >= ${DAY_AFTER_IT}`, 'iu').test(told) ? [[first!, last!] as const] : []))
  const day = pairs.find(([first, last]) => first === last && dayAfter(first).endsWith('-01'))?.[0]
  if (day !== undefined) return `began < '${day}' leaves out what began on that day, and ended >= '${day}' still has what ended on it, so this is how it was on the evening before. For the end of that month write '${dayAfter(day)}' in both places, and the same for each other month. When the morning of that day was asked for, count again as it is.`
  const [next, that] = pairs.find(([first, last]) => first === dayAfter(last)) ?? []
  return next === undefined ? null : `ended >= '${that}' also counts what ended on that day, so this is what was there at any time of it. How many there were when that day was over has '${next}' in both places: began < '${next}' AND (ended IS NULL OR ended >= '${next}'), and the same for each other day. When any time of that day was asked for, count again as it is.`
}
const dayAfter = (day: string): string => new Date(Date.parse(day) + 86_400_000).toISOString().slice(0, 10)
/** A question that names a time and calls a number of today, and nobody has tried to count it for that day. `things`: the tables whose names do not count as its name. */
export function canBeCounted(told: string, question: string, things: readonly TableNames[] = []): string | null {
  if (!namesTime(question)) return null
  const called = told.split('\n').flatMap((line) => { const name = /^- ([\p{L}\p{N}_]+)/u.exec(line)?.[1]; return name !== undefined && callsNumber(line, name, question, things) ? [{ name, line }] : [] })
  // who asks for "active customers" means no "customers"
  const found = called.find(({ name, line }) => line.includes(ON_ANOTHER_DAY) && !line.includes(NO_DAY_SAYS) && !called.some((one) => one.name !== name && one.name.includes(name)))
  return found === undefined ? null : `The map has ${found.name}, and both days that it takes. ${todayIn(found.line)} ${countIt(found.line)}`
}
