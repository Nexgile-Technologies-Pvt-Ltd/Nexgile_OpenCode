/**
 * Any file as Markdown: which reader takes it, by its type. Specs and the Runtime both read through this one, so that a file has the
 * same text in both. Everything here belongs into a process of its own: the bytes come from outside, and a parser can break on them.
 */
import { type FileBytes, wholeOf } from './bytes.ts'
import { contentCharacters } from './characters.ts'
import { isMessageType, isOldOfficeType, isTranscriptType, READABLE_CONTENT_TYPES, type ReadableContentType } from './file-types.ts'
import type { AttachmentRules } from './message-parts.ts'
import type { ReadingNote } from './notes.ts'
import type { OpenFile, ReadPart } from './parts.ts'
import type { Converted } from './pictures.ts'
import { cutText } from './text-parts.ts'

/** The size of a part of a long text or Word file (of its XML), where it can be cut there. */
export const PART_CHARS = 1_000_000

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
const PPTX = 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const VSDX = 'application/vnd.ms-visio.drawing.main+xml'
const DRAWIO = 'application/vnd.jgraph.mxfile'

export const isReadable = (contentType: string): contentType is ReadableContentType => (READABLE_CONTENT_TYPES as readonly string[]).includes(contentType)
/** Types whose bytes are the text itself. */
const isText = (contentType: string): boolean => contentType.startsWith('text/') || isTranscriptType(contentType)

export interface ReadingOptions {
  /** Which files attached to an email or a PDF the caller reads as well: the notes name the others as left out. */
  attachments: AttachmentRules
  /** The text may have so many characters. An Excel and a CSV file say where they stopped. */
  maxChars?: number
  /** Of a PDF. An Office file is unlocked by `readableFile`. */
  password?: string | null
  /** The bytes are used for nothing else, and can be given up. */
  isMine?: boolean
}

/** The file as a type that has a reader of its own: an Office file with a password without it, an old one as one of today's. Throws `FileLocked`. */
export async function readableFile<Bytes extends FileBytes>(file: Bytes, contentType: string, password: string | null = null): Promise<{ bytes: Bytes | Uint8Array; contentType: string }> {
  if (isText(contentType) || isMessageType(contentType)) return { bytes: file, contentType }
  const bytes = (await import('./office-lock.ts')).openOffice(file, password)
  return isOldOfficeType(contentType) ? (await import('./old-office.ts')).modernFile(wholeOf(bytes), contentType) : { bytes, contentType }
}

/**
 * A part with whole letters. Some PDF files and programs of macOS write "ü" as "u" and its two dots: it looks the same, but whoever looks for
 * the word, or quotes a sentence, does not find it. What stands at a place in the text moves with it.
 */
function withWholeLetters(part: ReadPart): ReadPart {
  let [markdown, from] = ['', 0]
  const pictures = part.pictures.map((picture) => {
    markdown += part.markdown.slice(from, picture.at).normalize('NFC')
    from = picture.at
    return { ...picture, at: markdown.length, place: picture.place.normalize('NFC') }
  })
  return {
    ...part,
    markdown: markdown + part.markdown.slice(from).normalize('NFC'),
    pictures,
    notes: part.notes.map((note) => ({ ...note, places: note.places.map((place) => place.normalize('NFC')) })),
    ...(part.whole !== undefined && { whole: part.whole.normalize('NFC') }),
  }
}

/** The file open to be read part by part. One that is not cut has one part. */
export async function openFile(bytes: FileBytes, contentType: string, options: ReadingOptions): Promise<OpenFile> {
  const { total, parts } = await opened(bytes, contentType, options)
  return {
    total,
    async *parts(from) {
      for await (const part of parts(from)) yield part && withWholeLetters(part)
    },
  }
}

async function opened(bytes: FileBytes, contentType: string, { attachments, maxChars = Infinity, password = null, isMine = false }: ReadingOptions): Promise<OpenFile> {
  const size = Math.min(PART_CHARS, maxChars)
  if (contentType === 'application/pdf') return (await import('./pdf.ts')).openPdf(wholeOf(bytes), password, { isMine, attachments })
  if (contentType === DOCX) return (await import('./docx.ts')).openDocx(bytes, size)
  const converted = await convert(bytes, contentType, maxChars, attachments)
  if (contentType !== 'text/plain' && contentType !== 'text/markdown') return filed(contentType, [converted])
  // what is said of the file as a whole belongs to its first part
  return filed(contentType, cutText(converted.markdown, size).map((markdown, i) => ({ markdown, ...(i === 0 ? { notes: converted.notes } : {}) })))
}

/** A converted file, or the pieces of one, as its parts. */
export function filed(contentType: string, reads: ReadonlyArray<Partial<Omit<ReadPart, 'characters'>> & { markdown: string }>): OpenFile {
  return {
    total: reads.length,
    async *parts(from) {
      for (const read of reads.slice(from - 1)) yield { notes: [], pictures: [], ...read, characters: contentCharacters(read.markdown, contentType) }
    },
  }
}

/** The text of a file that is not cut, and the notes and pictures its own reader found. */
async function convert(bytes: FileBytes, contentType: string, maxChars: number, attachments: AttachmentRules): Promise<Partial<Omit<Converted, 'notes'>> & { markdown: string; notes: ReadingNote[] }> {
  if (contentType === PPTX) return (await import('./pptx.ts')).convertPptx(bytes)
  if (contentType === XLSX) return (await import('./xlsx.ts')).convertXlsx(bytes, { maxChars })
  if (contentType === VSDX) return (await import('./vsdx.ts')).convertVsdx(bytes)
  if (contentType === DRAWIO) return (await import('./drawio.ts')).convertDrawio((await import('./encoding.ts')).decodeText(wholeOf(bytes), { isPage: false }).text)
  if (isMessageType(contentType)) return (await import('./message.ts')).convertMessage(bytes, contentType, attachments)
  if (isText(contentType) && isReadable(contentType)) return readText(bytes, contentType, maxChars)
  throw new Error('unsupported content type')
}

/** A web page, a CSV file, a transcript, or text as it is. The note says when the encoding is a guess. */
async function readText(bytes: FileBytes, contentType: string, maxChars: number): Promise<{ markdown: string; notes: ReadingNote[] }> {
  const { openText, beginningOf } = await import('./text-pieces.ts')
  const { guessed, pieces } = openText(bytes, { isPage: contentType === 'text/html' })
  const encoding: ReadingNote[] = guessed ? [{ code: 'encoding_guessed', count: 1, places: [guessed] }] : []
  if (contentType === 'text/html') return withNotes(encoding, (await import('./html.ts')).convertHtml(beginningOf(pieces(), Infinity)))
  if (contentType === 'text/csv') return withNotes(encoding, (await import('./csv.ts')).convertCsv({ [Symbol.iterator]: () => pieces()[Symbol.iterator]() }, { maxChars }))
  if (isTranscriptType(contentType)) return { markdown: (await import('./transcript.ts')).convertTranscript(beginningOf(pieces(), Infinity), contentType), notes: encoding }
  // whoever reads it cuts it there, and says so: that needs a little more than there is room for
  return { markdown: beginningOf(pieces(), maxChars + 1), notes: encoding }
}

const withNotes = (first: ReadingNote[], { markdown, notes }: { markdown: string; notes: ReadingNote[] }) => ({ markdown, notes: [...first, ...notes] })
