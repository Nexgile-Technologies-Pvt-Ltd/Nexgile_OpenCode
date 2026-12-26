/**
 * Save as artifact on an Office file (ART-44, #277): a `.docx` becomes a doc, a `.pptx` a slides
 * artifact, an `.xlsx` a sheet, best effort. What did not come across is returned as `dropped`,
 * for the one-line note the app shows. The file itself is left as it is.
 */

import { readFile, stat } from 'node:fs/promises'
import { basename, extname } from 'node:path'
import type { ArtifactType } from '@nexgile/core/types'
import { personFileName } from '@nexgile/core/utils'
import { shortNameParts } from '@nexgile/shared/artifacts/name-words'
import { validateArtifactDescription } from '@nexgile/shared/artifacts/validation'
import { docxToMarkdown, pptxToSlides, OfficeImportError } from '@nexgile/shared/artifact-types/office'
import { xlsxToSheetContent, XlsxImportError } from '@nexgile/shared/artifact-types/sheet'

/** Larger files are refused before reading: an artifact version holds at most 5 MB anyway. */
export const OFFICE_IMPORT_MAX_BYTES = 50 * 1024 * 1024

export type OfficeKind = 'docx' | 'pptx' | 'xlsx'

export function officeKindOf(path: string): OfficeKind | null {
  const ext = extname(path).toLowerCase().slice(1)
  return ext === 'docx' || ext === 'pptx' || ext === 'xlsx' ? ext : null
}

const TYPE: Record<OfficeKind, ArtifactType> = { docx: 'doc', pptx: 'slides', xlsx: 'sheet' }
const ICON: Record<OfficeKind, string> = { docx: 'document', pptx: 'presentation', xlsx: 'table' }
const NOUN: Record<OfficeKind, string> = { docx: 'document', pptx: 'deck', xlsx: 'workbook' }
const FILE_KIND: Record<OfficeKind, string> = { docx: 'a Word file', pptx: 'a PowerPoint file', xlsx: 'an Excel file' }

/**
 * An artifact name (2 to 4 words) from a file name: `quarterly-sales.xlsx` is "Quarterly sales";
 * a one-word name gets the kind's noun ("Budget workbook"); a long one keeps its first four words.
 */
export function artifactNameFromFile(path: string, kind: OfficeKind): string {
  const file = personFileName(path)
  const stem = basename(file, extname(file))
    .replace(/[_\-.]+/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[^\p{L}\p{N} ]+/gu, ' ')
    .trim()
  const words = shortNameParts(stem.split(/\s+/).filter(Boolean).slice(0, 4))
  if (words.length === 0) return `Imported ${NOUN[kind]}`
  if (words.length === 1) words.push(NOUN[kind])
  const name = words.join(' ')
  return (name.charAt(0).toUpperCase() + name.slice(1)).slice(0, 80)
}

/**
 * One sentence on where the artifact came from. A file name that reads as more than one ("1. Rates.xlsx")
 * or fills the whole description is left out: the record keeps the path anyway.
 */
function descriptionFromFile(file: string, kind: OfficeKind): string {
  const named = `Made from ${file}.`
  return validateArtifactDescription(named) === null ? named : `Made from ${FILE_KIND[kind]}.`
}

export class OfficeFileError extends Error {
  constructor(
    readonly code: 'unsupported' | 'too_large' | 'unreadable' | 'invalid',
    message: string,
  ) {
    super(message)
    this.name = 'OfficeFileError'
  }
}

export interface OfficeArtifactInput {
  type: ArtifactType
  name: string
  description: string
  icon: string
  content: string
  importedFrom: string
  dropped: string[]
}

/** Reads and converts the file; the caller creates the artifact. */
export async function officeFileToArtifactInput(path: string): Promise<OfficeArtifactInput> {
  const kind = officeKindOf(path)
  if (!kind) throw new OfficeFileError('unsupported', 'Only .docx, .pptx and .xlsx files can be saved as artifacts.')
  let bytes: Uint8Array
  try {
    const info = await stat(path)
    if (info.size > OFFICE_IMPORT_MAX_BYTES) throw new OfficeFileError('too_large', `${personFileName(path)} is larger than 50 MB.`)
    bytes = new Uint8Array(await readFile(path))
  } catch (error) {
    if (error instanceof OfficeFileError) throw error
    throw new OfficeFileError('unreadable', `${personFileName(path)} cannot be read.`)
  }
  try {
    const file = personFileName(path)
    if (kind === 'xlsx') {
      const { content, dropped } = xlsxToSheetContent(bytes)
      return { type: 'sheet', name: artifactNameFromFile(path, kind), description: descriptionFromFile(file, kind), icon: ICON[kind], content: JSON.stringify(content), importedFrom: path, dropped }
    }
    if (kind === 'docx') {
      const { content, dropped } = docxToMarkdown(bytes)
      return { type: 'doc', name: artifactNameFromFile(path, kind), description: descriptionFromFile(file, kind), icon: ICON[kind], content, importedFrom: path, dropped }
    }
    const { content, dropped } = pptxToSlides(bytes)
    return { type: TYPE[kind], name: artifactNameFromFile(path, kind), description: descriptionFromFile(file, kind), icon: ICON[kind], content: JSON.stringify(content, null, 2), importedFrom: path, dropped }
  } catch (error) {
    if (error instanceof OfficeImportError || error instanceof XlsxImportError) throw new OfficeFileError('invalid', error.message)
    throw error
  }
}
