/**
 * By what somebody is known again who has said no (docs/agents/said-no.md): the address of a mailbox, a telephone number, or the number under which the
 * company has them. The same address and the same telephone number are written in many ways, so each has a few spellings (`forms`), and what an agent is about
 * to do is looked through for all of them. Pure: nothing is kept here, and nothing is asked.
 */
import { domainToASCII } from 'node:url'
import type { Json } from '../contracts/json.ts'
import type { MarkKind } from '../store/index.ts'

/** More than one person has. */
export const MOST_MARKS = 10
/** As somebody writes it. */
export interface WrittenMark { kind: MarkKind; is: string }
/**
 * `not_one`: it is no such thing. `no_country`: the number of a telephone begins without its country, and would not be found where it is written with it.
 * `too_short`: it would be found everywhere.
 */
export type NotAMark = 'not_one' | 'no_country' | 'too_short'

const DOMAIN = String.raw`@[\p{L}\p{N}-]{1,63}(?:\.[\p{L}\p{N}-]{1,63})+`
/** An address in a text. In a link a `=` or a `/` stands in front of it, which an address alone may have too. */
const EMAIL = new RegExp(String.raw`[\p{L}\p{N}'+_.-]{1,64}${DOMAIN}`, 'gu')
const WHOLE_EMAIL = new RegExp(`^[\\p{L}\\p{N}!#$%&'*+/=?^_\`{|}~.-]{1,64}${DOMAIN}$`, 'u')
/** Digits with what stands between them in the number of a telephone. */
const DIGITS = /(?:\+|\b00|\(?\b)\d[\d \u00a0().\/-]{4,24}\d/g
const WORD = /[\p{L}\p{N}](?:[\p{L}\p{N}]|[-_/](?=[\p{L}\p{N}]))*/gu

const onlyDigits = (text: string): string => text.replace(/\D/g, '')

/** `Otto+news@Northwind.test` and `otto@northwind.test` go to one mailbox, and at Google also `ot.to@googlemail.com`. */
function emailForm(written: string): string {
  const at = written.lastIndexOf('@')
  const domain = domainToASCII(written.slice(at + 1).toLowerCase()) || written.slice(at + 1).toLowerCase()
  const name = written.slice(0, at).toLowerCase().replace(/^([^+]+)\+.*$/, '$1')
  return domain === 'gmail.com' || domain === 'googlemail.com' ? `email:${name.replaceAll('.', '')}@gmail.com` : `email:${name}@${domain}`
}

/** The first digits of a number, which say the country: one, two or three of them (ITU-T E.164). */
const TWO_DIGITS = new Set([20, 27, 30, 31, 32, 33, 34, 36, 39, 40, 41, 43, 44, 45, 46, 47, 48, 49, 51, 52, 53, 54, 55, 56, 57, 58, 60, 61, 62, 63, 64, 65, 66, 81, 82, 84, 86, 90, 91, 92, 93, 94, 95, 98].map(String))
const countryOf = (digits: string): string => (/^[17]/.test(digits) ? digits[0]! : TWO_DIGITS.has(digits.slice(0, 2)) ? digits.slice(0, 2) : digits.slice(0, 3))
/** What people in a country dial before a number. In the others it is a 0. */
const TRUNK: Readonly<Record<string, string>> = { 1: '1', 7: '8', 36: '06' }

/** With its country, and as the people of that country write it. Excel takes the first 0 away. */
function phoneForms(digits: string): string[] {
  const country = countryOf(digits)
  const own = digits.slice(country.length)
  // in Italy the 0 belongs to the number
  const dialled = own.startsWith('0') ? own : `${TRUNK[country] ?? '0'}${own}`
  return [`phone:+${digits}`, `phone:${dialled}`, ...(own.length >= 8 ? [`phone:${own}`] : [])]
}
/** The same telephone as people at home write it, for a form that says its country. Any other form is itself. */
export const spellingsOf = (form: string): string[] => (form.startsWith('phone:+') ? phoneForms(form.slice('phone:+'.length)) : [form])
/** `+49 (0)170 …`: the 0 in brackets is for who dials it without the country. */
function phoneIn(text: string): string | null {
  const written = text.trim()
  const isWhole = /^(?:\+|00)/.test(written)
  const digits = onlyDigits(isWhole ? written.replace(/\(0\)/, '') : written).replace(isWhole ? /^00/ : /^$/, '')
  if (digits.length < 7 || digits.length > 15) return null
  return isWhole ? `phone:+${digits}` : `phone:${digits}`
}

/** Every spelling of a number that stands somewhere by itself. Without its country, only the one in which it stands there. Empty: it is none. */
export function formsOfPhone(written: string): string[] {
  const phone = phoneIn(written.normalize('NFKC').replace(/^[a-z]+:/i, ''))
  if (phone === null) return []
  const digits = phone.replace(/^phone:\+?/, '')
  // as chat programs name a number, and as somebody writes one without its country
  return phone.startsWith('phone:+') ? phoneForms(digits) : digits.startsWith('0') ? [phone] : [phone, ...phoneForms(digits)]
}

/** `K-4711`, `k 4711` and `K4711` are one, and so are `0000047110` and `47110`. */
const numberForm = (text: string): string => `number:${text.normalize('NFKC').toUpperCase().replace(/[\s\-_/#]/g, '').replace(/^0+(?=\d+$)/, '')}`
function isLongEnough(form: string): boolean {
  const is = form.slice('number:'.length)
  return /^\d+$/.test(is) ? is.length >= 5 : is.length >= 4 && /\d/.test(is)
}

/** The spellings of what somebody has written, or why it is none. */
export function formsOf({ kind, is }: WrittenMark): string[] | NotAMark {
  const written = is.normalize('NFKC').trim()
  if (kind === 'email') {
    const address = written.replace(/^mailto:/i, '').replace(/^<|>$/g, '')
    return WHOLE_EMAIL.test(address) ? [emailForm(address)] : 'not_one'
  }
  if (kind === 'phone') {
    if (!/^(?:tel:)?\+?[\d\s().\/-]+$/i.test(written)) return 'not_one'
    const phone = phoneIn(written.replace(/^tel:/i, ''))
    if (phone === null) return onlyDigits(written).length < 7 ? 'too_short' : 'not_one'
    return phone.startsWith('phone:+') ? [...new Set(phoneForms(phone.slice('phone:+'.length)))] : 'no_country'
  }
  if (!/\p{N}/u.test(written)) return 'not_one'
  const form = numberForm(written)
  return isLongEnough(form) ? [form] : 'too_short'
}

/** Where a value stands: the names of the fields down to it. Places in a list are left out, and `inList` says that there was one. */
export interface PlaceOfMark { path: readonly string[]; inList: boolean }

function formsInText(text: string, add: (form: string) => void): void {
  const read = text.normalize('NFKC')
  // in a link and in what a form sends
  for (const one of /%40|%2B/i.test(read) ? [read, read.replace(/%40/gi, '@').replace(/%2B/gi, '+').replace(/%20/g, ' ')] : [read]) {
    for (const [address] of one.matchAll(EMAIL)) add(emailForm(address.replace(/^[.']+/, '')))
  }
  if (read.length <= 320 && WHOLE_EMAIL.test(read.trim())) add(emailForm(read.trim()))
  for (const [found] of read.matchAll(DIGITS)) {
    const phone = phoneIn(found)
    if (phone === null) continue
    add(phone)
    // `491701234567`: how chat programs name a number
    if (!phone.startsWith('phone:+')) add(`phone:+${phone.slice('phone:'.length)}`)
  }
  for (const [word] of read.matchAll(WORD)) {
    if (!/\d/.test(word)) continue
    const form = numberForm(word)
    if (isLongEnough(form)) add(form)
  }
  // `K 4711` is one value, and two words in a sentence
  if (read.length <= 64 && /\d/.test(read)) {
    const form = numberForm(read.trim())
    if (isLongEnough(form)) add(form)
  }
}

/** Everything in a value that can be a mark, by its spelling, and where it stands. */
export function formsIn(value: Json): Map<string, PlaceOfMark[]> {
  const found = new Map<string, PlaceOfMark[]>()
  const walk = (one: Json, path: readonly string[], inList: boolean): void => {
    if (typeof one === 'string' || typeof one === 'number') {
      const add = (form: string): void => {
        const places = found.get(form)
        if (!places) found.set(form, [{ path, inList }])
        else if (!places.some((place) => place.path === path && place.inList === inList)) places.push({ path, inList })
      }
      if (typeof one === 'string') formsInText(one, add)
      else if (Number.isSafeInteger(one) && isLongEnough(`number:${Math.abs(one)}`)) add(`number:${Math.abs(one)}`)
    } else if (Array.isArray(one)) for (const inner of one) walk(inner, path, true)
    else if (one !== null && typeof one === 'object') for (const [name, inner] of Object.entries(one)) walk(inner, [...path, name], inList)
  }
  walk(value, [], false)
  return found
}

/** The words of a field's name: `replyTo`, `reply_to` and `reply-to` have the same two. */
export const wordsOf = (name: string): string[] => name.normalize('NFKC').replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean)
const GETS_IT = new Set(['to', 'cc', 'bcc', 'recipient', 'recipients', 'receiver', 'receivers', 'addressee', 'addressees', 'attendee', 'attendees', 'invitee', 'invitees', 'an', 'empfänger', 'empfaenger', 'kopie', 'blindkopie', 'teilnehmer'])
const IS_TEXT = new Set(['subject', 'betreff', 'body', 'message', 'nachricht', 'html', 'template', 'vorlage'])
/** The field says that whoever stands in it gets what is sent. */
export const getsIt = ({ path }: PlaceOfMark): boolean => path.some((name) => wordsOf(name).some((word) => GETS_IT.has(word)))
/** It has a field for a subject or a message, as everything has that writes to somebody. */
export const isLetter = (input: Json): boolean => input !== null && typeof input === 'object' && (Array.isArray(input) ? input.some(isLetter) : Object.entries(input).some(([name, one]) => wordsOf(name).some((word) => IS_TEXT.has(word)) || isLetter(one)))

const SAYS_SOMETHING = new Set([...IS_TEXT, 'text', 'sms', 'content', 'inhalt'])
const WROTE = new Set(['from', 'sender', 'author', 'absender', 'von'])
/** Every text in a value, with the names of the fields down to it. */
function* textsIn(value: Json, path: readonly string[] = []): Generator<{ text: string; path: readonly string[] }> {
  if (typeof value === 'string') yield { text: value.normalize('NFKC'), path }
  else if (Array.isArray(value)) for (const inner of value) yield* textsIn(inner, path)
  else if (value !== null && typeof value === 'object') for (const [name, inner] of Object.entries(value)) yield* textsIn(inner, [...path, name])
}
const WHOLE_PHONE = /^(?:tel:|whatsapp:|sms:)?[+(]?\d[\d\s().\/-]{5,24}$/i
/**
 * Who gets what an action sends, each with all spellings of the address or the telephone number. A number without its country is one only where something is
 * said with it: `to: 12345678` is an account elsewhere.
 */
export function recipientsIn(input: Json): string[][] {
  const found = new Map<string, string[]>()
  const isSaid = [...textsIn(input)].some(({ path }) => path.some((name) => wordsOf(name).some((word) => SAYS_SOMETHING.has(word))))
  for (const { text, path } of textsIn(input)) {
    if (!getsIt({ path, inList: false }) || text.length > LONGEST_LIST) continue
    const rest = text.replace(EMAIL, (address) => {
      const form = emailForm(address.replace(/^[.']+/, ''))
      found.set(form, [form])
      return ' '
    })
    for (const one of rest.split(/[,;]/).map((part) => part.trim())) {
      if (!WHOLE_PHONE.test(one)) continue
      const forms = formsOfPhone(one)
      if (forms.length === 0 || (!forms[0]!.startsWith('phone:+') && !isSaid)) continue
      found.set(forms[0]!, [...new Set(forms)])
    }
  }
  return [...found.values()]
}
/** An agent can give a file by mistake where the addresses stand. */
const LONGEST_LIST = 200_000
/** The addresses that stand where a value says who has written it. */
export function writersIn(value: Json): Set<string> {
  const found = new Set<string>()
  for (const { text, path } of textsIn(value)) {
    if (!path.some((name) => wordsOf(name).some((word) => WROTE.has(word))) || text.length > 2_000) continue
    for (const form of formsIn(text).keys()) if (!form.startsWith('number:')) found.add(form)
  }
  return found
}

/** What somebody may mean who types something to look for: nobody says beside it which of the three it is, or from which country the number is. */
export function formsTyped(text: string): string[] {
  const typed = text.normalize('NFKC').trim()
  const of = (['email', 'phone', 'number'] as const).flatMap((kind) => {
    const forms = formsOf({ kind, is: typed })
    return typeof forms === 'string' ? [] : forms
  })
  return [...new Set([...of, ...formsIn(typed).keys()])]
}
