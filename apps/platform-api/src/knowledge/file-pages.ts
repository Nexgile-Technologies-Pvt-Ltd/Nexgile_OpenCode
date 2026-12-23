/**
 * The pages of a file whose text is partly in pictures (DRD-5): what the converter says of a PDF's pages (`FilePages`),
 * the page as the database keeps it (`KnowledgePage`, page-store.ts), and the file's text and reading notes put together
 * from its pages.
 *
 * Until a page was read, the file's text is the converter's own. Then each page has a heading, so that a search and the
 * agent name it: `## Page 12 (read from a scan)`, with `hard to read` when the engine was unsure of its words, or
 * `corrected by a person`.
 */
import { KNOWLEDGE_READING_PLACES_MAX, type KnowledgeReadingNote, type KnowledgeReadingNoteCode } from '@nexgile/platform-client/schemas/specs-knowledge'
import { PICTURE_WORDS, UNREAD_PICTURES } from './convert/pictures.ts'
import { isKnowledgeImageType } from './limits.ts'
import { HARD_TO_READ_BELOW } from './recognise/pages.ts'

/** Pages of a PDF whose scans are read; a longer file keeps the warning that it has little text. */
export const FILE_PAGES_MAX = 10_000

export interface FilePages {
  /** Where each page starts in the file's text, in UTF-16 units. */
  starts: number[]
  /** The numbers of the pages that are pictures of text; empty for most PDFs. */
  scanned: number[]
}

const ascending = (list: readonly number[]) => list.every((n, i) => i === 0 || n >= list[i - 1]!)
const isCount = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0

/** The pages of an answer, checked against its text; null when there are none or they make no sense. */
export function parseFilePages(value: unknown, markdown: string): FilePages | null {
  const { starts, scanned } = (value ?? {}) as { starts?: unknown; scanned?: unknown }
  if (!Array.isArray(starts) || !Array.isArray(scanned) || !starts.every(isCount) || !scanned.every(isCount)) return null
  const fits = starts.length <= FILE_PAGES_MAX && starts[0] === 0 && ascending(starts) && starts.at(-1)! <= markdown.length
  return fits && scanned.every((n) => n >= 1 && n <= starts.length) ? { starts, scanned: [...new Set(scanned)].sort((a, b) => a - b) } : null
}

/** A page before it is stored: the text the file itself has on it, and whether it is a picture of text. */
export interface OwnPage {
  text: string
  scanned: boolean
}

/** The converter's text cut into its pages. */
export function ownPages(markdown: string, { starts, scanned }: FilePages): OwnPage[] {
  const scans = new Set(scanned)
  return starts.map((start, i) => ({ text: markdown.slice(start, starts[i + 1]), scanned: scans.has(i + 1) }))
}

/** The only page of an image file, which has no text of its own. */
export const IMAGE_PAGE: readonly OwnPage[] = [{ text: '', scanned: true }]

/**
 * `text`: the file has the page's text; `waiting`: a scan that is still to be read; `read`: it was; `failed`: it could
 * not be; `left_out`: past KNOWLEDGE_OCR_MAX_PAGES.
 */
export type KnowledgePageState = 'text' | 'waiting' | 'read' | 'failed' | 'left_out'

export interface KnowledgePage {
  page: number
  state: KnowledgePageState
  /** The file's own text on the page. */
  text: string
  /** What text recognition read; null until then, empty for a page without words. */
  readText: string | null
  /** How sure it was, 0 to 100. */
  confidence: number | null
  /** What a person wrote in its place (page-corrections.ts), or null; empty for a page with nothing worth keeping. */
  correctedText: string | null
}

const isCorrected = (p: KnowledgePage) => p.correctedText !== null
/** The text of the picture on the page: a person's, or what was read; null for a page without either. */
export const wordsOf = (p: KnowledgePage): string | null => p.correctedText ?? p.readText
/** Whether the text is the engine's and it was unsure of it. */
export const isUnsure = (p: KnowledgePage): boolean => !isCorrected(p) && p.confidence !== null && p.confidence < HARD_TO_READ_BELOW
const hasWords = (text: string) => /[\p{L}\p{N}]/u.test(text.replace(UNREAD_PICTURES, ''))
/** The pages on which text from a picture is part of the file's text. */
export const readPages = (pages: readonly KnowledgePage[]) => pages.filter((p) => hasWords(wordsOf(p) ?? ''))

/** Everything recognised, as it was corrected, for the checks for secrets and personal data. */
export const recognisedText = (pages: readonly KnowledgePage[]): string => readPages(pages).map(wordsOf).join('\n\n')

/** Recognised lines are text: none of them is a heading, a rule or the start of code. */
const plain = (text: string) => text.replace(/^(\s{0,3})(#{1,6}(?=[ \t]|$)|`{3,}|~{3,}|=+[ \t]*$|-{2,}[ \t]*$)/gm, '$1\\$2')

/** The file's text: `own`, the converter's (an image's line about itself), with the text of the pages that were read. */
export function textOfPages(own: string, contentType: string, pages: readonly KnowledgePage[]): string {
  const read = new Set(readPages(pages))
  if (read.size === 0) return own
  const how = (p: KnowledgePage, words: string) => `(${words}${isCorrected(p) ? ', corrected by a person' : isUnsure(p) ? ', hard to read' : ''})`
  if (isKnowledgeImageType(contentType)) return [own, ...[...read].flatMap((p) => [`## Text in this image ${how(p, 'read by text recognition')}`, plain(wordsOf(p)!)])].join('\n\n')
  return pages
    .flatMap((p) => {
      const text = read.has(p) ? [plain(wordsOf(p)!), ...(p.text.match(PICTURE_WORDS) ?? [])].join('\n\n') : p.text.trim()
      return text === '' ? [] : [`## Page ${p.page}${read.has(p) ? ` ${how(p, 'read from a scan')}` : ''}`, text]
    })
    .join('\n\n')
}

const OWN_CODES: ReadonlySet<KnowledgeReadingNoteCode> = new Set(['waiting_pages', 'recognised_pages', 'unsure_pages', 'unread_pages', 'corrected_pages', 'corrections_dropped'])
const NO_TEXT_CODES: ReadonlySet<KnowledgeReadingNoteCode> = new Set(['no_text', 'little_text'])

const pageNote = (code: KnowledgeReadingNoteCode, pages: readonly number[], named = true): KnowledgeReadingNote[] =>
  pages.length === 0 ? [] : [{ code, count: pages.length, places: named ? pages.slice(0, KNOWLEDGE_READING_PLACES_MAX).map((page) => `page ${page}`) : [] }]

/**
 * The reading report of a file with scans: `report`, the converter's or the one before, with what is known of the pages.
 * `dropped`: pages of the version before whose corrections this one does not have. Until something is known of a page, a
 * file without text keeps its warning (DRD-1).
 */
export function reportOfPages(report: readonly KnowledgeReadingNote[], contentType: string, pages: readonly KnowledgePage[], dropped: readonly number[] = []): KnowledgeReadingNote[] {
  const others = report.filter((n) => !OWN_CODES.has(n.code))
  const isImage = isKnowledgeImageType(contentType)
  const left = pages.filter((p) => !isCorrected(p))
  const read = readPages(left)
  const numbers = (list: readonly KnowledgePage[]) => list.map((p) => p.page)
  const isKnown = pages.some((p) => isCorrected(p) || p.state === 'read' || p.state === 'failed')
  const isEmpty = !isImage && readPages(pages).length === 0 && !pages.some((p) => hasWords(p.text))
  return [
    ...pageNote('waiting_pages', numbers(left.filter((p) => p.state === 'waiting')), !isImage),
    ...(!isKnown ? others.filter((n) => NO_TEXT_CODES.has(n.code)) : isEmpty ? [{ code: 'no_text', count: 1, places: [] } satisfies KnowledgeReadingNote] : []),
    ...pageNote('unread_pages', isImage ? [] : numbers(left.filter((p) => p.state === 'failed' || p.state === 'left_out'))),
    ...pageNote('corrections_dropped', dropped, !isImage),
    ...pageNote('unsure_pages', numbers(read.filter(isUnsure)), !isImage),
    ...pageNote('recognised_pages', numbers(read), !isImage),
    ...pageNote('corrected_pages', numbers(pages.filter(isCorrected)), !isImage),
    ...others.filter((n) => !NO_TEXT_CODES.has(n.code)),
  ]
}
