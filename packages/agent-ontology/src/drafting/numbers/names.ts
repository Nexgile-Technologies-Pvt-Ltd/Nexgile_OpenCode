/** What a number is called where somebody counts it today: `UMSATZ_EUR` is "Umsatz" in euros. */
import { singular, wordsOf } from '../../from-sql/names.ts'

const CURRENCIES = new Set('aed ars aud brl cad chf clp cny cop czk dkk egp eur gbp hkd huf idr ils inr jpy krw mxn myr ngn nok nzd pen php pln qar ron rub sar sek sgd thb try twd uah usd vnd zar'.split(' '))
const UNITS: Readonly<Record<string, string>> = { pct: '%', percent: '%', percentage: '%', proz: '%', prozent: '%', hours: 'hours', hrs: 'hours', stunden: 'hours', std: 'hours', days: 'days', tage: 'days', minutes: 'minutes', minuten: 'minutes' }
/** They say how it is worked out, and not what. */
const GENERAL = new Set('count cnt anzahl anz total totals sum summe gesamt wert value val amount betrag number num nr qty quantity menge avg average mean mittel schnitt durchschnitt ratio share anteil rate quote result ergebnis n x y col column field kpi metric'.split(' '))
/** They say what kind of table it is, and by which time it counts. */
const OF_A_PLACE = new Set('v vw view views usp sp fn ufn udf tvf proc procedure func function get calc fill load refresh rep rpt report reports bericht auswertung stat stats statistik kpi kpis dash dashboard agg sum summary fact dim mart dwh bi month months monthly monat monate monatlich year years yearly annual jahr jahre week weekly woche wochen day days daily tag tage quarter quartal by per pro je'.split(' '))

export interface Called {
  /** As a person writes it. */
  title: string
  /** "EUR", "%" or "days", when the name ends with it. */
  unit: string | null
  /** The same for `UMSATZ_EUR` and `Umsatz`. Two numbers of one table with the same one are meant to be one. */
  name: string
}

/** `place`: the name of the view, for a column that only says `count`. */
export function calledIn(column: string, place: string | null): Called {
  const words = wordsOf(column)
  const last = words.at(-1) ?? ''
  const unit = CURRENCIES.has(last) ? last.toUpperCase() : UNITS[last] ?? null
  const own = unit !== null && words.length > 1 ? words.slice(0, -1) : words
  const around = own.every((word) => GENERAL.has(word)) && place !== null ? wordsOf(place.slice(place.lastIndexOf('.') + 1)).filter((word) => !OF_A_PLACE.has(word)) : []
  // `@n` in a function that is called `ufn_open`
  const all = [...around.filter((word) => !own.includes(word)), ...(around.length > 0 ? own.filter((word) => word.length > 1) : own)]
  const isShort = all.length === 1 && all[0]!.length <= 3 && column === column.toUpperCase()
  const text = all.join(' ')
  return { title: isShort ? text.toUpperCase() : text === '' ? column : text[0]!.toUpperCase() + text.slice(1), unit, name: all.map(singular).join(' ') }
}

/** The currency that the names of these columns end with, when all that name one name the same. */
export function currencyOf(columns: readonly string[]): string | null {
  const named = new Set(columns.flatMap((column) => { const { unit } = calledIn(column, null); return unit !== null && CURRENCIES.has(unit.toLowerCase()) ? [unit] : [] }))
  return named.size === 1 ? [...named][0]! : null
}

const QUANTITIES = new Set('qty quantity menge anzahl count cnt number pieces stueck stück stk units weight gewicht brgew ntgew kg gross_weight volume volumen hours stunden days tage minutes minuten points punkte score rating percent pct prozent rate'.split(' '))
/** What is added up in this column is no money. */
export const isQuantity = (column: string): boolean => wordsOf(column).some((word) => QUANTITIES.has(word))
const MONEY = new Set('amount net gross price value worth revenue turnover sales cost fee charge total betrag nettobetrag umsatz preis wert erlös kosten netwr netto brutto summe'.split(' '))
export const namesMoney = (column: string): boolean => !isQuantity(column) && wordsOf(column).some((word) => MONEY.has(word))

const SHARES = new Set('ratio percent percentage pct proz prozent prozentsatz steuersatz zinssatz rabattsatz wechselkurs pourcentage porcentaje porcentagem percentuale procent'.split(' '))
const MEANS = new Set('average avg durchschnitt mittelwert moyenne promedio latitude longitude rank rang'.split(' '))
/** A "rate" alone can be what a room costs for a night. */
const RATES = /^(?:tax|vat|discount|exchange|interest|conversion|growth|churn|error|success) rate$/
const SHARES_IN_CJK = /百分比|比率|割合|비율|퍼센트/
/** Each row has one of its own, and all of them together say nothing: a percentage, a ratio, an average, a place on the globe. "percent_fee" and "discount_percent_amount" are amounts. */
export function saysNothingAddedUp(column: string): boolean {
  const words = wordsOf(column)
  if (words.some((word) => MEANS.has(word))) return true
  return (words.some((word, at) => SHARES.has(word) || RATES.test(`${word} ${words[at + 1] ?? ''}`)) || SHARES_IN_CJK.test(column) || column.trim() === '%') && !words.some((word) => MONEY.has(word) && word !== 'net' && word !== 'gross')
}
