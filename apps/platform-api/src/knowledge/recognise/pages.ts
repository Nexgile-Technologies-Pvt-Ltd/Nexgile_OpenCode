/** What text recognition answers for the pages of a file (DRD-5), and the checks of an answer from outside this process. */
import { EXTRACT_FAILURES, type ExtractFailure } from '../converter-process.ts'

/** A page that was read: its text (empty when it has none) and how sure the engine is of it, 0 to 100 (of a blank page 100, of one with ink but no words 0). */
export interface RecognisedPage {
  page: number
  text: string
  confidence: number
}

/** A page that could not be read; the others are read all the same. */
export interface UnreadPage {
  page: number
  failed: ExtractFailure
}

export type PageResult = RecognisedPage | UnreadPage

/** A page whose average confidence is lower is marked as hard to read. */
export const HARD_TO_READ_BELOW = 60
/** Pages of one request to the extract service. */
export const PAGES_PER_REQUEST = 50
/** Text of one page; a page of print has about 3,000 characters. */
export const PAGE_MAX_CHARS = 100_000
/** The most bytes a line of the answer takes: JSON writes a control character as six, a letter as at most three bytes. */
export const PAGE_LINE_MAX_BYTES = PAGE_MAX_CHARS * 6 + 1000
const PAGE_NUMBER_MAX = 1_000_000

export const isPageNumber = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= PAGE_NUMBER_MAX

/** The page numbers of a header (`3,4,9`), or null when it holds anything else, none, one twice, or too many. */
export function parsePageNumbers(header: string | null): number[] | null {
  if (!header || !/^\d{1,7}(,\d{1,7})*$/.test(header)) return null
  const pages = header.split(',').map(Number)
  return pages.length <= PAGES_PER_REQUEST && pages.every(isPageNumber) && new Set(pages).size === pages.length ? pages : null
}

/** One line of the answer, checked; null when it is none. */
export function parsePageResult(line: string): PageResult | null {
  let value: { page?: unknown; text?: unknown; confidence?: unknown; failed?: unknown } | null
  try {
    value = JSON.parse(line) as typeof value
  } catch {
    return null
  }
  if (!value || !isPageNumber(value.page)) return null
  if (typeof value.failed === 'string') return (EXTRACT_FAILURES as readonly string[]).includes(value.failed) ? { page: value.page, failed: value.failed as ExtractFailure } : null
  if (typeof value.text !== 'string' || typeof value.confidence !== 'number') return null
  if (value.text.length > PAGE_MAX_CHARS) return { page: value.page, failed: 'too_large' }
  return { page: value.page, text: value.text.toWellFormed(), confidence: Math.min(100, Math.max(0, value.confidence)) }
}

/** The complete lines of a stream of bytes. */
export async function* linesOf(pieces: AsyncIterable<Uint8Array>): AsyncGenerator<string> {
  const decoder = new TextDecoder()
  let rest = ''
  for await (const piece of pieces) {
    const lines = (rest + decoder.decode(piece, { stream: true })).split('\n')
    rest = lines.pop()!
    yield* lines
  }
  if (rest !== '') yield rest
}
