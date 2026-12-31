/**
 * The signs that stand in place of hidden values: `[card 1 kfzqt]`.
 *
 * The number counts the values of a kind in one case, and the five letters belong to the case. So the same value has the
 * same sign all through a case, another case has another sign, and nobody outside can write a sign that means something.
 * The letters are drawn once for a case and kept with its values: they say nothing about the case.
 */

import type { ContentKind } from '../contracts/index.ts'
import { numberOfPerson, personOf } from './persons.ts'

export const LABELS: Readonly<Record<ContentKind, string>> = {
  card: 'card', iban: 'iban', us_ssn: 'ssn', email: 'email', phone: 'phone', secret: 'key', own: 'own',
  name: 'person', address: 'address', birth_date: 'birthdate', user_name: 'user',
  tax_id: 'taxid', national_id: 'idnumber', health_id: 'healthid', passport: 'passport', driving_licence: 'licence', number_plate: 'plate', bank_code: 'bank',
  ip_address: 'ip', mac_address: 'mac', location: 'place',
  opened: 'opened', readable: 'readable',
}
const NO_KINDS: ReadonlySet<ContentKind> = new Set()
/** The kinds of the first version. What looks like one of their signs is always foreign, also without its five letters. */
const FIRST_LABELS = ['card', 'iban', 'ssn', 'email', 'phone', 'key', 'own']
/** Without vowels, so that they make no word, and without letters that are taken for another one. */
const LETTERS = 'bcdfghjkmnpqrstvwxz'
const TAG_LENGTH = 5

/**
 * Our own signs, also as a model may give them back: escaped in Markdown, in capitals, with another space. Markdown escapes both brackets:
 * a backslash before the first one alone belongs to the text, as in the path of a file.
 */
export const SIGN = new RegExp(String.raw`(?:\\(?=\[[^\]\\]{1,40}\\\]))?\[(${Object.values(LABELS).join('|')})[ \u00A0](\d{1,9}(?:\.\d{1,3})?)[ \u00A0]([${LETTERS}]{${TAG_LENGTH}})\\?\]`, 'gi')
/** What a person or a program outside wrote to look like one. */
const LIKE_A_SIGN = new RegExp(String.raw`\[\s{0,5}((?:${Object.values(LABELS).join('|')})\s{1,5}\d{1,9}(?:\.\d{1,3})?)(\s{1,5}[a-z]{${TAG_LENGTH}})?\s{0,5}\\?\]`, 'gi')

/** `number`: for a name, person and spelling in one (`persons.ts`). */
export function signOf(kind: ContentKind, number: number, tag: string): string {
  if (kind !== 'name') return `[${LABELS[kind]} ${number} ${tag}]`
  const { person, spelling } = personOf(number)
  return `[${LABELS[kind]} ${person}${spelling === 1 ? '' : `.${spelling}`} ${tag}]`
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
    out += text.slice(at, sign.start) + (value === undefined ? sign.sign : isInAddress(sign.start) ? inAddress(value) : value)
    at = sign.end
  }
  return out + text.slice(at)
}

/** `Jürgen Schön` as `J%C3%BCrgen%20Sch%C3%B6n`, and the `+` of a phone number, which would be a space there. */
export const inAddress = (value: string): string => value.toWellFormed().replace(/[^\w.~!$'()*,;:@/-]+/g, encodeURIComponent)

export interface SignPlace {
  start: number
  end: number
  /** As this Runtime writes it. */
  sign: string
  kind: ContentKind
  /** Counts the values of this kind in the case; for a name, person and spelling in one (`persons.ts`). */
  number: number
}

/** The signs in a text of our own side: an action's input, a model's answer. */
export function signsIn(text: string): SignPlace[] {
  if (!text.includes('[')) return []
  return [...text.matchAll(SIGN)].flatMap((match) => {
    const kind = (Object.keys(LABELS) as ContentKind[]).find((k) => LABELS[k] === match[1]!.toLowerCase())!
    const [count, spelling] = match[2]!.split('.').map(Number) as [number, number | undefined]
    // only a name has spellings
    if (kind !== 'name' && spelling !== undefined) return []
    const number = kind === 'name' ? numberOfPerson(count, spelling ?? 1) : count
    // no case has so many, and the database could not even look for it
    if (number > 2_147_483_647) return []
    return [{ start: match.index, end: match.index + match[0].length, sign: signOf(kind, number, match[3]!.toLowerCase()), kind, number }]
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
