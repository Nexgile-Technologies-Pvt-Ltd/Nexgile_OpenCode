import type { CodePage } from '@nexgile/platform-client'
import { decodeSource } from '@nexgile/shared/codebase-index/charset'
import { textOfFile } from '@nexgile/shared/codebase-index/readers'

/**
 * A file's text, read as the code index reads it (CIX-9), EBCDIC with the repository's code page; null for one that is
 * not text. A workbook has a line for each row of its first sheet, where Drools keeps its decision tables (CIX-8), and an
 * export of a platform says in words what people set up there (DBR-9).
 */
export function codeFileText(path: string, bytes: Uint8Array, codePage?: CodePage | null): string | null {
  return textOfFile(path, bytes, () => decodeSource(bytes, codePage)?.text ?? null)
}
