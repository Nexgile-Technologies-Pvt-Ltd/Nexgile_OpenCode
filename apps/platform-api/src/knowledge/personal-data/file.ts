/**
 * The personal data of one file (DSI-6.2), in the converter's process (ingest-worker.ts): what the finder says of its
 * bytes, and the same file with the chosen values hidden.
 *
 * - Texts (CSV, Markdown, plain text, and the transcripts of DRD-14, line by line) as the converter reads them (file-readers/encoding.ts), written back in their own
 *   encoding, so that everything beside the hidden values keeps its bytes. One in an encoding this cannot write (two bytes
 *   a character), or with broken bytes, is stored as UTF-8 with its mark.
 * - HTML, Word, PowerPoint and Excel in their own markup (markup.ts, workbook.ts), with every part of the zip file a
 *   value can hide in. An Office file inside another one is treated the same way.
 * - A PDF, a drawing (Visio, draw.io), an old Office file or a saved email (DRD-11: with its addresses, which its text
 *   leaves out) is looked at through what the converter reads only, and nothing in it can be hidden:
 *   `HideError` (`cannot_hide`), as for an Office file with a part that is not XML and may hold data (an old embedded
 *   object).
 */
import { KNOWLEDGE_TRANSCRIPT_CONTENT_TYPES } from '@nexgile/platform-client/schemas/specs-knowledge'
import { FindingList, findPersonalData, maskPersonalData, type PersonalDataFinding, type PersonalDataKind } from '@nexgile/shared/personal-data'
import { decodeEncoded, withLineFeeds } from '@nexgile/file-readers/encoding'
import { Hidden, HTML, hideInMarkup, hideLoose, scanMarkup, SLIDE, WORD, type HideChoice, type MarkupProfile } from './markup.ts'
import { hideInWorkbook, scanWorkbook } from './workbook.ts'
import { ZipParts, ZipWriter } from '@nexgile/file-readers/zip-parts'

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
const PPTX = 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const TEXT_TYPES = new Set(['text/plain', 'text/markdown', 'text/csv'])
/** Texts whose values are looked for and hidden in the text of the file, whether or not that is what people read of it. */
const WRITTEN_TYPES: ReadonlySet<string> = new Set([...TEXT_TYPES, ...KNOWLEDGE_TRANSCRIPT_CONTENT_TYPES])

/** Types whose values can be hidden. */
export const HIDEABLE_TYPES: ReadonlySet<string> = new Set([...WRITTEN_TYPES, 'text/html', DOCX, PPTX, XLSX])

export class HideError extends Error {
  constructor(readonly reason: 'cannot_hide') {
    super(`personal data could not be hidden: ${reason}`)
    this.name = 'HideError'
  }
}

// ── texts ───────────────────────────────────────────────────────────────────

interface Encoded {
  text: string
  encode(text: string): Uint8Array
}

/** Whether a file is its own text, with no markup. */
export const isPlainText = (contentType: string): boolean => TEXT_TYPES.has(contentType)

const MARKS: Readonly<Record<string, readonly number[]>> = { 'utf-8': [0xef, 0xbb, 0xbf], 'utf-16le': [0xff, 0xfe], 'utf-16be': [0xfe, 0xff] }

/** Writes text in `encoding`; null when a character is not in it, as every one of two bytes. */
function writerOf(encoding: string): (text: string) => Uint8Array | null {
  if (encoding === 'utf-8') return (text) => new TextEncoder().encode(text)
  if (encoding === 'utf-16le') return (text) => new Uint8Array(Buffer.from(text, 'utf16le'))
  if (encoding === 'utf-16be') return (text) => new Uint8Array(Buffer.from(text, 'utf16le').swap16())
  const table = new Map<number, number>()
  const decoder = new TextDecoder(encoding as ConstructorParameters<typeof TextDecoder>[0])
  // one byte a character: the table read backwards
  for (let byte = 0; byte < 256; byte++) {
    const text = decoder.decode(Uint8Array.of(byte))
    if (text.length === 1 && text !== '\ufffd') table.set(text.charCodeAt(0), byte)
  }
  return (text) => {
    const out = new Uint8Array(text.length)
    for (let i = 0; i < text.length; i++) {
      const byte = table.get(text.charCodeAt(i))
      if (byte === undefined) return null
      out[i] = byte
    }
    return out
  }
}

/** The text of a file, as the converter reads it, and the way back, byte for byte for what did not change. */
export function decodeFile(bytes: Uint8Array, contentType: string): Encoded {
  const { text: raw, encoding } = decodeEncoded(bytes, { isPage: contentType === 'text/html' })
  const text = withLineFeeds(raw)
  const asWritten = text === raw ? (t: string) => t : (t: string) => t.replaceAll('\n', '\r')
  const name = encoding.toLowerCase()
  const known = MARKS[name] ?? []
  const mark = bytes.subarray(0, known.length > 0 && known.every((b, i) => bytes[i] === b) ? known.length : 0)
  const write = writerOf(name)
  const same = write(raw)
  // two bytes a character, or broken bytes: this cannot write the file as it was
  if (!same || Buffer.compare(same, bytes.subarray(mark.length)) !== 0) return { text, encode: utf8WithMark }
  return {
    text,
    encode(next) {
      const out = write(asWritten(next))
      return out ? new Uint8Array(Buffer.concat([mark, out])) : utf8WithMark(next)
    },
  }
}

const utf8WithMark = (text: string): Uint8Array => new TextEncoder().encode(`\ufeff${text}`)

// ── Office files ────────────────────────────────────────────────────────────

const EMBEDDED = /\/embeddings\/[^/]+$/i
const EMBEDDED_TYPES: Readonly<Record<string, string>> = { '.docx': DOCX, '.pptx': PPTX, '.xlsx': XLSX }
const embeddedType = (path: string) => EMBEDDED_TYPES[/\.[a-z]+$/i.exec(path)?.[0].toLowerCase() ?? ''] ?? null
/** Office files in Office files, this deep. */
const MAX_DEPTH = 3

/** The parts whose paragraphs are the document's, in the order they are read; every other XML part is gone through loosely. */
function pagesOf(names: readonly string[], contentType: string): { profile: MarkupProfile; paths: string[] } {
  if (contentType === DOCX) {
    const rest = names.filter((p) => /^word\/(?:header\d*|footer\d*|footnotes|endnotes|comments|glossary\/document)\.xml$/.test(p)).sort()
    return { profile: WORD, paths: ['word/document.xml', ...rest].filter((p) => names.includes(p)) }
  }
  const number = (path: string) => Number(/(\d+)\.xml$/.exec(path)?.[1] ?? 0)
  const slides = (folder: string) => names.filter((p) => p.startsWith(`ppt/${folder}/`) && p.endsWith('.xml')).sort((a, b) => number(a) - number(b))
  return { profile: SLIDE, paths: [...slides('slides'), ...slides('notesSlides'), ...slides('comments'), ...slides('diagrams'), ...slides('slideLayouts'), ...slides('slideMasters')] }
}

const XML_PART = /\.(?:xml|rels|vml)$/i

function scanOffice(bytes: Uint8Array, contentType: string, findings: FindingList, depth = 0): void {
  const zip = new ZipParts(bytes)
  if (contentType === XLSX) scanWorkbook(zip, findings)
  else {
    const { profile, paths } = pagesOf(zip.names, contentType)
    let tables = 0
    for (const path of paths) tables += scanMarkup(zip.text(path), profile, findings, tables)
  }
  if (depth >= MAX_DEPTH) return
  for (const path of zip.names) {
    const type = EMBEDDED.test(path) ? embeddedType(path) : null
    if (!type) continue
    // a table inside a file inside the file: its columns cannot be named, so its values are counted alone
    const inner = new FindingList()
    scanOffice(zip.read(path), type, inner, depth + 1)
    for (const f of inner.list()) findings.addValue(f.kind, () => null, f.count)
  }
}

function hideOffice(bytes: Uint8Array, contentType: string, choice: HideChoice, hidden: Hidden, depth = 0): Uint8Array {
  const zip = new ZipParts(bytes)
  const out = new ZipWriter()
  let done = new Set<string>()
  if (contentType === XLSX) done = hideInWorkbook(zip, out, choice, hidden)
  else {
    const { profile, paths } = pagesOf(zip.names, contentType)
    let tables = 0
    for (const path of paths) {
      const page = hideInMarkup(zip.text(path), profile, choice, hidden, tables)
      tables += page.tables
      out.addText(path, (push) => push(hideLoose(page.markup, choice, hidden, { texts: false })))
      done.add(path)
    }
  }
  for (const path of zip.names) {
    if (done.has(path)) continue
    if (EMBEDDED.test(path)) {
      const type = embeddedType(path)
      if (!type || depth >= MAX_DEPTH) throw new HideError('cannot_hide')
      // an inner file's columns have numbers of their own: only the kinds are hidden there
      const inner = hideOffice(zip.read(path), type, { kinds: choice.kinds, leaveOut: new Set() }, hidden, depth + 1)
      out.add(path, (push) => push(inner), { packed: true })
    } else if (XML_PART.test(path)) {
      const xml = zip.text(path)
      out.addText(path, (push) => push(path === '[Content_Types].xml' ? xml : hideLoose(xml, choice, hidden)))
    } else out.add(path, (push) => zip.each(path, push), { packed: true })
  }
  return out.end()
}

// ── a file ──────────────────────────────────────────────────────────────────

/** The findings of a file's own bytes, or null for a type that is read through its converted text only (a PDF, a drawing). */
export function scanFile(bytes: Uint8Array, contentType: string): PersonalDataFinding[] | null {
  if (WRITTEN_TYPES.has(contentType)) return findPersonalData(decodeFile(bytes, contentType).text, { format: contentType === 'text/csv' ? 'csv' : 'text' })
  const findings = new FindingList()
  if (contentType === 'text/html') scanMarkup(decodeFile(bytes, contentType).text, HTML, findings)
  else if (contentType === DOCX || contentType === PPTX || contentType === XLSX) scanOffice(bytes, contentType, findings)
  else return null
  return findings.list()
}

/** `own` with the kinds only the converted text shows (a number Excel formats as a telephone number). */
export function withConverted(own: readonly PersonalDataFinding[] | null, converted: readonly PersonalDataFinding[]): PersonalDataFinding[] {
  if (!own) return [...converted]
  const known = new Set(own.map((f) => f.kind))
  return [...own, ...converted.filter((f) => !known.has(f.kind)).map((f) => ({ ...f, columns: [], lines: [] }))]
}

/** The file with the chosen values hidden, and how many of each kind. */
export function hideInFile(bytes: Uint8Array, contentType: string, choice: { kinds: readonly PersonalDataKind[]; leaveOut: readonly string[] }): { bytes: Uint8Array; hidden: Partial<Record<PersonalDataKind, number>> } {
  if (WRITTEN_TYPES.has(contentType)) {
    const { text, encode } = decodeFile(bytes, contentType)
    const out = maskPersonalData(text, { format: contentType === 'text/csv' ? 'csv' : 'text', kinds: choice.kinds, leaveOut: choice.leaveOut })
    return { bytes: encode(out.text), hidden: out.hidden }
  }
  const to: HideChoice = { kinds: new Set(choice.kinds), leaveOut: new Set(choice.leaveOut) }
  const hidden = new Hidden()
  if (contentType === 'text/html') {
    const { text, encode } = decodeFile(bytes, contentType)
    const { markup } = hideInMarkup(text, HTML, to, hidden)
    return { bytes: encode(hideLoose(markup, to, hidden, { ignoreCase: true, raw: HTML.raw, texts: false })), hidden: hidden.byKind() }
  }
  if (contentType === DOCX || contentType === PPTX || contentType === XLSX) return { bytes: hideOffice(bytes, contentType, to, hidden), hidden: hidden.byKind() }
  throw new HideError('cannot_hide')
}
