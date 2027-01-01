/** Where a text names somebody of a list, also with a slip of the hand, in another order, or without the form of the company. Pure. */
import { even, isSameWord, isSlip, type Word, wordOf } from '../clean/letters.ts'
import { cleanName, type CleanName } from '../clean/names.ts'

/** A name as it stands in a text. */
export interface Mention {
  /** Its words, with the form of the company. */
  said: string
  at: number
  end: number
  /** Places in the list: the ones of this name, and then others of which the text has only a part of the name, or one with a slip. */
  same: number[]
  like: number[]
}

interface Token extends Word {
  at: number
  end: number
}
const MOST_WORDS = 7
/** A word that so many have says about none of them who it is. */
const MOST_OF_WORD = 60
const MOST_CUT = 20_000
/** What may stand between two words of a name: "Nordwerk & Sohn", "Nordwerk - Handels", "Co.-KG". The blanks are one each. */
const BETWEEN = /^ ?(?:(?:[-–&+/,'’"„“”()]{1,2}|\.|(?:und|and|et|y|i|e)(?![\p{L}\p{N}])) ?){0,2}$/u
/** A line can end inside a name. A paragraph cannot, and no sentence. */
const isInName = (between: string): boolean => between.split('\n', 3).length <= 2 && !/\.[ \t]*\n/.test(between) && BETWEEN.test(between.replace(/[ \t\n]+/g, ' '))
const BEGINS_LARGE = /^[\p{Lu}\p{Lt}\p{N}]/u
/** What stands in front of a name and is none of it. */
const BEFORE = new Set('firma fa firm company kunde kundin customer client klient cliente auftraggeber lieferant supplier verkaeufer kaeufer buyer seller vendor messrs societe entreprise herr frau mr mrs ms an von to from for the der die das und and zwischen between mit with bei at fuer of by durch ab la le les el los il pan pani spolka acheteur vendeur vertragspartner contractor partner rechnungsempfaenger bill ship sold deliver'.split(' '))

const keyOf = (words: readonly Word[]): string => words.map(({ written }) => written).sort().join(' ')

export class Names {
  /** By all of its words, in whatever order they stand. */
  private readonly whole = new Map<string, number[]>()
  /** By all of its letters: "Nord Werk" is "Nordwerk". */
  private readonly joined = new Map<string, number[]>()
  /** By the two words that the fewest others have. */
  private readonly rare = new Map<string, number[]>()
  private readonly counts = new Map<string, number>()
  /** What was cut once: a text that says one thing a thousand times is cut once. */
  private readonly cut = new Map<string, CleanName | null>()

  constructor(private readonly names: ReadonlyArray<CleanName | null>) {
    for (const name of names) for (const { written } of name?.words ?? []) this.counts.set(written, (this.counts.get(written) ?? 0) + 1)
    const add = (into: Map<string, number[]>, key: string, at: number): void => {
      const before = into.get(key)
      if (before) before.push(at)
      else into.set(key, [at])
    }
    for (const [at, name] of names.entries()) {
      if (!name) continue
      add(this.whole, keyOf(name.words), at)
      add(this.joined, name.joined, at)
      const words = name.words.filter(({ written }) => written.length >= 3).sort((a, b) => this.countOf(a) - this.countOf(b)).slice(0, 2)
      for (const word of new Set(words.flatMap(({ written, bare }) => [written, bare]))) add(this.rare, word, at)
    }
  }

  private clean(said: string): CleanName | null {
    let name = this.cut.get(said)
    if (name === undefined) {
      if (this.cut.size >= MOST_CUT) this.cut.clear()
      this.cut.set(said, (name = cleanName(said)))
    }
    return name
  }

  /** So many names of the list have this word. */
  countOf({ written }: Word): number {
    return this.counts.get(written) ?? 0
  }

  in(text: string): Mention[] {
    const tokens: Token[] = [...text.matchAll(/[\p{L}\p{N}\p{M}]+/gu)].map(({ 0: word, index: at }) => ({ ...wordOf(even(word)), at, end: at + word.length }))
    const isBeside = (at: number): boolean => at + 1 < tokens.length && isInName(text.slice(tokens[at]!.end, tokens[at + 1]!.at))
    const found: Mention[] = []
    for (let from = 0; from < tokens.length; from++) {
      const mention = this.wholeAt(text, tokens, from, isBeside)
      if (mention) found.push(mention)
    }
    for (let at = 0; at < tokens.length; at++) {
      const mention = this.nearAt(text, tokens, at, isBeside)
      if (mention) found.push(mention)
    }
    return onePerPlace(found, text.length)
  }

  /** The longest name that begins here with every one of its words. */
  private wholeAt(text: string, tokens: readonly Token[], from: number, isBeside: (at: number) => boolean): Mention | null {
    // in a mail that somebody typed without capital letters, one word alone is a word
    const least = BEGINS_LARGE.test(text[tokens[from]!.at]!) ? 1 : 2
    let best: Mention | null = null
    for (let to = from + least - 1; to < Math.min(tokens.length, from + MOST_WORDS) && (to === from || isBeside(to - 1)) && (to < from + 2 || isBeside(to - 2)); to++) {
      const words = tokens.slice(from, to + 1)
      // most names of two words and more are found by the first look, and "nord" and "werk" are no words of one
      const places = this.whole.get(keyOf(words)) ?? this.joined.get(words.map(({ written }) => written).join('')) ?? this.withoutFillers(text, words)
      if (!places) continue
      const end = this.withForm(text, tokens, from, to, isBeside)
      // "Nordwerk Handels GmbH" is not "Nordwerk": behind the name there is more of one
      const more = this.goesOn(text, tokens, from, to, isBeside)
      best = more === null ? { said: text.slice(tokens[from]!.at, end), at: tokens[from]!.at, end, same: places, like: [] } : { said: text.slice(tokens[from]!.at, more), at: tokens[from]!.at, end: more, same: [], like: places }
    }
    return best
  }
  /** "Müller und Söhne" is the name "Müller Söhne" in the list, and "Birke & Sohn" is "Birke Söhne" there, as everywhere where names are compared. */
  private withoutFillers(text: string, tokens: readonly Token[]): number[] | undefined {
    const [first, last] = [tokens[0]!, tokens.at(-1)!]
    const name = tokens.length < 2 ? null : this.clean(text.slice(first.at, last.end))
    if (!name || name.words.length < 2 || name.words.length > tokens.length) return undefined
    // "of Nordwerk Handels" begins one word later, and "Nordwerk Handels and" ends one word before
    const [later, before] = [this.clean(text.slice(tokens[1]!.at, last.end)), this.clean(text.slice(first.at, tokens.at(-2)!.end))]
    if (later?.words.length === name.words.length || (before?.words.length === name.words.length && before.form === name.form)) return undefined
    // "Birke Papier e.K., Nordwerk Handels GmbH": the form ends a name, so "Papier e.K., Nordwerk" is none
    const isEnded = tokens.slice(0, -1).some(({ end }) => /^\.?[,;]/u.test(text.slice(end, end + 2)) && this.clean(text.slice(first.at, end))?.form != null)
    return isEnded ? undefined : this.whole.get(keyOf(name.words))
  }

  /** A name of which one word stands here, and others of it beside it. */
  private nearAt(text: string, tokens: readonly Token[], at: number, isBeside: (at: number) => boolean): Mention | null {
    const token = tokens[at]!
    if (!BEGINS_LARGE.test(text[token.at]!)) return null
    const places = this.rare.get(token.written) ?? this.rare.get(token.bare)
    if (!places || places.length > MOST_OF_WORD) return null
    let [from, to]: [number, number] = [at, at]
    const like: number[] = []
    for (const place of places) {
      const left = this.names[place]!.words.filter((word) => !isSameWord(word, token))
      const fits = (one: Token): boolean => {
        const index = left.findIndex((word) => isSameWord(word, one) || isSlip(word.written, one.written) || (word.isCut === true && one.written.startsWith(word.written)))
        if (index >= 0) left.splice(index, 1)
        return index >= 0
      }
      let [first, last] = [at, at]
      while (first > 0 && isBeside(first - 1) && at - first < MOST_WORDS && fits(tokens[first - 1]!)) first--
      while (isBeside(last) && last - at < MOST_WORDS && fits(tokens[last + 1]!)) last++
      // one word of several that says nothing: "Handels" of "Nordwerk Handels"
      if (left.length > 0 && first === last && this.countOf(token) > 3) continue
      like.push(place)
      if (last - first > to - from) [from, to] = [first, last]
    }
    if (like.length === 0) return null
    const end = this.goesOn(text, tokens, from, to, isBeside) ?? this.withForm(text, tokens, from, to, isBeside)
    return { said: text.slice(tokens[from]!.at, end), at: tokens[from]!.at, end, same: [], like }
  }

  /** Where the name ends with the form of the company behind it. */
  private withForm(text: string, tokens: readonly Token[], from: number, to: number, isBeside: (at: number) => boolean): number {
    const begin = tokens[from]!.at
    const own = this.clean(text.slice(begin, tokens[to]!.end))
    const isForm = (token: Token): boolean => this.clean(`${own!.words.map(({ written }) => written).join(' ')} ${text.slice(token.at, token.end)}`)?.form != null
    let end = tokens[to]!.end
    for (let at = to; own && at < to + 6 && isBeside(at); at++) {
      const next = tokens[at + 1]!
      const more = this.clean(text.slice(begin, next.end))
      if (!more || more.words.length !== own.words.length) continue
      // "GmbH & Co. KG" ends with "KG", and "GmbH and" before the "and"
      if (isForm(next) || more.form !== this.clean(text.slice(begin, tokens[at]!.end))?.form) end = next.end
    }
    // "Ltd." and "e.K." have their full stop
    return text[end] === '.' && /(?:\.\p{L}|Ltd|Inc|Corp|Co)$/u.test(text.slice(begin, end)) ? end + 1 : end
  }

  /** Other words with a capital letter stand between it and the form of a company, so the name is a longer one. Null: it is not. */
  private goesOn(text: string, tokens: readonly Token[], from: number, to: number, isBeside: (at: number) => boolean): number | null {
    const begin = tokens[from]!.at
    const own = this.clean(text.slice(begin, tokens[to]!.end))
    for (let at = to; at < to + 4 && isBeside(at); at++) {
      const next = tokens[at + 1]!
      const more = this.clean(text.slice(begin, next.end))
      if (!own || !more) return null
      if (more.form !== null && more.form !== own.form) return more.words.length > own.words.length ? this.withForm(text, tokens, from, at + 1, isBeside) : null
      if (!BEGINS_LARGE.test(text[next.at]!) || BEFORE.has(next.written)) return null
    }
    return null
  }
}

/** A document that says one name again and again says nothing new with it. */
const MOST_TIMES = 20

/** Of several that stand in one place, the one that says the most. */
function onePerPlace(found: readonly Mention[], length: number): Mention[] {
  const isTaken = new Uint8Array(length)
  const kept: Mention[] = []
  const worth = ({ at, end, same }: Mention): number => (end - at) * 2 + (same.length > 0 ? 1 : 0)
  for (const one of found.toSorted((a, b) => worth(b) - worth(a) || a.at - b.at)) {
    if (isTaken.subarray(one.at, one.end).some(Boolean)) continue
    isTaken.fill(1, one.at, one.end)
    kept.push(one)
  }
  const times = new Map<string, number>()
  return kept.sort((a, b) => a.at - b.at).filter(({ said }) => {
    const before = times.get(said) ?? 0
    times.set(said, before + 1)
    return before < MOST_TIMES
  })
}
