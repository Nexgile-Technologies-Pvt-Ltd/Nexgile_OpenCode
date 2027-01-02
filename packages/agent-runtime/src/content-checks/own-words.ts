/**
 * The words of an area in a text, as people and programs write them. A word is brought into one form, in which `STRASSE` is `Straße`, `Mueller` is
 * `Müller` and `O’Neil` is `O'Neil`, and so is the text, step by step, wherever a word could begin. What stands between the parts of a word is
 * compared by its kind: the space of `Blue Heron` is a line end, the `-` of `Blue-Heron.pdf`, or the end of a tag and a space as well.
 *
 * This is no regular expression, because one for 500 words of 200 characters with all of that is too large to be made.
 */

import { isLong, readingOf, withoutLookalikes } from '@nexgile/agent-spec/orders'

/** What stands around a part of a word in a page or in Markdown: `<b>Blue</b> Heron`, `**Blue** *Heron*`. */
const AROUND = String.raw`(?:<[^<>]{1,200}>|[*~]){0,6}`
/** A mail program writes `> ` in front of each line that it quotes. */
const QUOTED = String.raw`(?:>[>\s]{0,8})?`
/**
 * A line end with what a program writes in front of the next line: its number in a file that an agent reads (`13→`, `13\t`, `13:`, `13 |`), the sign of a comparison, and the sign of a
 * comment, so that a name stays one in `// for Blue` and `// Heron`.
 */
const COMMENT = String.raw`(?:/{2,3}!?|#{1,6}|--|;{1,3}|%{1,2}|/?\*{1,2}|>[>\s]{0,8})`
const NUMBER = String.raw`\d{1,7}(?:[\t→:-]|[^\S\n]?[|│])`
const SIGNS = String.raw`(?:${COMMENT}|[+-][^\S\n]{0,40}${COMMENT}?)`
const NEXT_LINE = String.raw`[^\S\n]{0,20}\r?\n[^\S\n]{0,40}(?:${NUMBER}[^\S\n]{0,40}${SIGNS}?|${SIGNS})[^\S\n]{0,40}`

/** A kind of place between two parts of a word. In the one form of a word it is one character, which Unicode keeps free for programs. */
const SPACE = '\uFDD0'
const DASH = '\uFDD1'
/** `ACME-42` is not the 42 of "at ACME 42 people work". */
const DASH_BEFORE_DIGIT = '\uFDD2'
const BETWEEN: readonly (readonly [kind: string, pattern: RegExp])[] = [
  [SPACE, new RegExp(String.raw`${AROUND}(?:[\s_]{1,20}${QUOTED}|[-+.]|<br\s{0,3}/?>\s{0,20})${AROUND}`, 'uy')],
  [DASH, new RegExp(String.raw`${AROUND}(?:-\s{0,20}${QUOTED}|[\s_]{1,20})${AROUND}`, 'uy')],
  [DASH_BEFORE_DIGIT, new RegExp(String.raw`${AROUND}(?:-\s{0,20}${QUOTED}|_)${AROUND}`, 'uy')],
  [SPACE, new RegExp(AROUND + NEXT_LINE + AROUND, 'uy')],
  [DASH, new RegExp(`${AROUND}-?${NEXT_LINE}${AROUND}`, 'uy')],
  [DASH_BEFORE_DIGIT, new RegExp(`${AROUND}-${NEXT_LINE}${AROUND}`, 'uy')],
]
/** A line of a document may end inside of a word: `Falken-` and `horst`. */
const LINE_ENDS = [new RegExp(String.raw`-\s{0,3}\n[^\S\n]{0,20}${QUOTED}`, 'uy'), new RegExp(`-${NEXT_LINE}`, 'uy')]
const APOSTROPHE = /^['’‘ʼ´`]$/

/** What may still become a place between two parts, or a character that is written as `&uuml;`, `%C3%BC` or `\u00fc`, when the text goes on. */
const NOT_YET = /^(?:(?:<[^<>]{0,200}>|[\s_*~+.>-])*(?:<[^<>]{0,200})?|[\s*~-]{0,40}\n[^\n\p{L}]{0,100}|&[#\w]{0,12}|%[0-9a-fA-F%]{0,11}|\\{1,8}\w{0,5})$/u
/** What may stand directly behind a word and say that it is none, because no word ends there. */
const TAIL = /^[^\s\p{Lo}]{0,12}$/u
const LONGEST_BETWEEN = 3_000

/** Neither begins nor ends a word inside of another one. Not said of Chinese or Japanese, which write no spaces between words. */
const OF_WORD = /^[\p{LC}\p{N}]/u
const IS_LETTER = /^\p{LC}/u
const isPlain = (code: number): boolean => (code >= 97 && code <= 122) || (code >= 65 && code <= 90) || (code >= 48 && code <= 57)
const isOfWord = (char: string): boolean => (char.charCodeAt(0) < 0x80 ? isPlain(char.charCodeAt(0)) : OF_WORD.test(char))
const isLetter = (char: string): boolean => IS_LETTER.test(char)
const isMark = (code: number): boolean => code >= 0x300 && /^\p{M}/u.test(String.fromCodePoint(code))

/** A letter with its accents, in the one form. */
function oneForm(letter: string): string {
  if (letter < '\x80' && letter.length === 1) return letter.toLowerCase()
  if (APOSTROPHE.test(letter)) return "'"
  return letter.normalize('NFD').toLowerCase().normalize('NFD').replace(/([aou])\u0308/g, '$1e').replaceAll('ß', 'ss').replaceAll('ς', 'σ').replaceAll('ſ', 's')
}

/** Where the letter at `at` ends, with the accents that stand behind it as characters of their own. */
function endOfLetter(text: string, at: number): number {
  let end = at + (text.codePointAt(at)! > 0xffff ? 2 : 1)
  while (end < text.length && isMark(text.codePointAt(end)!)) end += text.codePointAt(end)! > 0xffff ? 2 : 1
  return end
}

const letterBefore = (text: string, at: number): string => {
  const low = text.charCodeAt(at - 1)
  return low >= 0xdc00 && low <= 0xdfff ? text.slice(Math.max(0, at - 2), at) : text.slice(Math.max(0, at - 1), at)
}

/** A word of the area in the one form. Empty: nobody can see anything of it. */
function wordInOneForm(word: string): string {
  const text = withoutLookalikes(readingOf(word).read).trim()
  let all = ''
  let before = ''
  for (let at = 0; at < text.length; ) {
    const space = /^\s+/.exec(text.slice(at))
    const end = space ? at + space[0].length : endOfLetter(text, at)
    const letter = text.slice(at, end)
    const next = text.slice(end, end + 2)
    if (space) all += SPACE
    else if (letter === '-' && isOfWord(before) && isOfWord(next)) all += /^\p{N}/u.test(next) ? DASH_BEFORE_DIGIT : DASH
    // `O'Neil` is `ONeil` as well
    else if (!APOSTROPHE.test(letter) || !isOfWord(before)) all += oneForm(letter)
    before = letter
    at = end
  }
  return all
}

/** After so many characters of a long text the program can do something else. */
const REST_AFTER = 50_000

export class OwnWords {
  /** Sorted, so that all words that begin with the same characters stand beside each other. */
  private readonly words: readonly string[]
  /** Which characters of a text a word can begin with, as far as they are ASCII. All others are looked up. */
  private readonly begins = new Uint8Array(0x80)
  private isOpen = false

  constructor(words: readonly string[]) {
    this.words = [...new Set(words.map(wordInOneForm))].filter((word) => word !== '').sort((a, b) => (a < b ? -1 : 1))
    for (const word of this.words) for (const letter of [word[0]!, word[0]!.toUpperCase()]) if (letter < '\x80') this.begins[letter.charCodeAt(0)] = 1
  }

  /** Where the words stand, one behind the other; of two that begin at the same place the longer one. */
  *findAll(text: string): Generator<void, [start: number, end: number][]> {
    const found: [number, number][] = []
    let rested = 0
    for (let at = this.nextBegin(text, 0); at < text.length; ) {
      const end = this.endFrom(text, at)
      if (end > at) found.push([at, end])
      at = this.nextBegin(text, end > at ? end : at + 1)
      if (isLong(text) && at - rested > REST_AFTER) {
        rested = at
        yield
      }
    }
    return found
  }

  /** Where in a text that is still being written, not before `from`, the first word begins that could be there when it goes on. The length of the text: nowhere. */
  openFrom(text: string, from: number): number {
    for (let at = this.nextBegin(text, from); at < text.length; at = this.nextBegin(text, at + 1)) {
      this.isOpen = false
      const end = this.endFrom(text, at)
      if (this.isOpen || (end > at && text.length - end <= 12 && TAIL.test(text.slice(end)))) return at
    }
    return text.length
  }

  /** No word begins with an accent that belongs to the letter before it, nor inside of another word. */
  private nextBegin(text: string, from: number): number {
    for (let at = from; at < text.length; at++) {
      const code = text.charCodeAt(at)
      if (code < 0x80 ? this.begins[code] === 0 : (code >= 0xdc00 && code <= 0xdfff) || isMark(text.codePointAt(at)!)) continue
      if (at === 0 || !isOfWord(letterBefore(text, at)) || !isOfWord(text.slice(at, at + 2))) return at
    }
    return text.length
  }

  /** Where the longest word that begins at `start` ends. -1: none. */
  private endFrom(text: string, start: number): number {
    return this.goOn(text, start, 0, this.words.length, 0, true)
  }

  /**
   * From the words `low` to `high`, whose first `depth` characters stand in the text up to `at`. `mayStop`: a word can end here, and something else than a
   * letter can follow.
   */
  private goOn(text: string, at: number, low: number, high: number, depth: number, mayStop: boolean): number {
    let longest = -1
    for (;;) {
      if (mayStop && depth > 0) {
        if (this.words[low]!.length === depth && !(isOfWord(letterBefore(text, at)) && isOfWord(text.slice(at, at + 2)))) longest = Math.max(longest, at)
        if (this.words[high - 1]!.length === depth) return longest
      }
      if (mayStop && depth > 0 && !isPlain(text.charCodeAt(at))) {
        if (text.length - at < LONGEST_BETWEEN && NOT_YET.test(text.slice(at))) this.isOpen = true
        for (const [kind, pattern] of BETWEEN) {
          const [from, to] = this.beginningWith(kind, low, high, depth)
          if (from === to) continue
          pattern.lastIndex = at
          if (pattern.test(text)) longest = Math.max(longest, this.goOn(text, pattern.lastIndex, from, to, depth + 1, true))
        }
        if (isOfWord(letterBefore(text, at)) && APOSTROPHE.test(text[at] ?? '')) longest = Math.max(longest, this.goOn(text, at + 1, low, high, depth, false))
        if (text[at] === '-' && isLetter(letterBefore(text, at))) {
          for (const lineEnd of LINE_ENDS) {
            lineEnd.lastIndex = at
            if (lineEnd.test(text)) longest = Math.max(longest, this.goOn(text, lineEnd.lastIndex, low, high, depth, false))
          }
        }
      }
      if (at >= text.length || (!mayStop && !isOfWord(text.slice(at, at + 2)))) {
        if (at >= text.length) this.isOpen = true
        return longest
      }
      const isAlone = isPlain(text.charCodeAt(at)) && !(text.charCodeAt(at + 1) >= 0x80)
      const end = isAlone ? at + 1 : endOfLetter(text, at)
      for (const char of isAlone ? text[at]!.toLowerCase() : oneForm(text.slice(at, end)).split('')) {
        ;[low, high] = this.beginningWith(char, low, high, depth++)
        if (low === high) return longest
      }
      at = end
      mayStop = true
    }
  }

  /** Those of the words `low` to `high` that have `char` at `depth`. */
  private beginningWith(char: string, low: number, high: number, depth: number): [low: number, high: number] {
    const first = (isBefore: (one: string) => boolean, from: number): number => {
      let [least, most] = [from, high]
      while (least < most) {
        const middle = (least + most) >> 1
        if (isBefore(this.words[middle]![depth] ?? '')) least = middle + 1
        else most = middle
      }
      return least
    }
    const from = first((one) => one < char, low)
    return [from, first((one) => one <= char, from)]
  }
}
