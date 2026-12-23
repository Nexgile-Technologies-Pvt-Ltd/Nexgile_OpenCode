/**
 * TRC-6: the page of the file that each search chunk starts on, so that a citation opens the PDF there.
 *
 * The chunks are cut from a text that is not quite that of the pages: line breaks are put differently, a picture's
 * description stands where it is, a page that was read from a scan has a heading. So the words of a chunk are looked for in
 * those of the pages, both without spaces, from where the chunk before began. A chunk whose words are not found (a
 * description that begins it) is on the page of the one before.
 */
import { ownPiece, type Chunk } from './chunker.ts'

/** Signs of a chunk's start that are looked for, and of a line in it when the start is not found. */
const START_SIGNS = 80
const LINE_SIGNS = 20
/** How far on a line is looked for: a line that stands on many pages would be found on a wrong one. */
const NEAR_SIGNS = 10_000

const compact = (text: string) => text.replace(/\s+/g, '')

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
    return { ...chunk, page: page + 1 }
  })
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
