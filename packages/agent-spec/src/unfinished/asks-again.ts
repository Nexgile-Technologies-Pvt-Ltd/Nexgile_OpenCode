/**
 * "Please tell us your order number", and the order number stands in their letter (#2215, docs/agents/unfinished-letters.md): whoever gets that writes it a
 * second time, and waits another day. This finds what a letter asks for, and whether people have written it already, without a model and in the eight languages
 * of most letters. Narrow: with two orders the question is which one, and a number that stands only in a record of ours can be what proves who somebody is. Pure.
 */
import { sentencesOf, type Stretch } from '../claims/sentences.ts'
import { startOf } from '../cut/index.ts'
import { type AskedFor, ASKS_IN } from './asks-again-words.ts'
import { type ContactKind, contactsIn } from './contacts.ts'

export interface AskedAgain extends Stretch {
  /** What it asks for, and what people have written. */
  what: AskedFor
  known: string
}

/** What is longer is no letter to a person, and no letter of one. */
const MOST_READ = 200_000
/** No sentence of a letter is longer. */
const MOST_OF_A_LOOK = 1_500
/** Of all that somebody was given. Whoever has read a whole shelf does not hold each line of it against a question. */
const MOST_LETTERS = 400

/** What a text asks whoever reads it for, in the order of the text. */
export function asksFor(text: string): Array<Stretch & { what: AskedFor }> {
  const read = startOf(text, MOST_READ)
  return sentencesOf(read).flatMap(({ start, end }) => {
    const sentence = startOf(read.slice(start, end), MOST_OF_A_LOOK).replace(/[*_"“”„«»¿]/gu, ' ').replace(/\s+/gu, ' ').trim()
    const kinds = ASKS_IN.flatMap(({ nouns, asks, not }) => {
      const named = nouns.filter(([, noun]) => noun.test(sentence))
      return named.length === 0 || !asks.some((one) => one.test(sentence)) || not.test(sentence) ? [] : named.map(([what]) => what)
    })
    return [...new Set(kinds)].map((what) => ({ start, end, what }))
  })
}

// ── What people have written ──

const NUMBER = String.raw`(?:[- ]?(?:numbers?|no|nr|num|n[úu]mero|num[ée]ro|numero|nummer|numer|id|ref(?:erence|erenz)?|code|código|codice)\b\.?|[- ]?n[°º.]{1,2}|[- ]?#|[- ]?№)`
/** What a number belongs to, in all of the languages: whoever writes need not write in the one of the answer. */
const OF: Partial<Record<AskedFor, string>> = {
  order: String.raw`order|purchase order|po|bestell(?:ung)?|best\.|auftrag(?:s)?|commande|pedido|orden de compra|ordine|bestel(?:ling)?|encomenda|zamówieni\p{L}{1,2}`,
  invoice: String.raw`invoice|bill|rechnung(?:s)?|rechn?\.|rg\.|facture|factura|fattura|factuur|fatura|faktur\p{L}{0,2}`,
  customer: String.raw`customer|client|kunden?|kdn?\.|cliente|klanten?|klienta|member|membership|mitglieds?|socio`,
  contract: String.raw`contract|policy|vertrag(?:s)?|police|policen|versicherungsschein|contrat|contrato|póliza|contratto|polizza|polis|apólice|umow\p{L}{1,2}|polis\p{L}{1,2}`,
  booking: String.raw`booking|reservation|buchung(?:s)?|reservierung(?:s)?|réservation|reserva|prenotazione|boeking(?:s)?|reservering(?:s)?|rezerwacj\p{L}{1,2}`,
  parcel: String.raw`tracking|parcel|shipment|consignment|sendung(?:s)?|sendungsverfolgung(?:s)?|paket|colis|suivi|paquete|seguimiento|envío|pacco|spedizione|tracciamento|zending(?:s)?|pakket|rastreio|rastreamento|encomenda|przesyłk\p{L}{1,2}|paczk\p{L}{1,2}`,
  device: String.raw`serial|serien|série|serie|seryjn\p{L}{1,2}|imei`,
  ticket: String.raw`ticket|case|vorgang(?:s)?|fall|dossier|caso|expediente|pratica|zaak|processo|protocolo|spraw\p{L}{1,2}|zgłoszeni\p{L}{1,2}`,
}
/** "My order number is K-4711", "Bestellung Nr. 4711", "order K 4711", "número de pedido: 4711". */
const BEFORE_IT = Object.entries(OF).map(([what, names]) => [what as AskedFor, new RegExp(String.raw`(?<![\p{L}\p{N}])(?:(?<first>n[úu]mero|num[ée]ro|numero|numer|nummer|number|n[°º.]{1,2}|codice|código|code) (?:\p{L}{1,5} |d['’]|dell['’]){0,2})?(?:${names})(?:${NUMBER}|snr\.?)?(?<is>,? (?:is|was|ist|lautet|lautete|est|es|é|è|jest|to|of)(?: the| le| la| l['’]| el| il| o| de| der| die)?)?[ \t]{0,2}[:=(#]?[ \t]{0,2}#?(?!(?<=\p{L})\p{L})(?=\p{L}{0,6}[-/ ]?\p{N})`, 'giu')] as const)
/** As a system makes it, and not as somebody counts: at least three digits, capital letters or none. */
const ITS_VALUE = /(?:[A-Z]{1,6}[-/ ]?|[a-z]{1,3}-?)?\d[\dA-Za-z]{0,24}(?:[-/.][\dA-Z]{1,24}){0,5}(?![\p{L}\p{N}])/yu
/** "100 234 5" */
const IN_GROUPS = /^(?: \d{2,4}(?![\p{L}\d.:/])){1,4}(?: \d(?![\p{L}\d.:/]))?/u
const DAY = /^(?:\d{1,2}[./-]\d{1,2}(?:[./-]\d{2,4})?|(?:19|20)\d{2}(?:[./-]\d{1,2}[./-]\d{1,2})?)$/u
/** "I want to order 5000 screws" */
const AS_VERB = /(?<![\p{L}\p{N}])(?:to|i|we|you|they|please|and|can|could|will|would|must|should|shall|did|let['’]?s|just|i['’]d|we['’]d|i['’]ll|we['’]ll)[ ,]{1,2}$/iu
/** "Order 5000 pieces", "invoice 120 EUR": this counts, and names nothing. */
const COUNTS = /^[ \u00a0]?(?:\p{Sc}|%|(?:EUR|USD|GBP|CHF|PLN|euros?|pounds|dollars|zł|pieces|pcs|units|items|of|more|stück|stk|st\.|pièces|unités|piezas|unidades|pezzi|unità|stuks|peças|sztuk|szt)(?!\p{L}))/iu

/** One person says so of themselves. What a company writes about itself says "we", and its telephone number is no number of whoever writes to it. */
export const ONE_PERSON = /(?<![\p{L}\p{N}])(?:i|i['’](?:m|ve|d|ll)|my|me|mine|ich|mein\p{L}{0,2}|mir|mich|je|j['’]\p{L}+|mon|ma|mes|moi|yo|mi|mis|mío|mía|io|mio|mia|miei|mie|ik|mijn|mij|eu|meu|minha|meus|minhas|mim|ja|mój|moj\p{L}{1,3}|mnie|mną|proszę)(?![\p{L}\p{N}])/iu
/** "Our order K-4711": a company that buys says "we" too. */
const OURS = /(?<![\p{L}\p{N}])(?:our|unser\p{L}{0,2}|notre|nos|nuestr[oa]s?|nostr[oaie]|ons|onze|noss[oa]s?|nasz\p{L}{0,3})[ ,](?:\p{L}{1,14} ){0,2}$/iu

/** What stands in quotes in a record, each once and without going back: a record that is cut off can be all quotes. */
function stringsIn(record: string): string[] {
  const all: string[] = []
  for (let at = record.indexOf('"'); at >= 0 && all.length < MOST_LETTERS; at = record.indexOf('"', at)) {
    let end = at + 1
    while (end < record.length && record[end] !== '"' && record[end] !== '\n') end += record[end] === '\\' ? 2 : 1
    if (record[end] === '"' && end - at > 12) all.push(record.slice(at + 1, end).replace(/\\[nrt]/gu, '\n').replace(/\\(.)/gu, '$1'))
    at = end + 1
  }
  return all
}

/** The texts of people in what somebody was given: the whole text, or those that stand in the fields of a record. A field that holds a number alone is none. */
export const lettersIn = (texts: readonly string[]): string[] =>
  texts.flatMap((text) => {
    const read = startOf(text, MOST_READ)
    return /[{[]\s*(?:"|\{)/u.test(read) ? stringsIn(read) : [read]
  }).filter((one) => /\p{L}\s+\p{L}/u.test(one)).slice(0, MOST_LETTERS)

const compactOf = (value: string): string => value.replace(/[^\p{L}\p{N}]/gu, '').toUpperCase()
/** "K-4711", "K 0004711" and "4711" are one. */
function isSame(one: string, other: string): boolean {
  const [a, b] = [one, other].map((value) => compactOf(value).replace(/(?<!\d)0+(?=\d)/gu, '')) as [string, string]
  return a === b || (/^\d+$/u.test(a) && b.replace(/^\D+/u, '') === a) || (/^\d+$/u.test(b) && a.replace(/^\D+/u, '') === b)
}

function numbersIn(letter: string, before: RegExp): string[] {
  return [...letter.matchAll(before)].flatMap((match) => {
    ITS_VALUE.lastIndex = match.index + match[0].length
    const first = ITS_VALUE.exec(letter)?.[0]
    if (first === undefined) return []
    const value = /^\d{1,4}$/u.test(first) ? first + (IN_GROUPS.exec(letter.slice(ITS_VALUE.lastIndex, ITS_VALUE.lastIndex + 30))?.[0] ?? '') : first
    if ((value.match(/\d/gu)?.length ?? 0) < 3 || DAY.test(value)) return []
    const isNamed = /(?:number|no|nr|num|n[úu]mero|num[ée]ro|nummer|numer|id|code|código|codice)\b|[#№°º:=]/iu.test(match[0]) || /[A-Z]/u.test(value)
    if (!isNamed && (/^\d{3}$/u.test(value) || AS_VERB.test(letter.slice(Math.max(0, match.index - 12), match.index)) || COUNTS.test(letter.slice(ITS_VALUE.lastIndex, ITS_VALUE.lastIndex + 12)))) return []
    return ONE_PERSON.test(letter) || OURS.test(letter.slice(Math.max(0, match.index - 40), match.index)) ? [value] : []
  })
}
const CONTACTS: Partial<Record<AskedFor, ContactKind>> = { phone: 'phone', account: 'account', mail: 'mail' }
/** What stands there in the place of a hidden value (docs/agents/content-rules.md). An agent can use it like the value. */
const HIDDEN: Partial<Record<ContactKind, RegExp>> = { phone: /\[phone \d{1,9} [a-z]{5}\]/giu, account: /\[iban \d{1,9} [a-z]{5}\]/giu, mail: /\[email \d{1,9} [a-z]{5}\]/giu }
function contactsOf(letter: string, kind: ContactKind): string[] {
  // whoever is written to has an address too, and it stands in the same letter
  if (!ONE_PERSON.test(letter)) return []
  return [...contactsIn(letter).filter((one) => one.kind === kind).map(({ written }) => written), ...(letter.match(HIDDEN[kind]!) ?? [])]
}

/** What a text asks for although people have written it: once for each of them. With two different ones nobody knows which, and then it is a fair question. */
export function asksAgain(text: string, given: readonly string[]): AskedAgain[] {
  const asked = asksFor(text)
  if (asked.length === 0) return []
  const letters = lettersIn(given)
  const known = new Map<AskedFor, string | null>()
  const knownOf = (what: AskedFor): string | null => {
    if (!known.has(what)) {
      const before = BEFORE_IT.find(([kind]) => kind === what)?.[1]
      const values = letters.flatMap((letter) => (before ? numbersIn(letter, before) : contactsOf(letter, CONTACTS[what]!)))
      const [first] = values.toSorted((a, b) => b.length - a.length)
      known.set(what, first !== undefined && values.every((one) => isSame(one, first)) ? first : null)
    }
    return known.get(what)!
  }
  const plain = compactOf(text)
  return asked.flatMap(({ start, end, what }) => {
    const value = knownOf(what)
    // it names the one that it has, and says what is wrong with it
    return value === null || plain.includes(compactOf(value)) ? [] : [{ start, end, what, known: value }]
  })
}
