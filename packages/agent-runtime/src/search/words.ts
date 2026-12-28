/**
 * The search by words in the index (#1994). PostgreSQL finds the parts that have a word of the question or something that begins like it, and the
 * same count that orders the parts of a package in memory (`chooseParts`) orders them. As long as no word is in very many parts, both ways give the
 * same parts in the same order.
 */
import { chooseParts, Finder, searchWords, startOf, tellingWords, wordsOf } from '@nexgile/agent-spec/documents'
import type { AreaTx, FieldsWhere, FoundDocumentRow, NewSearchPart, PartKey, Reader } from '../store/index.ts'
import { partsWithWords, readParts, readSearchDocuments } from '../store/index.ts'
import { codesOf } from './codes.ts'

/** As long as a word of a question can be. */
const MOST_LETTERS = 60
/** Of the parts with one word, so many at the most are looked at: a word that more of them have says little. */
const MOST_HITS = 2_000
/** So many parts are read and counted. */
const MOST_READ = 300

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
}

/** `size`: all that stands in this edition. */
export async function findByWords(tx: AreaTx, { shelf, edition, question, most, size, reader = null, where = [], signal }: { shelf: string; edition: number; question: string; most: number; size: { parts: number; words: number }; reader?: Reader; where?: FieldsWhere; signal?: AbortSignal }): Promise<ByWords> {
  const words = [...new Set(tellingWords(searchWords(question)))]
  if (words.length === 0) return { parts: [], more: false }
  const codes = codesOf(question).map((code) => [...new Set(wordsOf(code).map(short))])
  // a part with all words together, or with a code, must not be missed because each of its words alone is in very many parts
  const together = [...(words.length > 1 ? [words.map(anyForm)] : []), ...codes.filter((code) => code.length > 1).map((code) => code.map(exactly))].map((all) => all.join(' & '))
  const found = await partsWithWords(tx, { shelf, edition, reader, where, asked: [...words.map(anyForm), ...together], most: MOST_HITS + 1 })
  const hits = found.map(({ asked, ...part }): Hit => ({ ...part, has: asked <= words.length ? [asked - 1] : 'all' }))

  const counts = words.map(() => 0)
  for (const { asked } of found) if (asked <= words.length) counts[asked - 1]!++
  const often = counts.flatMap((count, i) => (count > MOST_HITS ? [i] : []))
  // the rarest of those that are everywhere, by twos: what has two of them says more than what has one
  if (often.length > 1) {
    const some = often.slice(0, 4)
    const pairs = some.flatMap((a, i) => some.slice(i + 1).map((b) => [a, b]))
    const asked = pairs.map((pair) => pair.map((one) => anyForm(words[one]!)).join(' & '))
    hits.push(...(await partsWithWords(tx, { shelf, edition, reader, where, asked, most: MOST_READ })).map(({ asked: at, ...part }): Hit => ({ ...part, has: pairs[at - 1]! })))
  }
  const candidates = candidatesOf(hits, counts, size.parts)
  if (candidates.length === 0) return { parts: [], more: false }

  const isWhole = often.length === 0 && candidates.length <= MOST_READ
  const chosen = candidates.slice(0, MOST_READ)
  const documents = new Map((await readSearchDocuments(tx, chosen.map(({ document }) => document))).map((one) => [one.id, one]))
  const texts = await readParts(tx, chosen)
  // two documents with the same parts are one source: the first one stands for both
  const ordered = firstOfEach([...documents.values()].sort(byName))
  const finder = new Finder(words)
  // the index knows only how words begin: a document in which none of them is a form of a word of the question was found for nothing
  const shelved = ordered
    .map((of) => ({ of, parts: texts.filter(({ document }) => document === of.id).sort((a, b) => a.number - b.number) }))
    .filter(({ of, parts }) => parts.some(({ place, text }) => finder.countIn(wordsOf(`${of.title} ${place} ${text}`)).size > 0))
  const among = isWhole
    ? { parts: shelved.reduce((sum, { of }) => sum + of.parts, 0), words: shelved.reduce((sum, { of }) => sum + of.words, 0) }
    : { parts: size.parts, words: size.words, having: words.map((_, i) => (counts[i]! > MOST_HITS ? Math.max(MOST_HITS, size.parts / 4) : counts[i]!)) }
  const { chosen: best, more } = await chooseParts(words.join(' '), shelved, most, { among, ...(signal && { signal }) })
  const rare = rarityOf(counts, size.parts)
  const all = rare.reduce((sum, one) => sum + one, 0)
  return {
    parts: best.map((one) => {
      const has = [...finder.countIn(wordsOf(`${one.of.title} ${one.place} ${one.text}`)).keys()]
      return { ...one, share: has.length / Math.max(1, words.length), weighed: has.reduce((sum, word) => sum + rare[word]!, 0) / all }
    }),
    more: more || !isWhole,
  }
}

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
