/**
 * The year by which a company counts, when it does not begin in January (docs/agents/questions.md, "A year that does not begin in January"). Somebody says it once, in a word of the map, and the
 * program knows the days of each of these years and of its quarters. Where nobody has said it, the agent hears so, and never takes the year of the calendar in its place.
 */
import type { MapWord } from '../schema/words.ts'
import type { AskableTable } from './askable.ts'
import { isYearOfCompany } from './kept-periods.ts'
import { businessYearAt, type BusinessYear, callYear, type Days, isOfBusinessYear, nameOfUnit, periodOf, unitAround, yearsCalled } from './periods.ts'

/** A word of the map that says when the year begins. */
export interface SaidYear extends BusinessYear {
  /** Of the word. */
  id: string
  title: string
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'] as const
const monthOf = ({ begins }: Pick<BusinessYear, 'begins'>, by = 0): string => MONTHS[(begins + 11 + by) % 12]!

/** What the words of a map say of the year of the company. */
export const yearsSaid = (words: Readonly<Record<string, Pick<MapWord, 'title' | 'business_year'>>>, isInUse: (id: string) => boolean): SaidYear[] =>
  Object.entries(words).flatMap(([id, { title, business_year: year }]) => (year && isInUse(id) ? [{ id, title, begins: year.begins_in, calledAfter: year.called_after ?? null }] : []))

/** The year that counts: null where nobody has said it, or where two words say different things. One that leaves open how the year is called says nothing against one that tells it. */
export function yearOf(said: readonly SaidYear[] = []): BusinessYear | null {
  const [begins, called] = [new Set(said.map((one) => one.begins)), new Set(said.flatMap(({ calledAfter }) => calledAfter ?? []))]
  return begins.size === 1 && called.size <= 1 ? { begins: [...begins][0]!, calledAfter: [...called][0] ?? null } : null
}

const sayYear = ({ title, begins, calledAfter }: SaidYear): string => `"${title}" says that it begins in ${monthOf({ begins })}${calledAfter === null || begins === 1 ? '' : ` and is called after the year in which it ${calledAfter === 'end' ? 'ends' : 'begins'}`}`
/** Two words of the map against each other, in a sentence. */
export const yearsDiffer = (said: readonly SaidYear[]): string => `The words of the map say different things about the business year: ${said.slice(0, 3).map(sayYear).join(', and ')}.`
const ASK_FOR_DAYS = "Ask the person from when to when it goes, and write its days then, such as '2025-10 to 2026-09'. Never take the calendar year for it without a word about that."

/** Why words that speak of a business year name no days. Null: they do not speak of one, or something else is wrong with them. */
export function whyNoYear(words: string, today: string, said: readonly SaidYear[] = []): string | null {
  const year = yearOf(said)
  if (!isOfBusinessYear(words) || periodOf(words, today, year) !== null) return null
  // written in such a way that they name no days in any company
  if (([{ begins: 10, calledAfter: 'end' }, { begins: 1, calledAfter: null }] as const).every((any) => periodOf(words, today, any) === null)) return null
  if (said.length === 0) return `The map does not say when the business year of the company begins, so nobody knows these days. ${ASK_FOR_DAYS}`
  if (year === null) return `${yearsDiffer(said)} ${ASK_FOR_DAYS}`
  const both = yearsCalled(words, year).map((first) => ({ name: callYear(first, year), days: periodOf(`business year ${callYear(first, year)}`, today, year) }))
  if (both.length < 2) return null
  return `This can be the business year ${both.map(({ name, days }) => `${name}${days ? ` (${days.from} to ${days.to})` : ''}`).join(' or ')}: the map does not say whether a year is called after the one in which it begins or the one in which it ends. Write ${both.map(({ name }) => `'business year ${name}'`).join(' or ')}, and say in the answer which one you took.`
}

const IN_OTHER_WORDS = new RegExp([
  '(?<![\\p{L}\\d])(?:', [
    'fy(?:[ -]?\\d{2,4})?', 'gj[ -]?\\d{2,4}', '(?:business|fiscal|financial|accounting|tax)[ -]years?', "(?:business|fiscal) (?:year'?s )?quarters?", 'gesch(?:ä|ae)fts(?:halb)?jahr(?:e[sn]?|s)?', '(?:wirtschafts|fiskal|bilanz)jahr(?:e[sn]?|s)?', 'gesch(?:ä|ae)ftsquartal(?:e[sn]?|s)?',
    'ann(?:é|e)es? (?:fiscale|comptable|budg(?:é|e)taire)s?', 'exercices? (?:comptable|fiscal|social|en cours|clos|précédent|\\d{4})', '(?:dernier|cet|prochain) exercice', 'a(?:ñ|n)os? (?:fiscal|contable|econ(?:ó|o)mico)(?:es|s)?', 'ejercicios? (?:fiscal|contable|econ(?:ó|o)mico|social|en curso|actual|anterior|pasado|\\d{4})(?:es|s)?', '(?:este|último|próximo) ejercicio',
    'ann[oi] (?:fiscal[ei]|contabil[ei])', 'esercizi[oi]? (?:fiscal[ei]|contabil[ei]|social[ei]|in corso|corrente|precedente|\\d{4})', "(?:quest['’]|scorso |ultimo |prossimo )esercizio", 'anos? (?:fiscal|fiscais|cont(?:á|a)bil)', 'exerc(?:í|i)cios? (?:fiscal|fiscais|social|cont(?:á|a)bil|atual|corrente|anterior|passado|\\d{4})', '(?:[dn]?este|último|próximo) exerc(?:í|i)cio', 'boekja(?:ar|ren)', 'fiscale? ja(?:ar|ren)',
    'rok(?:u|iem)? (?:obrotow|fiskaln|finansow)\\p{L}+', '(?:ü|u)zleti (?:é|e)v\\p{L}*', 'p(?:é|e)nz(?:ü|u)gyi (?:é|e)v\\p{L}*', '(?:hospod(?:á|a)(?:ř|r)sk|fisk(?:á|a)ln)\\p{L}+ ro[kc]\\p{L}*', 'regnskabs(?:å|a)r\\p{L}*', 'r(?:ä|a)kenskaps(?:å|a)r\\p{L}*',
    '(?:финансов|хозяйственн)\\p{L}+ год\\p{L}*',
  ].join('|'), ')(?!\\p{L})|(?:会計|事業|営業)?年度|회계 ?연도|사업 ?연도|회기|[今来當当]期(?!待)|通期|(?<!\\d)\\d{1,2}月期(?!間)|(?:前|[上下])期(?=[のにはと])|财年|財年|(?:财政|財政|会计|會計|财务|財務|营业|營業)年度|वित्त(?:ीय)? ?(?:वर्ष|साल|तिमाही)|कारोबारी (?:साल|वर्ष)|(?:سنة|السنة|للسنة|سنوات|عام|العام|للعام|ربع|الربع) (?:ال)?مالي(?:ة)?(?!\\p{L})',
].join(''), 'iu')
/** Whether somebody asks for the year of a company, in the languages of the product and some more. It only brings a hint for the model, and decides nothing. */
export const speaksOfYear = (text: string): boolean => IN_OTHER_WORDS.test(text.normalize('NFC'))

const IN_QUOTES = /'[^']*'/g
/** A query that goes by a column with the year of the company, such as `fiscal_year = 2026`. Its rows say it, and no days are needed. */
export const usesYearOfCompany = (query: string): boolean => (query.replace(IN_QUOTES, ' ').match(/[\p{L}_][\p{L}\p{N}_]*/gu) ?? []).some((name) => isYearOfCompany(name))
/** The tables whose rows say it. */
const withYear = (tables: ReadonlyArray<Pick<AskableTable, 'name' | 'fields'>>): string[] => tables.flatMap(({ name: table, fields }) => Object.entries(fields).filter(([name, { title }]) => isYearOfCompany(name, title)).map(([name]) => `${table}.${name}`))

/** What a model is told of it before it writes a query. `tables`: those that it sees. */
export function tellYear(said: readonly SaidYear[] = [], tables: ReadonlyArray<Pick<AskableTable, 'name' | 'fields'>> = []): string {
  const columns = withYear(tables).slice(0, 4)
  const own = columns.length === 0 ? '' : `Each row of these says its business year itself: ${columns.join(', ')}. A question about their rows goes by this column, such as WHERE or GROUP BY ${columns[0]}, and nobody has to be asked when the year begins. `
  return `${own}${ofDays(said)}`
}
function ofDays(said: readonly SaidYear[]): string {
  const year = yearOf(said)
  if (year === null) return `${said.length === 0 ? 'The map does not say when the business year of the company begins.' : yearsDiffer(said)} When the person speaks of a business, fiscal or financial year, ask them from when to when it goes, unless they have said it, and write its days: during('2025-10 to 2026-09'). Never take the calendar year for it without a word about that.`
  const title = said[0]!.title
  if (year.begins === 1) return `"${title}": the business year of the company is the year of the calendar.`
  return [
    `"${title}": the business year of the company goes from the first of ${monthOf(year)} to the end of ${monthOf(year, 11)}. When the person speaks of it, of a fiscal or financial year or of a quarter of one, write during('this business year'), and in the same way 'last business year', 'last business year to date', 'this business quarter', 'last business year q3', 'business year 2025/26' and 'business year 2025/26 q1'.`,
    ...(year.calledAfter === null ? [] : [`'Business year 2026' is the one that ${year.calledAfter === 'end' ? 'ends' : 'begins'} in 2026.`]),
    "Without 'business' in front, 'this year' and 'last quarter' are those of the calendar.",
  ].join(' ')
}

const isOwnQuarter = (year: BusinessYear): boolean => (year.begins - 1) % 3 !== 0
const RELATIVE_QUARTER = /\b(?:this|current|last|previous|past|next)\b.*\bquarters?\b/
/**
 * What somebody would take for a time of the company and is one of the calendar: "last quarter" where the quarters of the company are other ones, and groups by year over a business year. And how the
 * quarters of the calendar are called that stand in a business year. `parts`: the days by which the lines are split.
 */
export function aboutYear(periods: ReadonlyArray<Days & { words: string }>, parts: readonly string[], today: string, said: readonly SaidYear[] = []): string[] {
  const year = yearOf(said)
  if (year === null || year.begins === 1) return []
  const isOwn = isOwnQuarter(year)
  const ofCalendar = isOwn ? periods.filter(({ words }) => !isOfBusinessYear(words) && RELATIVE_QUARTER.test(words.toLowerCase())) : []
  const ofCompany = periods.filter(({ words }) => isOfBusinessYear(words))
  const notes = [...new Map(ofCalendar.map((one) => [one.words, one])).values()].flatMap(({ words }) => {
    const own = periodOf(words.toLowerCase().replace(/\bquarter/, 'business quarter'), today, year)
    return own === null ? [] : [`"${words}" is counted by the calendar here. The business year of the company begins in ${monthOf(year)}, and by that it would be ${own.from} to ${own.to}.`]
  })
  if (ofCompany.length === 0) return notes
  const ofYears = parts.includes('year')
  if (ofYears || (isOwn && parts.some((part) => part === 'quarter' || part === 'quarter_of_year'))) notes.push(`The lines are split by ${ofYears ? 'years' : 'quarters'} of the calendar, and the business year of the company begins in ${monthOf(year)}, so these are not its ${ofYears ? 'years' : 'quarters'}.`)
  else if (parts.includes('quarter')) {
    const first = Math.min(...ofCompany.map(({ from }) => businessYearAt(from, year)))
    const last = Math.max(...ofCompany.map(({ to }) => businessYearAt(to, year)))
    for (let one = first; one <= Math.min(last, first + 2); one++) {
      const quarters = [1, 2, 3, 4].flatMap((quarter) => { const days = periodOf(`business year ${callYear(one, year)} q${quarter}`, today, year); return days ? [`${nameOfUnit(unitAround(days.from, 'quarter')!.from, 'quarter')} is its quarter ${quarter}`] : [] })
      notes.push(`The business year ${callYear(one, year)} begins in ${monthOf(year)}: ${quarters.join(', ')}.`)
    }
  }
  return notes
}
