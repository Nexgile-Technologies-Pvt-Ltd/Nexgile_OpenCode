/** Prints one file in the process of its own (`../child.ts`), beside LibreOffice. */
import { OFFICE_COMMAND } from '@nexgile/file-readers/file-types'
import { printPdf } from '@nexgile/file-readers/office-pdf'
import { PRINTED_TYPES, type PrintedType } from './order.ts'

/** `pdf`: in Base64. `not_here`: this machine has no LibreOffice. */
export type PrintSaid = { ok: true; pdf: string } | { ok: false; why: 'not_here' | 'broken' }

export async function printFile(bytes: Uint8Array, type: PrintedType): Promise<PrintSaid> {
  if (Bun.which(OFFICE_COMMAND, { PATH: process.env.PATH ?? '' }) === null) return { ok: false, why: 'not_here' }
  try {
    return { ok: true, pdf: Buffer.from(await printPdf(bytes, PRINTED_TYPES[type])).toString('base64') }
  } catch {
    return { ok: false, why: 'broken' }
  }
}
