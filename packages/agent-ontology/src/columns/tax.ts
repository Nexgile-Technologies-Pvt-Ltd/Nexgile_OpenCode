/**
 * Whether the tax is in an amount, where its source says it: in the comment of a column ("net, without VAT"), in its name (`total_ttc`, `price_excl_vat`, `税抜金額`), or by a column beside it that holds
 * the tax alone. Two amounts in euros look the same, and a sum of one with the tax and one without it is a number that nobody has (docs/agents/questions.md, "With the tax, or without it").
 * What no word says stays unsaid. `net` alone says nothing: many lists mean "after the discount" by it, and a weight is net, too.
 */
import { CURRENCIES, isQuantity, nameWords } from '@nexgile/agent-spec/names'
import type { Tax } from '@nexgile/agent-spec/schema'

/** A field as a draft has it, whatever it came from. */
interface Drafted { type?: unknown; format?: unknown; title?: unknown; description?: unknown; currency?: unknown; currency_field?: unknown; tax?: Tax }
export interface TaxGuess { value: Record<string, Tax>; text: string; reason: string }

// the small words that stand between "without" and "tax": "ohne die gesetzliche Umsatzsteuer", "al netto dell'IVA"
const BETWEEN = `(?:(?:any|all|the|sales|value[- ]added|goods and services|statutory|der|die|das|gesetzlichen?|la|las|le|les|los|el|il|lo|gli|os|as|di|de|do|da|des|dell.|l.|\\d+(?:[.,]\\d+)?\\s?%)\\s*)*`
const TAX = `${BETWEEN}(?:tax(?:es)?|vat|gst|hst|mw ?st|ust|(?:umsatz|mehrwert|verkaufs)?steuern?|tva|taxes?|iva|igv|impuestos?|impost[aeoi]s?|btw|moms)(?![\\p{L}\\p{N}])(?!\\s(?:id|no(?=$)|nr|number|nummer|code|key|rate|satz|percent|taux|tasa)(?!\\p{L}))`
const START = '(?<![\\p{L}\\p{N}])'
const NOT = '(?:not|nicht|no|non|não)\\s+'
const INCLUDING = `(?:with|incl(?:uding|usive of|udes?)?|gross of|inkl(?:usive)?|mit|einschl(?:ie(?:ß|ss)lich)?|avec|incluant|incluyendo|con|compres[aoei]|inclus[aoei]|com|incluindo)`
const EXCLUDING = `(?:without|w/o|excl(?:uding|usive of|udes?)?|ex|net of|before|less|ohne|exkl(?:usive)?|ausschl(?:ie(?:ß|ss)lich)?|hors|sans|avant|sin|antes de|senza|esclus[aoei]|al netto|sem|excluindo)`
const EXCLUDED: readonly RegExp[] = [
  new RegExp(`${START}(?:${EXCLUDING}|${NOT}${INCLUDING})\\s+${TAX}`, 'u'),
  new RegExp(`${START}${TAX}\\s+(?:${NOT}(?:incl|inkl|enthalten|compr)\\p{L}*|excl\\p{L}*|exclu[ií]d[oa]s?|esclus[aoei]|exkl\\p{L}*|extra)`, 'u'),
  /税抜|税別|税引前|不含税|未税|(?:세금|부가세|부가가치세|vat)\s*(?:별도|제외|미포함|불포함)/u,
]
const INCLUDED: readonly RegExp[] = [
  new RegExp(`${START}(?<!${NOT})${INCLUDING}\\s+${TAX}`, 'u'),
  new RegExp(`${START}${TAX}\\s+(?:incl\\p{L}*|inkl\\p{L}*|inclu[ií]d[oa]s?|compr\\p{L}+|enthalten|inbegriffen)`, 'u'),
  new RegExp(`${START}(?:ttc|t\\.t\\.c)(?![\\p{L}\\p{N}])`, 'u'),
  /税込|内税|(?<!不)含税|价税合计|(?:세금|부가세|부가가치세|vat)\s*포함(?!되지)/u,
]
/** French bills write HT for "hors taxes". Two letters are too few to believe it beside other words. */
const HT = new RegExp(`${START}(?:montant|prix|total|sous-total|tarif|ca|valeur)\\s+(?:\\p{L}+\\s+)?(?:ht|h\\.t)(?![\\p{L}\\p{N}])`, 'u')
/** The tax on an income is another one: a profit before taxes has no price without them. */
const OF_INCOME = /profit|income|earning|salar|wage|payroll|gewinn|ergebnis|ertrag|lohn|gehalt|bénéfice|benefice|résultat|resultat|salaire|beneficio|nómina|utile|stipendi|lucro|利益|利润|이익|ebit/iu

/** "With or without VAT, as the customer wants". */
const EITHER = new RegExp(`${START}(?:with|without|mit|ohne|avec|sans|con|sin|senza|com|sem)\\s+(?:or|oder|ou|o|and|und)\\s+`, 'u')

const wordsIn = (text: string): string => nameWords(text).join(' ')
/** What these words say, or null: nothing, or both. */
export function taxSaid(text: string): Tax | null {
  const words = text.toLowerCase().replace(/[()[\]/;:_]+|[.,](?=\D|$)(?<!\bt\.|\bh\.)/g, ' ').replace(/\s+/g, ' ')
  if (OF_INCOME.test(words) || EITHER.test(words)) return null
  const [without, including] = [EXCLUDED.some((one) => one.test(words)) || HT.test(words), INCLUDED.some((one) => one.test(words))]
  return without === including ? null : without ? 'excluded' : 'included'
}

const IS_TAX = new Set('tax taxes vat gst hst mwst ust steuer umsatzsteuer mehrwertsteuer steuerbetrag mwstbetrag tva iva igv impuesto impuestos imposta imposte imposto impostos btw moms mwsbk mwsbp'.split(' '))
const OF_TAX = new Set('amount amt betrag sum summe total value wert montant importe importo valor sales mw st of de la the line order invoice item position in local doc document'.split(' '))
const OF_TAX_DENSE = /^(?:消費税額?|税額|税金|税额|增值税额?|세액|부가세|부가가치세)$/u
/** The tax itself: `tax_amount`, `MwSt_Betrag`, `MWSBP`. A rate, a code and a number of a tax have a word of their own in their names. */
const isTaxItself = (name: string): boolean => {
  if (OF_TAX_DENSE.test(name)) return true
  const words = nameWords(name)
  return (words.some((word) => IS_TAX.has(word)) || words.join(' ').includes('mw st')) && words.every((word) => IS_TAX.has(word) || OF_TAX.has(word) || CURRENCIES.has(word))
}
const NET = new Set('net netto nett neto netwr nettobetrag nettowert nettopreis nettosumme'.split(' '))
const GROSS = new Set('gross brutto bruto brut lordo bruttobetrag bruttowert bruttopreis bruttosumme'.split(' '))
const DISCOUNT = /discount|rebate|rabatt|skonto|nachlass|remise|descuento|sconto|desconto|korting/i

const isAmount = ({ type, format }: Drafted): boolean => type === 'string' && format === 'decimal'
const text = (value: unknown): string => (typeof value === 'string' ? value : '')
const quoted = (names: readonly string[]): string => new Intl.ListFormat('en').format(names.map((name) => `"${name}"`))

/**
 * The tax in the amounts of a table. `columnOf`: what a field is called in its source. `guess` is the part of it that no word says: a net amount with the tax beside it, so a person is asked. With a discount in the table, net is the price after it as often as the one without the tax, and nothing is guessed.
 */
export function taxesIn(fields: Readonly<Record<string, Drafted>>, columnOf: (field: string) => string = (field) => field): { taxes: Record<string, Tax>; guess: TaxGuess | null } {
  const taxes: Record<string, Tax> = {}
  const amounts = Object.entries(fields).filter(([, field]) => isAmount(field) && field.tax === undefined)
  const names = Object.keys(fields).map(columnOf)
  // `vat` alone is a rate as often as an amount, unless what it belongs to stands there as well
  const hasWhole = names.some((name) => nameWords(name).some((word) => NET.has(word) || GROSS.has(word) || word === 'total' || word === 'subtotal'))
  const open: Array<readonly [string, readonly string[]]> = []
  for (const [name, field] of amounts) {
    const column = columnOf(name)
    if (isTaxItself(column)) { if (hasWhole || nameWords(column).length > 1 || OF_TAX_DENSE.test(column) || field.currency !== undefined || field.currency_field !== undefined) taxes[name] = 'alone'; continue }
    if (isQuantity(column)) continue
    // what somebody has written about the column counts more than its name
    const said = taxSaid(text(field.description)) ?? taxSaid(text(field.title)) ?? taxSaid(wordsIn(column)) ?? taxSaid(column)
    if (said !== null) taxes[name] = said
    else open.push([name, nameWords(column)])
  }
  const alone = Object.keys(taxes).filter((name) => taxes[name] === 'alone')
  if (alone.length === 0 || names.some((name) => DISCOUNT.test(name))) return { taxes, guess: null }
  const [net, gross] = [NET, GROSS].map((kind) => open.filter(([, words]) => words.some((word) => kind.has(word))).map(([name]) => name)) as [string[], string[]]
  if (net.length + gross.length === 0) return { taxes, guess: null }
  const value = Object.fromEntries([...net.map((name) => [name, 'excluded' as const]), ...gross.map((name) => [name, 'included' as const])])
  const guess = {
    value, text: [...(net.length > 0 ? [`Is the tax left out of ${quoted(net)}?`] : []), ...(gross.length > 0 ? [`Is the tax in ${quoted(gross)}?`] : [])].join(' '),
    reason: `The tax stands beside it by itself, in ${quoted(alone)}.`,
  }
  return { taxes: { ...taxes, ...value }, guess }
}
/** The same fields with the tax in them. */
export const withTaxes = <Of extends Drafted>(fields: Readonly<Record<string, Of>>, taxes: Readonly<Record<string, Tax>>): Record<string, Of & { tax?: Tax }> =>
  Object.fromEntries(Object.entries(fields).map(([name, field]) => [name, taxes[name] === undefined ? field : { ...field, tax: taxes[name] }]))
