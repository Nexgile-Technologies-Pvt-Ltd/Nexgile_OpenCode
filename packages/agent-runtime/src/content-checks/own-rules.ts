/**
 * What an area has written itself: words and patterns that are found beside the kinds that the Runtime knows. A word is found in small and
 * capital letters alike, over a line end, and with letters of another script that look the same. A pattern is one of the expression language
 * (docs/agents/expressions.md): it cannot point back or look around, and its time is limited. Neither begins or ends inside a word.
 */

import { Pattern, PatternError } from '@nexgile/agent-spec/expr'
import type { ContentPlace, ContentRule } from '../contracts/index.ts'
import { atOnce } from '../clock/index.ts'
import { eachMatch, type Reading, withLatinLetters } from './reading.ts'
import { openAt, unfinished } from './unfinished.ts'

export interface OwnRule {
  /** As the Console and the record call it. It says nothing about the words. */
  name: string
  words: readonly string[]
  pattern: string | null
  places: Readonly<Record<ContentPlace, ContentRule>>
}

/** One place where a rule of the area fits, in the text as it is written. */
export interface OwnHit {
  rule: OwnRule
  start: number
  end: number
}

/** A pattern fits at most so many characters. */
export const LONGEST_OWN = 500

class TooMuchWork extends Error {}

/** The work that all patterns may do for one value. A pattern without a trap takes a few steps for each character. */
export class OwnWork {
  private left = 5_000_000
  allow(more: number): void {
    this.left += more
  }
  readonly spend = (work: number): void => {
    this.left -= work
    if (this.left < 0) throw new TooMuchWork()
  }
}

const ANY_TEXT = 'Please send the 2 parts to our office before Friday, thank you.'

/** What is wrong with a pattern, for the person who writes the settings, or null. */
export function whyNoPattern(source: string): string | null {
  try {
    // a pattern such as ".+" would hide every text
    const taken = atOnce(new Pattern(source).findAll(ANY_TEXT, LONGEST_OWN, () => {})).reduce((all, [start, end]) => all + end - start, 0)
    return taken > ANY_TEXT.length / 2 ? 'It fits in every text. Write what the value looks like, such as "K-[0-9]{6}".' : null
  } catch (error) {
    if (error instanceof PatternError) return error.message
    throw error
  }
}

const escaped = (text: string) => text.replace(/[\\^$.*+?()[\]{}|/]/g, String.raw`\$&`)
/** The word with any space or line end between its parts, in both ways in which Unicode writes a letter with an accent. */
function written(word: string): string[] {
  const parts = (form: 'NFC' | 'NFD') => word.normalize(form).trim().split(/\s+/).map(escaped).join(String.raw`\s{1,20}`)
  return [...new Set([parts('NFC'), parts('NFD')])]
}

/** A letter or a digit of a word that goes on. Not of Chinese or Japanese, which write no spaces between words. */
const OF_WORD = String.raw`[\p{LC}\p{N}]`

interface Ready {
  words: RegExp | null
  pattern: Pattern | null
}
const ready = new WeakMap<OwnRule, Ready>()
const unfinishedWords = new WeakMap<OwnRule, RegExp>()

function made(rule: OwnRule): Ready {
  const known = ready.get(rule)
  if (known) return known
  // the longest first, so that "Falcon Two" is not found as "Falcon"
  const words = [...rule.words].sort((a, b) => b.length - a.length).flatMap(written)
  const one: Ready = {
    // an accent that stands alone belongs to the letter before it
    words: words.length === 0 ? null : new RegExp(`(?<!${OF_WORD}(?=${OF_WORD}))(?:${words.join('|')})(?!\\p{M})(?!(?<=${OF_WORD})${OF_WORD})`, 'giu'),
    pattern: rule.pattern === null ? null : new Pattern(rule.pattern),
  }
  ready.set(rule, one)
  return one
}

export interface FoundOwn {
  hits: OwnHit[]
  /** The rules whose pattern took too long: nobody knows what they would have found. */
  tooLong: string[]
}

/** Where in a text that is still being written the first of these rules could fit when it goes on. The length of the text: nowhere. */
export function openOwn(rules: readonly OwnRule[], read: string, from: number, work: OwnWork): number {
  const text = atOnce(withLatinLetters(read))
  let open = text.length
  work.allow(20 * text.length)
  for (const rule of rules) {
    const { words, pattern } = made(rule)
    if (words) {
      const whole = (unfinishedWords.get(rule) ?? unfinishedWords.set(rule, unfinished(words)).get(rule))!
      open = Math.min(open, openAt(whole, text, from))
    }
    try {
      if (pattern) open = Math.min(open, pattern.openFrom(text, LONGEST_OWN, work.spend))
    } catch (error) {
      // the whole text will not be looked at with this pattern either
      if (!(error instanceof TooMuchWork)) throw error
    }
  }
  return open
}

/** Where the rules fit in a text, one after the other. `work` ends a pattern that takes too long; the other rules go on. */
export function* findOwn(rules: readonly OwnRule[], { read, startOf, endOf }: Reading, work: OwnWork): Generator<void, FoundOwn> {
  if (rules.length === 0 || read === '') return { hits: [], tooLong: [] }
  const text = yield* withLatinLetters(read)
  const hits: OwnHit[] = []
  const tooLong: string[] = []
  work.allow(20 * text.length)
  for (const rule of rules) {
    const { words, pattern } = made(rule)
    const add = (start: number, end: number) => hits.push({ rule, start: startOf(start), end: endOf(end) })
    if (words) {
      const rest = eachMatch(text, words, (match) => add(match.index, match.index + match[0].length))
      if (rest) yield* rest
    }
    try {
      if (pattern?.test(text, work.spend)) for (const [start, end] of yield* pattern.findAll(text, LONGEST_OWN, work.spend)) add(start, end)
    } catch (error) {
      if (!(error instanceof TooMuchWork)) throw error
      tooLong.push(rule.name)
    }
    if (text.length > 20_000) yield
  }
  return { hits, tooLong }
}
