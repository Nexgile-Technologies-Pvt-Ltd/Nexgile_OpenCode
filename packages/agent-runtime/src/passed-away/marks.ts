/**
 * By what the company may know whoever has died, as it stands in the letter about it: "his customer number was 88 1234-7". Whoever notes them in the list of
 * those to whom no agent writes finds it filled in. Pure.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { formsOf, MOST_MARKS, type WrittenMark } from '../said-no/marks.ts'

/** `isWriter`: from there the letter came. That is mostly the address of the family, and sometimes the one of whoever has died. */
export interface MarkInLetter extends WrittenMark { isWriter: boolean }

const LONGEST = 50_000
/** What stands in front of the number of somebody, and not of an order or of a ticket, in the eight languages. */
const OF_SOMEBODY = String.raw`(?:customer|client|member|account|contract|polic|insur|subscri|patient|tenan|kunde|kd|mitglied|konto|vertrag|versicher|police|abo|patient|mieter|compte|contrat|adherent|abonn|assur|cliente|cuenta|contrato|poliza|socio|abonad|conto|contratto|polizza|abbon|klant|lidmaat|lidnummer|contract|polis|utente|conta|apolice|assinatura|klient|umow|konta|abonent)`
const SOMEBODY = new RegExp(String.raw`(?<!\p{L})${OF_SOMEBODY}[\p{L}-]*`, 'gu')
/** "K-4711", "88 1234-7": not far behind it, and in the same sentence. */
const NUMBER = /(?:[^\d.!?\n;]|(?<=(?<!\p{L})[Nn]|[Nn][RrOo]|[Nn][Uu][Mm]|[Kk]d)\.){0,40}?(?<![\p{L}\d])((?:\p{Lu}{1,5}[-/ ]?)?\d(?:[\p{L}\d]|[-/ .](?=\d)){2,30})(?![\p{L}\d])/uy
const DAY = /^(?:\d{1,2}[-/. ]\d{1,2}[-/. ](?:\d{2}|\d{4})|(?:19|20)\d{2}(?:[-/. ]\d{1,2}){1,2})$/u
const EMAIL = /[\p{L}\p{N}'+_.-]{1,64}@[\p{L}\p{N}-]{1,63}(?:\.[\p{L}\p{N}-]{1,63})+/gu
/** With its country: without it nobody knows which one it is. */
const PHONE = /(?<![\p{L}\d])(?:\+|00)\d[\d \u00a0()./-]{6,22}\d(?!\d)/gu

/** Each letter keeps its place. */
const plain = (text: string): string => text.replace(/\p{L}/gu, (letter) => (letter.length === 1 ? letter.normalize('NFD')[0]! : letter))

/** `contact`: the address of whoever has written it. What the area hides stands as a sign there, and is none. */
export function marksInLetter(text: string, contact: string | null): MarkInLetter[] {
  const read = startOf(text, LONGEST).normalize('NFC')
  const marks = new Map<string, MarkInLetter>()
  const add = (mark: MarkInLetter): void => {
    const forms = formsOf(mark)
    const key = typeof forms === 'string' ? null : forms[0]!
    if (key !== null && marks.size < MOST_MARKS && !marks.has(key)) marks.set(key, mark)
  }
  const words = plain(read)
  for (const found of words.replace(/\p{Lu}/gu, (letter) => (letter.toLowerCase().length === letter.length ? letter.toLowerCase() : letter)).matchAll(SOMEBODY)) {
    const from = found.index + found[0].length
    NUMBER.lastIndex = from
    const near = NUMBER.exec(words)
    if (near === null) continue
    const end = from + near[0].length
    const is = read.slice(end - near[1]!.length, end)
    // the telephone of the customer service is no number of a customer
    if (!DAY.test(is) && !/^0\d{2}[\d ./-]{5,}$/u.test(is)) add({ kind: 'number', is, isWriter: false })
  }
  const writer = contact === null ? null : formsOf({ kind: 'email', is: contact })
  for (const [address] of read.matchAll(EMAIL)) {
    const is = address.replace(/^[.'-]+/u, '')
    const forms = formsOf({ kind: 'email', is })
    if (typeof forms !== 'string' && !(writer !== null && typeof writer !== 'string' && writer[0] === forms[0])) add({ kind: 'email', is, isWriter: false })
  }
  for (const [phone] of read.matchAll(PHONE)) add({ kind: 'phone', is: phone.trim(), isWriter: false })
  if (contact !== null) add({ kind: 'email', is: contact, isWriter: true })
  return [...marks.values()]
}
