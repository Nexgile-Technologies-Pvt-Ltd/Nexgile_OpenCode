/**
 * A text file as an editor reads and writes it: its text, and the character set and byte order mark it goes back in.
 *
 * Which character set a file is in comes from its bytes (`decodeSource`, CIX-9). A source that is not UTF-8 (a Java
 * properties file or a COBOL copybook from before it, a Windows resource file) stays in its own: writing it as UTF-8
 * would change every character that is not ASCII, also in the lines nobody touched.
 */
import iconv from 'iconv-lite'
import { charsetLabel, decodeSource, isCodePage, type Charset } from '../codebase-index/charset.ts'

export interface TextForm {
  charset: Charset
  /** The file starts with a byte order mark. */
  mark: boolean
}

export interface TextFileRead {
  text: string
  form: TextForm
  /** The text in this form is the file's bytes again. When it is not, saving would change more than what was edited. */
  exact: boolean
}

/** From this size on, what looks like UTF-16 without a byte order mark is taken for it. */
const LEAST_UTF16 = 64

export const UTF8: TextForm = { charset: 'utf-8', mark: false }

const isUtf16 = (charset: Charset): charset is 'utf-16le' | 'utf-16be' => charset === 'utf-16le' || charset === 'utf-16be'

/** The byte of each character of Windows-1252 as the web decodes it (each byte has one, so both ISO 8859-1 and it are covered). */
const latinBytes = new Map([...new TextDecoder('windows-1252').decode(Uint8Array.from({ length: 256 }, (_, byte) => byte))].map((char, byte) => [char, byte]))

const isLatin = (charset: Charset): boolean => charset === 'windows-1252' || charset === 'iso-8859-1'

/** The bytes of a text in the character set; what the set does not have becomes something else. */
function encode(text: string, form: TextForm): Buffer {
  if (isLatin(form.charset)) return Buffer.from(Array.from(text, char => latinBytes.get(char) ?? 0x3f))
  return iconv.encode(text, form.charset, { addBOM: form.mark })
}

/** The text of a part of a file that is in this character set. */
export const decodeBytes = (bytes: Buffer, charset: Charset): string => (isLatin(charset) ? new TextDecoder('windows-1252').decode(bytes) : iconv.decode(bytes, charset, { stripBOM: false }))

/** How the status bar names the form; undefined for plain UTF-8, which needs no name. */
export function formLabel(form: TextForm): string | undefined {
  if (form.charset !== 'utf-8') return charsetLabel(form.charset)
  return form.mark ? 'UTF-8 with BOM' : undefined
}

/** The text of a file; null when it is no text. */
export function readTextBytes(bytes: Buffer): TextFileRead | null {
  const read = decodeSource(bytes)
  if (!read) return null
  const mark = read.charset === 'utf-8' ? bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf
    : isUtf16(read.charset) ? (bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff) : false
  // Zero bytes in a handful of bytes are a small binary file rather than UTF-16 without a mark
  if (isUtf16(read.charset) && !mark && bytes.length < LEAST_UTF16) return null
  const form = { charset: read.charset, mark }
  return { text: read.text, form, exact: !isCodePage(form.charset) && encode(read.text, form).equals(bytes) }
}

/** The characters of a text that its form cannot hold (each once, at most `limit`). */
export function missingCharacters(text: string, form: TextForm, limit = 5): string[] {
  if (form.charset === 'utf-8' || isUtf16(form.charset)) return []
  const missing = new Set<string>()
  const known = new Set<string>()
  for (const char of text) {
    if (char.charCodeAt(0) < 0x80 || known.has(char) || missing.has(char)) continue
    if (isLatin(form.charset) ? latinBytes.has(char) : iconv.decode(iconv.encode(char, form.charset), form.charset) === char) known.add(char)
    else if (missing.add(char).size >= limit) break
  }
  return [...missing]
}

/** The bytes of a text in a form that has all its characters ({@link missingCharacters}). */
export const writeTextBytes = (text: string, form: TextForm): Buffer => encode(text, form)
