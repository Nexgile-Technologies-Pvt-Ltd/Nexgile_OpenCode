/**
 * The runner's artifact pages (RUN-15): sealed pages on a Chromium of their own (`@nexgile/browser-host`
 * `SealedPages`: no network, at most 2 pages at once, 20 render checks and exports in the queue, closed
 * after a minute without a job), separate from the agent's browser, so its kill switch, idle close and
 * crash loop never stop a check or an export.
 *
 * `export:printHtmlToPdf` (step 5, editor in RUN-10's table) prints a person's own HTML document to PDF
 * on them: `(html, { cssPageSize? }) => { base64, bytes }`, the desktop's `SavePdfFileOptions` without
 * the dialog's fields. `html` is a string of at most 2 MiB (`TRANSFER_TOO_LARGE` above); the print has
 * 20 s once its turn comes; the PDF must fit one message of this runner's WebSocket (`TRANSFER_TOO_LARGE`
 * otherwise). Until the runner has its pages (`setRunnerSealedPages`), the channel answers
 * `CAPABILITY_UNAVAILABLE`.
 */
import { printHtmlToPdf, SealedPages, type BrowserHostLog, type ChromiumLauncher } from '@nexgile/browser-host'
import type { RpcServer } from '@nexgile/server-core/transport'
import { runtimeMaxMessageBytes } from '@nexgile/shared/protocol/message-limits'
import { CodedError, RPC_CHANNELS } from '@nexgile/shared/protocol'
import { chromiumExecutable, RUNNER_BROWSER_LOG } from './browser.ts'
import { logEvent } from './log.ts'

/** The largest document `export:printHtmlToPdf` takes (UTF-8 bytes). */
export const PRINT_HTML_MAX_BYTES = 2 * 1024 * 1024
/** Room in the answer's message for everything but the PDF's base64. */
const ANSWER_ENVELOPE_BYTES = 64 * 1024

/** The largest PDF one answer can carry on a WebSocket of `maxMessageBytes` (base64 is 4/3 of the bytes). */
export function maxPrintedPdfBytes(maxMessageBytes: number = runtimeMaxMessageBytes()): number {
  return Math.floor(((maxMessageBytes - ANSWER_ENVELOPE_BYTES) * 3) / 4)
}

const megabytes = (bytes: number) => `${(bytes / (1024 * 1024)).toFixed(1)} MB`

let pages: SealedPages | null = null

/** The runner's sealed pages, once made at start (null in tests that have none). */
export function setRunnerSealedPages(next: SealedPages | null): void {
  pages = next
}

export function runnerSealedPages(): SealedPages | null {
  return pages
}

export interface RunnerSealedPagesOptions {
  /** Default: RUNNER_BROWSER_LOG. */
  log?: BrowserHostLog
  /** Tests: how Chromium starts, and which executable (default: RUN-09's wrapper when installed). */
  launch?: ChromiumLauncher
  executablePath?: string
}

/** The runner's sealed pages: the image's Chromium wrapper under RUN-09's controls, started on the first job. */
export function createRunnerSealedPages(options: RunnerSealedPagesOptions = {}): SealedPages {
  const executablePath = options.executablePath ?? chromiumExecutable()
  const sealed = new SealedPages({
    log: options.log ?? RUNNER_BROWSER_LOG,
    ...(options.launch ? { launch: options.launch } : {}),
    ...(executablePath ? { executablePath } : {}),
  })
  logEvent('runner.artifact_pages', { chromium: executablePath ? 'wrapper' : 'playwright' })
  return sealed
}

/** The print's arguments, checked: a document of at most 2 MiB and nothing but `cssPageSize`. */
export function printArguments(html: unknown, options: unknown): { html: string; cssPageSize: boolean } {
  if (typeof html !== 'string') throw new Error('export:printHtmlToPdf needs the document as a string of HTML.')
  if (html.trim() === '') throw new Error('export:printHtmlToPdf needs a document to print; this one is empty.')
  const size = Buffer.byteLength(html, 'utf8')
  if (size > PRINT_HTML_MAX_BYTES) {
    throw new CodedError('TRANSFER_TOO_LARGE', `The document is ${megabytes(size)}; a print takes at most ${megabytes(PRINT_HTML_MAX_BYTES)} of HTML.`)
  }
  if (options === undefined || options === null) return { html, cssPageSize: false }
  if (typeof options !== 'object' || Array.isArray(options)) throw new Error('export:printHtmlToPdf takes its options as an object: { cssPageSize?: boolean }.')
  const unknown = Object.keys(options).filter(key => key !== 'cssPageSize')
  if (unknown.length > 0) throw new Error(`export:printHtmlToPdf takes only cssPageSize as an option, not ${unknown.join(', ')}.`)
  const cssPageSize = (options as { cssPageSize?: unknown }).cssPageSize
  if (cssPageSize !== undefined && typeof cssPageSize !== 'boolean') throw new Error('export:printHtmlToPdf\'s cssPageSize is true or false.')
  return { html, cssPageSize: cssPageSize === true }
}

export interface PrintHandlerOptions {
  /** Tests: the WebSocket's message limit (default: this runtime's). */
  maxMessageBytes?: number
}

/** `export:printHtmlToPdf` on the runner's sealed pages. */
export function registerArtifactHandlers(server: RpcServer, options: PrintHandlerOptions = {}): void {
  server.handle(RPC_CHANNELS.export.PRINT_HTML_TO_PDF, async (_ctx, html: unknown, printOptions: unknown) => {
    const args = printArguments(html, printOptions)
    if (!pages) throw new CodedError('CAPABILITY_UNAVAILABLE', 'Printing to PDF is not available on this runner.')
    const started = Date.now()
    try {
      const pdf = await printHtmlToPdf(pages, args.html, { cssPageSize: args.cssPageSize })
      const most = maxPrintedPdfBytes(options.maxMessageBytes)
      if (pdf.byteLength > most) {
        throw new CodedError('TRANSFER_TOO_LARGE', `The PDF is ${megabytes(pdf.byteLength)}, more than one answer can carry here (${megabytes(most)}). Print fewer pages at a time.`)
      }
      logEvent('artifact.job', { kind: 'print', result: 'ok', ms: Date.now() - started, bytes: pdf.byteLength })
      return { base64: Buffer.from(pdf).toString('base64'), bytes: pdf.byteLength }
    } catch (error) {
      logEvent('artifact.job', { kind: 'print', result: error instanceof CodedError ? error.code : 'failed', ms: Date.now() - started }, 'warn')
      throw error
    }
  })
}
