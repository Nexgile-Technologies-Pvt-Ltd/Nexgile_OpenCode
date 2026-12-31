/**
 * The numbers of customers, orders, invoices and letters (QUA-3). The content checks do not look for them, because inside of the company they are no
 * secret. In a test they would lead back to a person. They are found by what stands around them: the name of a field, or a word in front.
 */
import { quoted } from './spelling.ts'

/** The last word of the name of a field that holds the number of somebody or something. */
const NUMBER_FIELD = /^(?:id|ids|no|nr|number|nummer|num|key|ref|reference|referenz|uuid|guid|numero|codigo|code)$/
const THING_FIELD = /^(?:customer|kunde|client|debitor|order|bestellung|auftrag|invoice|rechnung|ticket|case|fall|vorgang|account|konto|contract|vertrag|policy|police|member|mitglied|patient|employee|mitarbeiter|user|person|letter|shipment|parcel|tracking|claim|request|booking|cliente|pedido|factura|commande|facture)$/
/** What the number of one of these says leads to nobody, and packages compare with it. */
const NOT_PERSONAL = /^(?:version|page|line|position|pos|row|step|count|quantity|size|weight|port|article|artikel|product|produkt|sku|item|material|model|type|category|kategorie|ean|gtin|tariff|tarif|currency|country|language|locale|status|state|error|reason|group|class|plan|unit|warehouse|lager|tax|vat|rate|zip|plz|postcode|postal|chapter|floor|room|serial|color|colour)$/
/** A `code` alone is a reason, a discount or a country as often as a number. */
const PERHAPS = /^(?:code|codigo)$/
/** `letter` of `letter-88231` says what it is, and leads to nobody. */
export const isWordForThing = (word: string): boolean => THING_FIELD.test(word.toLowerCase())
const LIKE_A_NUMBER = /^(?=.*\d)[\p{L}\p{N}][\p{L}\p{N}._/#: -]{0,79}$/u

export const wordsOfField = (name: string): string[] => name.normalize('NFKD').replace(/\p{M}/gu, '').replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean)
/** `kundennummer`, `orderid`, `invoiceno`. */
const GLUED = /^(?:kunden|konto|mitglieds?|patienten|personal|vertrags?|auftrags?|bestell|rechnungs?|vorgangs?|fall|ticket|buchungs?|sendungs?|akten|versicherungs?|debitoren|kreditoren|customer|client|order|invoice|account|contract|policy|member|employee|user|case|booking|shipment|tracking)(?:nummer|nr|id|no|number|num|ref)$/

/** Whether a field holds the number of a customer, an order or a letter. `fields`: the names around the value, the inmost one last. */
export function isNumberField(fields: readonly string[], value: string): boolean {
  const words = wordsOfField(fields.at(-1) ?? '')
  const last = words.at(-1)
  if (last === undefined || words.some((word) => NOT_PERSONAL.test(word))) return false
  if (!LIKE_A_NUMBER.test(value) || /\s.*\s/.test(value)) return false
  if (GLUED.test(last)) return true
  const isThing = words.some((word) => THING_FIELD.test(word))
  if (PERHAPS.test(last)) return isThing && /\d{2}/.test(value)
  // `"article": { "id": … }`. What a system calls `items` can be a list of anything
  if (words.length === 1 && NUMBER_FIELD.test(last) && wordsOfField(fields.at(-2) ?? '').some((word) => word !== 'items' && NOT_PERSONAL.test(word.replace(/s$/, '')))) return false
  return NUMBER_FIELD.test(last) || (THING_FIELD.test(last) && /\d{2}/.test(value))
}

/** `{ point: renewal, number: 24 }` are 24 months: a small number in a field that says nothing more than this is as often how many there are. */
export const isPerhapsCount = (fields: readonly string[], value: number): boolean => value < 100 && /^(?:number|nummer|numero|num|nr|no)$/.test(wordsOfField(fields.at(-1) ?? '').join(' ')) && !wordsOfField(fields.at(-2) ?? '').some((word) => THING_FIELD.test(word.replace(/s$/, '')))

const NUMBER = String.raw`(?:\p{Lu}{1,6}[-/_. ]?)?(?:\d[\d\p{Lu}]*[-/_.]){0,5}\d[\d\p{Lu}]*(?:\x20\d{3,}){0,4}`
const IS = String.raw`(?:\s{0,2}(?:[:=#]|ist|lautet|is|was|est(?: le)?|es(?: el)?|è(?: il)?|—|-)){0,2}\s{0,2}[#(]?`
const NO = String.raw`(?:number|numbers|no\.?|nr\.?|nummer|num\.?|id|ref\.?|reference|#|n°|nº|n\.º|numéro|número|numero)`
const THINGS = {
  en: 'customer|client|account|member(?:ship)?|patient|employee|staff|policy|contract|order|invoice|ticket|case|claim|booking|reservation|shipment|tracking|parcel|file|reference|purchase order',
  de: 'kunden|konto|mitglieds?|patienten|personal|vertrags?|auftrags?|bestell|rechnungs?|vorgangs?|fall|ticket|buchungs?|sendungs?|akten|versicherungs?|versicherungsschein|policen|schaden|schadens|debitoren|referenz|geschäfts',
  deAlone: 'kunde|bestellung|auftrag|rechnung|vorgang|ticket|vertrag|sendung|fall|akte|aktenzeichen|geschäftszeichen|az\\.?|police|buchung|schaden',
  others: 'client|commande|facture|dossier|contrat|compte|adhérent|police|colis|réservation|cliente|pedido|factura|expediente|contrato|cuenta|socio|póliza|reserva|envío|ordine|fattura|pratica|contratto|conto|klant|bestelling|factuur|dossier|zaak|klienta|zamówienia|faktury',
}
/** `customer number 4711`, `Kunden-Nr.: 4711`, `Bestellung 4711`, `commande n° 4711`, `número de pedido 4711`. */
const IN_TEXT = new RegExp(
  `(?<![\\p{L}\\p{N}])(?:(?:${THINGS.en})[\\s-]?(?:${NO}|(?=\\s?#?${NUMBER}))|(?:${THINGS.de})[\\s-]?(?:nummern?|nr\\.?|no\\.?|zeichen|id)|(?:${THINGS.deAlone})(?:\\s${NO})?|(?:${THINGS.others})(?:\\s${NO})?|${NO}\\s(?:de |del |della |di |van |of )?(?:the |your |my |la |el )?(?:${THINGS.en}|${THINGS.others}))${IS}(?<value>${NUMBER})(?![\\p{L}\\p{N}]|[.,]\\d|\\s?(?:€|\\$|£|%|EUR|USD|GBP|CHF|Euro|Stück|pieces|items|days|Tage))`,
  'giu',
)
/** `"customerId": "4711"` in a text of JSON, `<OrderNo>4711</OrderNo>`, `order_id=4711`. */
const IN_JSON = /\\{0,3}"(?<field>[^"\\\n]{1,60})\\{0,3}"\s{0,3}:\s{0,3}\\{0,3}"?(?<value>[\p{L}\p{N}][\p{L}\p{N}._/#: -]{0,79})/gu
const IN_XML = /<(?:\w{1,20}:)?(?<field>[\p{L}_][\p{L}\p{N}_.-]{0,59})(?:\s[^<>]{0,300})?>(?<value>[^<>\n]{2,80})<\//gu
const IN_PAIRS = /(?<![\p{L}\p{N}_-])(?<field>[\p{L}][\p{L}\p{N}_-]{1,59})=["']?(?<value>[\p{L}\p{N}][\p{L}\p{N}._/#-]{1,79})/gu

const FORM = /^(\p{L}{1,8})([-_/.:# ]?\d+(?:[-_/.:# ]\d+)*)$/u
/** `INV-68fdf922`: the same length again, and a digit in it. */
const MIXED_FORM = /^(\p{L}{1,8})([-_/.:#])(?=\p{L}*\p{N})([\p{L}\p{N}]{6,40})$/u
const PERHAPS_OF_FORM = /(?<![\p{L}\p{N}])\p{L}{1,8}(?=[-_/.:#]\p{L}|[-_/.:# ]{0,3}\d)/gu
const LEAST_DIGITS = 3
/** `order EUR 5000` is an amount, and so are all others with these letters. */
const CURRENCIES: ReadonlySet<string> = new Set(Intl.supportedValuesOf('currency').map((one) => one.toLowerCase()))
const digitsIn = (text: string): number => text.replace(/\D/g, '').length
/**
 * How the numbers look that a field or a word in front has given away: letters, and digits behind them. A letter that says only `my inv-1012 is broken` holds
 * one too, and nothing else in the text says so.
 */
export class FormsOfNumbers {
  /** By their letters. */
  private readonly forms = new Map<string, Map<string, RegExp>>()

  learn(value: string): void {
    const [, letters = '', rest] = FORM.exec(value.trim()) ?? []
    if (rest !== undefined) {
      if (digitsIn(rest) < LEAST_DIGITS) return
      // `inv-1012` and `inv-10120`, and with as many digits also `INV 1012`, `inv. 1012` and `INV1012`
      this.know(letters, quoted(rest.replace(/\d+/g, '0')).replaceAll('0', '\\d+'))
      this.know(letters, rest.match(/\d+/g)!.map(({ length }) => `[-_/.:# ]{0,3}\\d{${length}}`).join(''))
      return
    }
    const [, begin, sign, mixed] = MIXED_FORM.exec(value.trim()) ?? []
    if (begin && sign && mixed) this.know(begin, `${quoted(sign)}(?=\\p{L}*\\p{N})[\\p{L}\\p{N}]{${mixed.length}}`)
  }
  private know(letters: string, form: string): void {
    const key = letters.toLowerCase()
    if (CURRENCIES.has(key)) return
    let all = this.forms.get(key)
    if (!all) this.forms.set(key, (all = new Map()))
    if (!all.has(form)) all.set(form, new RegExp(`${form}(?![\\p{L}\\p{N}]|[.,]\\p{N})`, 'uy'))
  }

  in(text: string): NumberAt[] {
    if (this.forms.size === 0 || !/\d{2}/.test(text)) return []
    const found: NumberAt[] = []
    for (const { 0: letters, index: start } of text.matchAll(PERHAPS_OF_FORM)) {
      let end = 0
      for (const pattern of this.forms.get(letters.toLowerCase())?.values() ?? []) {
        pattern.lastIndex = start + letters.length
        if (pattern.test(text)) end = Math.max(end, pattern.lastIndex)
      }
      if (end - start - letters.length > 6 || digitsIn(text.slice(start, end)) >= LEAST_DIGITS) found.push({ start, end })
    }
    return found
  }
}

/** What nobody has to guess in a test: the content checks know the keys of programs by their form, and a password has none. */
const SECRET_FIELD = /^(?:password|passwort|kennwort|passwd|pwd|passphrase|secret|token|pin|puk|tan|cvv|cvc|cvv2|apikey|otp)$/
export const isSecretField = (fields: readonly string[]): boolean => {
  const words = wordsOfField(fields.at(-1) ?? '')
  return words.some((word) => SECRET_FIELD.test(word)) || /(?:api|access|private) key$/.test(words.join(' '))
}
const PASSWORD = /(?<!\p{L})(?:passwor[dt]|passwd|pwd|kennwort|passphrase|mot de passe|contraseña|wachtwoord|(?:pin|puk|tan|cvv|cvc)(?:[ -]?(?:code|nummer|number))?)["']?(?:\s{0,3}(?:[:=]|is|ist|lautet|war|was|est|es)){1,2}\s{0,3}["']?(?<value>[^\s"'<>&]{3,80})/giu
export function passwordsIn(text: string): NumberAt[] {
  return [...text.matchAll(PASSWORD)].flatMap((match) => {
    const value = match.groups!['value']!.replace(/(?<![.,;:!?)])[.,;:!?)]+$/, '')
    const start = match.index + match[0].lastIndexOf(value)
    // `the password is wrong`
    return value.length < 3 || /^\p{L}+$/u.test(value) ? [] : [{ start, end: start + value.length }]
  })
}

export interface NumberAt {
  start: number
  end: number
}

/** `0170 5551234`, `(030) 1234-567` and `07911123456`: written as people write them inside of a country. */
const PHONE_OF_COUNTRY = /(?<![\p{L}\p{N}_+./=:#-]|\p{N},)(?:\(0\d{1,4}\) ?|0\d{1,4}(?: ?[\/–-] ?| ))\d(?:[ \/–-]?\d){4,9}(?![\p{L}\p{N}_]|[.,:-]\p{N})|(?<![\p{L}\p{N}_+./=:#-]|\p{N},)0(?:1[567]|[67])\d{8,9}(?![\p{L}\p{N}_]|[.,:-]\p{N})/gu
/**
 * Phones that say neither their country nor that they are one, as in `Ms Klein called, 0170 5551234`. The content checks let them stand, because
 * the number of an order can look so too. Here nothing is lost when it was one: it gets a made-up number that is the same everywhere.
 */
export function phonesIn(text: string): string[] {
  return [...text.matchAll(PHONE_OF_COUNTRY)].map(([phone]) => phone).filter((phone) => phone.replace(/\D/g, '').length >= 8 && !DAY_WITH_BLANKS.test(phone))
}
const DAY_WITH_BLANKS = /^\d\d \d\d (?:19|20)\d\d$/

/** The numbers in a text that has no fields of its own. */
export function numbersIn(text: string): NumberAt[] {
  if (!/\d{2}/.test(text)) return []
  const found: NumberAt[] = []
  const add = (match: RegExpMatchArray, value: string): void => {
    const start = match.index! + match[0].lastIndexOf(value)
    found.push({ start, end: start + value.length })
  }
  for (const match of text.matchAll(IN_TEXT)) {
    const [, begin = '', rest = ''] = /^(\p{L}+[-/_. ]?)?(.*)$/su.exec(match.groups!['value']!)!
    // the end of the word in front: `orders/4711`
    const isGlued = begin !== '' && /\p{L}/u.test(text[match.index + match[0].lastIndexOf(begin + rest) - 1] ?? '')
    const value = isGlued ? rest : begin + rest
    // `order 12` is more often how many than which one, `in case 2026 …` is a year, and `account of 5000` no number at all
    const isOne = (value.match(/\d/g)?.length ?? 0) >= 3 && !/^(?:19|20)\d\d$/.test(value) && !/^\p{Ll}+ /u.test(value)
    if (isOne) add(match, value)
  }
  for (const pattern of [IN_JSON, IN_XML, IN_PAIRS]) {
    for (const match of text.matchAll(pattern)) {
      const value = match.groups!['value']!.trim()
      if (isNumberField([match.groups!['field']!], value)) add(match, value)
    }
  }
  return found
}
