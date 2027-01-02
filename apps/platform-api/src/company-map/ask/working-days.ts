/**
 * "How many jobs do we finish per working day in December?" came as the jobs for each of the 28 days on which one was finished, Saturdays and Sundays among them: 6.04, where 169 jobs in 23 days from Monday
 * to Friday are 7.35 (#2557). How many of these days a time has is a matter of a program. Which of them were holidays nobody has said.
 */
import { type Days, withoutOwnNames } from '@nexgile/agent-spec/asked'
import { timesOf } from './time-before.ts'

/** "Which weekday has the most orders?" and "by weekday" are about all seven of them, and "on weekdays" is not. */
const WORKING_DAY = new RegExp([
  String.raw`(?<![\p{L}\p{M}])(?:(?:working|business|work)[\s-]?days?|weekdays|(?:arbeits|werk)tage?[ns]?|arbeitstäglich|jours? (?:ouvrés?|ouvrables?)|werkdag(?:en)?|d[ií]as? (?:laborables?|h[áa]bil(?:es)?|[úu]teis|[úu]til)|giorn[oi] (?:lavorativ[oi]|feriali?))(?![\p{L}\p{M}])`,
  '営業日|平日|稼働日|工作日|营业日|營業日|영업일|평일|근무일|कार्य ?दिवस|أيام العمل|يوم عمل',
].join('|'), 'iu')
export const speaksOfWorkingDays = (text: string): boolean => WORKING_DAY.test(text)
const LOOKS_AT_THEM = /\bweekday\s*\(/i
/** The numbers by which the query divides: `/ 23.0`, and also `/ 100.0 / 23.0`. */
const dividesBy = (query: string): number[] => [...query.matchAll(/\/\s*\(?\s*(\d+(?:\.\d+)?)/g)].map(([, by]) => Number(by))
/** Somebody who leaves holidays out divides by less than there are from Monday to Friday, and by not much less: 31 is every day of the month, and 100 makes euros out of cents. */
const isSoMany = (by: number, many: number): boolean => by <= many && by >= many * 0.6
/** Null: the query takes several times, or none, and nobody can say. */
function workingDaysOf(periods: ReadonlyArray<Days>, today: string): number | null {
  const [time, ...others] = periods
  return time === undefined || others.some(({ from, to }) => from !== time.from || to !== time.to) ? null : workingDaysIn(time, today) || null
}

/**
 * The question speaks of working days, and the query takes every day of the week alike. `numbers`: what the map says of the numbers in it, which may know them by themselves. That the query calls its own
 * column `turnover_per_workday` says nothing: under that name came the turnover of each day on which there was one, a Sunday among them.
 */
export function takesEveryDay(question: string, query: string, periods: ReadonlyArray<Days>, today: string, numbers: readonly string[] = []): boolean {
  if (!speaksOfWorkingDays(question) || LOOKS_AT_THEM.test(query)) return false
  const many = workingDaysOf(periods, today)
  return !dividesBy(query).some((by) => many === null || isSoMany(by, many)) && ![withoutOwnNames(query).replaceAll('_', ' '), ...numbers].some(speaksOfWorkingDays)
}

/** `GROUP BY weekday(sent_on)` has all seven days. */
const ONLY_THEM = /\bweekday\s*\([^()]*\)\s*(?:between\s+1\s+and\s+5\b|<=\s*5\b|<\s*6\b|in\s*\(\s*1\s*,\s*2\s*,\s*3\s*,\s*4\s*,\s*5\s*\)|not\s+in\s*\(\s*6\s*,\s*7\s*\)|not\s+between\s+6\s+and\s+7\b)/i
/** The query does take Monday to Friday: it looks at the day of the week, or divides by how many there are. Somebody who divides by less has left holidays out, and nobody knows which. */
export function takesMondayToFriday(question: string, query: string, periods: ReadonlyArray<Days>, today: string): boolean {
  if (!speaksOfWorkingDays(question)) return false
  const many = workingDaysOf(periods, today)
  return ONLY_THEM.test(query) || dividesBy(query).some((by) => by === many)
}

/** How many days from Monday to Friday there are, up to today at the latest. */
export const workingDaysIn = (time: Days, today: string): number => daysIn(time, today, (day) => day !== 0 && day !== 6)
function daysIn({ from, to }: Days, today: string, isOne: (day: number) => boolean = () => true): number {
  const last = Date.parse(to < today ? to : today)
  let found = 0
  for (let day = Date.parse(from); day <= last; day += 86_400_000) if (isOne(new Date(day).getUTCDay())) found++
  return found
}

/** "How many working days lie between order and delivery?" is no number to divide, and nothing in a query takes the weekends out of it: then only the card says that every day counts. */
export const LASTS = /\b(?:days|weeks|hours|minutes)_between\s*\(|\bdatediff\s*\(/i

/** "Per day" and "each working day", and not "on working days" or "how many days". */
const A_DAY = new RegExp([
  String.raw`(?<![\p{L}\p{M}])(?:(?:per|an?|each|every) (?:single |calendar )?(?:(?:working|business|work)[\s-]?)?day|per (?:working|business|work)[\s-]?day|daily|(?:pro|je|jeden) (?:arbeits|werk|kalender)?tag|(?:arbeits)?täglich(?:e[nrsm]?)?|(?:par|chaque) jour|quotidien(?:ne)?s?|(?:por|al|cada) d[ií]a|diari[oa]s?|(?:ao|cada) dia|(?:al|ogni|per) giorno|giornalier[oaie]|per (?:werk)?dag|dagelijkse?)(?![\p{L}\p{M}])`,
  '(?:日|営業日|稼働日|平日)(?:あたり|当たり|ごと|毎)|毎日|每(?:个|個)?(?:工作|营业|營業)?[日天]|하루(?:에| ?평균)?|일평균|(?:영업일|근무일|평일|일) ?(?:당|별)|प्रति ?(?:कार्य ?)?दिवस|प्रतिदिन|हर दिन|(?:في|كل) ?(?:ال)?يوم|يومي',
].join('|'), 'iu')
/** Not "how many working days lie between order and delivery", which nothing in a query can say. */
export const asksPerWorkingDay = (question: string): boolean => A_DAY.test(question) && speaksOfWorkingDays(question)
/** `/ count(*)` and `/ nullif(count(no), 0)`, and the mean of the rows themselves. */
const BY_ROWS = /\/\s*\(?\s*(?:nullif\s*\(\s*)?count\s*\(\s*(?!distinct\b)|\bavg\s*\(/i
/** `/ count(DISTINCT sent_on)`, and what stands in it: also `date_trunc('day', i.sent_on)`, or a CASE that leaves the weekends out. */
const BY_DIFFERENT = /\/\s*\(?\s*(?:nullif\s*\(\s*)?count\s*\(\s*distinct\b/i
function differentIn(query: string): string | null {
  const found = BY_DIFFERENT.exec(query)
  if (found === null) return null
  const rest = query.slice(found.index + found[0].length)
  let open = 1
  for (let at = 0; at < rest.length; at++) if ((open += rest[at] === '(' ? 1 : rest[at] === ')' ? -1 : 0) === 0) return rest.slice(0, at)
  return rest
}
const NAMES = /[\p{L}_][\p{L}\p{M}\p{N}_]*/gu
/** `FROM (SELECT date_trunc('day', sent_on) AS day, count(*) AS n … GROUP BY 1)`: a line for each day, or for each value of a column. */
const DAY_OF_LINE = /\bdate_trunc\s*\(\s*'day'\s*,\s*(?:"?[\p{L}_][\p{L}\p{M}\p{N}_]*"?\s*\.\s*)?"?([\p{L}_][\p{L}\p{M}\p{N}_]*)/iu
const KEYS_OF_LINE = /\bgroup\s+by\b([^()]*)/iu
/**
 * By what a query divides that is asked for how much there is per day. `rows`: by how many rows count, so 52 euros were the mean of an invoice, and not what came in on a working day (#2564). `days`: by
 * the days on which there was a row, and those without one are missing. `lines`: the same, where a line for each of these days is worked out first. Null: by something else, or the answer is a line for
 * each day. `isDay`: whether a column of this name is a day.
 */
export type PerDay = { by: 'rows' } | { by: 'days' | 'lines'; day: string }
export function dividesByWhat(question: string, query: string, isDay: (column: string) => boolean): PerDay | null {
  if (!A_DAY.test(question)) return null
  const different = differentIn(query)
  if (different !== null) { const day = different.match(NAMES)?.find(isDay); return day === undefined ? null : { by: 'days', day } }
  if (!BY_ROWS.test(query)) return null
  if (!/\bgroup\s+by\b/i.test(query)) return { by: 'rows' }
  const day = (query.match(/\bselect\b/gi)?.length ?? 0) < 2 ? undefined : DAY_OF_LINE.exec(query)?.[1] ?? KEYS_OF_LINE.exec(query)?.[1]?.match(NAMES)?.find(isDay)
  return day === undefined ? null : { by: 'lines', day }
}
/** Whether days are missing in what it divides by. Of lines for each day the answer says for which there is none (`says`), and with a condition on the day of the week nobody knows. */
export const leavesDaysOut = (what: PerDay | null, query: string, says: readonly string[]): boolean =>
  what?.by === 'days' || (what?.by === 'lines' && (LOOKS_AT_THEM.test(query) || says.some((one) => /^Nothing was found for ["\d]/.test(one))))
/** The same for the model. `days`: the times of the answer as it says them. */
export function perDay(what: PerDay, question: string, days: string | undefined, today: string): string {
  const [time, other] = [...timesOf(days).values()]
  const isWorking = speaksOfWorkingDays(question)
  const many = time === undefined || other !== undefined ? 0 : isWorking ? workingDaysIn(time, today) : daysIn(time, today)
  const all = many === 0 ? 'Divide the number of the whole time by how many days it has' : `From ${time!.from} to ${time!.to < today ? time!.to : today} there are ${many} days${isWorking ? ' from Monday to Friday' : ''}: divide the number of the whole time by them, so write / ${many}.0`
  return what.by === 'rows'
    ? `The question asks for how much there is per day, and query gives the mean of each row, because it divides by how many rows there are. ${all}. When the question does ask for the mean of a row, count again as it is.`
    : `query divides by the days on which there is a row: ${what.by === 'days' ? `count(DISTINCT ${what.day})` : `a line for each ${what.day}`} leaves out every day on which nothing happened, and with them it is less per day. ${all}. When only the days with a row are meant, count again as it is: the card says so.`
}

/** For a model that asks back what a working day is, or gives up because of it. */
export const WHAT_THEY_ARE = 'Working days are Monday to Friday here. The card says so, and that holidays are among them, so nothing is open there. For how much there is per working day, divide the number of the whole time by how many days from Monday to Friday it has, and not by the days on which there is a row. So count it. When something else is open, say the same again.'
/** For the model. `days`: the times of the answer as it says them. */
export function withoutWeekends(days: string | undefined, today: string): string {
  const [time, other] = [...timesOf(days).values()]
  const many = time === undefined || other !== undefined ? 0 : workingDaysIn(time, today)
  return `The question speaks of working days, and query takes Saturdays and Sundays like every other day. For how much there is of something per working day, divide the number of the whole time by them${many === 0 ? '' : `: from ${time!.from} to ${time!.to < today ? time!.to : today} there are ${many} days from Monday to Friday, so write / ${many}.0`}, and leave none of it out for its day of the week. For a line for each working day, or for what happened on them alone, write weekday(that_day) BETWEEN 1 AND 5 into WHERE. Working days are Monday to Friday: the card says so, and that holidays are among them, so do not ask back what a working day is. When every day is meant, count again as it is.`
}
