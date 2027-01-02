/**
 * The words that say whether the tax is in an amount: "net, without VAT", `total_ttc`, `price_excl_vat`. The map reads them in the names and comments of a database (`packages/agent-ontology`), and the
 * look at a letter in the fields out of which an agent has an amount (`claims/amounts-read.ts`).
 */
import type { Tax } from '../schema/index.ts'
import { CURRENCIES, nameWords } from './index.ts'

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

/** What these words say, or null: nothing, or both. */
export function taxSaid(text: string): Exclude<Tax, 'alone'> | null {
  const words = text.toLowerCase().replace(/[()[\]/;:_]+|[.,](?=\D|$)(?<!\bt\.|\bh\.)/g, ' ').replace(/\s+/g, ' ')
  if (OF_INCOME.test(words) || EITHER.test(words)) return null
  const [without, including] = [EXCLUDED.some((one) => one.test(words)) || HT.test(words), INCLUDED.some((one) => one.test(words))]
  return without === including ? null : without ? 'excluded' : 'included'
}

const IS_TAX = new Set('tax taxes vat gst hst mwst ust steuer umsatzsteuer mehrwertsteuer steuerbetrag mwstbetrag tva iva igv impuesto impuestos imposta imposte imposto impostos btw moms mwsbk mwsbp'.split(' '))
const OF_TAX = new Set('amount amt betrag sum summe total value wert montant importe importo valor sales mw st of de la the line order invoice item position in local doc document'.split(' '))
export const OF_TAX_DENSE = /^(?:消費税額?|税額|税金|税额|增值税额?|세액|부가세|부가가치세)$/u
/** The tax itself: `tax_amount`, `MwSt_Betrag`, `MWSBP`. A rate, a code and a number of a tax have a word of their own in their names. */
export const isTaxItself = (name: string): boolean => {
  if (OF_TAX_DENSE.test(name)) return true
  const words = nameWords(name)
  return (words.some((word) => IS_TAX.has(word)) || words.join(' ').includes('mw st')) && words.every((word) => IS_TAX.has(word) || OF_TAX.has(word) || CURRENCIES.has(word))
}
export const NET: ReadonlySet<string> = new Set('net netto nett neto netwr nettobetrag nettowert nettopreis nettosumme'.split(' '))
export const GROSS: ReadonlySet<string> = new Set('gross brutto bruto brut lordo bruttobetrag bruttowert bruttopreis bruttosumme'.split(' '))
export const DISCOUNT = /discount|rebate|rabatt|skonto|nachlass|remise|descuento|sconto|desconto|korting/i
