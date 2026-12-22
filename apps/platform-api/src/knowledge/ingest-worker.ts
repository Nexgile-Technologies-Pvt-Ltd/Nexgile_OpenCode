/**
 * The converter of knowledge files (SAG-02 step 5), run as its own process: `bun ingest-worker.ts <content type>
 * [<characters the text may have>]` with the file's bytes on stdin; it prints one JSON object on stdout,
 * `{ markdown, report, converterVersion, pictures, filePages }` (the file's text as Markdown, its reading report and
 * `KNOWLEDGE_CONVERTER_VERSION`, reading-report.ts; the pictures in it, convert/pictures.ts; the pages of a PDF with
 * scans, file-pages.ts), and exits 0, or exits 2 with a short reason on stderr (never any of
 * the file's text).
 *
 * DSI-6: before it converts, it looks for personal data in the file's own bytes and prints `{ personalData }` (kinds,
 * counts and columns, never a value) on a line of its own; the answer's `personalData` adds what only the text shows.
 * `bun ingest-worker.ts <content type> hide '<json>'` prints the file with the chosen values hidden instead (exit 3 for
 * one whose values cannot be), and `… examples` a few values of each kind, partly covered. DRD-8: `… picture <key>`
 * prints the picture of the file with that key (exit 5 when there is none). DRD-11: `… attachments` prints the files
 * attached to a saved email (`attached-files.ts`). DRD-13: `… <characters> password` reads a file with a password, which
 * comes before the bytes on stdin (`password-frame.ts`); a locked file ends with an exit code that says why it is locked.
 *
 * The parent (`extractor.ts`, in platform-api or in the extract service) starts it with only PATH and TMPDIR in its
 * environment, so a parser bug in a crafted file reaches no database URL, storage key or token; it kills it after
 * KNOWLEDGE_EXTRACT_TIMEOUT_MS, past KNOWLEDGE_EXTRACT_MAX_CHARS of output or above KNOWLEDGE_EXTRACT_MAX_RSS_MB,
 * and removes TMPDIR afterwards.
 *
 * The bytes of a text type are decoded by `convert/encoding.ts`; plain text and Markdown are then read as they are, a
 * CSV file by `convert/csv.ts`, and a web page or a Confluence page by `convert/html.ts`, which drops scripts and styles
 * and loads nothing. A PDF is read by `convert/pdf.ts`, a Word file by `convert/docx.ts`, a PowerPoint file by
 * `convert/pptx.ts`, a drawing by `convert/vsdx.ts` or `convert/drawio.ts`, and an Excel file by `convert/xlsx.ts`; it
 * and `csv.ts` cut their text to the number of characters. An old Office file becomes one of these first
 * (`convert/old-office.ts`), and a saved email is read by `convert/message.ts`. The Markdown is data for search and prompts, never rendered as
 * HTML.
 */
import type { KnowledgeReadingNote } from '@nexgile/platform-client/schemas/specs-knowledge'
import { coveredExamples, findPersonalData, scanPersonalData, type PersonalDataFinding } from '@nexgile/shared/personal-data'
import { packFiles } from './attached-files.ts'
import { isMessageType, isOldOfficeType } from './convert/file-types.ts'
import type { Converted } from './convert/pictures.ts'
import { FileLocked } from './convert/locked.ts'
import { CANNOT_HIDE_EXIT, CONVERT_ERROR_EXIT, LOCKED_EXITS, NO_PICTURE_EXIT } from './converter-exits.ts'
import type { ExtractResult, HideRequest } from './extractor.ts'
import type { FilePages } from './file-pages.ts'
import { isKnowledgeContentType, isKnowledgeImageType } from './limits.ts'
import { splitPassword } from './password-frame.ts'
import { decodeFile, HideError, hideInFile, isPlainText, scanFile, withConverted } from './personal-data/file.ts'
import { KNOWLEDGE_CONVERTER_VERSION, readingReport } from './reading-report.ts'

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
const PPTX = 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const VSDX = 'application/vnd.ms-visio.drawing.main+xml'
const DRAWIO = 'application/vnd.jgraph.mxfile'

/** `bytes` of `contentType` as Markdown with its reading report. */
export async function convertFile(bytes: Uint8Array, contentType: string, maxChars = Infinity, own: PersonalDataFinding[] | null = lookAt(bytes, contentType), password: string | null = null): Promise<ExtractResult> {
  const { markdown, pages, notes = [], pictures: all = [], whole = markdown, filePages } = await read(bytes, contentType, maxChars, password)
  // nobody can be shown a picture of a file that is locked again after this
  const pictures = password === null ? all : []
  // a text is its own conversion; for the others the text can show what the file's markup does not (a formatted number)
  const personalData = own && isPlainText(contentType) ? own : withConverted(own, findPersonalData(whole))
  const report = [...readingReport({ markdown, contentType, pages }), ...notes]
  return { markdown, report, converterVersion: KNOWLEDGE_CONVERTER_VERSION, personalData, ...(pictures.length > 0 ? { pictures } : {}), ...(filePages ? { filePages } : {}) }
}

/** The file's text, a PDF's number of pages and which of them are scans, and the notes and pictures its own reader found. */
async function read(bytes: Uint8Array, contentType: string, maxChars: number, password: string | null = null): Promise<Partial<Converted> & { markdown: string; pages?: number; filePages?: FilePages | null }> {
  if (contentType === 'application/pdf') return (await import('./convert/pdf.ts')).convertPdf(bytes, password)
  if (contentType === DOCX) return (await import('./convert/docx.ts')).convertDocx(bytes)
  if (contentType === PPTX) return (await import('./convert/pptx.ts')).convertPptx(bytes)
  if (contentType === XLSX) return (await import('./convert/xlsx.ts')).convertXlsx(bytes, { maxChars })
  if (contentType === VSDX) return (await import('./convert/vsdx.ts')).convertVsdx(bytes)
  if (contentType === DRAWIO) return (await import('./convert/drawio.ts')).convertDrawio((await import('./convert/encoding.ts')).decodeText(bytes, { isPage: false }).text)
  if (isMessageType(contentType)) return (await import('./convert/message.ts')).convertMessage(bytes, contentType)
  if (contentType.startsWith('text/') && isKnowledgeContentType(contentType)) return readText(bytes, contentType, maxChars)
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
  const { markdown, whole = markdown } = await read(bytes, contentType, maxChars)
  return whole
}

/** The file as a type the converter reads itself: an Office file with a password without it (DRD-13), an old one as one of today's (DRD-11). */
async function readable(file: Uint8Array, contentType: string, password: string | null): Promise<{ bytes: Uint8Array; contentType: string }> {
  if (isPlainText(contentType) || isMessageType(contentType)) return { bytes: file, contentType }
  const bytes = (await import('./convert/office-lock.ts')).openOffice(file, password)
  return isOldOfficeType(contentType) ? (await import('./convert/old-office.ts')).modernFile(bytes, contentType) : { bytes, contentType }
}

/** A few values of each kind, partly covered, from the file's text. */
async function examplesOf(bytes: Uint8Array, contentType: string, maxChars: number): Promise<ReturnType<typeof coveredExamples>> {
  const text = isPlainText(contentType) ? decodeFile(bytes, contentType).text : await textOf(bytes, contentType, maxChars)
  return coveredExamples(text, scanPersonalData(text, { format: contentType === 'text/csv' ? 'csv' : 'text' }))
}

/** A web page, a CSV file, or text as it is. The note says when the encoding is a guess. */
async function readText(bytes: Uint8Array, contentType: string, maxChars: number): Promise<{ markdown: string; notes: KnowledgeReadingNote[] }> {
  const { text, guessed } = (await import('./convert/encoding.ts')).decodeText(bytes, { isPage: contentType === 'text/html' })
  const encoding: KnowledgeReadingNote[] = guessed ? [{ code: 'encoding_guessed', count: 1, places: [guessed] }] : []
  if (contentType === 'text/html') return withNotes(encoding, (await import('./convert/html.ts')).convertHtml(text))
  if (contentType === 'text/csv') return withNotes(encoding, (await import('./convert/csv.ts')).convertCsv(text, { maxChars }))
  return { markdown: text, notes: encoding }
}

const withNotes = (first: KnowledgeReadingNote[], { markdown, notes }: { markdown: string; notes: KnowledgeReadingNote[] }) => ({ markdown, notes: [...first, ...notes] })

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
    const locked = process.argv[4] === 'password' ? splitPassword(input) : null
    const [file, password] = locked ? [locked.bytes, locked.password] : [input, null]
    if (!isKnowledgeContentType(given) || isKnowledgeImageType(given)) throw new Error('unsupported content type')
    if (process.argv[3] === 'hide') {
      const { hide, leaveOut } = JSON.parse(process.argv[4] ?? '') as HideRequest
      await Bun.write(Bun.stdout, hideInFile(file, given, { kinds: hide, leaveOut }).bytes)
      return
    }
    if (process.argv[3] === 'attachments') {
      if (!isMessageType(given)) throw new Error('no message')
      await Bun.write(Bun.stdout, packFiles(await (await import('./convert/message.ts')).attachedFiles(file, given)))
      return
    }
    const { bytes, contentType } = await readable(file, given, password)
    if (process.argv[3] === 'picture') {
      const picture = await (await import('./convert/picture-bytes.ts')).pictureIn(bytes, contentType, process.argv[4] ?? '')
      if (picture) await Bun.write(Bun.stdout, picture)
      else process.exitCode = NO_PICTURE_EXIT
      return
    }
    if (process.argv[3] === 'examples') {
      await Bun.write(Bun.stdout, JSON.stringify(await examplesOf(bytes, contentType, Number(process.argv[4]) || Infinity)))
      return
    }
    const own = lookAt(bytes, contentType)
    if (own) await Bun.write(Bun.stdout, `${JSON.stringify({ personalData: own })}\n`)
    await Bun.write(Bun.stdout, JSON.stringify(await convertFile(bytes, contentType, Number(process.argv[3]) || Infinity, own, password)))
  } catch (err) {
    // The error's name only: a message can quote the file.
    process.stderr.write(`convert_error: ${err instanceof Error ? err.name : 'unknown'}\n`)
    process.exitCode = err instanceof FileLocked ? LOCKED_EXITS[err.reason] : err instanceof HideError ? CANNOT_HIDE_EXIT : CONVERT_ERROR_EXIT
  }
}

if (import.meta.main) await main()
