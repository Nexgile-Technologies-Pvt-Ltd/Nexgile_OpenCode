/** Reads a PDF, a file of an office, an email or a text that a person gives to Studio, with the converter of Knowledge. */
import { READING_NOTES, type ReadingNote } from '@nexgile/file-readers/notes'
import { type StudioDocumentProblem } from '@nexgile/platform-client'
import { findSecretsInContent } from '@nexgile/shared/artifacts/secret-check'
import { ApiError } from '../../http/errors.ts'
import { ExtractError, ExtractUnavailable, type ExtractFailure, type ExtractResult, type KnowledgeExtractor } from '../../knowledge/extractor.ts'

export interface GivenFile {
  name: string
  contentType: string
  bytes: Uint8Array
}

export interface FileText {
  text: string
  /** Where each page begins in the text. Empty: this kind of file has no pages. */
  starts: number[]
  scanned: number
  /** What of the file is not in the text, or is marked there. */
  notes: Array<Pick<ReadingNote, 'code' | 'count'>>
}

const isOfReader = (code: string): code is ReadingNote['code'] => (READING_NOTES as readonly string[]).includes(code)

const unreadable = (reason: StudioDocumentProblem) => new ApiError('document_unreadable', undefined, { details: { reason } })
const PROBLEMS: Partial<Record<ExtractFailure, StudioDocumentProblem>> = { needs_password: 'needs_password', wrong_password: 'needs_password', rights_protected: 'rights_protected', timeout: 'timeout', too_large: 'too_large' }

/** The name on one line, without the folders that some browsers send with it. */
export const nameOfFile = (name: string): string => {
  const line = name.toWellFormed().replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, ' ').split(/[/\\]/).at(-1)!.replace(/ +/g, ' ').trim()
  return [...line].slice(0, 200).join('').trim() || 'document'
}

/** Whether there is a word in it: the converter names a picture that it could not read. */
const hasWords = (text: string): boolean => /[\p{L}\p{N}]/u.test(text.replace(/\[Picture \d+: not read\]/g, ''))

/** What the converter makes of it, or why it cannot be read. */
async function convert(extractor: () => KnowledgeExtractor, { bytes, contentType }: GivenFile, signal: AbortSignal | undefined): Promise<{ text: string; result: ExtractResult }> {
  if (bytes.length === 0) throw unreadable('no_text')
  let result: ExtractResult
  try {
    result = await extractor().extract(bytes, contentType, signal ? { signal } : {})
  } catch (error) {
    if (error instanceof ExtractError) throw unreadable(PROBLEMS[error.reason] ?? 'convert_error')
    if (error instanceof ExtractUnavailable) throw new ApiError('unavailable', 'The file cannot be read at the moment.')
    throw error
  }
  const text = result.markdown.toWellFormed()
  if (!hasWords(text)) throw unreadable('no_text')
  return { text, result }
}

/** Its text is not made for a person: a table or a data file is given sign by sign, and nothing of it becomes Markdown. */
export const isPlain = (type: string): boolean => (type.startsWith('text/') && type !== 'text/html') || type === 'application/json' || type === 'application/xml'
export const plainText = (bytes: Uint8Array): string => new TextDecoder().decode(bytes).replaceAll('\r\n', '\n').toWellFormed()

/** The text of a file for the eyes of the person who gave it, and for nobody else: also with a password in it. */
export async function readFileText(extractor: () => KnowledgeExtractor, file: GivenFile, signal?: AbortSignal): Promise<Pick<FileText, 'text' | 'starts'>> {
  if (!isPlain(file.contentType)) {
    const { text, result } = await convert(extractor, file, signal)
    return { text, starts: startsOf(result) }
  }
  const text = plainText(file.bytes)
  if (!hasWords(text)) throw unreadable('no_text')
  return { text, starts: [] }
}

/** Where each page begins. What stands above the first one belongs to it. */
function startsOf({ filePages }: ExtractResult): number[] {
  const starts = filePages?.starts ?? []
  return starts.length === 0 ? [] : [0, ...starts.slice(1)]
}

/**
 * What cannot be used is refused before anything is stored or shown to a model: a file without words, one with more text than `most` allows,
 * and a text with what looks like a password.
 */
export async function readGivenFile(extractor: () => KnowledgeExtractor, file: GivenFile, { mayHave, signal }: { mayHave(chars: number): void; signal?: AbortSignal | undefined }): Promise<FileText> {
  const { text, result } = await convert(extractor, file, signal)
  mayHave(text.length)
  const [secret] = findSecretsInContent(text)
  if (secret) throw new ApiError('secret_in_attachment', undefined, { details: { rule: secret.rule } })
  const starts = startsOf(result)
  const { scanned = [] } = result.filePages ?? {}
  return { text, starts, scanned: starts.length === 0 ? 0 : scanned.length, notes: result.report.flatMap(({ code, count }) => (isOfReader(code) ? [{ code, count }] : [])) }
}
