/** Files that open only with a password, for tests: those of the package that reads files. Their words are made up. */
import { join } from 'node:path'

export const LOCKED_WITH = 'maple-42'
/** `rate-limits.pdf`, `pricing.xlsx`, `letter.docx` and `roadmap.pptx` open with `LOCKED_WITH`. `owner-only.pdf` opens without one, and `rights.pdf` with none. */
export const lockedFile = (name: string): Promise<Uint8Array> => Bun.file(join(import.meta.dir, '../../../file-readers/src/__tests__/fixtures/locked', name)).bytes()
