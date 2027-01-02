/**
 * The year and the month as two columns, as the tables of nearly every bookkeeping have them: `GJAHR` and `MONAT`, `fiscal_year` and `period` (#2481). Such a pair says of which month a balance is, as
 * a day does at the end of the month. Only a column that is called so and nothing else is one: the year in which a machine was built is none.
 */
import type { Expr } from '../expr/tree.ts'
import type { ObjectField } from '../schema/objects.ts'
import { spaced, wordsOf } from './words.ts'

const setOf = (words: string): ReadonlySet<string> => new Set(words.split(/\s+/).filter(Boolean))
const YEARS = setOf('year years yr jahr geschaftsjahr geschaeftsjahr wirtschaftsjahr buchungsjahr gjahr lfgja annee an exercice ano ejercicio exercicio anno esercizio')
/** A year that can begin in July, and its first month is then July. */
const OF_A_COMPANY = setOf('fiscal fy fiscalyear geschaftsjahr geschaeftsjahr wirtschaftsjahr buchungsjahr gjahr lfgja exercice ejercicio exercicio esercizio fiscale fiscal period periode perio poper buper lfmon buchungsperiode periodo')
const PARTS: ReadonlyArray<readonly [unit: 'month' | 'quarter' | 'week', words: ReadonlySet<string>]> = [
  ['month', setOf('month mth monat buchungsmonat lfmon mois mes mese period periode perio poper buper buchungsperiode periodo')],
  ['quarter', setOf('quarter qtr quartal trimestre')],
  ['week', setOf('week wk woche kw kalenderwoche semaine semana settimana')],
]
/** Both in one number: 202612. */
const WHOLE = setOf('yearmonth yyyymm jahrmonat calmonth spmon fiscper fiscperiod anneemois anomes annomese yearweek yyyyww jahrwoche')
const BESIDE = setOf('fiscal calendar posting accounting reporting business fy no nr num number nummer id key code of the de du des del della dell fiscale comptable contable contabil contabile')
const DENSE = { year: /^(?:会計|회계|会计)?(?:年度?|연도|년도)$/, part: /^(?:会計|회계|会计)?(?:月度?|월|期間|기간|期间|会計期間|会计期间)$/, whole: /^(?:年月|연월|년월)$/ }

type Kind = 'year' | 'month' | 'quarter' | 'week' | 'whole'
function kindOf(name: string, title: string | undefined): Kind | null {
  const words = wordsOf(spaced(name))
  const rest = words.filter((word) => !BESIDE.has(word))
  const found = rest.map((word): Kind | null => (WHOLE.has(word) ? 'whole' : YEARS.has(word) ? 'year' : (PARTS.find(([, own]) => own.has(word))?.[0] ?? null)))
  if (found.length === 1 && found[0]) return found[0]
  if (found.length === 2 && found.includes('year') && found.some((one) => one !== null && one !== 'year' && one !== 'whole')) return 'whole'
  if (found.length === 0 && words.includes('fy')) return 'year'
  const said = (title ?? '').replace(/\s/g, '')
  return DENSE.whole.test(said) ? 'whole' : DENSE.year.test(said) ? 'year' : DENSE.part.test(said) ? 'month' : null
}

/** A column that says by itself to which year of the company a row belongs, so that nobody has to know when that year begins: `fiscal_year`, `GJAHR`, 会計年度. */
export function isYearOfCompany(name: string, title?: string): boolean {
  const kind = kindOf(name, title ?? name)
  return (kind === 'year' || kind === 'whole') && (wordsOf(spaced(name)).some((word) => OF_A_COMPANY.has(word)) || /^(?:会計|회계|会计)/.test((title ?? name).replace(/\s/g, '')))
}

/** `names`: the year before its part, or the one column that says both. */
export interface KeptPeriods {
  names: string[]
  unit: 'month' | 'quarter' | 'week' | 'year' | 'period'
  /** They are numbers, so that a program knows which one is the last. As texts "9" comes after "12". */
  isInOrder: boolean
  /** Its first month is January, as far as the names say it. */
  isOfCalendar: boolean
}
const isNumber = (field: ObjectField | undefined): boolean => field?.type === 'integer' || (field?.type === 'string' && field.format === 'decimal')
const isText = (field: ObjectField | undefined): boolean => field?.type === 'string' && field.format === undefined

/** Which of these columns say the month of a row. Null: none of them, or nobody can tell which. */
export function periodsIn(names: readonly string[], fields: Readonly<Record<string, ObjectField>>): KeptPeriods | null {
  const all = names.flatMap((name) => { const kind = isNumber(fields[name]) || isText(fields[name]) ? kindOf(name, fields[name]!.title) : null; return kind ? [{ name, kind }] : [] })
  const of = (...kinds: Kind[]): string[] => all.filter(({ kind }) => kinds.includes(kind)).map(({ name }) => name)
  const [wholes, years, parts] = [of('whole'), of('year'), of('month', 'quarter', 'week')]
  const found = wholes.length === 1 ? wholes : wholes.length === 0 && years.length <= 1 && parts.length <= 1 ? [...years, ...parts] : []
  if (found.length === 0) return null
  const last = all.find(({ name }) => name === found.at(-1))!.kind
  return {
    names: found, unit: last === 'whole' ? 'period' : last, isInOrder: found.every((name) => isNumber(fields[name])),
    isOfCalendar: years.length === 1 && found.every((name) => !wordsOf(spaced(name)).some((word) => OF_A_COMPANY.has(word))),
  }
}

const SPOT = { from: 0, to: 0 }
const whole = (value: number): Expr => ({ kind: 'literal', type: 'whole', value: String(value), ...SPOT })
/** One number that grows with the time: 202612 for a year and a month. */
export function orderOf([first, second]: readonly Expr[]): Expr {
  return second === undefined ? first! : { kind: 'math', op: '+', left: { kind: 'math', op: '*', left: first!, right: whole(100), ...SPOT }, right: second, ...SPOT }
}
/** The same number for a day. Null: the names do not say of which year it is one, or how its weeks are counted. */
export function orderAt({ unit, names, isOfCalendar }: KeptPeriods, day: string): Expr | null {
  if (!isOfCalendar) return null
  const [year, month] = day.split('-').map(Number) as [number, number]
  if (names.length === 1) return unit === 'year' ? whole(year) : null
  return unit === 'month' ? whole(year * 100 + month) : unit === 'quarter' ? whole(year * 100 + Math.ceil(month / 3)) : null
}
