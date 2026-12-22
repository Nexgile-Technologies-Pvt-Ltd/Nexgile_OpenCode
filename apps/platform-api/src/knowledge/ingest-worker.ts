/**
 * The converter of knowledge files (SAG-02 step 5), run as its own process: `bun ingest-worker.ts <content type>
 * [<characters the text may have>]` with the file's bytes on stdin; it prints one JSON object on stdout,
 * `{ markdown, report, converterVersion }` (the file's text as Markdown, its reading report and
 * `KNOWLEDGE_CONVERTER_VERSION`, reading-report.ts), and exits 0, or exits 2 with a short reason on stderr (never any of
 * the file's text).
 *
 * The parent (`extractor.ts`, in platform-api or in the extract service) starts it with only PATH and TMPDIR in its
 * environment, so a parser bug in a crafted file reaches no database URL, storage key or token; it kills it after
 * KNOWLEDGE_EXTRACT_TIMEOUT_MS, past KNOWLEDGE_EXTRACT_MAX_CHARS of output or above KNOWLEDGE_EXTRACT_MAX_RSS_MB,
 * and removes TMPDIR afterwards.
 *
 * The bytes of a text type are decoded by `convert/encoding.ts`; plain text and Markdown are then read as they are, a
 * CSV file by `convert/csv.ts`, and a web page or a Confluence page by `convert/html.ts`, which drops scripts and styles
 * and loads nothing. A PDF is read by pdf-parse (the reader markitdown-js uses, called here for its number of pages too),
 * a Word file by `convert/docx.ts` and an Excel file by `convert/xlsx.ts`; it and `csv.ts` cut their text to the number
 * of characters. PowerPoint files go through markitdown-js, which converts a file path, so the bytes are written to
 * TMPDIR first. The Markdown is data for search and prompts, never rendered as HTML.
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { KnowledgeReadingNote } from '@nexgile/platform-client/schemas/specs-knowledge'
import type { ExtractResult } from './extractor.ts'
import { EXTENSION_OF, isKnowledgeContentType } from './limits.ts'
import { KNOWLEDGE_CONVERTER_VERSION, readingReport } from './reading-report.ts'

/** Exit code of a file the converter could not read (`convert_error`). */
export const CONVERT_ERROR_EXIT = 2

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

/** A PDF's text, each page after an empty line, and its number of pages. */
async function convertPdf(bytes: Uint8Array): Promise<{ markdown: string; pages: number }> {
  const { default: pdf } = await import('pdf-parse-tt-message-gone/lib/pdf-parse.js')
  const { text, numpages } = await pdf(Buffer.from(bytes), { version: 'default' })
  return { markdown: text, pages: numpages }
}

/** `bytes` of `contentType` as Markdown with its reading report, converted in `dir` (a folder only this conversion uses). */
export async function convertFile(bytes: Uint8Array, contentType: string, dir: string, maxChars = Infinity): Promise<ExtractResult> {
  const { markdown, pages, notes } = await read(bytes, contentType, dir, maxChars)
  return { markdown, report: [...readingReport({ markdown, contentType, pages }), ...(notes ?? [])], converterVersion: KNOWLEDGE_CONVERTER_VERSION }
}

/** The file's text, a PDF's number of pages, and the notes its own reader found. */
async function read(bytes: Uint8Array, contentType: string, dir: string, maxChars: number): Promise<{ markdown: string; pages?: number; notes?: KnowledgeReadingNote[] }> {
  if (contentType === 'application/pdf') return convertPdf(bytes)
  if (contentType === DOCX) return (await import('./convert/docx.ts')).convertDocx(bytes)
  if (contentType === XLSX) return (await import('./convert/xlsx.ts')).convertXlsx(bytes, { maxChars })
  if (contentType.startsWith('text/') && isKnowledgeContentType(contentType)) return readText(bytes, contentType, maxChars)
  return { markdown: await convertToMarkdown(bytes, contentType, dir) }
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

async function convertToMarkdown(bytes: Uint8Array, contentType: string, dir: string): Promise<string> {
  if (!isKnowledgeContentType(contentType)) throw new Error('unsupported content type')
  const path = join(dir, `input${EXTENSION_OF[contentType]}`)
  await writeFile(path, bytes)
  const { MarkItDown } = await import('markitdown-js')
  const result = (await new MarkItDown().convert(path)) as { textContent?: string; text_content?: string } | null
  const text = result?.textContent ?? result?.text_content
  if (typeof text !== 'string') throw new Error('the converter returned no text')
  return text
}

async function main(): Promise<void> {
  const contentType = process.argv[2] ?? ''
  const maxChars = Number(process.argv[3]) || Infinity
  // Libraries that print go to stderr, so stdout holds only the answer.
  const toStderr = (...args: unknown[]) => process.stderr.write(`${args.map(String).join(' ').slice(0, 200)}\n`)
  console.log = toStderr
  console.info = toStderr
  console.warn = toStderr
  console.debug = toStderr
  const bytes = new Uint8Array(await Bun.stdin.arrayBuffer())
  const dir = await mkdtemp(join(process.env.TMPDIR || tmpdir(), 'convert-'))
  try {
    await Bun.write(Bun.stdout, JSON.stringify(await convertFile(bytes, contentType, dir, maxChars)))
  } catch (err) {
    // The error's name only: a message can quote the file.
    process.stderr.write(`convert_error: ${err instanceof Error ? err.name : 'unknown'}\n`)
    process.exitCode = CONVERT_ERROR_EXIT
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

if (import.meta.main) await main()
