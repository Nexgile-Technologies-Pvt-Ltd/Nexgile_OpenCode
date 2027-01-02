/**
 * "How many jobs do we finish per working day in December?" came as the jobs for each of the 28 days on which one was finished, Saturdays and Sundays among them: 6.04, where 169 jobs in 23 days from Monday
 * to Friday are 7.35 (#2557). How many of these days a time has is a matter of a program. Which of them were holidays nobody has said.
 */
import type { Days } from '@nexgile/agent-spec/asked'
import { timesOf } from './time-before.ts'

/** "Which weekday has the most orders?" and "by weekday" are about all seven of them, and "on weekdays" is not. */
const WORKING_DAY = new RegExp([
  String.raw`(?<![\p{L}\p{M}])(?:(?:working|business|work)[\s-]?days?|weekdays|(?:arbeits|werk)tage?[ns]?|arbeitstäglich|jours? (?:ouvrés?|ouvrables?)|werkdag(?:en)?|d[ií]as? (?:laborables?|h[áa]bil(?:es)?|[úu]teis|[úu]til)|giorn[oi] (?:lavorativ[oi]|feriali?))(?![\p{L}\p{M}])`,
  '営業日|平日|稼働日|工作日|营业日|營業日|영업일|평일|근무일|कार्य ?दिवस|أيام العمل|يوم عمل',
].join('|'), 'iu')
export const speaksOfWorkingDays = (text: string): boolean => WORKING_DAY.test(text)
/** The query looks at the day of the week, or divides by a number that somebody has written into it. */
const KNOWS_THEM = /\bweekday\s*\(|\/\s*\(?\s*\d/i

/** The question speaks of working days, and the query takes every day of the week alike. `numbers`: what the map says of the numbers in it, which may know them by themselves. */
export const takesEveryDay = (question: string, query: string, numbers: readonly string[] = []): boolean =>
  speaksOfWorkingDays(question) && !KNOWS_THEM.test(query) && ![query.replaceAll('_', ' '), ...numbers].some(speaksOfWorkingDays)

/** `GROUP BY weekday(sent_on)` has all seven days. */
const ONLY_THEM = /\bweekday\s*\([^()]*\)\s*(?:between\s+1\s+and\s+5\b|<=\s*5\b|<\s*6\b|in\s*\(\s*1\s*,\s*2\s*,\s*3\s*,\s*4\s*,\s*5\s*\)|not\s+in\s*\(\s*6\s*,\s*7\s*\)|not\s+between\s+6\s+and\s+7\b)/i
/** The query does take Monday to Friday: it looks at the day of the week, or divides by how many there are. Somebody who divides by less has left holidays out, and nobody knows which. */
export function takesMondayToFriday(question: string, query: string, periods: ReadonlyArray<Days>, today: string): boolean {
  if (!speaksOfWorkingDays(question)) return false
  const [time, other] = periods
  const by = /\/\s*\(?\s*(\d+(?:\.\d+)?)/.exec(query)?.[1]
  return ONLY_THEM.test(query) || (by !== undefined && time !== undefined && other === undefined && Number(by) === workingDaysIn(time, today))
}

/** How many days from Monday to Friday there are, up to today at the latest. */
export function workingDaysIn({ from, to }: Days, today: string): number {
  const last = Date.parse(to < today ? to : today)
  let found = 0
  for (let day = Date.parse(from); day <= last; day += 86_400_000) if (![0, 6].includes(new Date(day).getUTCDay())) found++
  return found
}

/** "How many working days lie between order and delivery?" is no number to divide, and nothing in a query takes the weekends out of it: then only the card says that every day counts. */
export const LASTS = /\b(?:days|weeks|hours|minutes)_between\s*\(|\bdatediff\s*\(/i

/** For the model. `days`: the times of the answer as it says them. */
export function withoutWeekends(days: string | undefined, today: string): string {
  const [time, other] = [...timesOf(days).values()]
  const many = time === undefined || other !== undefined ? 0 : workingDaysIn(time, today)
  return `The question speaks of working days, and query takes Saturdays and Sundays like every other day. For how much there is of something per working day, divide the number of the whole time by them${many === 0 ? '' : `: from ${time!.from} to ${time!.to < today ? time!.to : today} there are ${many} days from Monday to Friday, so write / ${many}.0`}, and leave none of it out for its day of the week. For a line for each working day, or for what happened on them alone, write weekday(that_day) BETWEEN 1 AND 5 into WHERE. Working days are Monday to Friday: the card says so, and that holidays are among them, so do not ask back what a working day is. When every day is meant, count again as it is.`
}
