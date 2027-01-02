/**
 * "How many open claims did we have at the end of June?" (#2481). The line of such a number in the map says that it is about today, and how it reads for another day (`on-another-day.ts` of
 * `@nexgile/agent-spec/asked`). A small model puts the end of June beside it all the same, or says that nobody knows. Here it hears once which question that is.
 */
import { AS_OF_ONE_DAY, FROM_THERE_ON, NO_DAY_SAYS, ON_ANOTHER_DAY, TOLD_OF_TODAY } from '@nexgile/agent-spec/asked'
import { monthsIn, timeIn } from '@nexgile/shared/databases/asked-in'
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
/** `note`: what the answer says of a time beside it. */
export function goesByToday(note: string, query: string, lines: ReadonlyArray<string | undefined>): string {
  const says = lines.flatMap((line) => todayIn(line) ?? [])[0]
  const how = says === undefined ? `What had begun by a day and had not ended by then was so on that day. When the question asks how it was at that time, look at both days: the first one < the day after it, and (the last one IS NULL OR the last one >= the day after it). For the end of each month ${eachOf('the same count or sum with')}` : howItWas(says)
  return `${note}${BY_TIME.test(query) ? ` ${IN_LINES}` : ''} ${how} When it asks for what is of that time and still so today, count again as it is.`
}
/** `note`: what the answer says of a query that takes those who began in some time and had not ended by a day. */
export const wasThereBefore = (note: string): string => (
  `${note} When the question asks how many there were on that day, take all that had begun by then, whenever that was: began < the day after it AND (ended IS NULL OR ended >= the day after it), with no other condition on the day on which it began. When it asks for those of that time which had not ended, count again as it is.`
)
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
/** A question that names a time and calls a number of today, and nobody has tried to count it for that day. */
export function canBeCounted(told: string, question: string): string | null {
  if (!namesTime(question)) return null
  for (const line of told.split('\n')) {
    const name = line.includes(ON_ANOTHER_DAY) && !line.includes(NO_DAY_SAYS) ? /^- ([\p{L}\p{N}_]+)/u.exec(line)?.[1] : undefined
    if (name !== undefined && callsNumber(line, name, question)) return `The map has ${name}, and both days that it takes. ${todayIn(line)} ${countIt(line)}`
  }
  return null
}
