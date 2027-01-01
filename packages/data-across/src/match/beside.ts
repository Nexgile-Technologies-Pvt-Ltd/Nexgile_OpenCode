/**
 * Two records as a person sees them beside each other (ONE-4): each field of both, whether they say the same, and which words make the difference. "Hafenstr. 12" and "Hafenstraße 12" say
 * the same here because they do for the match. Of a phone only its end is shown, and of a mail address its first letter and what stands behind the @: that is enough to compare them.
 * Where the shown parts would be alike and the whole is not, more is shown. Pure.
 */
import { isSameNumber } from './compare.ts'
import { even, isSameWord, type Word, wordOf } from './clean/letters.ts'
import { cleanName } from './clean/names.ts'
import { cleanDay, cleanNumber, isNothing } from './clean/nothing.ts'
import { cleanCountry, cleanPostalCode, cleanStreet, cleanTown } from './clean/places.ts'
import { cleanMail, cleanPhone } from './clean/reach.ts'
import { type Field, FIELDS, type MatchRow } from './fields.ts'

export interface Part { text: string; differs: boolean }
export interface Beside {
  as: Field
  /** `missing`: at least one of both has nothing there, which says nothing for or against them. */
  is: 'same' | 'other' | 'missing'
  from: Part[] | null
  to: Part[] | null
}

const same = <T>(clean: (text: string) => T | null, isSame: (a: T, b: T) => boolean) => (a: string, b: string): boolean => {
  const [one, other] = [clean(a), clean(b)]
  return one !== null && other !== null ? isSame(one, other) : even(a).trim() === even(b).trim()
}
const equal = (a: string, b: string): boolean => a === b
const SAYS_THE_SAME: Readonly<Record<Exclude<Field, 'phone' | 'mail'>, (a: string, b: string) => boolean>> = {
  name: same(cleanName, (a, b) => a.joined === b.joined && a.form === b.form && a.age === b.age),
  street: same(cleanStreet, (a, b) => a.street === b.street && a.house === b.house && a.letter === b.letter),
  postalCode: same(cleanPostalCode, equal), town: same(cleanTown, equal), country: same(cleanCountry, equal), born: same(cleanDay, equal), number: same(cleanNumber, isSameNumber),
}

/** "Lang & Co." and "Lang und Co.": this word makes no difference, as the sign makes none. */
const AND: ReadonlySet<string> = new Set(['und', 'and', 'et', 'oraz'])
const wordsOf = (text: string): Word[] => [...even(text).matchAll(/[\p{L}\p{N}\p{M}]+/gu)].filter(([word]) => !AND.has(word)).map(([word]) => wordOf(word))
/** "Masch." is the beginning of "Maschinenbau". */
const isIn = (word: Word, isCut: boolean, others: readonly Word[]): boolean => others.some((other) => isSameWord(word, other) || (isCut && word.written.length >= 3 && other.written.startsWith(word.written)))
/** The words of the one that the other has not. Is there none, such as "Nord Werk" and "Nordwerk AG", all of them are shown as they are. */
function marked(text: string, other: string): Part[] {
  const others = wordsOf(other)
  const parts: Part[] = []
  let space = ''
  for (const [piece] of text.matchAll(/\s+|\S+/gu)) {
    const words = wordsOf(piece)
    if (words.length === 0) { space += piece; continue }
    const differs = words.some((word) => !isIn(word, piece.endsWith('.'), others))
    const last = parts.at(-1)
    // two words beside each other that both differ are one mark
    if (last?.differs === differs) last.text += space + piece
    else {
      if (last && !last.differs) last.text += space
      parts.push({ text: (last?.differs || !last ? space : '') + piece, differs })
    }
    space = ''
  }
  if (space !== '') { const last = parts.at(-1); if (last) last.text += space; else parts.push({ text: space, differs: false }) }
  return parts
}

/** One of several in one field, shown in part. `long`: how much of it. */
/** `place`: what stands behind the @, which two people of one company share. */
type Shown = { same: string | null; most: number; show: (long: number) => string; place: string }
const phone = (text: string): Shown => {
  const digits = even(text).replace(/\D/g, '')
  return { same: cleanPhone(text), most: digits.length, show: (long) => `…${(digits === '' ? text : digits).slice(-long)}`, place: '' }
}
const mail = (text: string): Shown => {
  const at = text.lastIndexOf('@')
  const [person, place] = at < 0 ? [text, ''] : [text.slice(0, at), text.slice(at)]
  return { same: cleanMail(text)?.whole ?? null, most: person.length, show: (long) => `${[...person].slice(0, long).join('')}${person.length > long ? '…' : ''}`, place }
}
const SPLIT = { phone: /[,;|\n]|\s(?:oder|or|ou|lub|und|and)\s/u, mail: /[,;|\s]+/u } as const
/** So many of a field are shown. */
const MOST_SHOWN = 3

function inPart(as: 'phone' | 'mail', from: string | null, to: string | null): Beside {
  const read = (text: string | null): Shown[] => (text === null ? [] : text.split(SPLIT[as]).map((one) => one.trim()).filter((one) => one !== '' && !isNothing(one)).map(as === 'phone' ? phone : mail))
  const [left, right] = [read(from), read(to)]
  const agrees = (one: Shown, others: readonly Shown[]): boolean => one.same !== null && others.some((other) => other.same === one.same)
  const is = left.length === 0 || right.length === 0 ? 'missing' : left.some((one) => agrees(one, right)) ? 'same' : 'other'
  const parts = (shown: readonly Shown[], others: readonly Shown[]): Part[] | null => {
    if (shown.length === 0) return null
    const first = [...shown.filter((one) => agrees(one, others)), ...shown.filter((one) => !agrees(one, others))].slice(0, MOST_SHOWN)
    return first.flatMap((one, at) => {
      let long = as === 'phone' ? 4 : 1
      // what differs has to look different
      while (long < one.most && others.some((other) => (one.same === null || other.same !== one.same) && `${other.show(long)}${other.place}`.toLowerCase() === `${one.show(long)}${one.place}`.toLowerCase())) long++
      return [...(at > 0 ? [{ text: ', ', differs: false }] : []), ...(is === 'other' && one.place !== '' && others.every(({ place }) => place.toLowerCase() === one.place.toLowerCase())
        ? [{ text: one.show(long), differs: true }, { text: one.place, differs: false }] : [{ text: `${one.show(long)}${one.place}`, differs: is === 'other' }])]
    })
  }
  return { as, is, from: parts(left, right), to: parts(right, left) }
}

/** The fields that the match compares, in the order of a record. */
export function beside(from: MatchRow, to: MatchRow, compared: ReadonlySet<Field>): Beside[] {
  return FIELDS.flatMap((as, at): Beside[] => {
    if (!compared.has(as)) return []
    const [a, b] = [from, to].map((row) => { const text = row[at + 1]?.trim(); return text === undefined || text === '' ? null : text }) as [string | null, string | null]
    if (as === 'phone' || as === 'mail') return [inPart(as, a, b)]
    const plain = (text: string | null): Part[] | null => (text === null ? null : [{ text, differs: false }])
    if (a === null || b === null) return [{ as, is: 'missing', from: plain(a), to: plain(b) }]
    if (SAYS_THE_SAME[as](a, b)) return [{ as, is: 'same', from: plain(a), to: plain(b) }]
    const [left, right] = [marked(a, b), marked(b, a)]
    const isSomeMarked = [...left, ...right].some(({ differs }) => differs)
    const whole = (text: string): Part[] => [{ text, differs: true }]
    return [{ as, is: 'other', from: isSomeMarked ? left : whole(a), to: isSomeMarked ? right : whole(b) }]
  })
}
