/**
 * The files of the small models that read a page on this machine (BLD-4), in one folder. `bun run models:fetch pages` brings them, and
 * `PAGE_MODELS` of `@nexgile/text-vectors/model` says from where, with their checksums.
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'

export const PAGE_FILES = { parts: 'parts.onnx', lines: 'lines.onnx', words: 'words.onnx', letters: 'words.yml', formulaSeen: 'formula-seen.onnx', formulaWritten: 'formula-written.onnx', formulaSigns: 'formula-signs.json' } as const

export const missingPageFiles = (folder: string): string[] => Object.values(PAGE_FILES).filter((file) => !existsSync(join(folder, file)))
