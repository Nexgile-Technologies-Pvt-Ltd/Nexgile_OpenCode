/**
 * TRC-6: the page of the file that each search chunk starts on, so that a citation opens the PDF there.
 *
 * The chunks are cut from a text that is not quite that of the pages: line breaks are put differently, a picture's
 * description stands where it is, a page that was read from a scan has a heading. So the words of a chunk are looked for in
 * those of the pages, both without spaces, from where the chunk before began. A chunk whose words are not found (a
 * description that begins it) is on the page of the one before.
 *
 * OLD-4: a chunk can go on to the next pages, a sentence of it stands on one. Where each of them begins in the chunk is
 * kept too, counted in signs, so that `pageOfWords` finds the page of a sentence.
 */
import { textKey } from '@nexgile/spec-model/quote-find'
import { ownPiece, type Chunk } from './chunker.ts'

/** Signs of a chunk's start that are looked for, and of a line in it when the start is not found. */
const START_SIGNS = 80
const LINE_SIGNS = 20
/** How far on a line is looked for: a line that stands on many pages would be found on a wrong one. */
const NEAR_SIGNS = 10_000
/** Signs by which a sentence is known: its end can stand in the next chunk. */
const BEGINNING = 60
/** Fewer signs at the end of a chunk are no cut sentence. */
const CUT = 8

const compact = (text: string) => text.replace(/\s+/g, '')
/** Signs by which the first words of a page are known in a chunk. */
const PAGE_SIGNS = 40

/** A text as its words are looked for: read as `textKey` reads it, without spaces, because lines are broken in other places. */
export const signsOf = (text: string): string => compact(textKey(text))

/** `chunks`, each with its page; `pages`: the text of every page, the first one's first. */
export function withChunkPages(chunks: readonly Chunk[], pages: readonly string[]): Chunk[] {
  if (pages.length === 0) return [...chunks]
  const starts: number[] = []
  let length = 0
  const text = pages
    .map((page) => {
      const signs = compact(page)
      starts.push(length)
      length += signs.length
      return signs
    })
    .join('')
  let at = 0
  let page = 0
  return chunks.map((chunk, i) => {
    const before = chunks[i - 1]
    const same = before !== undefined && before.headingText === chunk.headingText
    const own = ownPiece(same ? before.text : null, chunk.text).text
    const found = placeOf(text, own, i === 0 ? 0 : at + 1)
    if (found !== -1) {
      at = found
      while (page + 1 < starts.length && starts[page + 1]! <= at) page++
    }
    return { ...chunk, page: page + 1, pageStarts: found === -1 ? null : startsIn(chunk.text, own, text, found, starts.slice(page + 1)) }
  })
}

/** Where these pages begin in the chunk, as far as they do: its own words begin at `at` of all pages' text. */
function startsIn(chunk: string, own: string, text: string, at: number, pages: readonly number[]): number[] {
  const signs = compact(own)
  const before = chunk.slice(0, chunk.length - own.length)
  /** The first signs of `own` as it is written, spaces among them. */
  const written = (count: number) => {
    let i = 0
    for (let n = 0; n < count; i++) if (!/\s/.test(own[i]!)) n++
    return own.slice(0, i)
  }
  const out: number[] = []
  let last = 0
  for (const start of pages) {
    const words = text.slice(start, start + PAGE_SIGNS)
    let there = start - at
    if (there >= signs.length + NEAR_SIGNS) break
    // a picture's description in between puts them further back
    if (words !== '' && !signs.startsWith(words, there)) there = signs.indexOf(words, last)
    if (there === -1 || there >= signs.length) break
    last = there
    out.push(signsOf(before + written(there)).length)
  }
  return out
}

export interface ChunkOnPages {
  /** `signsOf` its text. */
  signs: string
  page: number
  pageStarts: readonly number[] | null
}

/**
 * The page that these words begin on, of the chunks of a file in their order; those that are `under` first. Null when no chunk has
 * them, and when the chunk that has them can go on to another page and nobody kept where (a file that was read before OLD-4).
 */
export function pageOfWords<T extends ChunkOnPages>(chunks: readonly T[], words: string, under: (chunk: T) => boolean = () => false): number | null {
  const beginning = signsOf(words).slice(0, BEGINNING)
  if (beginning === '') return null
  const has = (c: T) => c.signs.includes(beginning)
  const first = chunks.findIndex((c) => under(c) && has(c))
  const i = first === -1 ? chunks.findIndex(has) : first
  if (i === -1) return null
  // a chunk repeats the end of the one before: words that were cut there begin in that one
  const before = i === 0 ? '' : chunks[i - 1]!.signs
  let cut = beginning.length - 1
  while (cut >= CUT && !before.endsWith(beginning.slice(0, cut))) cut--
  const [at, chunk, next] = cut >= CUT ? [before.length - cut, chunks[i - 1]!, chunks[i]] : [chunks[i]!.signs.indexOf(beginning), chunks[i]!, chunks[i + 1]]
  if (chunk.pageStarts !== null) return chunk.page + chunk.pageStarts.filter((start) => start <= at).length
  return next?.page === chunk.page ? chunk.page : null
}

/** Where the chunk's words begin in the pages' text, not before `from`; -1 when neither its start nor a line of it is found. */
function placeOf(text: string, chunk: string, from: number): number {
  const start = compact(chunk.slice(0, START_SIGNS * 2)).slice(0, START_SIGNS)
  const at = start === '' ? -1 : text.indexOf(start, from)
  if (at !== -1) return at
  const near = text.slice(from, from + NEAR_SIGNS)
  for (const line of chunk.split('\n')) {
    const signs = compact(line)
    if (signs.length < LINE_SIGNS) continue
    const found = near.indexOf(signs.slice(0, START_SIGNS))
    if (found !== -1) return from + found
  }
  return -1
}
