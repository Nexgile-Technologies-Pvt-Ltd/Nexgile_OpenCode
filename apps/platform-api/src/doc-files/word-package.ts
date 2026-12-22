/**
 * Opens a Word file somebody uploaded (SGN-3): an organisation's template, or a file that came back with comments. A
 * file with macros, one that is no Word file and one that unpacks to too much are refused before anything in it is read.
 */
import { unzipSync } from 'fflate'
import { openPackage, partText, relationships, type Parts } from '../knowledge/convert/office-package.ts'
import { attribute, children, parseXml } from '../knowledge/convert/xml.ts'

/** `too_many`: of a returned file only. */
export const WORD_REFUSALS = ['not_word', 'macros', 'too_large', 'unreadable', 'too_many'] as const
export type WordRefusal = (typeof WORD_REFUSALS)[number]

export class WordRefused extends Error {
  constructor(readonly reason: WordRefusal) {
    super(`the Word file is refused: ${reason}`)
    this.name = 'WordRefused'
  }
}

export const WORD_PACKAGE_LIMITS = {
  /** Unpacked bytes of one part other than the text. */
  partBytes: 20 * 1024 * 1024,
  /** Parts of the package. */
  parts: 5_000,
} as const

const DOCUMENT_TYPES = new Set([
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.template.main+xml',
])

export interface WordPackage {
  /** Its XML parts, those of `customXml` left out. */
  parts: Parts
  /** The other parts `wanted` asked for. */
  others: Parts
  /** The path of the part with the text. */
  main: string
}

/** The parts of a Word file; `wanted` says which others than XML are unpacked. Throws `WordRefused`. */
export function openWordFile(bytes: Uint8Array, wanted: (file: { name: string; originalSize: number }) => boolean = () => false): WordPackage {
  let parts: Parts
  let others: Parts
  let count = 0
  let hasMacros = false
  try {
    // first, because it sees every part and unpacks little
    others = unzipSync(bytes, {
      filter: (file) => {
        if (++count > WORD_PACKAGE_LIMITS.parts) throw new WordRefused('too_large')
        if (/vbaProject\.bin$|vbaData\.xml$/i.test(file.name)) hasMacros = true
        if (file.originalSize > WORD_PACKAGE_LIMITS.partBytes && /^word\/(?!document\.xml)/i.test(file.name) && /\.xml$/i.test(file.name)) throw new WordRefused('too_large')
        return wanted(file)
      },
    })
    parts = openPackage(bytes, (path) => !/^customXml\//i.test(path))
  } catch (err) {
    if (err instanceof WordRefused) throw err
    if (err instanceof Error && /too much XML/.test(err.message)) throw new WordRefused('too_large')
    throw new WordRefused('not_word')
  }
  const types = partText(parts, '[Content_Types].xml')
  if (types === null) throw new WordRefused('not_word')
  if (hasMacros || /macroEnabled|vnd\.ms-office\.vbaProject/i.test(types)) throw new WordRefused('macros')
  return readable(() => {
    const main = relationships(parts, '').find((r) => r.kind === 'officeDocument' && !r.external)?.target
    const typeOfMain = children(parseXml(types).documentElement).find((el) => el.localName === 'Override' && attribute(el, 'PartName') === `/${main}`)
    if (!main || !typeOfMain || !DOCUMENT_TYPES.has(attribute(typeOfMain, 'ContentType'))) throw new WordRefused('not_word')
    return { parts, others, main }
  })
}

/** The property that names a document of a file made here, by its number from 1. */
export const documentProperty = (n: number) => `nexgile.document.${n}`

/** The number in a name `documentProperty` made; null for any other name. */
export function documentOfProperty(name: string): number | null {
  const n = name.startsWith('nexgile.document.') ? Number(name.slice('nexgile.document.'.length)) : 0
  return Number.isSafeInteger(n) && n > 0 && documentProperty(n) === name ? n : null
}

/** What `read` answers; a file it stumbles over is `unreadable`. */
export function readable<T>(read: () => T): T {
  try {
    return read()
  } catch (err) {
    if (err instanceof WordRefused) throw err
    throw new WordRefused('unreadable')
  }
}
