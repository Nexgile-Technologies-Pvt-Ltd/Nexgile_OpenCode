/**
 * Questions about working days, and two ways in which an answer to them looks right and is none.
 *
 * "How many jobs do we finish per working day in December?" came as the jobs for each of the 28 days on which one was finished, Saturdays and Sundays among them: 6.04, where 169 jobs in 23 days from Monday
 * to Friday are 7.35 (#2557). How many of these days a time has is a matter of a program.
 *
 * "How many working days until we ship?" came as `days_between(ordered_on, shipped_on)`, or by a number of the company that counts each day, and had the weekends in it (#2215).
 *
 * Which days are working days, a word of the map says. Where none does, they are Monday to Friday, and holidays are among them. The model hears of it once, and what is counted so all the same says it
 * beside the number.
 */
import { type Days, type InDays, withoutOwnNames } from '@nexgile/agent-spec/asked'
import { WEEKDAYS } from '@nexgile/agent-spec/work-times'
import { countedDays, daysCounted, notesOfWorkingDays, numberOfWorkingDay, type SaidDays, sayWorkingDays, speaksOfWorkingDays, tellWorkingDays, USUAL_DAYS, type WorkingDays, writeWorkingDays } from '@nexgile/agent-spec/working-days'
import { MONDAY_TO_FRIDAY } from '@nexgile/shared/databases/answer-notes'
import { timesOf } from './time-before.ts'

/** The days that count, and the word that says so. Where two words say different things, nobody knows which one is meant. */
const ours = (said: readonly SaidDays[]): { days: WorkingDays; of: SaidDays | null } => daysCounted(said, null) ?? { days: USUAL_DAYS, of: null }
const calledBy = (said: readonly SaidDays[]): string => { const { of } = ours(said); return of === null ? 'days from Monday to Friday' : `working days as "${of.title}" says them` }

const LOOKS_AT_THEM = /\bweekday\s*\(/i
/** The numbers by which the query divides: `/ 23.0`, and also `/ 100.0 / 23.0`. */
const dividesBy = (query: string): number[] => [...query.matchAll(/\/\s*\(?\s*(\d+(?:\.\d+)?)/g)].map(([, by]) => Number(by))
/** Somebody who leaves holidays out divides by less than there are from Monday to Friday, and by not much less: 31 is every day of the month, and 100 makes euros out of cents. */
const isSoMany = (by: number, many: readonly number[]): boolean => by <= Math.max(...many) && by >= Math.min(...many) * 0.6
/** Null: the query takes several times, or none, and nobody can say. */
function workingDaysOf(periods: ReadonlyArray<Days>, today: string, days: WorkingDays = USUAL_DAYS): number | null {
  const [time, ...others] = periods
  return time === undefined || others.some(({ from, to }) => from !== time.from || to !== time.to) ? null : workingDaysIn(time, today, days) || null
}

/**
 * The question speaks of working days, and the query takes every day of the week alike. `numbers`: what the map says of the numbers in it, which may know them by themselves. That the query calls its own
 * column `turnover_per_workday` says nothing: under that name came the turnover of each day on which there was one, a Sunday among them.
 */
export function takesEveryDay(question: string, query: string, periods: ReadonlyArray<Days>, today: string, numbers: readonly string[] = [], said: readonly SaidDays[] = []): boolean {
  if (!speaksOfWorkingDays(question) || LOOKS_AT_THEM.test(query)) return false
  const many = [USUAL_DAYS, ours(said).days].map((days) => workingDaysOf(periods, today, days)).filter((one) => one !== null)
  return !dividesBy(query).some((by) => many.length === 0 || isSoMany(by, many)) && ![withoutOwnNames(query).replaceAll('_', ' '), ...numbers].some(speaksOfWorkingDays)
}

/** The same for the time between two days, which has the weekends in it. */
export const countsEachDay = (question: string, inDays: InDays): boolean => inDays === 'all' && speaksOfWorkingDays(question)

/** The days of the week that a query takes, as digits: `weekday(sent_on) BETWEEN 1 AND 5` is 12345. Null where it says it in another way, or has a line for each of the seven. */
function weekIn(query: string): string | null {
  const [, without, from, to, not, list, most] = /\bweekday\s*\([^()]*\)\s*(?:(not\s+)?between\s*(\d)\s*and\s*(\d)|(not\s+)?in\s*\(([\d,\s]+)\)|(<=?\s*\d))/i.exec(query) ?? []
  const has = (day: number): boolean => {
    if (from !== undefined) return (day >= Number(from) && day <= Number(to)) === (without === undefined)
    if (list !== undefined) return list.split(',').map(Number).includes(day) === (not === undefined)
    return most !== undefined && (most.startsWith('<=') ? day <= Number(most.slice(2)) : day < Number(most.slice(1)))
  }
  return from === undefined && list === undefined && most === undefined ? null : [1, 2, 3, 4, 5, 6, 7].filter(has).join('')
}
const weekOf = ({ week }: WorkingDays): string => WEEKDAYS.flatMap((day, at) => (week.includes(day) ? [at + 1] : [])).join('')
const endOf = ({ to }: Days, today: string): string => (to < today ? to : today)
/** The days of these times, up to today at the latest, that would be working days and are none. */
const freeIn = (times: readonly Days[], today: string, days: WorkingDays): string[] =>
  countedDays(writeWorkingDays(days)).free.filter((day) => times.some((time) => day >= time.from && day <= endOf(time, today)))

/** Which days the query took for working days, as the card says it. Somebody who divides by less than there are has left days out, and nobody knows which. */
export function sayDaysTaken(question: string, query: string, periods: ReadonlyArray<Days>, today: string, said: readonly SaidDays[] = []): string | null {
  // what counts them itself says so
  if (!speaksOfWorkingDays(question) || /\bworking_days(?:_between)?\s*\(/i.test(query)) return null
  const { days, of } = ours(said)
  const isDividedBy = (counted: WorkingDays): boolean => { const many = workingDaysOf(periods, today, counted); return dividesBy(query).some((by) => by === many) }
  const week = weekIn(query)
  if (of !== null && (isDividedBy(days) || (week === weekOf(days) && periods.length > 0 && freeIn(periods, today, days).every((day) => query.includes(day))))) return notesOfWorkingDays([of])[0]!
  return week === weekOf(USUAL_DAYS) || isDividedBy(USUAL_DAYS) ? MONDAY_TO_FRIDAY : null
}

/** How many working days there are, up to today at the latest. */
export function workingDaysIn(time: Days, today: string, days: WorkingDays = USUAL_DAYS): number {
  const [counted, last] = [writeWorkingDays(days), endOf(time, today)]
  const before = new Date(Date.parse(time.from) - 86_400_000).toISOString().slice(0, 10)
  return last < time.from ? 0 : numberOfWorkingDay(counted, last) - numberOfWorkingDay(counted, before)
}

/** How many days there are, up to today at the latest. */
const daysIn = (time: Days, today: string): number => Math.max(0, (Date.parse(endOf(time, today)) - Date.parse(time.from)) / 86_400_000 + 1)

/** "How many working days lie between order and delivery?" is no number to divide, whatever it is counted in. What counts days hears of its own function (`byEachDay`), and of hours and minutes only the card says that every day counts. */
export const LASTS = /\b(?:days|weeks|hours|minutes)_between\s*\(|\bdatediff\s*\(/i

/** "Per day" and "each working day", and not "on working days" or "how many days". */
const A_DAY = new RegExp([
  String.raw`(?<![\p{L}\p{M}])(?:(?:per|an?|each|every) (?:single |calendar )?(?:(?:working|business|work)[\s-]?)?day|per (?:working|business|work)[\s-]?day|daily|(?:pro|je|jeden) (?:arbeits|werk|kalender)?tag|(?:arbeits)?täglich(?:e[nrsm]?)?|(?:par|chaque) jour|quotidien(?:ne)?s?|(?:por|al|cada) d[ií]a|diari[oa]s?|(?:ao|cada) dia|(?:al|ogni|per) giorno|giornalier[oaie]|per (?:werk)?dag|dagelijkse?)(?![\p{L}\p{M}])`,
  '(?:日|営業日|稼働日|平日)(?:あたり|当たり|ごと|毎)|毎日|每(?:个|個)?(?:工作|营业|營業)?[日天]|하루(?:에| ?평균)?|일평균|(?:영업일|근무일|평일|일) ?(?:당|별)|प्रति ?(?:कार्य ?)?दिवस|प्रतिदिन|हर दिन|(?:في|كل) ?(?:ال)?يوم|يومي',
].join('|'), 'iu')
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
export function perDay(what: PerDay, question: string, days: string | undefined, today: string, said: readonly SaidDays[] = []): string {
  const [time, other] = [...timesOf(days).values()]
  const isWorking = speaksOfWorkingDays(question)
  const many = time === undefined || other !== undefined ? 0 : isWorking ? workingDaysIn(time, today, ours(said).days) : daysIn(time, today)
  const all = many === 0 ? `Divide the number of the whole time by how many days it has${isWorking ? ', so write / working_days()' : ''}` : `From ${time!.from} to ${endOf(time!, today)} there are ${many} ${isWorking ? calledBy(said) : 'days'}: divide the number of the whole time by them, so write / ${isWorking ? 'working_days()' : `${many}.0`}`
  return what.by === 'rows'
    ? `The question asks for how much there is per day, and query gives the mean of each row, because it divides by how many rows there are. ${all}. When the question does ask for the mean of a row, count again as it is.`
    : `query divides by the days on which there is a row: ${what.by === 'days' ? `count(DISTINCT ${what.day})` : `a line for each ${what.day}`} leaves out every day on which nothing happened, and with them it is less per day. ${all}. When only the days with a row are meant, count again as it is: the card says so.`
}

/** For a model that asks back what a working day is, or gives up because of it. Null: the map has two kinds of them, and which one is meant is worth asking. */
export function whatTheyAre(said: readonly SaidDays[] = []): string | null {
  const { of } = ours(said)
  if (of === null && said.length > 0) return null
  return `${of === null ? 'Working days are Monday to Friday here. The card says so, and that holidays are among them, so nothing is open there.' : `"${of.title}" of the map says what a working day is: ${sayWorkingDays(of)}. So nothing is open there.`} For how much there is per working day, divide the number of the whole time by working_days(), which counts ${of === null ? 'Monday to Friday' : 'them'}, and not by the days on which there is a row. For a time from one day to another, write working_days_between(first_day, last_day). So count it. When something else is open, say the same again.`
}

/** So many days may be named in a query. */
const MOST_NAMED = 60
/** For the model. `days`: the times of the answer as it says them. */
export function withoutWeekends(days: string | undefined, today: string, said: readonly SaidDays[] = []): string {
  const { days: working, of } = ours(said)
  const times = [...timesOf(days).values()]
  const [time, other] = times
  const many = time === undefined || other !== undefined ? 0 : workingDaysIn(time, today, working)
  const free = freeIn(times, today, working)
  const isNamed = times.length > 0 && free.length <= MOST_NAMED
  const inWeek = of === null ? 'BETWEEN 1 AND 5' : `IN (${[...weekOf(working)].join(', ')})`
  const without = isNamed && free.length > 0 ? ` AND that_day NOT IN (${free.map((day) => `'${day}'`).join(', ')})` : ''
  const known = of === null
    ? 'Working days are Monday to Friday: the card says so, and that holidays are among them, so do not ask back what a working day is.'
    : `"${of.title}" of the map: ${sayWorkingDays(of)}. So do not ask back what a working day is.`
  return `The question speaks of working days, and query takes Saturdays and Sundays like every other day. For how much there is of something per working day, divide by working_days(): SELECT count(*) / working_days() AS per_day. It counts them in the time of each line, such as each month of GROUP BY date_trunc('month', that_day), up to today${many === 0 ? '' : `, and from ${time!.from} to ${endOf(time!, today)} there are ${many} ${calledBy(said)}`}. Leave none of it out for its day of the week. For a line for each working day, or for what happened on them alone, write weekday(that_day) ${inWeek}${without} into WHERE. ${known} When every day is meant, count again as it is.`
}
/** What the model hears of a time between two days. */
export const byEachDay = (question: string, inDays: InDays, said: readonly SaidDays[]): string | null =>
  countsEachDay(question, inDays)
    ? `The question speaks of working days, and query counts each day, also Saturdays, Sundays and public holidays. ${tellWorkingDays(said)} A number of the company that counts each day does not answer it either: work it out from its two days. Only when the person wants each day after all, count again as it is.`
    : null
