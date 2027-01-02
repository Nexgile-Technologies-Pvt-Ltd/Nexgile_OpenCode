/**
 * What the name of a column says about money: that an amount stands there, in which currency it is, and what one unit of that currency is worth. Who drafts the map reads it in the names of a database
 * (`packages/agent-ontology`), and who checks a question reads it in those of the map (`asked/unexplained.ts`).
 */

/** `CustomerOrders2`, `customer orders_2` and `customer-orders2` become customer, orders, 2. */
export function nameWords(name: string): string[] {
  return name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/ß/g, 'ss')
    .replace(/([\p{Ll}\d])(\p{Lu})/gu, '$1 $2')
    .replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, '$1 $2')
    .replace(/(\p{L})(\d)/gu, '$1 $2')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word !== '')
}

/** `waerk`, `WAEHR`, `FCURR`, `currency_code` and `CurrencyIsoCode`. */
export function isCurrency(name: string): boolean {
  const words = name.replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase().split(/[^\p{L}]+/u)
  return words.some((word) => /^(?:[ft]?curr(?:ency|encies)?|cur|ccy|cury|h?waer[ks]?|waehr(?:ung|g)?|währung|whg|wkz|devise|divisa|moneda|moeda|monnaie|munt|valuta|waluta)$/.test(word))
}

/** The codes of currencies that stand in names, such as `UMSATZ_EUR`. */
export const CURRENCIES = new Set('aed ars aud brl cad chf clp cny cop czk dkk egp eur gbp hkd huf idr ils inr jpy krw mxn myr ngn nok nzd pen php pln qar ron rub sar sek sgd thb try twd uah usd vnd zar'.split(' '))
/** The unit of an amount of money: `EUR`, `€`, `Euro`. */
export const isInCurrency = (unit: string): boolean => { const word = unit.trim().toLowerCase(); return /^(?:\p{Sc}|euros?|dollars?|franken|francs?|pounds?|pfund)$/u.test(word) || CURRENCIES.has(word) }
const QUANTITIES = new Set('qty quantity menge anzahl count cnt number pieces stueck stück stk units weight gewicht brgew ntgew kg gross_weight volume volumen hours stunden days tage minutes minuten points punkte score rating percent pct prozent rate'.split(' '))
/** What is added up in this column is no money. */
export const isQuantity = (column: string): boolean => nameWords(column).some((word) => QUANTITIES.has(word))

/** For how many pieces a price is: `PEINH`, `KPEIN`, `PriceUnit`, `Preiseinheit`, `price_per`. Screws are sold by the hundred. */
export function isPricedPer(column: string): boolean {
  const words = nameWords(column)
  return words.some((word) => PRICED_PER.has(word)) || /^(?:prices? (?:unit|units|per|qty|quantity|base|basis|factor)|(?:per|pricing) (?:qty|quantity|unit|base)|preis (?:einheit|menge|je|pro|per|basis)|unite de prix|unidad de precio|unita di prezzo)$/.test(words.join(' ')) || /^(?:価格単位|価格数量|价格单位|价格数量|가격단위|가격수량)$/u.test(column.normalize('NFKC').trim())
}
const PRICED_PER = new Set('peinh kpein epein preiseinheit preisbasis preismenge priceunit priceper'.split(' '))
/** And by no name that is a price itself elsewhere: `price_unit` is the price of one piece in Odoo. */
export const isSurelyPricedPer = (column: string): boolean => isPricedPer(column) && !/^(?:prices? (?:unit|units|base|basis)|priceunit|pricing (?:unit|base)|unite de prix|unidad de precio|unita di prezzo)$/.test(nameWords(column).join(' '))
const MONEY = new Set('amount net gross price value worth revenue turnover sales cost fee charge total betrag nettobetrag umsatz preis wert erlos erloes kosten netwr netto brutto summe entgelt gebuehr gebuhr montant prix valeur cout importe precio valor coste costo importo prezzo valore fatturato bedrag prijs waarde omzet preco custo'.split(' '))
/** One word of a name, such as "betrag". */
export const isMoney = (word: string): boolean => MONEY.has(word)
export const namesMoney = (column: string): boolean => !isQuantity(column) && nameWords(column).some(isMoney)

/** What one unit of a currency is worth: `KURS`, `KURSF`, `exchange_rate`, `fx` and `CurrencyFactor`. */
const RATE = new Set('kurs kursf kursk kurrf ukurs wechselkurs umrechnungskurs devisenkurs xrate fxrate fx forex exch exchange cambio koers wisselkoers kurz taux'.split(' '))
const OF_MONEY = new Set('currency curr cur ccy waehrung wahrung waehr waers devise moneda moeda valuta waluta conversion'.split(' '))
/** `beside`: the other columns that are taken times it. An hour and a tax have a rate too, so the word alone is one only beside an amount of money. */
export function isExchangeRate(column: string, beside: readonly string[]): boolean {
  const words = nameWords(column)
  if (words.some((word) => RATE.has(word))) return true
  const says = words.filter((word) => word === 'rate' || word === 'factor' || word === 'faktor')
  const others = words.filter((word) => word !== 'rate' && word !== 'factor' && word !== 'faktor' && !CURRENCIES.has(word) && word !== 'to' && word !== 'in' && word !== 'into')
  return says.length > 0 && (others.length === 0 ? says.includes('rate') && beside.some(namesMoney) : others.every((word) => OF_MONEY.has(word)))
}

export { isUnitColumn, looksLikeUnits, measuredIn, namesAmount, namesItsUnit, unitColumnOf, unitInName } from './units.ts'
export { DISCOUNT, GROSS, isTaxItself, NET, OF_TAX_DENSE, taxSaid } from './tax.ts'
