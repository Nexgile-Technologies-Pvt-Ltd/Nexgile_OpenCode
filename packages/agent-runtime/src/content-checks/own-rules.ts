/**
 * What an area has written itself: words and patterns that are found beside the kinds that the Runtime knows. In which forms a word is found
 * says own-words.ts. A pattern is one of the expression language
 * (docs/agents/expressions.md): it cannot point back or look around, and its time is limited. Neither begins or ends inside a word.
 */

import { LONGEST_OWN, type Severity, whyNoPattern } from '@nexgile/agent-spec/content-rules'
import { Pattern } from '@nexgile/agent-spec/expr'
import type { ContentPlace, ContentRule } from '../contracts/index.ts'
import { atOnce } from '../clock/index.ts'
import { closer, type Reading, withLatinLetters } from '@nexgile/agent-spec/orders'
import { OwnWords } from './own-words.ts'

export interface OwnRule {
  /** As the Console and the record call it. It says nothing about the words. */
  name: string
  words: readonly string[]
  pattern: string | null
  places: Readonly<Record<ContentPlace, ContentRule>>
  /** Left out: nobody has said how bad it is. */
  severity?: Severity
  /** In these places the table of severities says what follows (`follows.ts`), so a stricter table of another level counts for it too. */
  bySeverity?: readonly ContentPlace[]
}

/** One place where a rule of the area fits, in the text as it is written. */
export interface OwnHit {
  rule: OwnRule
  start: number
  end: number
  /** What stands there, as a person reads it: `Müller` where a page has `M&uuml;ller`. */
  read: string
}

export { LONGEST_OWN, whyNoPattern }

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

interface Ready {
  words: OwnWords | null
  pattern: Pattern | null
}
const ready = new WeakMap<OwnRule, Ready>()

function made(rule: OwnRule): Ready {
  const known = ready.get(rule)
  if (known) return known
  const one: Ready = {
    words: rule.words.length === 0 ? null : new OwnWords(rule.words),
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
    if (words) open = Math.min(open, words.openFrom(text, from))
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
export function* findOwn(rules: readonly OwnRule[], reading: Reading, work: OwnWork): Generator<void, FoundOwn> {
  const { hits, tooLong } = yield* ownIn(rules, reading, work)
  const patterns = rules.filter((rule) => rule.pattern && !tooLong.includes(rule.name))
  // a pattern with a space in it, in a text of the width of a page
  const near = patterns.length === 0 ? null : yield* closer(reading.read)
  if (!near) return { hits, tooLong }
  const more = yield* ownIn(patterns, { read: near.read, startOf: (index) => reading.startOf(near.startOf(index)), endOf: (index) => reading.endOf(near.endOf(index)) }, work)
  const place = ({ rule, start, end }: OwnHit) => `${start} ${end} ${rule.name}`
  const known = new Set(hits.map(place))
  return { hits: [...hits, ...more.hits.filter((hit) => !known.has(place(hit)))], tooLong: [...tooLong, ...more.tooLong] }
}

function* ownIn(rules: readonly OwnRule[], { read, startOf, endOf }: Reading, work: OwnWork): Generator<void, FoundOwn> {
  if (rules.length === 0 || read === '') return { hits: [], tooLong: [] }
  const text = yield* withLatinLetters(read)
  const hits: OwnHit[] = []
  const tooLong: string[] = []
  work.allow(20 * text.length)
  for (const rule of rules) {
    const { words, pattern } = made(rule)
    const add = (start: number, end: number) => hits.push({ rule, start: startOf(start), end: endOf(end), read: read.slice(start, end) })
    if (words) for (const [start, end] of yield* words.findAll(text)) add(start, end)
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
