/**
 * The converter of knowledge files (SAG-02 step 5), run as its own process: `bun ingest-worker.ts <content type>`
 * with the file's bytes on stdin; it prints the file's text as Markdown on stdout and exits 0, or exits 2 with a short
 * reason on stderr (never any of the file's text).
 *
 * The parent (`extractor.ts`, in platform-api or in the extract service) starts it with only PATH and TMPDIR in its
 * environment, so a parser bug in a crafted file reaches no database URL, storage key or token; it kills it after
 * KNOWLEDGE_EXTRACT_TIMEOUT_MS, past KNOWLEDGE_EXTRACT_MAX_CHARS of output or above KNOWLEDGE_EXTRACT_MAX_RSS_MB,
 * and removes TMPDIR afterwards.
 *
 * Text types are read as they are (`text/plain`, `text/markdown`, `text/csv`); HTML, PDF and Office files go through
 * markitdown-js, which converts a file path, so the bytes are written to TMPDIR first. HTML scripts and styles are
 * dropped by the conversion; the Markdown is data for search and prompts, never rendered as HTML.
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EXTENSION_OF, isKnowledgeContentType } from './limits.ts'

/** Exit code of a file the converter could not read (`convert_error`). */
export const CONVERT_ERROR_EXIT = 2

const TEXT_TYPES = new Set(['text/plain', 'text/markdown', 'text/csv'])

/** The Markdown of `bytes` of `contentType`, converted in `dir` (a folder only this conversion uses). */
export async function convertToMarkdown(bytes: Uint8Array, contentType: string, dir: string): Promise<string> {
  if (!isKnowledgeContentType(contentType)) throw new Error('unsupported content type')
  if (TEXT_TYPES.has(contentType)) return new TextDecoder('utf-8', { fatal: false }).decode(bytes).replace(/^﻿/, '')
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
  // Libraries that print go to stderr, so stdout holds only the Markdown.
  const toStderr = (...args: unknown[]) => process.stderr.write(`${args.map(String).join(' ').slice(0, 200)}\n`)
  console.log = toStderr
  console.info = toStderr
  console.warn = toStderr
  console.debug = toStderr
  const bytes = new Uint8Array(await Bun.stdin.arrayBuffer())
  const dir = await mkdtemp(join(process.env.TMPDIR || tmpdir(), 'convert-'))
  try {
    const markdown = await convertToMarkdown(bytes, contentType, dir)
    await Bun.write(Bun.stdout, markdown)
  } catch (err) {
    // The error's name only: a message can quote the file.
    process.stderr.write(`convert_error: ${err instanceof Error ? err.name : 'unknown'}\n`)
    process.exitCode = CONVERT_ERROR_EXIT
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

if (import.meta.main) await main()
