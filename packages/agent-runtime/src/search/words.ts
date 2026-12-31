/**
 * The search by words in the index (#1994). PostgreSQL finds the parts that have a word of the question or something that begins like it, and the
 * same count that orders the parts of a package in memory (`chooseParts`) orders them. As long as no word is in very many parts, both ways give the
 * same parts in the same order.
 *
 * To read all parts that have a word takes PostgreSQL a tenth of a second for a million of them, and a word that so many have says next to nothing.
 * So in a large shelf the rare words are counted in all of their parts, and the best of these are looked at for the frequent ones (#1964).
 */
import { chooseParts, Finder, searchWords, startOf, tellingWords, wordsOf } from '@nexgile/agent-spec/documents'
import type { AreaTx, AskedWords, FieldsWhere, FoundDocumentRow, FoundWords, NewerToo, NewSearchPart, PartKey, Reader } from '../store/index.ts'
import { bestPartsWithWords, guessPartsWithWords, isOneByOne, readParts, readSearchDocuments } from '../store/index.ts'
import { codesOf } from './codes.ts'

/** As long as a word of a question can be. */
const MOST_LETTERS = 60
/** How much PostgreSQL reads for one question. */
export interface WordLimits {
  /** Nobody counts the parts of a word that more of them have than this. */
  ofAWord: number
  /** The parts of all rare words of a question, each counted by itself. */
  counted: number
  /** So many of the best parts by the rare words are looked at for the frequent ones. */
  look: number
  /** So many parts are read and compared. */
  read: number
}
const LIMITS: WordLimits = { ofAWord: 10_000, counted: 20_000, look: 600, read: 300 }
/** So many of the frequent words are looked for together, the rarest of them. */
const MOST_TOGETHER = 4

export const short = (word: string): string => [...word].slice(0, MOST_LETTERS).join('')
/** The words by which a part is found. */
export const indexWords = (...texts: readonly string[]): string[] => [...new Set(texts.flatMap((text) => wordsOf(text)).map(short))]

/** What `addSearchDocument` wants of a part. */
export const indexedPart = (title: string, { place, text }: { place: string; text: string }): NewSearchPart => ({ place, text, length: wordsOf(text).length, words: indexWords(title, place, text) })

export const exactly = (word: string): string => `'${word}'`
/** Every form of a word begins with this. */
export const anyForm = (word: string): string => (word.length < 4 ? exactly(word) : `'${startOf(word)}':*`)

export interface PartHit extends PartKey {
  place: string
  text: string
  of: FoundDocumentRow
  /** How many of the telling words of the question it has, in any form: 1 for all of them, 0 for a part that was not found by words. */
  share: number
  /**
   * The same, with a rare word counted for more than one that is in many parts. One that stands nowhere is the rarest of all: "What will the weather
   * be like tomorrow?" is not half answered by a sentence about tomorrow.
   */
  weighed: number
}

export interface ByWords {
  /** The best first. */
  parts: PartHit[]
  /** Whether others have a word of the question, too. */
  more: boolean
  /** In how many of the parts of this edition each telling word of the question stands, in the order of these words. Left out: the question has none. */
  counted?: CountedWords
}
export interface CountedWords {
  counts: number[]
  /** All parts of the edition. */
  parts: number
}

/** The age of a document counts. Of more parts than are read, up to a sixth are the best ones of the newer documents. */
export interface Newer extends NewerToo {
  /** It counts more than an old one. */
  isNew(of: FoundDocumentRow): boolean
}

/** `size`: all that stands in this edition. `fits`: how many of its parts this one may read, when they fit the conditions. */
export async function findByWords(tx: AreaTx, { shelf, edition, question, most, size, fits = size.parts, reader = null, where = [], newer = null, limits = LIMITS, signal }: { shelf: string; edition: number; question: string; most: number; size: { parts: number; words: number }; fits?: number; reader?: Reader; where?: FieldsWhere; newer?: Newer | null; limits?: WordLimits; signal?: AbortSignal }): Promise<ByWords> {
  const words = [...new Set(tellingWords(searchWords(question)))]
  if (words.length === 0) return { parts: [], more: false }
  const codes = codesOf(question).map((code) => [...new Set(wordsOf(code).map(short))]).filter((code) => code.length > 1)
  // a part with a code must not be missed because each of its words alone is in very many parts
  const whole = codes.map((code) => code.map(exactly).join(' & '))
  // for somebody who may read only a little of a large shelf, no word is in many parts
  const oneByOne = fits < size.parts && isOneByOne(fits, size.parts)
  const often = oneByOne ? new Map<number, number>() : await oftenWords(tx, shelf, words, size.parts, limits)
  const lookFor = (few: readonly number[], also: FieldsWhere = []): Promise<FoundWords> =>
    bestPartsWithWords(tx, { shelf, edition, reader, where: [...where, ...also], newer: (also.length === 0 && newer?.where) || null, takeNewer: Math.ceil(limits.read / 6), asked: { ...askedFor(words, few, often, size.parts), whole, oneByOne }, size: size.parts, cap: limits.ofAWord, look: limits.look, enough: limits.read, take: limits.read })

  const few = words.flatMap((_, i) => (often.has(i) ? [] : [i]))
  let found = await lookFor(few)
  const counted = new Map(few.map((i, at) => [i, found.counts[at]!]))
  // PostgreSQL did not know that so many parts have these, and only some of them were counted
  const tooMany = few.filter((i) => counted.get(i)! > limits.ofAWord)
  for (const i of tooMany) often.set(i, limits.ofAWord + 1)
  const rare = few.filter((i) => !often.has(i) && counted.get(i)! > 0)
  // the best parts may have several of these words: they are looked for together, unless enough parts have a rarer one
  if (tooMany.length > 1 && rare.reduce((sum, i) => sum + counted.get(i)!, 0) < limits.read) found = await lookFor(rare)
  if (found.candidates === 0) return { parts: [], more: false, counted: { counts: words.map((_, i) => often.get(i) ?? 0), parts: size.parts } }
  const counts = words.map((_, i) => often.get(i) ?? counted.get(i)!)

  const isWhole = often.size === 0 && found.candidates <= limits.read
  // only the first ones of each frequent word were looked at, so the new ones among all others are still to be found
  const chosen = tooMany.length === 0 || !newer ? found.parts : together(found.parts, (await lookFor(rare, newer.where)).parts)
  const documents = new Map((await readSearchDocuments(tx, chosen.map(({ document }) => document))).map((one) => [one.id, one]))
  const texts = await readParts(tx, chosen)
  // two documents with the same parts are one source: the first one stands for both
  const ordered = firstOfEach([...documents.values()].sort(byName))
  const finder = new Finder(words)
  const wordsIn = new Map<string, number[]>()
  /** Which words of the question a part has. To take a text apart takes the longest here, so it is done once. */
  const has = (of: FoundDocumentRow, { number, place, text }: { number: number; place: string; text: string }): number[] => {
    const key = keyOf({ document: of.id, number })
    const known = wordsIn.get(key) ?? [...finder.countIn(wordsOf(`${of.title} ${place} ${text}`)).keys()]
    wordsIn.set(key, known)
    return known
  }
  // the index knows only how words begin: a document in which none of them is a form of a word of the question was found for nothing
  const shelved = ordered
    .map((of) => ({ of, parts: texts.filter(({ document }) => document === of.id).sort((a, b) => a.number - b.number) }))
    .filter(({ of, parts }) => parts.some((part) => has(of, part).length > 0))
  const among = isWhole
    ? { parts: shelved.reduce((sum, { of }) => sum + of.parts, 0), words: shelved.reduce((sum, { of }) => sum + of.words, 0) }
    : { parts: size.parts, words: size.words, having: counts }
  const { chosen: all, more } = await chooseParts(words.join(' '), shelved, newer ? Math.max(most, texts.length) : most, { among, ...(signal && { signal }) })
  // the best new one may stand behind any number of old ones here. All old ones count the same, so of them the first ones are enough
  let news = 0
  const best = newer ? all.filter(({ of }, at) => (newer.isNew(of) && ++news <= newer.most) || at < most) : all
  const says = rarityOf(counts, size.parts)
  const allSay = says.reduce((sum, one) => sum + one, 0)
  return {
    parts: best.map((one) => {
      const its = has(one.of, one)
      return { ...one, share: its.length / Math.max(1, words.length), weighed: its.reduce((sum, word) => sum + says[word]!, 0) / allSay }
    }),
    more: more || best.length < all.length || !isWhole, counted: { counts, parts: size.parts },
  }
}

const together = (one: readonly PartKey[], other: readonly PartKey[]): PartKey[] => [...new Map([...one, ...other].map((part) => [keyOf(part), part])).values()]
const keyOf = ({ document, number }: PartKey): string => `${document}#${number}`

/** No word begins like it. What PostgreSQL guesses for it is what it guesses for every word that it does not know as a frequent one. */
const NO_WORD = "' ':*"

/** The words that are in so many parts that nobody wants to count them, with a guess of how many. */
async function oftenWords(tx: AreaTx, shelf: string, words: readonly string[], parts: number, { ofAWord, counted }: WordLimits): Promise<Map<number, number>> {
  if (parts * words.length <= counted) return new Map()
  const [unknown, ...guesses] = (await guessPartsWithWords(tx, shelf, [NO_WORD, ...words.map(anyForm)])) as [number, ...number[]]
  let left = counted
  const often = new Map<number, number>()
  for (const { guess, i } of guesses.map((guess, i) => ({ guess, i })).sort((a, b) => a.guess - b.guess || a.i - b.i)) {
    if (guess <= unknown) continue
    if (guess > ofAWord || guess > left) often.set(i, Math.min(guess, parts))
    else left -= guess
  }
  return often
}

/** Which words are counted, for which ones the best parts are looked at, and what is looked for together. */
export function askedFor(words: readonly string[], few: readonly number[], often: ReadonlyMap<number, number>, parts: number): Omit<AskedWords, 'whole' | 'oneByOne'> {
  const frequent = [...often].sort(([i, a], [j, b]) => a - b || i - j).map(([i, count]) => ({ asked: anyForm(words[i]!), says: rarityOf([count], parts)[0]!, count }))
  // to look for a word that is in more than half of the parts takes the longest, and says the least
  const telling = frequent.filter(({ count }) => count <= parts / 2).slice(0, MOST_TOGETHER)
  const and = (some: ReadonlyArray<{ asked: string }>) => some.map(({ asked }) => asked).join(' & ')
  return {
    few: few.map((i) => anyForm(words[i]!)),
    often: frequent.map(({ asked, says }) => ({ asked, says })),
    together: telling.length === 0 ? null : and(telling),
    some: subsets(frequent.slice(0, MOST_TOGETHER)).map((some) => ({ asked: and(some), says: some.reduce((sum, { says }) => sum + says, 0) })).sort((a, b) => b.says - a.says).map(({ asked }) => asked),
  }
}

/** All ways to take some of these. */
const subsets = <T>(all: readonly T[]): T[][] => all.reduce<T[][]>((so, one) => [...so, ...so.map((some) => [...some, one])], [[]]).slice(1)

const byName = (a: FoundDocumentRow, b: FoundDocumentRow): number => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)
export function firstOfEach(documents: readonly FoundDocumentRow[]): FoundDocumentRow[] {
  const seen = new Set<string>()
  return documents.filter(({ digest }) => !seen.has(digest) && seen.add(digest))
}

/** A part that PostgreSQL has found, and which words of the question it has for sure. `all`: all of them, or a code. */
export type Hit = PartKey & { has: readonly number[] | 'all' }

/** What one word says about a part that has it, by how many parts have it. Always more than 0. */
export const rarityOf = (counts: readonly number[], total: number): number[] => counts.map((count) => Math.log(1 + (Math.max(total, count) - count + 0.5) / (count + 0.5)))

/** Those with rare words first, and with many of them: a rough count, for choosing which ones are read at all. */
export function candidatesOf(hits: readonly Hit[], counts: readonly number[], total: number): PartKey[] {
  const weights = rarityOf(counts, total)
  const all = weights.reduce((sum, one) => sum + one, 1)
  const found = new Map<string, PartKey & { score: number; seen: Set<number> }>()
  for (const { has, document, number } of hits) {
    const key = `${document}#${number}`
    const known = found.get(key) ?? { document, number, score: 0, seen: new Set() }
    // all words together, or a code: above whatever has only some of them
    if (has === 'all') known.score += all
    // each word counts once, however often it was asked for: three words that are everywhere are still less than one that is rare
    else
      for (const one of has) {
        if (!known.seen.has(one)) known.score += weights[one]!
        known.seen.add(one)
      }
    found.set(key, known)
  }
  return [...found.values()].sort((a, b) => b.score - a.score || (a.document < b.document ? -1 : a.document > b.document ? 1 : a.number - b.number))
}
