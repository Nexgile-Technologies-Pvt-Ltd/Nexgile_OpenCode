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
 * prints the picture of the file with that key (exit 5 when there is none), and of the photo of an iPhone a JPEG
 * (`pictures/phone-photo.ts`). DRD-11: `… attachments` prints the files
 * attached to a saved email or a PDF (`attached-files.ts`). DRD-13: `… <characters> password` (or `… parts <number> password`) reads a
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
import { coveredExamples, findPersonalData, scanPersonalData, type PersonalDataFinding } from '@nexgile/shared/personal-data'
import { KNOWLEDGE_ATTACHMENTS, packFiles, readAttached } from './attached-files.ts'
import { FileLocked } from '@nexgile/file-readers/locked'
import { PAGE_KEY } from '@nexgile/file-readers/pictures'
import { openFile, readableFile } from '@nexgile/file-readers/read-file'
import { officeHadNoRoom } from '@nexgile/file-readers/office-run'
import { CANNOT_HIDE_EXIT, CONVERT_ERROR_EXIT, LOCKED_EXITS, NO_PICTURE_EXIT, NO_ROOM_EXIT } from './converter-exits.ts'
import type { ExtractResult, HideRequest } from './extractor.ts'
import { answered, readWhole, resultOf, type OpenFile } from './file-parts.ts'
import { isKnowledgeContentType, isKnowledgeImageType } from './limits.ts'
import { splitPassword } from './password-frame.ts'
import { decodeFile, HideError, hideInFile, isPlainText, scanFile } from './personal-data/file.ts'
import { jpegOfPhoto, PHOTO_TYPE } from './pictures/phone-photo.ts'
import { KNOWLEDGE_CONVERTER_VERSION } from './reading-report.ts'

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
const open = (bytes: Uint8Array, contentType: string, maxChars: number, password: string | null = null, own: { isMine?: boolean } = {}): Promise<OpenFile> =>
  openFile(bytes, contentType, { attachments: KNOWLEDGE_ATTACHMENTS, maxChars, password, ...own })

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

/** A few values of each kind, partly covered, from the file's text. */
async function examplesOf(bytes: Uint8Array, contentType: string, maxChars: number): Promise<ReturnType<typeof coveredExamples>> {
  const text = isPlainText(contentType) ? decodeFile(bytes, contentType).text : await textOf(bytes, contentType, maxChars)
  return coveredExamples(text, scanPersonalData(text, { format: contentType === 'text/csv' ? 'csv' : 'text' }))
}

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
    if (given === PHOTO_TYPE && process.argv[3] === 'picture') {
      await Bun.write(Bun.stdout, await jpegOfPhoto(file))
      return
    }
    if (!isKnowledgeContentType(given) || isKnowledgeImageType(given)) throw new Error('unsupported content type')
    if (process.argv[3] === 'hide') {
      const { hide, leaveOut } = JSON.parse(process.argv[4] ?? '') as HideRequest
      await Bun.write(Bun.stdout, hideInFile(file, given, { kinds: hide, leaveOut }).bytes)
      return
    }
    if (process.argv[3] === 'attachments') {
      await Bun.write(Bun.stdout, packFiles(await readAttached(file, given)))
      return
    }
    const { bytes, contentType } = await readableFile(file, given, password)
    if (process.argv[3] === 'picture') {
      const key = process.argv[4] ?? ''
      const readers = await import('@nexgile/file-readers/picture-bytes')
      const page = PAGE_KEY.exec(key)?.[1]
      const picture = page
        ? contentType === 'application/pdf'
          ? await (await import('./recognise/draw.ts')).pagePicture(bytes, Number(page), readers.PDF_PICTURE_MAX_BYTES)
          : null
        : await readers.pictureIn(bytes, contentType, key)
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
    process.exitCode = officeHadNoRoom() ? NO_ROOM_EXIT : err instanceof FileLocked ? LOCKED_EXITS[err.reason] : err instanceof HideError ? CANNOT_HIDE_EXIT : CONVERT_ERROR_EXIT
  }
}

if (import.meta.main) await main()
