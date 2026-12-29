/**
 * The tables that a person brings: what a file chooser offers for them, how one is sent, and what is said of a file that is none.
 * What a file really is, the platform finds out from its bytes (`@nexgile/file-readers`): a CSV file in whatever characters Excel
 * wrote it, or a workbook.
 */
import { TABLE_FILE_CONTENT_TYPES, type TableFileReason } from '@nexgile/platform-client'
import { bytesOf } from '../host/files/file-gone'

export { FileGone } from '../host/files/file-gone'

const [CSV, EXCEL] = TABLE_FILE_CONTENT_TYPES
export const TABLE_ACCEPT = `.csv,.tsv,.txt,.xlsx,${CSV},text/tab-separated-values,${EXCEL}`

export const isWorkbook = (file: Pick<File, 'name' | 'type'>): boolean => /\.xlsx$/i.test(file.name) || file.type === EXCEL

/** The body of a request: the file as it is now. Throws `FileGone`. */
export const tableBody = async (file: File): Promise<{ contentType: string; bytes: Uint8Array }> => ({ contentType: isWorkbook(file) ? EXCEL : CSV, bytes: await bytesOf(file) })

export const TABLE_FILE_KEYS = {
  unreadable: 'specs.tableFile.unreadable',
  old_excel: 'specs.tableFile.oldExcel',
  locked: 'specs.tableFile.locked',
  too_large: 'specs.tableFile.tooLarge',
} as const satisfies Record<TableFileReason, string>
