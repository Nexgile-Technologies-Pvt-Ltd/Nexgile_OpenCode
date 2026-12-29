/** The table with a rehearsal's values as the text of a CSV file. It is read here, in the browser: a file with values of a customer's system is not sent. */
import { bytesOf } from '../../host/files/file-gone'
import { TABLE_FILE_KEYS } from '../table-file'
import type { Words } from './model'

/** 500 checks fit into a fraction of it, and nothing larger is read into the memory. */
const MOST_BYTES = 8 * 1024 * 1024
const MOST_ROWS = 5_000

/** The text, or why there is none. What reads Excel files is loaded for the first of them. */
export async function textOfTable(file: File): Promise<string | Words> {
  if (file.size > MOST_BYTES) return { key: 'specs.migration.csv.tooLong' }
  let bytes: Uint8Array
  try {
    bytes = await bytesOf(file)
  } catch {
    return { key: 'specs.project.errors.fileGone' }
  }
  if (bytes.length === 0) return { key: 'specs.migration.csv.empty' }
  const [{ tableAsText }, { TableFileFault }] = await Promise.all([import('@nexgile/file-readers/table-as-text'), import('@nexgile/file-readers/table-file')])
  try {
    return tableAsText(bytes, { columns: [['check', 'old', 'new'], ['rule', 'rejected']], rows: MOST_ROWS, partBytes: 2 * MOST_BYTES })
  } catch (error) {
    if (!(error instanceof TableFileFault)) throw error
    if (error.fault === 'empty') return { key: 'specs.migration.csv.empty' }
    return { key: error.fault === 'one_column' ? 'specs.migration.csv.header' : TABLE_FILE_KEYS[error.fault] }
  }
}
