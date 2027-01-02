/**
 * What a file is, by looking into it. Its name and what a browser says about it prove nothing: `invoice.pdf` can be a program. Only a plain text has
 * no sign of what it is, so there the ending of the name says which kind of text, and never that a program is harmless.
 */
import { compoundType } from './compound.ts'
import { lettersAt, signOf } from './signs.ts'
import { TYPES } from './types.ts'
import { zipType } from './zip.ts'

/** A file of which only the parts are read that are needed: a large one is never in the memory as a whole. */
export interface Readable {
  size: number
  /** The bytes from `from` up to `to`, or to the end of the file. */
  read(from: number, to: number): Promise<Uint8Array>
}

export interface FoundKind {
  type: string
  /** It is this kind too: made to be one for the check and another one for whoever opens it. Nobody may take it. */
  also: string | null
  /** It cannot be opened without a password. */
  hasPassword: boolean
}

/** As much as the signs, the first tags and the first lines need. */
const HEAD = 64 * 1024
const only = (type: string, hasPassword = false): FoundKind => ({ type, also: null, hasPassword })

export async function kindOfFile(file: Readable, name = ''): Promise<FoundKind> {
  const { size } = file
  const head = await file.read(0, Math.min(HEAD, size))
  const tail = size <= HEAD ? head : await file.read(size - HEAD, size)
  const zip = await zipType(file, head, tail)
  const sign = signOf(head)
  const pdfAt = lettersAt(head, 0, 1024).indexOf('%PDF-')

  // it begins as something else, and has the end of an archive: for one program it is this, and for another one that
  if (zip && !zip.isAtStart) {
    const type = pdfAt >= 0 ? TYPES.pdf : (sign ?? textType(head, tail, name, size) ?? TYPES.unknown)
    if (type !== TYPES.program) return { type, also: zip.type, hasPassword: false }
  }
  if (sign !== null && pdfAt > 0) return { type: sign, also: TYPES.pdf, hasPassword: false }
  if (zip?.isAtStart) return only(zip.type, zip.hasPassword)
  if (pdfAt >= 0) {
    // rules of the format let signs stand in front of it, but a web page in front is a web page for a browser
    const before = pdfAt > 0 && /<(?:!doctype|html|script|svg)/i.test(lettersAt(head, 0, pdfAt))
    return { type: TYPES.pdf, also: before ? TYPES.html : null, hasPassword: hasPdfPassword(head, tail) }
  }
  if (lettersAt(head, 0, 8) === '\u00d0\u00cf\u0011\u00e0\u00a1\u00b1\u001a\u00e1') return compoundType(file, name)
  if (sign !== null) return only(sign)
  return only(textType(head, tail, name, size) ?? TYPES.unknown)
}

/** For bytes that are in the memory already. */
export const kindOfBytes = (bytes: Uint8Array, name = ''): Promise<FoundKind> => kindOfFile({ size: bytes.length, read: async (from, to) => bytes.subarray(from, to) }, name)

/** The word stands in the last part of the file, or in the first one when it was written for the web. */
const hasPdfPassword = (head: Uint8Array, tail: Uint8Array): boolean => [head, tail].some((part) => /\/Encrypt\s*(?:\d+\s+\d+\s+R|<<)/.test(new TextDecoder('latin1').decode(part)))

/** Endings of texts that a system runs when somebody opens them. */
const RUNS = /\.(?:bat|cmd|com|ps1|psm1|vbs|vbe|js|jse|mjs|wsf|wsh|hta|sh|bash|zsh|command|py|pl|rb|php|reg|scr|inf|url|desktop|applescript)$/i
const BY_NAME: ReadonlyArray<[RegExp, string]> = [[/\.(?:csv|tsv)$/i, TYPES.csv], [/\.(?:md|markdown)$/i, TYPES.markdown]]
const HEADS_OF_MAIL = /^(?:from|to|cc|subject|date|received|return-path|message-id|mime-version|delivered-to|content-type|reply-to|x-[a-z-]+|dkim-signature|arc-[a-z-]+|authentication-results): ?\S/i

/** Null: this is no text. */
function textType(head: Uint8Array, tail: Uint8Array, name: string, size: number): string | null {
  const words = textOf(head)
  if (words === null || (tail !== head && textOf(tail, true) === null)) return null
  const start = words.trimStart()
  if (RUNS.test(name)) return TYPES.program
  if (/^<\?xml\b/i.test(start) || /^<!--/.test(start) || /^<!doctype\b/i.test(start) || /^<[a-z]/i.test(start)) {
    const first = /<(?![?!])(?:[\w-]+:)?([\w-]+)/.exec(start.replace(/<!--[\s\S]*?-->/g, ''))?.[1]?.toLowerCase()
    if (first === 'svg') return TYPES.svg
    if (/^<!doctype\s+html/i.test(start) || first === 'html' || first === 'head' || first === 'body' || first === 'script') return TYPES.html
    if (/^<\?xml\b/i.test(start)) return ofOffice2003(start) ?? TYPES.xml
    if (/<(?:script|iframe|object|embed|meta|link|style|div|p|a|table|img|form)\b/i.test(start)) return TYPES.html
  }
  const lines = start.split(/\r?\n/, 60)
  const headed = lines.slice(0, Math.max(0, lines.indexOf('')) || lines.length)
  if (headed.length > 0 && HEADS_OF_MAIL.test(headed[0]!) && new Set(headed.flatMap((line) => (HEADS_OF_MAIL.test(line) ? [line.slice(0, line.indexOf(':')).toLowerCase()] : []))).size >= 3) return TYPES.eml
  const named = BY_NAME.find(([ending]) => ending.test(name))
  if (named) return named[1]
  if (/^[[{]/.test(start) && size === head.length && isJson(words)) return TYPES.json
  return looksLikeTable(start, size === head.length) ? TYPES.csv : TYPES.text
}

/** Excel and Word of 2003 could save all of a file as one XML, and programs still write such tables and call them `.xls`. */
function ofOffice2003(start: string): string | null {
  const [root = '', name = ''] = /<(?![?!])(?:[\w-]+:)?([\w-]+)[^>]*>?/.exec(start) ?? []
  if (name === 'Workbook' && root.includes('urn:schemas-microsoft-com:office:spreadsheet')) return TYPES.xls
  if (name !== 'wordDocument' || !root.includes('http://schemas.microsoft.com/office/word/2003/wordml')) return null
  return /\bmacrosPresent="(?:yes|1|true|on)"/.test(root) ? TYPES.docm : TYPES.doc
}

function isJson(words: string): boolean {
  try {
    JSON.parse(words)
    return true
  } catch {
    return false
  }
}

/** The same number of separators in each of the first rows, and more than one row. A cell in quotes may hold separators and ends of lines. */
function looksLikeTable(words: string, isWhole: boolean): boolean {
  const rows = words.replace(/"(?:[^"]|"")*(?:"|$)/g, '').split(/\r?\n/)
  // the last row may be cut off
  const first = (isWhole ? rows : rows.slice(0, -1)).filter((row) => row.trim() !== '').slice(0, 20)
  if (first.length < 2) return false
  return [';', '\t', ','].some((sign) => {
    const counts = first.map((row) => row.split(sign).length - 1)
    return counts[0]! > 0 && counts.every((count) => count === counts[0])
  })
}

/** As UTF-8, as UTF-16 when the file says so, or as one byte for each letter, as old programs write. Null: signs stand in it that no text has. */
function textOf(bytes: Uint8Array, isEnd = false): string | null {
  if (bytes.length === 0) return ''
  const wide = !isEnd && ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff))
  if (wide) return new TextDecoder(bytes[0] === 0xff ? 'utf-16le' : 'utf-16be').decode(bytes)
  if (isEnd && bytes.includes(0)) return hasOnlyWideLetters(bytes) ? '' : null
  // tab, the ends of lines and of pages; ESC stands in what a printer gets
  if (bytes.some((one) => one < 9 || (one > 13 && one < 32 && one !== 27))) return null
  return new TextDecoder('utf-8').decode(bytes)
}
/** The end of a text in UTF-16: every second byte of plain letters is empty. */
const hasOnlyWideLetters = (bytes: Uint8Array): boolean => [0, 1].some((at) => bytes.every((one, index) => index % 2 !== at || one === 0 || one > 2))
