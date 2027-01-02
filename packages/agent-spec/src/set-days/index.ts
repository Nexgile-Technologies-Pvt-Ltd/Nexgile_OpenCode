/**
 * The day that a letter sets us: "If we do not hear from you by 12 January, we hand it to our lawyer." The agent answers on the first day, its answer waits
 * for a yes, and nobody who has forty others in the inbox knows that this one has a day (docs/agents/promises.md). Without a model, in the eight languages of
 * most letters, and narrow: "I bought it on Friday", "the sale ends on Friday" and "I will send it back by Friday" set no day. Pure.
 */
import { sentencesOf } from '../claims/sentences.ts'
import { startOf } from '../cut/index.ts'
import { type DayInSentence, daysAsOneWord, daysIn, type PromisedBy } from '../promises/days.ts'
import { PROMISE_KINDS, type PromiseKind } from '../promises/index.ts'
import { FOR_EVERYBODY, LANGUAGES, LATEST_BEHIND, OTHERWISE, UNTIL, WHETHER, type WordsOfDays } from './words.ts'

/** What they want: an answer, money, something that is sent to them, or something else. `offer`: until then we can take what they offer. */
export const WANTED_KINDS = [...PROMISE_KINDS, 'offer'] as const
export type WantedKind = PromiseKind | 'offer'

export interface SetDay {
  what: WantedKind
  /** The sentence in which it stands, as it was written. */
  sentence: string
  by: Exclude<PromisedBy, 'soon'>
  /** They say what happens otherwise. */
  isLast: boolean
}

const MOST_READ = 100_000
const MOST_OF_A_SENTENCE = 600
const MOST_OF_ONE = 1_500
/** A letter that sets more days is a plan, or a list. */
export const MOST_DAYS = 5
/** What a mail before this one said. */
const QUOTED = /^[ \t]*>.*$/gmu
/** One piece of a sentence. A comma in "On Friday, 8 January, please" is none: `withoutCommasAt`. */
const PIECES = /[,;:–—]\s|\s[-–—]\s/gu

interface Piece { start: number; end: number }
function piecesOf(sentence: string): Piece[] {
  const pieces: Piece[] = []
  let start = 0
  for (const { 0: sign, index } of sentence.matchAll(PIECES)) {
    pieces.push({ start, end: index })
    start = index + sign.length
  }
  return [...pieces, { start, end: sentence.length }]
}
function withoutCommasAt(sentence: string, days: readonly DayInSentence[]): string {
  let text = sentence
  for (const { start, end } of days) for (const at of [start - 2, end]) if (text[at] === ',') text = `${text.slice(0, at)} ${text.slice(at + 1)}`
  return text
}

/** Whether there is time until this day, and not something on it. */
function isUntil(sentence: string, { start, end, by }: DayInSentence): boolean {
  return (typeof by === 'object' && 'workDays' in by) || UNTIL.test(sentence.slice(Math.max(0, start - 30), start)) || UNTIL.test(sentence.slice(start, end).split(/\s/u).slice(0, 2).join(' ')) || LATEST_BEHIND.test(sentence.slice(end, end + 20))
}

/** What this language finds around the day. `no`: it is the day of something else, whatever another language says. */
function wantedOf(sentence: string, pieces: readonly Piece[], { day, until }: { day: DayInSentence; until: boolean }, words: WordsOfDays): { what: WantedKind; isLast: boolean } | 'no' | null {
  const at = pieces.findIndex(({ start, end }) => day.start >= start && day.start < end)
  const textOf = (from: number, to: number): string => sentence.slice(pieces[Math.max(0, from)]!.start, pieces[Math.min(pieces.length - 1, to)]!.end)
  const own = textOf(at, at)
  // the silence of us is what they speak of, whoever "we" is
  for (const text of [own, textOf(at - 1, at), textOf(at, at + 1)]) if (words.silence.test(text)) return { what: words.does.money.test(text) || words.things.money?.test(text) ? 'money' : 'answer', isLast: true }
  if (words.holds.test(own) || (until && words.holds.test(textOf(at - 1, at)))) return { what: 'offer', isLast: false }
  if (words.never.test(own) || words.questions.test(sentence)) return 'no'
  const theirs = words.own.exec(own)
  if (theirs && !words.asks.test(own.slice(theirs.index + 1))) return 'no'
  for (const text of [own, textOf(at - 1, at), textOf(at, at + 1), textOf(at - 1, at + 1)]) {
    if (text !== own && words.own.test(text)) continue
    if (words.asks.test(text)) {
      for (const what of PROMISE_KINDS) {
        const does = words.does[what].exec(text)
        if (does && (until || !WHETHER.test(text.slice(does.index + does[0].length)))) return { what, isLast: false }
      }
      if (until) for (const what of PROMISE_KINDS) if (words.things[what]?.test(text)) return { what, isLast: false }
    }
    if (until && words.due.test(text)) return { what: 'money', isLast: false }
    if (until && words.needs.test(text)) return { what: PROMISE_KINDS.find((what) => words.does[what].test(text) || words.things[what]?.test(text)) ?? 'do', isLast: false }
  }
  return null
}

/** The days that a letter sets, in its order, each one once for each thing. `writtenOn`: the day of the letter, where it came. */
export function setDaysIn(text: string, writtenOn: string): SetDay[] {
  const read = startOf(text, MOST_READ).replace(QUOTED, '')
  const found: SetDay[] = []
  const all = sentencesOf(read).map(({ start, end }) => startOf(read.slice(start, end), MOST_OF_ONE).replace(/\s+/gu, ' ').trim())
  for (const [index, whole] of all.entries()) {
    if (whole === '' || FOR_EVERYBODY.test(whole)) continue
    const days = daysIn(whole, writtenOn).filter(({ isOver, by }) => !isOver && by !== 'soon')
    if (days.length === 0) continue
    const sentence = withoutCommasAt(whole, days)
    const asWords = daysAsOneWord(sentence, days)
    const pieces = piecesOf(asWords)
    for (const day of days) {
      const each = LANGUAGES.map((words) => wantedOf(asWords, pieces, { day, until: isUntil(sentence, day) }, words))
      const one = each.includes('no') ? null : each.find((some) => some !== null)
      if (!one || one === 'no') continue
      const by = day.by as SetDay['by']
      if (found.some(({ what, by: other }) => what === one.what && JSON.stringify(other) === JSON.stringify(by))) continue
      const next = all[index + 1] ?? ''
      const isNext = OTHERWISE.test(next)
      found.push({ what: one.what, sentence: cut(isNext ? `${whole} ${next}` : whole), by, isLast: one.isLast || OTHERWISE.test(whole) || isNext })
      if (found.length === MOST_DAYS) return found
      break
    }
  }
  return found
}

const cut = (sentence: string): string => (sentence.length <= MOST_OF_A_SENTENCE ? sentence : `${startOf(sentence, MOST_OF_A_SENTENCE - 2)} …`)
