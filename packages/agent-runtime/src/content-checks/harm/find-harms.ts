/**
 * What of a text can hurt people: for each subject and level, how many of its sentences. A small model looks at every sentence and is quick. Where
 * it is not sure that a sentence is harmless, a second one reads it as a whole and decides. Here it is said from which chance on an answer counts.
 */
import { CONTENT_HARMS, type ContentHarm, HARM_LEVELS, type HarmLevel } from '../../contracts/index.ts'
import { isAboutAccess } from './access.ts'
import { withoutAround } from './around.ts'
import { featuresOf, WORDS_MOST } from './features.ts'
import { HarmModel, readHarmWeights } from './model.ts'
import { type PlainWord, plainWordsOf, writtenOf } from './plain-words.ts'
import { readSecondWeights, SecondModel } from './second/model.ts'
import { stretchesOf } from './sentences.ts'

/** How many sentences there are of each subject and level: `hate` low, medium, high, `threats` low and so on. */
export type HarmCounts = readonly number[]
export const NO_HARMS: HarmCounts = Array.from({ length: CONTENT_HARMS.length * HARM_LEVELS.length }, () => 0)

export const countOf = (counts: HarmCounts, harm: ContentHarm, level: HarmLevel): number => counts[CONTENT_HARMS.indexOf(harm) * HARM_LEVELS.length + HARM_LEVELS.indexOf(level)]!

/** The level of each subject in one stretch of text; -1: nothing of it. */
type Levels = Int8Array<ArrayBuffer>
const NONE: Readonly<Levels> = new Int8Array(CONTENT_HARMS.length).fill(-1)

/**
 * A second look takes some milliseconds, a hundred times as long as the first. So many has one text at most: a letter never gets there, and nobody
 * can keep the program busy with a very long text that is made for it. Behind them the first model decides alone.
 */
export const SECOND_LOOKS_MOST = 500
/** An answer that is still being written is looked at again with each sentence, and a conversation repeats itself. */
const SEEN_MOST = 5_000

export interface HarmModels {
  first: HarmModel
  second: SecondModel
  /** What the second look said, by the digest of the sentence: never a word of it. */
  seen: Map<string, Levels>
}

export const HARM_MODEL_FILES = { first: new URL('./model.bin', import.meta.url), second: new URL('./second/model.bin', import.meta.url) } as const

export async function readHarmModels(): Promise<HarmModels> {
  const [first, second] = await Promise.all([HARM_MODEL_FILES.first, HARM_MODEL_FILES.second].map((file) => Bun.file(file).bytes())) as [Uint8Array, Uint8Array]
  return { first: new HarmModel(readHarmWeights(first)), second: new SecondModel(readSecondWeights(second)), seen: new Map() }
}

export function levelsOf(chances: ArrayLike<number>, sure: ArrayLike<number>): Levels {
  const levels = NONE.slice()
  for (let harm = 0; harm < CONTENT_HARMS.length; harm++) {
    // it is of a level when it is of the levels below it, too
    for (let level = 0; level < HARM_LEVELS.length && chances[harm * HARM_LEVELS.length + level]! >= sure[harm * HARM_LEVELS.length + level]!; level++) levels[harm] = level
  }
  return levels
}

export const isDoubtful = (chances: ArrayLike<number>, doubt: number): boolean => CONTENT_HARMS.some((_, harm) => chances[harm * HARM_LEVELS.length]! >= doubt)

/** Among many harmless words the first model takes less notice of a few others, so it sees a long sentence in parts, too. */
const PART = 12
/** Without the words around it a part looks worse than it is, and each second look takes some milliseconds. */
const DOUBT_OF_PART = 0.08
/** Whether the first model cannot say that a sentence is harmless, as a whole and in parts. `whole`: what it says of all words. */
export function isDoubted(words: readonly PlainWord[], whole: ArrayLike<number>, first: HarmModel, doubt: number): boolean {
  if (isDoubtful(whole, doubt)) return true
  if (words.length <= PART + 2) return false
  for (let at = 0; at === 0 || at + PART / 2 < words.length; at += PART / 2) if (isDoubtful(first.chances(featuresOf(words.slice(at, at + PART))), Math.max(doubt, DOUBT_OF_PART))) return true
  return false
}

const digestOf = (text: string): string => new Bun.CryptoHasher('sha256').update(text).digest('base64')

/** `looks`: how often this text had a second look. */
function levelsIn(text: string, { first, second, seen }: HarmModels, looks: { count: number }): Readonly<Levels> {
  const words = plainWordsOf(text).slice(0, WORDS_MOST)
  const chances = first.chances(featuresOf(words))
  if (!isDoubted(words, chances, first, second.weights.doubt)) return NONE
  const written = writtenOf(words)
  if (isAboutAccess(written)) return NONE
  const digest = digestOf(written)
  const known = seen.get(digest)
  if (known) return known
  if (looks.count >= SECOND_LOOKS_MOST) return levelsOf(chances, first.weights.sure)
  looks.count++
  const levels = levelsOf(second.chances(written), second.weights.sure)
  // the oldest goes
  if (seen.size >= SEEN_MOST) for (const old of seen.keys()) if (seen.delete(old)) break
  seen.set(digest, levels)
  return levels
}

/** In a long text there is a place to rest behind each sentence. */
export function* findHarms(written: string, models: HarmModels): Generator<void, HarmCounts> {
  const text = withoutAround(written)
  const counts = NO_HARMS.slice()
  const looks = { count: 0 }
  /** What the last two sentences hold by themselves. */
  let [before, last] = [NONE.slice(), NONE.slice()]
  let [one, other] = ['', '']
  let end = 0
  /** What somebody may see says nothing about the sentence beside it. */
  const isWithAccess = (): boolean => [one, other].some((sentence) => isAboutAccess(writtenOf(plainWordsOf(sentence))))
  const add = (harm: number, level: number, by: number) => {
    if (level >= 0) counts[harm * HARM_LEVELS.length + level]! += by
  }
  for (const stretch of stretchesOf(text)) {
    const levels = levelsIn(text.slice(stretch.start, stretch.end), models, looks)
    const isPair = stretch.end === end
    // a copy: a pair changes it below, and the same sentence may stand here again
    if (!isPair) [before, last, one, other] = [last, levels.slice(), other, text.slice(stretch.start, stretch.end)]
    const saysMore = isPair && levels.some((level, harm) => level > Math.max(before[harm]!, last[harm]!)) && !isWithAccess()
    for (let harm = 0; harm < levels.length; harm++) {
      if (!isPair) add(harm, levels[harm]!, 1)
      // two sentences that say more together than each of them: `The pills are here. I will take them all.`
      else if (saysMore && levels[harm]! > Math.max(before[harm]!, last[harm]!)) {
        add(harm, last[harm]!, -1)
        add(harm, (last[harm] = levels[harm]!), 1)
      }
    }
    end = stretch.end
    yield
  }
  return counts
}
