/**
 * The pages of a file whose text is partly in pictures (DRD-5): what the converter says of a PDF's pages (`FilePages`),
 * the page as the database keeps it (`KnowledgePage`, page-store.ts), and the file's text and reading notes put together
 * from its pages.
 *
 * Until a page was read, the file's text is the converter's own. Then each page has a heading, so that a search and the
 * agent name it: `## Page 12 (read from a scan)`, with `hard to read` when the engine was unsure of its words.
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
  /** The numbers of the pages that are pictures of text. */
  scanned: number[]
}

const ascending = (list: readonly number[]) => list.every((n, i) => i === 0 || n >= list[i - 1]!)
const isCount = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0

/** The pages of an answer, checked against its text; null when there are none or they make no sense. */
export function parseFilePages(value: unknown, markdown: string): FilePages | null {
  const { starts, scanned } = (value ?? {}) as { starts?: unknown; scanned?: unknown }
  if (!Array.isArray(starts) || !Array.isArray(scanned) || !starts.every(isCount) || !scanned.every(isCount)) return null
  const fits = starts.length <= FILE_PAGES_MAX && starts[0] === 0 && ascending(starts) && starts.at(-1)! <= markdown.length
  return fits && scanned.length > 0 && scanned.every((n) => n >= 1 && n <= starts.length) ? { starts, scanned: [...new Set(scanned)].sort((a, b) => a - b) } : null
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
}

const isUnsure = (p: KnowledgePage) => p.confidence !== null && p.confidence < HARD_TO_READ_BELOW
const hasWords = (text: string) => /[\p{L}\p{N}]/u.test(text.replace(UNREAD_PICTURES, ''))
/** The pages whose recognised text is part of the file's text. */
export const readPages = (pages: readonly KnowledgePage[]) => pages.filter((p) => p.state === 'read' && p.readText !== null && hasWords(p.readText))

/** Everything recognised, for the checks for secrets and personal data. */
export const recognisedText = (pages: readonly KnowledgePage[]): string => readPages(pages).map((p) => p.readText).join('\n\n')

/** Recognised lines are text: none of them is a heading, a rule or the start of code. */
const plain = (text: string) => text.replace(/^(\s{0,3})(#{1,6}(?=[ \t]|$)|`{3,}|~{3,}|=+[ \t]*$|-{2,}[ \t]*$)/gm, '$1\\$2')

/** The file's text: `own`, the converter's (an image's line about itself), with the text of the pages that were read. */
export function textOfPages(own: string, contentType: string, pages: readonly KnowledgePage[]): string {
  const read = new Set(readPages(pages))
  if (read.size === 0) return own
  const how = (p: KnowledgePage, words: string) => `(${words}${isUnsure(p) ? ', hard to read' : ''})`
  if (isKnowledgeImageType(contentType)) return [own, ...[...read].flatMap((p) => [`## Text in this image ${how(p, 'read by text recognition')}`, plain(p.readText!)])].join('\n\n')
  return pages
    .flatMap((p) => {
      const text = read.has(p) ? [plain(p.readText!), ...(p.text.match(PICTURE_WORDS) ?? [])].join('\n\n') : p.text.trim()
      return text === '' ? [] : [`## Page ${p.page}${read.has(p) ? ` ${how(p, 'read from a scan')}` : ''}`, text]
    })
    .join('\n\n')
}

const OWN_CODES: ReadonlySet<KnowledgeReadingNoteCode> = new Set(['recognised_pages', 'unsure_pages', 'unread_pages'])
const NO_TEXT_CODES: ReadonlySet<KnowledgeReadingNoteCode> = new Set(['no_text', 'little_text'])

const pageNote = (code: KnowledgeReadingNoteCode, pages: readonly KnowledgePage[], named: boolean): KnowledgeReadingNote[] =>
  pages.length === 0 ? [] : [{ code, count: pages.length, places: named ? pages.slice(0, KNOWLEDGE_READING_PLACES_MAX).map((p) => `page ${p.page}`) : [] }]

/**
 * The reading report of a file with scans: `report`, the converter's or the one before, with what is known of the pages.
 * Until the first page was read, a file without text keeps its warning (DRD-1) as it is.
 */
export function reportOfPages(report: readonly KnowledgeReadingNote[], contentType: string, pages: readonly KnowledgePage[]): KnowledgeReadingNote[] {
  const others = report.filter((n) => !OWN_CODES.has(n.code))
  const isImage = isKnowledgeImageType(contentType)
  const read = readPages(pages)
  const unread = isImage ? [] : pages.filter((p) => p.state === 'waiting' || p.state === 'failed' || p.state === 'left_out')
  if (!pages.some((p) => p.state === 'read' || p.state === 'failed') && others.some((n) => NO_TEXT_CODES.has(n.code))) return others
  const empty = !isImage && read.length === 0 && !pages.some((p) => hasWords(p.text))
  return [
    ...(empty ? [{ code: 'no_text', count: 1, places: [] } satisfies KnowledgeReadingNote] : []),
    ...pageNote('unread_pages', unread, true),
    ...pageNote('unsure_pages', read.filter(isUnsure), !isImage),
    ...pageNote('recognised_pages', read, !isImage),
    ...others.filter((n) => !NO_TEXT_CODES.has(n.code)),
  ]
}
