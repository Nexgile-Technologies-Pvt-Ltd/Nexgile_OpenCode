/**
 * The search in the documents of a package. The Runtime uses it for an agent, and Studio for a person who tries a question, so both find the
 * same. (docs/agents/knowledge.md)
 */
import type { PackageDocument } from '../schema/index.ts'
import { chooseParts, cut, type Chosen, type Cutting, type Part } from './parts.ts'
import { convertPlain } from './plain.ts'
import { tellingWords } from './telling-words.ts'
import { Turns } from './turns.ts'
import { Finder, wordsOf } from './words.ts'

const MOST_WORDS = 24
const MOST_LETTERS = 60

/** The words that are searched, each once and in small letters. */
export function searchWords(question: string): string[] {
  const words = wordsOf(question).flatMap((word) => word.match(/[\p{L}\p{M}\p{N}]+/gu) ?? [])
  return [...new Set(words)].slice(0, MOST_WORDS).map((word) => [...word].slice(0, MOST_LETTERS).join(''))
}

/** What is searchable of a document. No parts: there is no text in it. */
export function partsOfDocument({ body }: Pick<PackageDocument, 'body'>, cutting?: Cutting): { parts: Part[]; notes: string[] } {
  const read = cut(convertPlain(new TextEncoder().encode(body), 'markdown'), cutting)
  return read.kind === 'text' ? { parts: read.parts, notes: read.notes } : { parts: [], notes: [] }
}

export interface Shelved {
  readonly title: string
  readonly parts: readonly Part[]
}

/** Those that have at least one of the words. Nothing found is an answer, and not the beginning of some document. */
export async function fitting<T extends Shelved>(words: readonly string[], documents: Iterable<T>, signal?: AbortSignal): Promise<T[]> {
  const turns = new Turns(signal)
  const finder = new Finder(words)
  const found: T[] = []
  for (const document of documents) {
    if (turns.isOver) await turns.rest()
    if (document.parts.length === 0) continue
    let fits = finder.countIn(wordsOf(document.title)).size > 0
    for (const { place, text } of document.parts) {
      if (fits) break
      fits = finder.countIn(wordsOf(`${place} ${text}`)).size > 0
      if (turns.isOver) await turns.rest()
    }
    if (fits) found.push(document)
  }
  return found
}

export interface Found<T> {
  /** The words that were searched. Empty: there was no word in the question. */
  words: readonly string[]
  /** The best parts, the best first. */
  chosen: Chosen<T>[]
  /** Whether others fit, too. */
  more: boolean
}

/** What an agent gets for a question. */
export async function searchDocuments<T extends Shelved>(question: string, documents: Iterable<T>, limit: number, signal?: AbortSignal): Promise<Found<T>> {
  const words = tellingWords(searchWords(question))
  if (words.length === 0) return { words, chosen: [], more: false }
  const found = await fitting(words, documents, signal)
  if (found.length === 0) return { words, chosen: [], more: false }
  return { words, ...(await chooseParts(words.join(' '), found.map((of) => ({ of, parts: of.parts })), limit, { ...(signal && { signal }) })) }
}
