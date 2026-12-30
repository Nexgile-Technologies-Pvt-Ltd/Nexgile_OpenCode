import type { CodePage } from '@nexgile/platform-client'
import { decodeSource } from '@nexgile/shared/codebase-index/charset'
import { cardCode } from '@nexgile/shared/codebase-index/mainframe-code'
import { textOfFile } from '@nexgile/shared/codebase-index/readers'
import { codeLinesOf } from '@nexgile/spec-model/code-evidence'

/**
 * A file's text, read as the code index reads it (CIX-9), EBCDIC with the repository's code page; null for one that is
 * not text. A workbook has a line for each row of its first sheet, where Drools keeps its decision tables (CIX-8), and an
 * export of a platform says in words what people set up there (DBR-9).
 */
export function codeFileText(path: string, bytes: Uint8Array, codePage?: CodePage | null): string | null {
  return textOfFile(path, bytes, () => decodeSource(bytes, codePage)?.text ?? null)
}

/**
 * The lines of a file as they are kept and compared: of a mainframe's program without the numbers of its cards (`cardCode`),
 * which are other ones after every line that somebody adds above.
 */
export const codeFileLines = (path: string, text: string): string[] => [...cardCode(path, codeLinesOf(text)).lines]
