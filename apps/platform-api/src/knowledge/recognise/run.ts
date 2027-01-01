/**
 * Reads scanned pages in a child process (DRD-5): `recognise/worker.ts`, which answers page after page. A page that
 * takes longer than the page time limit, needs more memory than the converter may have, or crashes the engine is
 * answered as `failed`, and a new child goes on with the next one: one bad page never costs the others. The child runs with a
 * low priority, so a page can be late because the machine was busy: it is read once more, with three times as long,
 * before it is given up.
 */
import { fileURLToPath } from 'node:url'
import { CONVERT_ERROR_EXIT, ENGINE_MISSING_EXIT } from '../converter-exits.ts'
import { converterOutput, type ConverterEnd, type ConverterLimits } from '../converter-process.ts'
import { linesOf, PAGE_LINE_MAX_BYTES, parsePageResult, type PageResult } from './pages.ts'
import type { RecogniseRequest } from './worker.ts'

/** The script, as an absolute path. */
export const RECOGNISE_WORKER_PATH = fileURLToPath(new URL('./worker.ts', import.meta.url))

export interface RecogniseSettings {
  /** KNOWLEDGE_OCR_LANGUAGES: Tesseract's codes (`@nexgile/text-recognition`). */
  languages: readonly string[]
  /** KNOWLEDGE_OCR_LANGUAGE_DIR: where the operator's own language files are. */
  languageDir: string | null
  /** KNOWLEDGE_OCR_PAGE_TIMEOUT_MS: a page that takes longer is read once more (TRIES_IN_TIME). */
  pageTimeoutMs: number
}

export interface RecogniseRun extends RecogniseSettings, Pick<ConverterLimits, 'maxRssMb' | 'rssIntervalMs' | 'onSpawn' | 'onPeakRss'> {
  /** Tests only: the command to run instead of `bun recognise/worker.ts`. */
  command?: readonly string[]
}

/** The file cannot be opened, so none of its pages can be read. */
export class CannotOpen extends Error {
  constructor() {
    super('the file cannot be opened')
    this.name = 'CannotOpen'
  }
}

/** The engine is not installed, or the work was stopped from outside. */
export class CannotRecognise extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CannotRecognise'
  }
}

/** How long a page may take, try by try, in time limits. What made the machine busy is mostly still there at the second one. */
export const TRIES_IN_TIME = [1, 3] as const

/** One result for each of `pages`, in their order; leaving the loop early stops the work. */
export async function* recogniseInProcess(run: RecogniseRun, bytes: Uint8Array, contentType: string, pages: readonly number[], signal?: AbortSignal): AsyncGenerator<PageResult> {
  const left = [...pages]
  /** The tries of the page at the head of the list that took too long. */
  let late = 0
  while (left.length > 0) {
    const before = left.length
    const end = yield* oneChild(late === 0 ? run : { ...run, pageTimeoutMs: TRIES_IN_TIME[late]! * run.pageTimeoutMs }, bytes, contentType, left, late === 0 ? left.length : 1, signal)
    if (left.length === 0) return
    if (signal?.aborted) throw new CannotRecognise('text recognition was stopped')
    if (end.code === CONVERT_ERROR_EXIT) throw new CannotOpen()
    if (end.code === ENGINE_MISSING_EXIT) throw new CannotRecognise('text recognition is not installed, or one of its languages is missing')
    // The child ended by itself after a page it answered: the next one goes on. In every other case the page it was at is lost.
    if (left.length < before) late = 0
    if (end.code === 0 && !end.failure && left.length < before) continue
    if (end.failure === 'timeout' && ++late < TRIES_IN_TIME.length) continue
    late = 0
    yield { page: left.shift()!, failed: end.failure ?? 'convert_error' }
  }
}

/** Runs one child over the first `count` of `left` and takes each page off the list that it answered. */
async function* oneChild(run: RecogniseRun, bytes: Uint8Array, contentType: string, left: number[], count: number, signal: AbortSignal | undefined): AsyncGenerator<PageResult, ConverterEnd> {
  const request: RecogniseRequest = { pages: left.slice(0, count), languages: run.languages, languageDir: run.languageDir }
  const command = run.command ?? [process.execPath, RECOGNISE_WORKER_PATH]
  const limits: ConverterLimits = {
    timeoutMs: run.pageTimeoutMs,
    capBytes: PAGE_LINE_MAX_BYTES,
    maxRssMb: run.maxRssMb,
    perLine: true,
    lowPriority: true,
    ...(run.rssIntervalMs !== undefined ? { rssIntervalMs: run.rssIntervalMs } : {}),
    ...(run.onSpawn ? { onSpawn: run.onSpawn } : {}),
    ...(run.onPeakRss ? { onPeakRss: run.onPeakRss } : {}),
  }
  const output = converterOutput([...command, contentType, JSON.stringify(request)], bytes, limits, signal)
  let end: ConverterEnd = { failure: null, code: null }
  async function* pieces(): AsyncGenerator<Uint8Array> {
    end = yield* output
  }
  for await (const line of linesOf(pieces())) {
    const result = parsePageResult(line)
    // Only the page it is at counts; anything else it prints is no answer
    if (!result || result.page !== left[0]) continue
    left.shift()
    yield result
  }
  return end
}
