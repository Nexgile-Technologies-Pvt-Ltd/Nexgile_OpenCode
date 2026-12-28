/**
 * What an old Office file really is (DRD-11). Its name says little: programs write a web page or a table of text and call
 * it `.xls`, Confluence writes a web archive and calls it `.doc`, and people rename. The first bytes tell.
 */
import { strFromU8 } from 'fflate'
import { decodeText } from './encoding.ts'

export type FileKind =
  /** An OLE file, which every old Office format is. */
  | 'ole'
  /** A document of Word 1 and 2 or a workbook of Excel 2 to 4, before OLE. */
  | 'word-2'
  | 'biff'
  | 'rtf'
  | 'docx'
  | 'xlsx'
  | 'pptx'
  | 'odt'
  | 'ods'
  | 'odp'
  /** Office's one XML file of 2003. */
  | 'word-xml'
  | 'excel-xml'
  | 'html'
  /** A web page with its pictures in one file (MHTML). */
  | 'web-archive'
  /** Lines of text with the same separator in each. */
  | 'table-text'

const startsWith = (bytes: Uint8Array, ...start: number[]): boolean => start.every((b, i) => bytes[i] === b)

/** The kind of a zip file, from the names and the first bytes of its parts. */
function zipKind(bytes: Uint8Array): FileKind | null {
  const all = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  // OpenDocument writes its type first and uncompressed
  const start = all.subarray(0, 200).toString('latin1')
  if (start.includes('mimetypeapplication/vnd.oasis.opendocument.text')) return 'odt'
  if (start.includes('mimetypeapplication/vnd.oasis.opendocument.spreadsheet')) return 'ods'
  if (start.includes('mimetypeapplication/vnd.oasis.opendocument.presentation')) return 'odp'
  const has = (path: string) => all.includes(path, 0, 'latin1')
  if (!has('[Content_Types].xml')) return null
  if (has('word/document.xml')) return 'docx'
  if (has('xl/workbook.')) return 'xlsx'
  return has('ppt/presentation.xml') ? 'pptx' : null
}

/** Lines of which each has the same separator: what `.xls` files from other programs hold. */
function isTableText(text: string): boolean {
  const lines = text.split('\n').filter((line) => line.trim() !== '').slice(0, 20)
  if (lines.length < 2) return false
  const cells = (line: string, separator: string) => line.split(separator).length
  return ['\t', ';', ','].some((separator) => cells(lines[0]!, separator) > 1 && lines.every((line) => cells(line, separator) === cells(lines[0]!, separator)))
}

/** What the bytes are, or null for none of the kinds above. */
export function fileKind(bytes: Uint8Array): FileKind | null {
  if (startsWith(bytes, 0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1)) return 'ole'
  if (startsWith(bytes, 0x50, 0x4b, 0x03, 0x04)) return zipKind(bytes)
  if (bytes[0] === 0x09 && [0x00, 0x02, 0x04].includes(bytes[1] ?? -1) && [0x04, 0x06].includes(bytes[2] ?? -1) && bytes[3] === 0) return 'biff'
  if ((bytes[0] === 0xdb || bytes[0] === 0x9b) && bytes[1] === 0xa5 && bytes[3] === 0) return 'word-2'
  const latin = strFromU8(bytes.subarray(0, 4096), true)
  if (/^\s*\{\\rtf/.test(latin)) return 'rtf'
  if (/^(?:[\w-]+:[^\n]*\n(?:[ \t][^\n]*\n)*)*mime-version:/i.test(latin.replaceAll('\r', ''))) return 'web-archive'
  let text: string
  try {
    text = decodeText(bytes, { isPage: true }).text
  } catch {
    return null
  }
  const head = text.slice(0, 4096)
  if (/^\s*<\?xml/.test(head)) {
    if (/progid="Word\.Document"|<w:wordDocument/.test(head)) return 'word-xml'
    if (/progid="Excel\.Sheet"|<(?:ss:)?Workbook[\s>]/.test(head)) return 'excel-xml'
  }
  if (/<(?:html|head|body|table)[\s>]/i.test(head)) return 'html'
  return isTableText(text.slice(0, 65_536)) ? 'table-text' : null
}

/** Whether an OLE file has a stream with one of these names (its directory writes names in UTF-16, some programs in capitals or without any). */
export function hasStream(bytes: Uint8Array, names: readonly string[]): boolean {
  // without a Buffer, because Studio opens emails in a browser
  const written = names.flatMap((name) => [name, name.toLowerCase(), name.toUpperCase()]).map((name) => [...`${name}\0`].flatMap((sign) => [sign.charCodeAt(0), 0]))
  return written.some((sought) => {
    for (let at = bytes.indexOf(sought[0]!); at !== -1; at = bytes.indexOf(sought[0]!, at + 1)) if (sought.every((byte, index) => bytes[at + index] === byte)) return true
    return false
  })
}
