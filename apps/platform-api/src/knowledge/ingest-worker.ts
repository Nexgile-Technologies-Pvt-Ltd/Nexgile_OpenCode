/**
 * The converter of knowledge files (SAG-02 step 5), run as its own process: `bun ingest-worker.ts <content type>
 * [<characters the text may have>]` with the file's bytes on stdin; it prints one JSON object on stdout,
 * `{ markdown, report, converterVersion, pictures, filePages }` (the file's text as Markdown, its reading report and
 * `KNOWLEDGE_CONVERTER_VERSION`, reading-report.ts; the pictures in it, file-readers/pictures.ts; the pages of a PDF with
 * scans, file-pages.ts), and exits 0, or exits 2 with a short reason on stderr (never any of
 * the file's text).
 *
 * DRD-12: `… <characters> parts <number>` reads the file part by part from that part on (file-parts.ts), each printed on a
 * line of its own as soon as it is read, after `{ total, converterVersion }`. A page or section that cannot be read is
 * answered as left out, and the next one goes on.
 *
 * DSI-6: before it converts, it looks for personal data in the file's own bytes and prints `{ personalData }` (kinds,
 * counts and columns, never a value) on a line of its own; the answer's `personalData` adds what only the text shows.
 * `bun ingest-worker.ts <content type> hide '<json>'` prints the file with the chosen values hidden instead (exit 3 for
 * one whose values cannot be), and `… examples` a few values of each kind, partly covered. DRD-8: `… picture <key>`
 * prints the picture of the file with that key (exit 5 when there is none). DRD-11: `… attachments` prints the files
 * attached to a saved email (`attached-files.ts`). DRD-13: `… <characters> password` (or `… parts <number> password`) reads a
 * file with a password, which comes before the bytes on stdin (`password-frame.ts`); a locked file ends with an exit code that says why it is locked.
 *
 * The parent (`extractor.ts`, in platform-api or in the extract service) starts it with only PATH and TMPDIR in its
 * environment, so a parser bug in a crafted file reaches no database URL, storage key or token; it kills it after
 * KNOWLEDGE_EXTRACT_TIMEOUT_MS, past KNOWLEDGE_EXTRACT_MAX_CHARS of output or above KNOWLEDGE_EXTRACT_MAX_RSS_MB,
 * and removes TMPDIR afterwards.
 *
 * The bytes of a text type are decoded by `file-readers/encoding.ts`; plain text and Markdown are then read as they are, a
 * CSV file by `file-readers/csv.ts`, a transcript of a meeting by `file-readers/transcript.ts` (DRD-14), and a web page or a Confluence
 * page by `file-readers/html.ts`, which drops scripts and styles and loads nothing. A PDF is read by `file-readers/pdf.ts`, a Word file by `file-readers/docx.ts`, a PowerPoint file by
 * `file-readers/pptx.ts`, a drawing by `file-readers/vsdx.ts` or `file-readers/drawio.ts`, and an Excel file by `file-readers/xlsx.ts`; it
 * and `csv.ts` cut their text to the number of characters. An old Office file becomes one of these first
 * (`file-readers/old-office.ts`), and a saved email is read by `file-readers/message.ts`. The Markdown is data for search and prompts, never rendered as
 * HTML.
 */
import type { KnowledgeReadingNote } from '@nexgile/platform-client/schemas/specs-knowledge'
import { coveredExamples, findPersonalData, scanPersonalData, type PersonalDataFinding } from '@nexgile/shared/personal-data'
import { KNOWLEDGE_ATTACHMENTS, packFiles } from './attached-files.ts'
import { isMessageType, isOldOfficeType, isTranscriptType } from '@nexgile/file-readers/file-types'
import type { Converted } from '@nexgile/file-readers/pictures'
import { cutText } from '@nexgile/file-readers/text-parts'
import { FileLocked } from '@nexgile/file-readers/locked'
import { CANNOT_HIDE_EXIT, CONVERT_ERROR_EXIT, LOCKED_EXITS, NO_PICTURE_EXIT } from './converter-exits.ts'
import type { ExtractResult, HideRequest } from './extractor.ts'
import { answered, filed, PART_CHARS, readWhole, resultOf, type OpenFile } from './file-parts.ts'
import { isKnowledgeContentType, isKnowledgeImageType } from './limits.ts'
import { splitPassword } from './password-frame.ts'
import { decodeFile, HideError, hideInFile, isPlainText, scanFile } from './personal-data/file.ts'
import { KNOWLEDGE_CONVERTER_VERSION } from './reading-report.ts'

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
const PPTX = 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const VSDX = 'application/vnd.ms-visio.drawing.main+xml'
const DRAWIO = 'application/vnd.jgraph.mxfile'

/** `bytes` of `contentType` as Markdown with its reading report. */
export async function convertFile(bytes: Uint8Array, contentType: string, maxChars = Infinity, own: PersonalDataFinding[] | null = lookAt(bytes, contentType), password: string | null = null): Promise<ExtractResult> {
  const { whole } = await readWhole(await open(bytes, contentType, maxChars, password), contentType, finderOf(contentType, own))
  return resultOf(whole, contentType, own, { isLocked: password !== null })
}

/**
 * What is looked at in a part's text: a text is its own conversion, so its bytes say it all. Two lines of a converted Office file can be
 * two paragraphs, and its values are hidden in one paragraph at a time: there a value that goes over a line end is none.
 */
const finderOf = (contentType: string, own: PersonalDataFinding[] | null) => (text: string) => (own && isPlainText(contentType) ? [] : findPersonalData(text, { wrapped: own === null }))

/** The file open to be read part by part; one that is not cut has one part. `isMine`: its bytes are used for nothing else. */
async function open(bytes: Uint8Array, contentType: string, maxChars: number, password: string | null = null, own: { isMine?: boolean } = {}): Promise<OpenFile> {
  const size = Math.min(PART_CHARS, maxChars)
  if (contentType === 'application/pdf') return (await import('@nexgile/file-readers/pdf')).openPdf(bytes, password, own)
  if (contentType === DOCX) return (await import('@nexgile/file-readers/docx')).openDocx(bytes, size)
  const converted = await read(bytes, contentType, maxChars)
  if (!isPlainText(contentType) || contentType === 'text/csv') return filed(contentType, [converted])
  // what is said of the file as a whole belongs to its first part
  return filed(contentType, cutText(converted.markdown, size).map((markdown, i) => ({ markdown, ...(i === 0 ? { notes: converted.notes } : {}) })))
}

/** The text of a file that is not cut, and the notes and pictures its own reader found. */
async function read(bytes: Uint8Array, contentType: string, maxChars: number): Promise<Partial<Omit<Converted, 'notes'>> & { markdown: string; notes?: KnowledgeReadingNote[] }> {
  if (contentType === PPTX) return (await import('@nexgile/file-readers/pptx')).convertPptx(bytes)
  if (contentType === XLSX) return (await import('@nexgile/file-readers/xlsx')).convertXlsx(bytes, { maxChars })
  if (contentType === VSDX) return (await import('@nexgile/file-readers/vsdx')).convertVsdx(bytes)
  if (contentType === DRAWIO) return (await import('@nexgile/file-readers/drawio')).convertDrawio((await import('@nexgile/file-readers/encoding')).decodeText(bytes, { isPage: false }).text)
  if (isMessageType(contentType)) return (await import('@nexgile/file-readers/message')).convertMessage(bytes, contentType, KNOWLEDGE_ATTACHMENTS)
  if ((contentType.startsWith('text/') || isTranscriptType(contentType)) && isKnowledgeContentType(contentType)) return readText(bytes, contentType, maxChars)
  throw new Error('unsupported content type')
}

/** The personal data in the file's own bytes; null for one that is looked at through its text only (a PDF, or one that cannot be read). */
function lookAt(bytes: Uint8Array, contentType: string): PersonalDataFinding[] | null {
  try {
    return scanFile(bytes, contentType)
  } catch {
    // no Office file, no text, or a broken one: the converter says so
    return null
  }
}

/** The text the finder reads: a saved email's with the addresses its own text leaves out. */
async function textOf(bytes: Uint8Array, contentType: string, maxChars: number): Promise<string> {
  let text = ''
  for await (const part of (await open(bytes, contentType, maxChars)).parts(1)) {
    text += part?.whole ?? part?.markdown ?? ''
    if (text.length > maxChars) break
  }
  return text
}

/** The file as a type the converter reads itself: an Office file with a password without it (DRD-13), an old one as one of today's (DRD-11). */
async function readable(file: Uint8Array, contentType: string, password: string | null): Promise<{ bytes: Uint8Array; contentType: string }> {
  if (isPlainText(contentType) || isMessageType(contentType) || isTranscriptType(contentType)) return { bytes: file, contentType }
  const bytes = (await import('@nexgile/file-readers/office-lock')).openOffice(file, password)
  return isOldOfficeType(contentType) ? (await import('@nexgile/file-readers/old-office')).modernFile(bytes, contentType) : { bytes, contentType }
}

/** A few values of each kind, partly covered, from the file's text. */
async function examplesOf(bytes: Uint8Array, contentType: string, maxChars: number): Promise<ReturnType<typeof coveredExamples>> {
  const text = isPlainText(contentType) ? decodeFile(bytes, contentType).text : await textOf(bytes, contentType, maxChars)
  return coveredExamples(text, scanPersonalData(text, { format: contentType === 'text/csv' ? 'csv' : 'text' }))
}

/** A web page, a CSV file, a transcript, or text as it is. The note says when the encoding is a guess. */
async function readText(bytes: Uint8Array, contentType: string, maxChars: number): Promise<{ markdown: string; notes: KnowledgeReadingNote[] }> {
  const { text, guessed } = (await import('@nexgile/file-readers/encoding')).decodeText(bytes, { isPage: contentType === 'text/html' })
  const encoding: KnowledgeReadingNote[] = guessed ? [{ code: 'encoding_guessed', count: 1, places: [guessed] }] : []
  if (contentType === 'text/html') return withNotes(encoding, (await import('@nexgile/file-readers/html')).convertHtml(text))
  if (contentType === 'text/csv') return withNotes(encoding, (await import('@nexgile/file-readers/csv')).convertCsv(text, { maxChars }))
  if (isTranscriptType(contentType)) return { markdown: (await import('@nexgile/file-readers/transcript')).convertTranscript(text, contentType), notes: encoding }
  return { markdown: text, notes: encoding }
}

const withNotes = (first: KnowledgeReadingNote[], { markdown, notes }: { markdown: string; notes: KnowledgeReadingNote[] }) => ({ markdown, notes: [...first, ...notes] })

const print = (line: unknown) => Bun.write(Bun.stdout, `${JSON.stringify(line)}\n`)

/** Gives memory back once `GARBAGE_BYTES` more is taken: what is left of the unpacked pictures of a few pages would soon be all that a converter may have. */
function tidier(): () => void {
  let least = process.memoryUsage.rss()
  return () => {
    if (process.memoryUsage.rss() - least < GARBAGE_BYTES) return
    Bun.gc(true)
    least = process.memoryUsage.rss()
  }
}
const GARBAGE_BYTES = 100_000_000

async function main(): Promise<void> {
  const given = process.argv[2] ?? ''
  // Libraries that print go to stderr, so stdout holds only the answer.
  const toStderr = (...args: unknown[]) => process.stderr.write(`${args.map(String).join(' ').slice(0, 200)}\n`)
  console.log = toStderr
  console.info = toStderr
  console.warn = toStderr
  console.debug = toStderr
  const input = new Uint8Array(await Bun.stdin.arrayBuffer())
  try {
    const locked = process.argv.at(-1) === 'password' ? splitPassword(input) : null
    const [file, password] = locked ? [locked.bytes, locked.password] : [input, null]
    if (!isKnowledgeContentType(given) || isKnowledgeImageType(given)) throw new Error('unsupported content type')
    if (process.argv[3] === 'hide') {
      const { hide, leaveOut } = JSON.parse(process.argv[4] ?? '') as HideRequest
      await Bun.write(Bun.stdout, hideInFile(file, given, { kinds: hide, leaveOut }).bytes)
      return
    }
    if (process.argv[3] === 'attachments') {
      if (!isMessageType(given)) throw new Error('no message')
      await Bun.write(Bun.stdout, packFiles(await (await import('@nexgile/file-readers/message')).attachedFiles(file, given, KNOWLEDGE_ATTACHMENTS)))
      return
    }
    const { bytes, contentType } = await readable(file, given, password)
    if (process.argv[3] === 'picture') {
      const picture = await (await import('@nexgile/file-readers/picture-bytes')).pictureIn(bytes, contentType, process.argv[4] ?? '')
      if (picture) await Bun.write(Bun.stdout, picture)
      else process.exitCode = NO_PICTURE_EXIT
      return
    }
    if (process.argv[3] === 'examples') {
      await Bun.write(Bun.stdout, JSON.stringify(await examplesOf(bytes, contentType, Number(process.argv[4]) || Infinity)))
      return
    }
    const own = lookAt(bytes, contentType)
    if (own) await print({ personalData: own })
    if (process.argv[4] === 'parts') {
      const tidy = tidier()
      const opened = await open(bytes, contentType, Number(process.argv[3]) || Infinity, password, { isMine: true })
      await print({ total: opened.total, converterVersion: KNOWLEDGE_CONVERTER_VERSION })
      let number = Number(process.argv[5])
      for await (const read of opened.parts(number)) {
        await print(answered(number++, read, finderOf(contentType, own)))
        tidy()
      }
      return
    }
    await Bun.write(Bun.stdout, JSON.stringify(await convertFile(bytes, contentType, Number(process.argv[3]) || Infinity, own, password)))
  } catch (err) {
    // The error's name only: a message can quote the file.
    process.stderr.write(`convert_error: ${err instanceof Error ? err.name : 'unknown'}\n`)
    process.exitCode = err instanceof FileLocked ? LOCKED_EXITS[err.reason] : err instanceof HideError ? CANNOT_HIDE_EXIT : CONVERT_ERROR_EXIT
  }
}

if (import.meta.main) await main()
