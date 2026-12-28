/**
 * A file of Word, Excel or PowerPoint as a PDF (FIL-4), printed by LibreOffice: with its fonts in it, and with the marks by which a screen reader
 * knows a heading and a table. The same file gives the same bytes, so the time and the number that LibreOffice adds are made the same.
 */
import { createHash } from 'node:crypto'
import { fileKind } from './file-kind.ts'
import { runOffice } from './office-run.ts'

export const PRINTED_KINDS = ['docx', 'xlsx', 'pptx'] as const
export type PrintedKind = (typeof PRINTED_KINDS)[number]

const FILTER: Readonly<Record<PrintedKind, string>> = { docx: 'writer_pdf_Export', xlsx: 'calc_pdf_Export', pptx: 'impress_pdf_Export' }
const say = (value: boolean) => ({ type: 'boolean', value: String(value) })
/** A comment in a template is for the colleagues who look after it, and not for who gets the letter. */
const OPTIONS = JSON.stringify({ UseTaggedPDF: say(true), ExportBookmarks: say(true), ExportNotes: say(false) })

export async function printPdf(bytes: Uint8Array, kind: PrintedKind): Promise<Uint8Array> {
  // LibreOffice opens what it does not know as plain text, and would print its bytes
  if (fileKind(bytes) !== kind) throw new Error('the file is not what its type says')
  return withoutTime(await runOffice(bytes, kind, 'pdf', `${FILTER[kind]}:${OPTIONS}`))
}

/**
 * The PDF without the moment of this one printing, and with a number that follows from what is in it. Each stays as long as it was, because the
 * table of a PDF counts its bytes.
 */
export function withoutTime(pdf: Uint8Array): Uint8Array {
  const numbers = (text: string, number: string): string => text.replace(/\/ID \[ <[0-9A-F]{32}>\s*<[0-9A-F]{32}> \]|\/DocChecksum \/[0-9A-F]{32}/g, (all) => all.replace(/[0-9A-F]{32}/g, number))
  const text = numbers(Buffer.from(pdf).toString('latin1').replace(/\/(?:CreationDate|ModDate)\(D:[^)]*\)/g, (all) => ' '.repeat(all.length)), '0'.repeat(32))
  const number = createHash('sha256').update(text, 'latin1').digest('hex').slice(0, 32).toUpperCase()
  return new Uint8Array(Buffer.from(numbers(text, number), 'latin1'))
}
