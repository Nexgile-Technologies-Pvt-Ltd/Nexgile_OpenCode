/**
 * What a letter of ours promises: "A colleague will call you by Friday." The letter goes out, the run ends, and on Friday only the customer knows of it. So a
 * person has to see it with its day (docs/agents/promises.md). Without a model, in the eight languages of most letters, and narrow: "your parcel comes on
 * Friday", "if you send us a photo, we reply within two days" and "we can call you on Friday" promise nothing. Whoever is shown honest letters stops reading. Pure.
 */
import { sentencesOf } from '../claims/sentences.ts'
import { startOf } from '../cut/index.ts'
import { type DayInSentence, daysAsOneWord, daysIn, type PromisedBy } from './days.ts'
import { LANGUAGES, NOTHING_OF_OURS, type WordsOfPromises } from './words.ts'

export { daysIn, dueOf, type PromisedBy, SOON_DAYS } from './days.ts'

/** `answer`: somebody calls or writes. `do`: whatever else somebody here does, such as a repair. */
export const PROMISE_KINDS = ['answer', 'money', 'send', 'do'] as const
export type PromiseKind = (typeof PROMISE_KINDS)[number]

export interface FoundPromise {
  what: PromiseKind
  /** The sentence in which it stands, as it was written. */
  sentence: string
  by: PromisedBy
}

/** What is longer is no letter to a person. */
const MOST_READ = 100_000
export const MOST_OF_A_PROMISE = 600
/** A letter that promises more is a contract, or a list. */
export const MOST_PROMISES = 5
/** Of a longer sentence only its beginning is read. */
const MOST_OF_ONE = 1_500
/** What a mail before this one said: somebody else has written it, or it was promised then. */
const QUOTED = /^[ \t]*>.*$/gmu
/** So far from the words that somebody does something, a day belongs to something else. */
const NEAR = 90
/** "Wir haben heute drei Kunden informiert": in German many a verb looks the same in both. */
const HAS_BEEN = /(?<!\p{L})(?:habe|haben|hat|wurden?)\s(?:(?!(?<!\p{L})und(?!\p{L})).)*t$/iu
const CLAUSE_END = /[,;:–—]\s|\s(?:and|und|et|y|e|en|i)\s(?=(?:you|sie|vous|usted|lei|u|você|pan|pani)\s)/giu

/** The part of the sentence around it, up to the next comma: a "not" behind that is about something else. */
function clauseAround(sentence: string, start: number, end: number): string {
  let [from, to] = [0, sentence.length]
  for (const { 0: sign, index } of sentence.matchAll(CLAUSE_END)) {
    if (index + sign.length <= start) from = index + sign.length
    else if (index >= end) {
      to = index
      break
    }
  }
  return sentence.slice(from, to)
}

/** What stands behind the words belongs to them sooner than what stands in front: "we call you tomorrow and send it by Friday". */
function nearest(days: readonly DayInSentence[], end: number): DayInSentence | null {
  const far = (day: DayInSentence): number => (day.start >= end ? day.start - end : 3 * Math.max(0, end - day.end))
  const [day] = days.toSorted((a, b) => far(a) - far(b))
  return day && Math.abs(day.start - end) <= NEAR ? day : null
}

/** Null: in this language it is no promise, whatever another one finds in the same words. "Responderemos" is Spanish and Portuguese, and "si" only one of them. */
function promisesOf(sentence: string, asWords: string, days: readonly DayInSentence[], { kinds, gets, someTime, not, when }: WordsOfPromises): Map<PromiseKind, PromisedBy> | null {
  const found = new Map<PromiseKind, PromisedBy>()
  let isNone = false
  /** Where the words end. */
  const look = (words: RegExp): number | null => {
    const match = words.exec(asWords)
    if (!match) return null
    const end = match.index + match[0].length
    if (!when.test(sentence) && !HAS_BEEN.test(match[0]) && !not.test(clauseAround(sentence, match.index, end))) return end
    isNone = true
    return null
  }
  if (days.length > 0) {
    for (const what of PROMISE_KINDS)
      for (const words of kinds[what]) {
        const end = look(words)
        const day = end === null ? null : nearest(days, end)
        if (!day) continue
        found.set(what, day.by)
        break
      }
    const end = found.size === 0 && !NOTHING_OF_OURS.test(sentence) ? look(gets) : null
    const day = end === null ? null : nearest(days, end)
    if (day) found.set('send', day.by)
  } else if (someTime.some((words) => look(words) !== null)) found.set('answer', 'soon')
  return found.size === 0 && isNone ? null : found
}

/** "On Thursday, 7 January, a colleague" is one piece, whatever stands around the day. */
function withoutCommasAt(sentence: string, days: readonly DayInSentence[]): string {
  let text = sentence
  for (const { start, end } of days) for (const at of [start - 2, end]) if (text[at] === ',') text = `${text.slice(0, at)} ${text.slice(at + 1)}`
  return text
}

/** Each kind once for each day, in the order of the letter. `writtenOn`: the day on which it went out, where the area is. */
export function promisesIn(text: string, writtenOn: string): FoundPromise[] {
  const read = startOf(text, MOST_READ).replace(QUOTED, '')
  const found: FoundPromise[] = []
  for (const { start, end } of sentencesOf(read)) {
    const sentence = startOf(read.slice(start, end), MOST_OF_ONE).replace(/\s+/gu, ' ').trim()
    // a question promises nothing
    if (sentence === '' || /[?？]["'”“’»)\]]*$/u.test(sentence)) continue
    const days = daysIn(sentence, writtenOn)
    const ahead = days.filter(({ isOver }) => !isOver)
    // a day that is over is about something that was
    if (days.length > 0 && ahead.length === 0) continue
    const text = withoutCommasAt(sentence, ahead)
    const asWords = daysAsOneWord(text, ahead)
    const all = LANGUAGES.map((words) => promisesOf(text, asWords, ahead, words))
    if (all.includes(null)) continue
    const here = new Map<PromiseKind, PromisedBy>()
    for (const one of all) for (const [what, by] of one!) if (!here.has(what)) here.set(what, by)
    for (const [what, by] of here) {
      if (found.some((one) => one.what === what && JSON.stringify(one.by) === JSON.stringify(by))) continue
      found.push({ what, sentence: cut(sentence), by })
      if (found.length === MOST_PROMISES) return found
    }
  }
  return found
}

const cut = (sentence: string): string => (sentence.length <= MOST_OF_A_PROMISE ? sentence : `${startOf(sentence, MOST_OF_A_PROMISE - 2)} …`)
