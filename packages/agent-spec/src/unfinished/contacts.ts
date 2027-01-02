/**
 * Ways to somebody in a letter that stand in nothing that its writer was given: a telephone number, an account, an address of an email, a page. A model that
 * does not know them writes some that look right, and whoever calls or pays reaches somebody else. What it was given is text, so a program can tell.
 */
import type { Stretch } from '../claims/sentences.ts'
import { withoutCode } from './gaps.ts'
import { SaidOfPeople } from './salutations.ts'

export type ContactKind = 'phone' | 'account' | 'mail' | 'link'
export interface Contact extends Stretch {
  kind: ContactKind
  written: string
}

/** In the same line: whoever reads it can only take it for a number to call. */
const CALLS = /(?<!\p{L})(?:tel|telefon\p{L}*|phone|phones|telephone|call|calls|calling|ring|dial|hotline|helpline|mobile|mobil\p{L}*|cell|fax|whatsapp|sms|text us|anruf\p{L}*|anzurufen|rufen|rufnummer|ruf|durchwahl|erreichen|erreich(?:t|st|e|bar\p{L}*)|reach (?:me|us|you|him|her|them)|reachable|handy\p{L}*|téléphone\p{L}*|appel\p{L}*|joindre|joignable|teléfono|localizar\p{L}*|contactar\p{L}*|llam\p{L}+|llámenos|móvil|telefono|chiam\p{L}+|cellulare|raggiung\p{L}*|bel|belt|bellen|telefoon\p{L}*|bereikbaar|bereik(?:en|t)|telefone|ligue|ligar|telemóvel|celular|dzwoni\p{L}*|ring oss|電話|电话|전화)(?!\p{L})/iu
/** A number of something else, with which a line can speak of calls too. */
const OTHER_NUMBER = /(?:order|invoice|ticket|case|customer|article|item|reference|ref|contract|tracking|parcel|booking|reservation|serial|vat|tax|account|bestell|rechnungs|auftrags|kunden|artikel|vorgangs|vertrags|sendungs|paket|buchungs|serien|steuer|konto|commande|facture|client|pedido|factura|ordine|fattura|cliente|bestelling|factuur|klant|fatura)[\p{L}-]*[ .:#]{0,3}(?:(?:no|nr|number|nummer|id|n°|nº|num|numero|número|numéro)[ .:#]{0,3})?(?:is |ist |lautet |: ?)?$/iu
const PHONE = /(?<![\p{L}\p{N}/.,#-])(?:\+|00)?\(?\d{1,5}\)?(?:[ \u00a0./()–-]{1,3}\d{1,8}){0,6}\d(?![\p{L}\p{N}]|[.,/-]\d)/gu
const IBAN = /(?<![\p{L}\p{N}])[A-Z]{2}\d{2}(?:[ \u00a0]?[A-Z0-9]{4}){2,7}(?:[ \u00a0]?[A-Z0-9]{1,3})?(?![\p{L}\p{N}])/gu
/** Norway's. */
const SHORTEST_IBAN = 15
const MAIL = /(?<![\p{L}\p{N}._%+-])[\p{L}\p{N}._%+-]{1,64}@(?:[\p{L}\p{N}-]{1,63}\.){1,8}\p{L}{2,24}(?![\p{L}\p{N}-])/gu
/** Without "https://" only with a page behind it: "Booking.com" is also how a company is called. */
const LINK = /(?<![\p{L}\p{N}@/.-])(?:https?:\/\/|www\.|(?:[\p{L}\p{N}][\p{L}\p{N}-]{1,62}\.){1,4}(?:com|org|net|io|eu|de|at|ch|fr|es|it|nl|be|pt|pl|uk|ie|us|ca|au|dk|se|no|fi|cz|app|shop|store|info|biz|example|test)\/(?=[\p{L}\p{N}]))[^\s<>"'“”„«»`|\\^{}[\]]{1,2000}/giu

const digits = (text: string): string => text.replace(/\D/gu, '')
/** A day, such as 04.01.2027, and a time, such as 08.00. "01.23.45.67.89" is a number all the same. */
const WHEN = /(?<![\d./-])(?:\d{1,2}[./-]\d{1,2}[./-](?:\d{4}|\d{2})|\d{4}[./-]\d{1,2}[./-]\d{1,2}|\d{1,2}\.[0-5]\d)(?![./]?\d|-\d(?!\d?\.\d\d))/gu
/** "5 000 000", and "2026/2027" */
const isCount = (text: string): boolean => /^(?:[1-9]\d?(?:[ \u00a0.]\d{3})+|(?:19|20)\d{2} ?[/–-] ?(?:19|20)?\d{2})$/u.test(text)
/** The full stop behind it ends the sentence, and a bracket that was opened before it is not its own. */
const withoutEnd = (link: string): string => {
  let end = link.replace(/[.,;:!?…*_]+$/u, '')
  while (end.endsWith(')') && (end.match(/\(/gu)?.length ?? 0) < (end.match(/\)/gu)?.length ?? 0)) end = end.slice(0, -1).replace(/[.,;:!?…*_]+$/u, '')
  return end
}

/** The links of a text, without what stands in code. */
export const linksIn = (text: string): Array<Stretch & { written: string }> =>
  [...withoutCode(text).matchAll(LINK)].map((match) => {
    const written = withoutEnd(match[0])
    return { start: match.index, end: match.index + written.length, written }
  })

export function contactsIn(text: string): Contact[] {
  const read = withoutCode(text)
  const all: Contact[] = []
  const add = (kind: ContactKind, start: number, written: string): void => {
    const end = start + written.length
    if (!all.some((one) => one.start < end && one.end > start)) all.push({ kind, start, end, written })
  }
  for (const match of read.matchAll(LINK)) add('link', match.index, withoutEnd(match[0]))
  for (const match of read.matchAll(MAIL)) add('mail', match.index, match[0])
  for (const match of read.matchAll(IBAN)) if (match[0].replace(/\s/gu, '').length >= SHORTEST_IBAN) add('account', match.index, match[0])
  for (const match of read.replace(WHEN, (when) => 'x'.repeat(when.length)).matchAll(PHONE)) {
    const [written, count] = [match[0], digits(match[0]).length]
    if (count < 7 || count > 15 || isCount(written)) continue
    const from = read.lastIndexOf('\n', match.index - 1) + 1
    const before = read.slice(Math.max(from, match.index - 90), match.index)
    const end = match.index + written.length
    const behind = read.slice(end, Math.min(end + 40, read.indexOf('\n', end) === -1 ? read.length : read.indexOf('\n', end)))
    if (OTHER_NUMBER.test(before)) continue
    if (/^(?:\+|00)\(?[1-9]/u.test(written) || CALLS.test(before) || (/^\(?0/u.test(written) && CALLS.test(behind))) add('phone', match.index, written)
  }
  return all.sort((a, b) => a.start - b.start)
}

/** Where the last words of a text that is still being written can become one: "Call 0800 12", "see https://sho". */
export function contactBeginsAt(text: string): number | null {
  const from = Math.max(0, text.length - LONGEST_BEGINNING)
  const at = /(?<![^\s(<"'“„«[])(?:(?:https?:|www\.)\S*|[^\s@]+@\S*|[+(]?\d[\d \u00a0()/.–-]*|[A-Z]{2}\d{2}[A-Z0-9 \u00a0]*)$/u.exec(text.slice(from))
  return at === null ? null : from + at.index
}
const LONGEST_BEGINNING = 400

/** `shop.example/returns`, as people and programs write one and the same. */
const placeOf = (link: string): string => link.replaceAll('&amp;', '&').replace(/^https?:\/\//iu, '').replace(/^www\./iu, '').replace(/^[^/?#]*/u, (host) => host.toLowerCase()).replace(/\/(?=$|[?#])/u, '')
const hostOf = (link: string): string => /^[^/?#:]*/u.exec(placeOf(link))![0]
/** Somebody has written how such links are made: `https://shop.example/orders/<number>`, `…/orders/{id}`, `…/orders/`. */
const PATTERN = /(?:https?:\/\/|www\.)[^\s"'“”„«»`|\\^]{3,2000}/giu

const COUNTRY = /^(?:[17]|2[07]|3[0-469]|4[013-9]|5[1-8]|6[0-6]|8[1246]|9[0-58]|\d{3})/u
/** "+49 (0)30 1234567" and "030 1234567" are one number: 301234567. */
function inItsCountry(phone: string): string {
  const own = digits(phone)
  const isAbroad = phone.trimStart().startsWith('+') || own.startsWith('00')
  return (isAbroad ? own.replace(/^00/u, '').replace(COUNTRY, '') : own).replace(/^0+/u, '')
}

/** What the writer was given. It is read when a letter has something to look for, and not before. */
export class Given {
  readonly texts: readonly string[]
  private digits: string | null = null
  private plain: string | null = null
  private links: { places: Set<string>; begins: string[]; hosts: Set<string> } | null = null
  /** What stands there about how somebody is addressed. */
  readonly people: SaidOfPeople
  /** Only what was written in this case: the input, the words of the person and what the tools have answered, without the instructions of the writer. */
  readonly ofCase: readonly string[]
  constructor(texts: readonly string[], ofCase: readonly string[] = []) {
    this.texts = texts
    this.ofCase = ofCase
    this.people = new SaidOfPeople(texts)
  }

  /** `isKnownSite`: the page of a link is new, and its site is one that stands there. */
  holds({ kind, written }: Pick<Contact, 'kind' | 'written'>): { isThere: boolean; isKnownSite?: boolean } {
    if (kind === 'phone') {
      this.digits ??= this.texts.map((text) => (text.match(/\d[\d \u00a0()/.–-]*/gu) ?? []).map(digits).filter((one) => one.length >= 4).join('|')).join('|')
      return { isThere: this.digits.includes(inItsCountry(written)) }
    }
    this.plain ??= this.texts.join('\n').toLowerCase()
    if (kind === 'mail') return { isThere: this.plain.includes(written.toLowerCase()) }
    if (kind === 'account') return { isThere: this.plain.replace(/[ \u00a0]/gu, '').includes(written.replace(/[ \u00a0]/gu, '').toLowerCase()) }
    const { places, begins, hosts } = (this.links ??= this.readLinks())
    const [place, host] = [placeOf(written), hostOf(written)]
    const isKnownSite = hosts.has(host) || this.plain.includes(`@${host}`) || new RegExp(String.raw`(?<![\p{L}\p{N}.-])(?:www\.)?${host.replaceAll('.', String.raw`\.`)}(?![\p{L}\p{N}-]|\.\p{L})`, 'u').test(this.plain)
    // the same page, with words for a count of visitors behind it, or at another place of it
    return { isThere: places.has(place) || places.has(placeOf(place.replace(/[?#].*$/su, ''))) || this.plain.includes(written.toLowerCase()) || begins.some((begin) => place.startsWith(begin)) || (isKnownSite && place === host), isKnownSite }
  }

  private readLinks(): { places: Set<string>; begins: string[]; hosts: Set<string> } {
    const [places, begins, hosts] = [new Set<string>(), new Set<string>(), new Set<string>()]
    for (const text of this.texts) {
      for (const [link] of text.matchAll(PATTERN)) {
        const open = /[<{[]|\.\.\.|…|\/:\p{L}|%s/u.exec(link)
        const place = placeOf(withoutEnd(open ? link.slice(0, open.index) : link.replace(/>.*$/u, '')))
        hosts.add(hostOf(link))
        places.add(place)
        // behind a slash or a sign of equality somebody is to write something
        if ((open || /[/=]$/u.test(link)) && /[/?]/u.test(place)) begins.add(open && !/[/=]$/u.test(link.slice(0, open.index)) ? place : `${place.replace(/=$/u, '')}${place.endsWith('=') || /=$/u.test(link) ? '=' : '/'}`)
      }
    }
    return { places, begins: [...begins], hosts }
  }
}
