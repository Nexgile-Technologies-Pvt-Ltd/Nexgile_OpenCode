/**
 * Who has written how they want to be reached, and whether an address or a number is theirs. A record with a telephone number and the address from which the
 * letter came is about its writer, a record with another name and another address about somebody else. Pure.
 */
import { asksToBe, type Way, type Wish, wishesIn } from '@nexgile/agent-spec/how-to-reach'
import { handsIn } from '@nexgile/agent-spec/passed-on'
import type { Json } from '../contracts/index.ts'
import { wholeLettersOfAnswer, wholeLettersOfInput } from '../person-requests/letters.ts'
import { formsIn, spellingsOf } from '../said-no/marks.ts'

export interface LetterWithWishes {
  wishes: Wish[]
  /** In which ways its writer asks to be reached. */
  asks: Way[]
  at: Date | null
  /** From where it came: the forms of an address or a number. Empty: nobody says. */
  from: ReadonlySet<string>
  /** Every address and every number in it and beside it, by its forms. */
  forms: ReadonlySet<string>
  /** Its words, and the names beside it, in small letters. */
  words: string
  /** It was read with the access of a person, and only they may see it. */
  isHidden: boolean
}
/** What was said in the case, `raw` with the true values where an area hides some. */
export interface SaidHere {
  by: 'system' | 'rule' | 'person' | 'agent' | 'answer' | 'others'
  texts: readonly string[]
  value?: Json
  raw?: Json
  at?: Date
  isOutside?: boolean
  isHidden?: boolean
}

/** The same letter is looked at before each action. */
const MOST_KEPT = 500
export class WishesKept {
  private readonly kept = new Map<string, { wishes: Wish[]; asks: Way[] }>()
  of(text: string): { wishes: Wish[]; asks: Way[] } {
    const key = `${text.length}:${Bun.hash(text)}`
    const there = this.kept.get(key)
    if (there) return there
    if (this.kept.size >= MOST_KEPT) this.kept.clear()
    const found = { wishes: wishesIn(text), asks: asksToBe(text) }
    this.kept.set(key, found)
    return found
  }
}

/** A day is in every record, and five digits can be a town: neither says whose record it is. */
const SAYS_WHO = /^email:|^phone:(?!\+?(?:19|20)\d{2}(?:0[1-9]|1[0-2])\d{2}$)|^number:(?!(?:19|20)\d{2}(?:0[1-9]|1[0-2])\d{2})(?:.*\p{L}|\d{6})/u
/** What a value can be known by, in every spelling. */
export const knownBy = (value: Json): Set<string> => new Set([...formsIn(value).keys()].filter((form) => SAYS_WHO.test(form)).flatMap(spellingsOf))

const wordsOf = (...texts: Array<string | null>): string => texts.flatMap((one) => one ?? []).join(' \n ').normalize('NFKC').toLowerCase().replace(/[^\S\n]+/gu, ' ')

/**
 * Each letter of the case, also those that wish nothing: a later one can take back what an earlier one says. What a colleague has passed on is the wish of whoever has
 * written it.
 */
export function lettersOfCase(said: readonly SaidHere[], kept = new WishesKept(), isColleague?: (address: string) => boolean): LetterWithWishes[] {
  const letters: LetterWithWishes[] = []
  const add = (shown: string, { raw = shown, at, from, names, isHidden, isPassedOn = false }: { raw?: string; at: Date | null; from: string | null; names: readonly string[]; isHidden: boolean; isPassedOn?: boolean }): void => {
    // what stands below an answer was said earlier, and below what a colleague says in passing it on stands the letter
    const parts = (isPassedOn ? handsIn(shown) : [shown]).map((text) => kept.of(text))
    const [wishes, asks] = [parts.flatMap((one) => one.wishes), parts.flatMap((one) => one.asks)]
    const own = knownBy([raw, ...names, from ?? ''])
    letters.push({ wishes, asks, at, from: new Set(from === null ? [] : [...knownBy(from)].filter(isWay)), forms: own, words: wordsOf(raw, ...names, from), isHidden })
  }
  for (const { by, texts, value, raw = value, at = null, isOutside = false, isHidden = false } of said) {
    if (by === 'rule' || by === 'agent' || ((by === 'person' || by === 'answer') && !isOutside)) continue
    if (by === 'system' || (by === 'others' && typeof value === 'object' && value !== null && !Array.isArray(value))) {
      const all = by === 'system' ? wholeLettersOfAnswer(value!, raw, isColleague) : wholeLettersOfInput(value as never, raw as never, at, isColleague)
      for (const one of all) add(one.text, { raw: one.rawText, at: one.at ?? at, from: one.sender, names: [...one.names, one.name ?? '', one.called ?? ''], isHidden, isPassedOn: one.isPassedOn })
    } else for (const text of texts) add(text, { at, from: null, names: [], isHidden })
  }
  return letters
}
const isWay = (form: string): boolean => form.startsWith('email:') || form.startsWith('phone:')

/** What stands beside an address or a number in the systems: the fields of its record and of those around it. */
export interface Beside {
  forms: ReadonlySet<string>
  /** Words of it that can be the name of a person. */
  names: readonly string[]
}
const NAME = /^\p{Lu}[\p{L}'’.-]+(?: \p{L}[\p{L}'’.-]*){1,4}$/u
/** "My lamp" above two letters is what they are about, and nobody's name. */
const A_TITLE = /subject|title|topic|headline|summary/iu
const DEEPEST = 10
/** The values of a record, and those of them that can be a name. */
interface Own { all: Json[]; named: Json[] }
/** Each record in which one of these forms stands. */
export function recordsWith(value: Json, forms: readonly string[]): Beside[] {
  const found: Beside[] = []
  const look = (one: Json, around: readonly Own[], depth: number): void => {
    if (typeof one !== 'object' || one === null || depth === 0) return
    if (Array.isArray(one)) {
      // a list of numbers belongs to what stands around it
      const own = one.filter((each) => typeof each !== 'object')
      if (own.length > 0 && around.length > 0 && holds(own)) add([...around, { all: own, named: own }])
      for (const each of one) look(each, around, depth - 1)
      return
    }
    const fields = Object.entries(one).filter(([, each]) => typeof each !== 'object')
    const own: Own = { all: fields.map(([, each]) => each), named: fields.flatMap(([key, each]) => (A_TITLE.test(key) ? [] : [each])) }
    if (holds(own.all)) add([...around, own])
    for (const each of Object.values(one)) look(each, [...around, own], depth - 1)
  }
  const holds = (own: Json): boolean => {
    const there = knownBy(own)
    return forms.some((form) => there.has(form))
  }
  const add = (all: readonly Own[]): void => {
    found.push({ forms: knownBy(all.flatMap((one) => one.all)), names: all.flatMap((one) => one.named).flatMap((one) => (typeof one === 'string' && NAME.test(one.trim()) ? [one.trim().toLowerCase()] : [])) })
  }
  look(value, [], DEEPEST)
  return found
}

/** Whether a record is about whoever has written this letter. */
export const isAboutWriter = ({ forms, names }: Beside, letter: Pick<LetterWithWishes, 'from' | 'forms' | 'words'>, not: readonly string[] = []): boolean =>
  [...forms].some((form) => !not.includes(form) && letter.forms.has(form)) || names.some((name) => letter.words.includes(name))
