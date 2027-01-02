/**
 * The signs that stand in place of hidden values: `[card 1 kfzqt]`.
 *
 * The number counts the values of a kind in one case, and the five letters belong to the case. So the same value has the
 * same sign all through a case, another case has another sign, and nobody outside can write a sign that means something.
 * The letters are drawn once for a case and kept with its values: they say nothing about the case.
 */

import { startOf } from '@nexgile/agent-spec/cut'
import type { ContentKind } from '../contracts/index.ts'
import { isWorkedOut } from './days/kept.ts'
import { HAS_SPELLINGS, numberOfPerson, personOf } from './persons.ts'

export const LABELS: Readonly<Record<ContentKind, string>> = {
  card: 'card', iban: 'iban', us_ssn: 'ssn', email: 'email', phone: 'phone', secret: 'key', own: 'own',
  name: 'person', address: 'address', birth_date: 'birthdate', user_name: 'user',
  tax_id: 'taxid', national_id: 'idnumber', health_id: 'healthid', passport: 'passport', driving_licence: 'licence', number_plate: 'plate', bank_code: 'bank',
  ip_address: 'ip', mac_address: 'mac', location: 'place',
  link: 'link', date: 'date', time: 'time', age: 'age', device_number: 'device',
  town: 'town', country: 'country', region: 'region', organisation: 'organisation', job: 'job',
  opened: 'opened', readable: 'readable',
}
const NO_KINDS: ReadonlySet<ContentKind> = new Set()
/** The kinds of the first version. What looks like one of their signs is always foreign, also without its five letters. */
const FIRST_LABELS = ['card', 'iban', 'ssn', 'email', 'phone', 'key', 'own']
/** Without vowels, so that they make no word, and without letters that are taken for another one. */
const LETTERS = 'bcdfghjkmnpqrstvwxz'
const TAG_LENGTH = 5

/** Behind the letters of a date stands what a model may know of it: another day, or only the year (`days/`). */
const SHOWN = String.raw`(?:(?<=\[date[ \u00A0][\d.]{1,13}[ \u00A0][a-z]{${TAG_LENGTH}})[ \u00A0]([^\[\]\\\n]{1,60}))?`
/**
 * Our own signs, also as a model may give them back: escaped in Markdown, in capitals, with another space. Markdown escapes both brackets:
 * a backslash before the first one alone belongs to the text, as in the path of a file.
 */
export const SIGN = new RegExp(String.raw`(?:\\(?=\[[^\]\\]{1,90}\\\]))?\[(${Object.values(LABELS).join('|')})[ \u00A0](\d{1,9}(?:\.\d{1,3})?)[ \u00A0]([${LETTERS}]{${TAG_LENGTH}})${SHOWN}\\?\]`, 'gi')
const LETTERS_IN_SIGN = new RegExp(String.raw`(\[(?:${Object.values(LABELS).join('|')})[ \u00A0]\d{1,9}(?:\.\d{1,3})?[ \u00A0])[${LETTERS}]{${TAG_LENGTH}}`, 'gi')
/**
 * The text with the same letters in each sign, at the same places: for the small models. They read what stands around a word, and letters that were drawn for a case would
 * decide now and then whether an `und` beside them is part of an address. So the same text gets the same answer in every case.
 */
export const withSameLetters = (text: string): string => (text.includes('[') ? text.replace(LETTERS_IN_SIGN, '$1kfzqt') : text)
/** What a person or a program outside wrote to look like one. */
const LIKE_A_SIGN = new RegExp(String.raw`\[\s{0,5}((?:${Object.values(LABELS).join('|')})\s{1,5}\d{1,9}(?:\.\d{1,3})?)(\s{1,5}[a-z]{${TAG_LENGTH}}(?:(?<=\[\s{0,5}date\s[^\]]{1,30})\s[^\[\]\\\n]{1,60})?)?\s{0,5}\\?\]`, 'gi')

/** `number`: for a name, person and spelling in one (`persons.ts`), and for a date the same. */
export function signOf(kind: ContentKind, number: number, tag: string): string {
  if (!HAS_SPELLINGS.has(kind)) return `[${LABELS[kind]} ${number} ${tag}]`
  const { person, spelling } = personOf(number)
  return `[${LABELS[kind]} ${person}${spelling === 1 ? '' : `.${spelling}`} ${tag}]`
}

const ONLY_YEARS = /^\d{4}(?:–\d{4})*$/
/** `[date 1 kfzqt 21 April 2026]`: the sign of a day, with what a model may know of it. */
export const withShown = (sign: string, shown: string | null): string => (shown === null || shown === '' || !/^\[date \d/.test(sign) ? sign : `${sign.slice(0, -1)} ${startOf(shown.replace(/[[\]\\\n]/g, ' '), 60)}]`)
/** The text with the signs of its days as an area has them that shows less of a day now, or nothing. A day that a model worked out keeps it: without it nobody knows which one it was. */
export const withoutShown = (text: string, shows: 'moved' | 'year' | 'whole'): string => {
  if (shows === 'moved' || !text.includes('[date ')) return text
  let [out, at] = ['', 0]
  for (const { start, end, sign, number, shown } of signsIn(text)) {
    if (shown === undefined || isWorkedOut(number) || (shows === 'year' && ONLY_YEARS.test(shown))) continue
    out += text.slice(at, start) + sign
    at = end
  }
  return out + text.slice(at)
}

/** The letters of a new case. 19^5 are about 2.5 million: enough that a guess fails and is seen. */
export function newTag(): string {
  let tag = ''
  while (tag.length < TAG_LENGTH) {
    for (const byte of crypto.getRandomValues(new Uint8Array(16))) {
      // a byte above the last whole round would make the first letters more likely
      if (byte < 256 - (256 % LETTERS.length) && tag.length < TAG_LENGTH) tag += LETTERS[byte % LETTERS.length]
    }
  }
  return tag
}

/** Letters made of a digest: the same ones for the same digest. */
export const tagFrom = (digest: Uint8Array): string => Array.from({ length: TAG_LENGTH }, (_, i) => LETTERS[(digest[2 * i]! * 256 + digest[2 * i + 1]!) % LETTERS.length]).join('')

/** An address of the web, or what a form sends: `https://…`, `&name=…`. */
const ADDRESS = new RegExp(String.raw`(?:https?://|[?&][\w.-]{1,40}=)(?:${SIGN.source}|[^\s<>"'\x60])*`, 'gi')

/** Whether a sign that begins at a place stands in an address. What is put there has to be written as addresses write it. */
export function addressesIn(text: string): (at: number) => boolean {
  if (!/https?:\/\/|[?&][\w.-]{1,40}=/i.test(text)) return () => false
  const places = [...text.matchAll(ADDRESS)].map(({ 0: address, index }) => ({ start: index, end: index + address.length }))
  let next = 0
  return (at) => {
    while (next < places.length && places[next]!.end <= at) next++
    return next < places.length && places[next]!.start < at
  }
}

/** The text with the true value in the place of each sign that `valueOf` knows. In an address it stands as addresses write it. */
export function putValues(text: string, valueOf: (sign: SignPlace) => string | undefined): string {
  const signs = signsIn(text)
  if (signs.length === 0) return text
  const isInAddress = addressesIn(text)
  let out = ''
  let at = 0
  for (const sign of signs) {
    const value = valueOf(sign)
    // a part of a link is written as links write it already
    out += text.slice(at, sign.start) + (value === undefined ? sign.sign : sign.kind !== 'link' && isInAddress(sign.start) ? inAddress(value) : value)
    at = sign.end
  }
  return out + text.slice(at)
}

/** `Jürgen Schön` as `J%C3%BCrgen%20Sch%C3%B6n`, and the `+` of a phone number, which would be a space there. */
export const inAddress = (value: string): string => value.toWellFormed().replace(/[^\w.~!$'()*,;:@/-]+/g, encodeURIComponent)

export interface SignPlace {
  start: number
  end: number
  /** As this Runtime writes it, without what it shows of a day. Of a day that a model has worked out, all of it. */
  sign: string
  kind: ContentKind
  /** Counts the values of this kind in the case; for a name, person and spelling in one (`persons.ts`), and for a date the same. */
  number: number
  /** What a model may know of a day (`days/kept.ts`). */
  shown?: string
}

/** The signs in a text of our own side: an action's input, a model's answer. */
export function signsIn(text: string): SignPlace[] {
  if (!text.includes('[')) return []
  return [...text.matchAll(SIGN)].flatMap((match) => {
    const kind = (Object.keys(LABELS) as ContentKind[]).find((k) => LABELS[k] === match[1]!.toLowerCase())!
    const [count, spelling] = match[2]!.split('.').map(Number) as [number, number | undefined]
    if (!HAS_SPELLINGS.has(kind) && spelling !== undefined) return []
    const number = HAS_SPELLINGS.has(kind) ? numberOfPerson(count, spelling ?? 1) : count
    // no case has so many, and the database could not even look for it
    if (number > 2_147_483_647) return []
    const [sign, shown] = [signOf(kind, number, match[3]!.toLowerCase()), match[4]?.trim()]
    return [{ start: match.index, end: match.index + match[0].length, sign: shown && isWorkedOut(number) ? withShown(sign, shown) : sign, kind, number, ...(shown && { shown }) }]
  })
}

/**
 * The tag of `markAsData` (`../agent-step/data-text.ts`), which says to a model that a text is data. Its name holds a digest
 * of the text, so a text cannot close it; it can only try to look as if it did.
 */
const LIKE_A_BORDER = /<(?=[\s/]{0,20}data-[0-9a-f]{4,64}\b)/gi

/**
 * A text from outside without anything that looks like a sign or like the border around a text from outside: the brackets
 * go, and with them the meaning. `[address 2]` without the five letters is a footnote in most texts: it counts only where the area hides
 * addresses (`kinds`). `found` gets them as they were written.
 */
export function withoutForeignSigns(text: string, kinds: ReadonlySet<ContentKind> = NO_KINDS, found?: string[]): { text: string; count: number } {
  let count = 0
  let out = text
  if (out.includes('[')) {
    out = out.replace(LIKE_A_SIGN, (written, words: string, tag: string | undefined) => {
      const label = /^[a-z]+/i.exec(words)![0].toLowerCase()
      if (tag === undefined && !FIRST_LABELS.includes(label) && ![...kinds].some((kind) => LABELS[kind] === label)) return written
      count++
      found?.push(written)
      return `(${words.replace(/\s+/g, ' ')})`
    })
  }
  if (out.includes('<')) {
    out = out.replace(LIKE_A_BORDER, (written) => {
      count++
      found?.push(written)
      return '('
    })
  }
  return { text: out, count }
}

/** For whoever wrote a sign that stands for nothing here: a model, a workflow or an outside agent. It says how to do it right. */
export const notPutBack = (sign: string): string => `The input holds ${sign}, the sign of a hidden value, and it cannot be put back here. A sign holds only in the case in which it was given, and a key or a password never comes back.`
