/** A whole PDF file as the converter's process reads it, without that process. */
import { openPdf } from '@nexgile/file-readers/pdf'
import { readWhole } from '../file-parts.ts'

export async function convertPdf(bytes: Uint8Array) {
  const { total, whole } = await readWhole(await openPdf(bytes), 'application/pdf')
  const { markdown, pictures, filePages, notes } = whole
  return { markdown, pictures, filePages, notes, pages: total }
}
