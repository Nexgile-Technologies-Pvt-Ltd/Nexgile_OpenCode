/**
 * The runner's artifact pages (RUN-15): sealed pages on a Chromium of their own (`@nexgile/browser-host`
 * `SealedPages`: no network, at most 2 pages at once, 20 render checks and exports in the queue, closed
 * after a minute without a job), separate from the agent's browser, so its kill switch, idle close and
 * crash loop never stop a check, an export or a poster.
 *
 * `installRunnerArtifactHosts` (step 6) installs what the desktop's main process installs: the render
 * check (`setArtifactRenderChecker`), the drawn exports (`setArtifactVisualExporter`) and the posters of
 * artifacts and pages (`setArtifactThumbnailer`, `SessionManager.setPageThumbnailer`), both thumbnailers
 * on one queue (one capture at a time, at most 100 waiting: the oldest is dropped and drawn again with
 * its next version). A poster written pushes the same events as on desktop (`notifyArtifactThumbnail`,
 * `notifyConfigFileChange`). Chromium starts on the first job.
 *
 * `export:printHtmlToPdf` (step 5, editor in RUN-10's table) prints a person's own HTML document to PDF
 * on them: `(html, { cssPageSize? }) => { base64, bytes }`, the desktop's `SavePdfFileOptions` without
 * the dialog's fields. `html` is a string of at most 2 MiB (`TRANSFER_TOO_LARGE` above); the print has
 * 20 s once its turn comes; the PDF must fit one message of this runner's WebSocket (`TRANSFER_TOO_LARGE`
 * otherwise). Until the runner has its pages (`setRunnerSealedPages`), the channel answers
 * `CAPABILITY_UNAVAILABLE`.
 *
 * Every job is one `artifact.job` line (`kind`, `type`, `format`, `result`, `reason`, `seconds`), which
 * also feeds `runner_artifact_jobs_total` and `runner_artifact_job_seconds` (RUN-12). It never holds an
 * artifact's name or content (an artifact's id and a page's slug hold its name, so neither is logged
 * either): `reason` is a code, never an error's words, which may quote the content (Mermaid's do).
 */
import {
  createBrowserRenderChecker,
  createBrowserThumbnailCapture,
  createBrowserVisualExporter,
  printHtmlToPdf,
  RENDER_CHECK_BUSY,
  SEALED_BROWSER_DID_NOT_START,
  SealedBusyError,
  SealedPageLost,
  SealedPages,
  type BrowserHostLog,
  type ChromiumLauncher,
  type SealedJobKind,
  type SealedLoad,
} from '@nexgile/browser-host'
import { ArtifactThumbnailer } from '@nexgile/server-core/artifacts/capture/artifact-thumbnailer'
import { PageThumbnailer } from '@nexgile/server-core/artifacts/capture/page-thumbnailer'
import type { ThumbnailCapture, ThumbnailOutcome } from '@nexgile/server-core/artifacts/capture/page-thumbnail-host'
import { ThumbnailQueue } from '@nexgile/server-core/artifacts/capture/thumbnail-queue'
import type { ArtifactVisualExporter } from '@nexgile/server-core/artifacts/export'
import type { ArtifactRenderChecker } from '@nexgile/server-core/artifacts/render-check'
import { notifyArtifactThumbnail, notifyPagePoster, setArtifactRenderChecker, setArtifactThumbnailer, setArtifactVisualExporter } from '@nexgile/server-core/handlers/rpc/artifacts'
import type { RpcServer } from '@nexgile/server-core/transport'
import { runtimeMaxMessageBytes } from '@nexgile/shared/protocol/message-limits'
import { CodedError, RPC_CHANNELS } from '@nexgile/shared/protocol'
import { chromiumExecutable, RUNNER_BROWSER_LOG } from './browser.ts'
import { logEvent } from './log.ts'
import { metricsRegistry } from './telemetry/metrics.ts'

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
  /** Tests: each load the seal refused (the runner counts them in `runner_artifact_blocked_loads_total`). */
  onBlocked?: (load: SealedLoad) => void
}

/** The runner's sealed pages: the image's Chromium wrapper under RUN-09's controls, started on the first job. */
export function createRunnerSealedPages(options: RunnerSealedPagesOptions = {}): SealedPages {
  const executablePath = options.executablePath ?? chromiumExecutable()
  const sealed = new SealedPages({
    log: options.log ?? RUNNER_BROWSER_LOG,
    ...(options.launch ? { launch: options.launch } : {}),
    ...(executablePath ? { executablePath } : {}),
    // RUN-12: the address is never counted or logged, only that one was refused
    onBlocked: (load) => {
      metricsRegistry()?.inc('runner_artifact_blocked_loads_total')
      options.onBlocked?.(load)
    },
  })
  logEvent('runner.artifact_pages', { chromium: executablePath ? 'wrapper' : 'playwright' })
  return sealed
}

// --- Jobs: one artifact.job line each -------------------------------------------------------------

/** What became of a job: drawn (`ok`), failed (`error`), refused for a full queue (`busy`) or a size (`refused`), nothing painted (`empty`), dropped from the poster queue (`dropped`), or a poster not written (`skipped`). */
export type ArtifactJobResult = 'ok' | 'error' | 'busy' | 'refused' | 'empty' | 'dropped' | 'skipped'

export interface ArtifactJob {
  kind: SealedJobKind
  /** The artifact's type, `page` for a page's poster, `document` for a person's printed HTML. */
  type?: string
  /** An export's format. */
  format?: string
  result: ArtifactJobResult
  /** A code (`artifactJobReason`), never an error's words. */
  reason?: string
  seconds?: number
}

/** The `artifact.job` line: only these fields, so nothing else of a job can reach the log. */
export function logArtifactJob(job: ArtifactJob): void {
  const fields: Record<string, unknown> = { kind: job.kind, result: job.result }
  if (job.type) fields.type = job.type
  if (job.format) fields.format = job.format
  if (job.reason) fields.reason = job.reason
  if (job.seconds !== undefined) fields.seconds = Math.round(job.seconds * 1000) / 1000
  logEvent('artifact.job', fields, job.result === 'error' || job.result === 'skipped' ? 'warn' : 'info')
}

/** Why a job failed, as a code: an error's own words may quote the artifact (Mermaid's parse errors do). */
export function artifactJobReason(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error)
  if (error instanceof SealedBusyError || text === RENDER_CHECK_BUSY || text.startsWith('Too many exports are running')) return 'busy'
  if (error instanceof CodedError) return error.code.toLowerCase()
  if (text.startsWith(SEALED_BROWSER_DID_NOT_START)) return 'browser_did_not_start'
  if (/^The page crashed/.test(text)) return 'page_crashed'
  if (/^The browser stopped/.test(text)) return 'browser_stopped'
  if (/^The browser crashed \d+ times in/.test(text)) return 'crash_loop'
  if (error instanceof SealedPageLost) return 'page_lost'
  if (/took longer than|did not finish drawing/.test(text)) return 'timeout'
  if (/navigated away/.test(text)) return 'navigated_away'
  if (/shutting down/.test(text)) return 'shutting_down'
  return 'failed'
}

/** Runs `work` as one job and logs it; `resultOf` reads a result that is not an error (an empty poster). */
async function asJob<T>(job: Omit<ArtifactJob, 'result' | 'seconds' | 'reason'>, work: () => Promise<T>, resultOf: (value: T) => ArtifactJobResult = () => 'ok'): Promise<T> {
  const started = performance.now()
  const seconds = () => (performance.now() - started) / 1000
  try {
    const value = await work()
    logArtifactJob({ ...job, result: resultOf(value), seconds: seconds() })
    return value
  } catch (error) {
    const reason = artifactJobReason(error)
    logArtifactJob({ ...job, result: reason === 'busy' ? 'busy' : error instanceof CodedError ? 'refused' : 'error', reason, seconds: seconds() })
    throw error
  }
}

// --- The four hooks (step 6) ----------------------------------------------------------------------

/** The poster captures waiting at most (Proposed in the issue): the oldest goes, drawn again with its next version. */
export const THUMBNAILS_MAX_WAITING = 100

/** What of the SessionManager the page posters need. */
export interface ArtifactHostSessions {
  setPageThumbnailer(fn: (req: { workspaceId: string; workspaceRootPath: string; slug: string }) => void): void
  notifyConfigFileChange(workspaceRootPath: string, relativePath: string): void
}

export interface RunnerArtifactHosts {
  /** The one poster queue (pages and artifacts). */
  thumbnails: ThumbnailQueue
  /** The thumbnailers behind the hooks (tests enqueue on them directly). */
  artifactThumbnailer: ArtifactThumbnailer
  pageThumbnailer: PageThumbnailer
  /** `runner_artifact_queue_length{kind}`: checks and exports in the sealed queue (running included), posters waiting or running. */
  queueLengths(): Array<{ labels: { kind: SealedJobKind }; value: number }>
  /** Tests: the hooks taken out again. */
  uninstall(): void
}

export interface RunnerArtifactHostsOptions {
  /** Tests: the hooks' parts (default: browser-host's on `pages`). */
  renderChecker?: ArtifactRenderChecker
  visualExporter?: ArtifactVisualExporter
  capture?: ThumbnailCapture
}

/** Installs the render check, the drawn exports and both posters on the runner's sealed pages. */
export function installRunnerArtifactHosts(sessions: ArtifactHostSessions, sealed: SealedPages, options: RunnerArtifactHostsOptions = {}): RunnerArtifactHosts {
  const checker = options.renderChecker ?? createBrowserRenderChecker(sealed)
  const exporter = options.visualExporter ?? createBrowserVisualExporter(sealed)
  const capture = options.capture ?? createBrowserThumbnailCapture(sealed)

  setArtifactRenderChecker((request) => asJob({ kind: 'render_check', type: request.type }, () => checker(request)))
  setArtifactVisualExporter((request) => asJob({ kind: 'export', type: request.type, format: request.format }, () => exporter(request)))

  const thumbnails = new ThumbnailQueue(undefined, {
    maxWaiting: THUMBNAILS_MAX_WAITING,
    onDropped: () => logArtifactJob({ kind: 'thumbnail', result: 'dropped', reason: 'queue_full' }),
  })
  // Each capture is a job; what the thumbnailer then did with it is an artifact.poster line (no name either)
  const timedCapture: ThumbnailCapture = (html, captureOptions) =>
    asJob({ kind: 'thumbnail', ...(captureOptions.type ? { type: captureOptions.type } : {}) }, () => capture(html, captureOptions), image => (image && image.byteLength > 0 ? 'ok' : 'empty'))
  const onOutcome = (outcome: ThumbnailOutcome) => {
    if (outcome.result === 'skipped' && outcome.reason !== 'empty') logArtifactJob({ kind: 'thumbnail', type: outcome.type, result: 'skipped', reason: outcome.reason })
  }
  const pageThumbnailer = new PageThumbnailer({
    queue: thumbnails,
    capture: timedCapture,
    onOutcome,
    onCaptured: (req) => {
      sessions.notifyConfigFileChange(req.workspaceRootPath, `artifacts/${req.slug}/page.json`)
      void notifyPagePoster(req)
    },
  })
  sessions.setPageThumbnailer((req) => pageThumbnailer.enqueue(req))
  const artifactThumbnailer = new ArtifactThumbnailer({
    queue: thumbnails,
    capture: timedCapture,
    onOutcome,
    onCaptured: ({ workspaceId, id }, version) => notifyArtifactThumbnail(workspaceId, id, version),
  })
  setArtifactThumbnailer((req) => artifactThumbnailer.enqueue(req))

  return {
    thumbnails,
    artifactThumbnailer,
    pageThumbnailer,
    queueLengths: () => {
      const { queued } = sealed.stats()
      return [
        { labels: { kind: 'render_check' }, value: queued.render_check },
        { labels: { kind: 'export' }, value: queued.export },
        { labels: { kind: 'thumbnail' }, value: thumbnails.size },
      ]
    },
    uninstall: () => {
      setArtifactRenderChecker(null)
      setArtifactVisualExporter(null)
      setArtifactThumbnailer(null)
    },
  }
}

// --- export:printHtmlToPdf (step 5) ---------------------------------------------------------------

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
    const sealed = pages
    if (!sealed) throw new CodedError('CAPABILITY_UNAVAILABLE', 'Printing to PDF is not available on this runner.')
    // A person's own document: an export job of format pdf, type `document`
    const pdf = await asJob({ kind: 'export', type: 'document', format: 'pdf' }, async () => {
      const printed = await printHtmlToPdf(sealed, args.html, { cssPageSize: args.cssPageSize })
      const most = maxPrintedPdfBytes(options.maxMessageBytes)
      if (printed.byteLength > most) {
        throw new CodedError('TRANSFER_TOO_LARGE', `The PDF is ${megabytes(printed.byteLength)}, more than one answer can carry here (${megabytes(most)}). Print fewer pages at a time.`, { size: printed.byteLength, limit: most })
      }
      return printed
    })
    return { base64: Buffer.from(pdf).toString('base64'), bytes: pdf.byteLength }
  })
}
