/**
 * The days on which a company works, for the questions that count them (docs/agents/questions.md, "How many working days"). A word of the map says them once. Where no word does, Monday to Friday count,
 * and every answer says that no public holiday was left out.
 */
import { nameOfPlace } from '../holidays/index.ts'
import { type Weekday, WEEKDAYS } from '../work-times/index.ts'
import { daysCounted, type SaidDays, type WorkingDays } from './days.ts'

const DAY_NAMES: Readonly<Record<Weekday, string>> = { mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday' }
const LIST = new Intl.ListFormat('en')
/** "Monday to Friday", or "Monday to Thursday and Saturday". */
function inWeek(week: readonly Weekday[]): string {
  const at = WEEKDAYS.flatMap((day, index) => (week.includes(day) ? [index] : []))
  const runs: number[][] = []
  for (const one of at) { const last = runs.at(-1); if (last?.at(-1) === one - 1) last.push(one); else runs.push([one]) }
  const named = (index: number): string => DAY_NAMES[WEEKDAYS[index]!]
  return LIST.format(runs.flatMap((run) => (run.length > 2 ? [`${named(run[0]!)} to ${named(run.at(-1)!)}`] : run.map(named))))
}
/** "Monday to Friday, without the public holidays of Germany, Berlin (de-be) and without 2 days on which the company is closed". */
export function sayWorkingDays({ week, holidays, closed }: WorkingDays): string {
  const without = [...(holidays === null ? [] : [`without the public holidays of ${nameOfPlace(holidays).en} (${holidays})`]), ...(closed.length === 0 ? [] : [`without ${closed.length === 1 ? 'one day' : `${closed.length} days`} on which the company is closed`])]
  return [inWeek(week), ...(without.length === 0 ? [] : [without.join(' and ')])].join(', ')
}

const NOT_SAID = 'The map does not say which days of the company are working days'
export const NO_HOLIDAYS = 'Working days are Monday to Friday here, and public holidays are counted like them: the company map does not say on which days nobody works.'
/** Beside an answer: which days were counted. */
export const notesOfWorkingDays = (counted: ReadonlyArray<SaidDays | null>): string[] =>
  [...new Set(counted.map((one) => (one === null ? NO_HOLIDAYS : `Working days are counted as "${one.title}" says: ${sayWorkingDays(one)}.`)))]

/** What is wrong with a question for working days where the words of the map do not agree, or where it names one that is none of them. */
export function whyNoWorkingDays(named: string | null, said: readonly SaidDays[]): string {
  const ways = said.slice(0, 6).map((one) => `"${one.title}" (${sayWorkingDays(one)})`).join(', and ')
  if (said.length === 0) return `${NOT_SAID}, so there is none to name. Write working_days_between(first_day, last_day): Monday to Friday count then.`
  const example = `working_days_between(first_day, last_day, '${said[0]!.title.replaceAll("'", "''")}')`
  return named === null ? `The map has more than one kind of working days: ${ways}. Name the one that is meant: ${example}.` : `"${named}" is none of the working days of the map. There is ${ways}. Write ${example}.`
}

/** What a model is told of it before it writes a query. */
export function tellWorkingDays(said: readonly SaidDays[] = []): string {
  const write = 'For a time in working days write working_days_between(first_day, last_day): from Friday to Monday it is 1, and the first day does not count. days_between counts Saturdays, Sundays and holidays too.'
  const [first] = said
  if (first === undefined) return `${write} ${NOT_SAID}: Monday to Friday count, and no public holiday is left out.`
  if (daysCounted(said, null) !== null) return `${write} "${first.title}": ${sayWorkingDays(first)}.`
  return `${write} There is more than one kind, so name one as the third value: ${said.slice(0, 6).map((one) => `'${one.title.replaceAll("'", "''")}' (${sayWorkingDays(one)})`).join(', ')}.`
}

const IN_OTHER_WORDS = new RegExp([
  '(?<![\\p{L}\\d])(?:', [
    '(?:working|business|work)[ -]?days?', '(?:arbeits|werk)täglich', 'week[ -]?days', '(?:arbeits|werk|geschäfts|geschaefts|bank)tag(?:en?|es|s)?', 'jours? (?:ouvr(?:é|e|able)s?|de travail|de semaine)', 'd(?:í|i)as? (?:h(?:á|a)bil(?:es)?|laborables?|(?:ú|u)til|(?:ú|u)teis)',
    'giorn[oi] (?:lavorativ[oi]|feriali?|di lavoro)', 'dni(?:a|ach)? (?:robocz\\p{L}+)', 'werkdag(?:en)?', 'pracovn\\p{L}+ dn\\p{L}+', 'arbetsdag(?:ar|en)?', 'vardag(?:ar|en)?', 'arbejdsdag(?:e|en)?', 'hverdag(?:e|en)?', 'arbeidsdag(?:er|en)?', 'virkedag(?:er|en)?',
    'arkip(?:ä|a)iv\\p{L}*', 'ty(?:ö|o)p(?:ä|a)iv\\p{L}*', 'munkanap\\p{L}*', 'zile? lucr(?:ă|a)to\\p{L}+', 'рабоч\\p{L}+ (?:дн|ден)\\p{L}*', 'робоч\\p{L}+ (?:дн|ден)\\p{L}*',
  ].join('|'), ')(?!\\p{L})|営業日|營業日|营业日|平日|稼働日|영업일|근무일|평일|工作日|工作天|कार्य[ -]?दिवस|कामकाजी (?:दिन|दिवस)|(?:يوم|يومي|يومين|[أا]يام) (?:ال)?عمل(?!\\p{L})',
].join(''), 'iu')
/** Whether somebody speaks of working days, and not of the seven days of a week ("which weekday has the most orders?"), in the languages of the product and some more. It only brings a hint for the model and a sentence for the person, and decides nothing. */
export const speaksOfWorkingDays = (text: string): boolean => IN_OTHER_WORDS.test(text.normalize('NFC'))
