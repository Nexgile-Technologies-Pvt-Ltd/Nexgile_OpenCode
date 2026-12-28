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

/**
 * What cannot be used is refused before anything is stored or shown to a model: a file without words, one with more text than `most` allows,
 * and a text with what looks like a password.
 */
export async function readGivenFile(extractor: () => KnowledgeExtractor, { bytes, contentType }: GivenFile, { mayHave, signal }: { mayHave(chars: number): void; signal?: AbortSignal | undefined }): Promise<FileText> {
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
  mayHave(text.length)
  const [secret] = findSecretsInContent(text)
  if (secret) throw new ApiError('secret_in_attachment', undefined, { details: { rule: secret.rule } })
  const { starts = [], scanned = [] } = result.filePages ?? {}
  return { text, starts: starts.length === 0 ? [] : [0, ...starts.slice(1)], scanned: starts.length === 0 ? 0 : scanned.length, notes: result.report.flatMap(({ code, count }) => (isOfReader(code) ? [{ code, count }] : [])) }
}
