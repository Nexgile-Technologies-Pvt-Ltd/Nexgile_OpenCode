/**
 * How much of a text that is still being written nothing can change any more (CHT-2).
 *
 * A model writes its answer piece by piece, and the person reads it while it comes. What the area hides must not be shown and taken back later, so
 * the end of the text is held back until no value can begin in it any more: `Pay to DE89 37` shows `Pay to`. The rest is looked at as a whole text
 * is, and gives the same words as the beginning of the whole answer will.
 */

import { openPrivateKey, SECRET_PATTERNS } from '@nexgile/agent-spec/secrets'
import { atOnce } from '../clock/index.ts'
import { CONTENT_MEANINGS, type ContentShape } from '../contracts/index.ts'
import { openHeads } from './beside.ts'
import { asksForMore, FIRST_SHAPES, findFirst, type FirstShape, findInReading, WIDE_SHAPES } from './find.ts'
import { besideWords, MORE_PATTERNS } from './find-more.ts'
import { findOwn, openOwn, type OwnRule, OwnWork } from './own-rules.ts'
import type { ContentHit } from './kinds.ts'
import { apartFrom, closer, type Reading, readingOf } from '@nexgile/agent-spec/orders'
import { SIGN } from './signs.ts'
import { openAt, type Unfinished, unfinished } from './unfinished.ts'

/** What the area hides from the person who reads: a kind that it shows to people is not among them. */
export interface HiddenWhileWritten {
  kinds: ReadonlySet<ContentShape>
  own: readonly OwnRule[]
}

/** No pattern reaches over more words, and a key of 4,000 characters is one word. */
const WINDOW = 1_000
/** In a word that is longer, only its end says something: it waits as a whole. */
const LONGEST_WORD = 2_000
const PRIVATE_KEY_BEGIN = /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY(?: BLOCK)?-----/

const firstOpen: Readonly<Record<FirstShape, readonly Unfinished[]>> = {
  secret: [PRIVATE_KEY_BEGIN, ...SECRET_PATTERNS].map(unfinished),
  ...(Object.fromEntries(Object.entries(WIDE_SHAPES).map(([kind, patterns]) => [kind, patterns.map(unfinished)])) as Record<Exclude<FirstShape, 'secret'>, Unfinished[]>),
}
const openSign = unfinished(SIGN)
const moreOpen = MORE_PATTERNS.map(({ kind, pattern }) => ({ kind, pattern: unfinished(pattern) }))

/**
 * Up to where `text` is settled. Whatever comes behind it, the checks find the same in this part. Null: nothing can be said before the whole
 * text is there, because the area hides names, and a name that is known once is found everywhere, or days: one without a year is of the year that
 * the text names somewhere.
 */
export function settledTo(text: string, { kinds, own }: HiddenWhileWritten): number | null {
  if (kinds.has('date') || CONTENT_MEANINGS.some((kind) => kinds.has(kind))) return null
  const { read, startOf } = readingOf(text)
  const lastWord = wordAt(read, wholeWords(read))
  if (read.length - lastWord >= LONGEST_WORD) return 0

  let open = Math.min(lastWord, apartFrom(read) ?? lastWord)
  const from = wordAt(read, Math.max(0, lastWord - WINDOW))
  // the checks look at both ways to read wide spaces
  const near = atOnce(closer(read))
  const nearFrom = near && wordAt(near.read, Math.max(0, near.read.length - (read.length - lastWord) - WINDOW))
  const look = (pattern: Unfinished): void => {
    open = Math.min(open, openAt(pattern, read, from))
    if (near) open = Math.min(open, near.startOf(openAt(pattern, near.read, nearFrom!)))
  }
  // half of a sign would stand there as words, and nobody could put its value back
  look(openSign)
  // a surer kind beside a hidden one decides which of the two it is, also where the area lets it through
  const last = Math.max(0, ...FIRST_SHAPES.flatMap((kind, rank) => (kinds.has(kind) ? [rank] : [])))
  for (const kind of FIRST_SHAPES.slice(0, last + 1)) firstOpen[kind].forEach(look)
  const key = openPrivateKey(read)
  if (key !== -1) open = Math.min(open, key)
  if (asksForMore(kinds)) {
    for (const { kind, pattern } of moreOpen) if (kinds.has(kind)) look(pattern)
  }
  if (asksForMore(kinds) || kinds.has('phone')) {
    const line = read.lastIndexOf('\n') + 1
    if (line > 0 && line < open && openHeads(read.slice(0, line)).some(besideWords)) open = line
  }
  if (kinds.has('time') || kinds.has('age')) open = Math.min(open, wordsBefore(read, lastWord, LONGEST_SAID))
  open = Math.min(open, openOwn(own, read, from, new OwnWork()))
  if (near) open = Math.min(open, near.startOf(openOwn(own, near.read, nearFrom!, new OwnWork())))

  const hitsIn = (part: string): Place[] => [...findInReading(part, asRead(part), kinds), ...atOnce(findOwn(own, asRead(part), new OwnWork())).hits]
  const hits = hitsIn(read)
  // a phone number gives way to a card that lies over its end. That is over when the next digit makes the card none
  const under = atOnce(findFirst(read)).filter(({ kind }) => kinds.has(kind))
  for (;;) {
    const at = wordAt(read, open)
    const inside = hitsIn(read.slice(0, at))
    // what lies over the end waits as a whole. And whoever reads this part alone has to find what the whole text says, also where a value is one
    // only because nothing stands behind it: `4 1 1 1 …` digit by digit
    const other = [...hits.filter(({ start, end }) => start < at && !inside.some(sameAs({ start, end }))), ...inside.filter((hit) => !hits.some(sameAs(hit))), ...under.filter(({ start, end }) => start < at && at < end)]
    // the checks look at this part alone. Letters that stand apart are one word only since a later one: `D E 8 9  i s  t h e`
    const alone = other.length === 0 && at > 0 ? firstDifference(readingOf(text.slice(0, startOf(at))).read, read.slice(0, at)) : null
    if (other.length === 0 && alone === null) return startOf(at)
    open = alone ?? Math.min(...other.map(({ start }) => start))
  }
}

function firstDifference(one: string, other: string): number | null {
  if (one === other) return null
  let at = 0
  while (at < one.length && one[at] === other[at]) at++
  return Math.min(at, other.length - 1)
}

type Place = Pick<ContentHit, 'start' | 'end'>
const sameAs = (one: Place) => (other: Place): boolean => one.start === other.start && one.end === other.end
const asRead = (read: string): Reading => ({ read, startOf: (index) => index, endOf: (index) => index })

/** `between a quarter past nine and half past ten`: a time or an age in words is no longer. */
const LONGEST_SAID = 10
function wordsBefore(text: string, at: number, words: number): number {
  let from = at
  for (let left = words; left > 0 && from > 0; left--) from = wordAt(text, text.slice(0, from).trimEnd().length)
  return from
}

/** Without a last character that is a word by itself, such as a Chinese one: an accent may follow it. */
const wholeWords = (text: string): number => /(?:\p{Lo}\p{M}{0,20})?$/u.exec(text.slice(-LAST_CHARACTER))!.index + Math.max(0, text.length - LAST_CHARACTER)
const LAST_CHARACTER = 40

/** Where the word begins that `at` lies in or behind: behind a space, or behind a character that is a word by itself. */
function wordAt(text: string, at: number): number {
  const WORDS = 200
  for (let to = at; to > 0; to -= WORDS) {
    const part = text.slice(Math.max(0, to - WORDS), to)
    const ends = [...part.matchAll(/[\s\p{Lo}]\p{M}*/gu)].at(-1)
    if (ends) return to - part.length + ends.index + ends[0].length
  }
  return 0
}
