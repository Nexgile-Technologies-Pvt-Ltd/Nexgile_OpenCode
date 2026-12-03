/**
 * The exports of the Data and privacy pages (OPS-07 step 5): the account tab's "Download my data" (`me.export.*`) and
 * the organisation's Data page (`orgs.exports.*`) share this store.
 *
 * - `load()` lists the recent exports, newest first (the server's list, at most 50).
 * - `start()` asks for a new export: one request per press, with an `Idempotency-Key` kept for that request's retries
 *   (PLT-13). The new export is listed at once as queued.
 * - While an export in the list is queued or running, the list is read again: after 2 s, then less often, up to every
 *   10 s. The list never carries a download link, so watching it writes no `privacy.export_downloaded` audit row.
 *   When the export started on this page fails, the page says `web.privacy.export.failed`.
 * - `download(id)` reads that one export, which gives the person who asked for it a fresh link (PLT-17's, valid
 *   24 hours, audited by the server), and opens it: the archive comes as an attachment, so the page stays.
 * - An export another person asked for (another admin's) is listed without a Download button: its link is issued only
 *   to the person who asked (`requestedByMe`).
 */
import { createIdempotencyKey, ORG_EXPORTS_PER_DAY, PERSONAL_EXPORTS_PER_DAY, type DataExport } from '@nexgile/platform-client'
import { exportProblem, type PrivacyProblem } from './privacy-errors'

export interface ExportsApi {
  list(): Promise<DataExport[]>
  create(idempotencyKey: string): Promise<{ exportId: string }>
  get(exportId: string): Promise<DataExport>
}

export type ExportsAction = 'load' | 'start' | 'download'

export interface ExportsSnapshot {
  status: 'idle' | 'loading' | 'ready' | 'error'
  exports: DataExport[]
  /** A new export is being asked for. */
  starting: boolean
  /** The export whose link is being asked for. */
  downloading: string | null
  /** The export started on this page, until it is ready, failed or expired. */
  watching: string | null
  /** The export started on this page failed (`web.privacy.export.failed`). */
  failed: boolean
  /** The last refused call, with what it was. */
  problem: (PrivacyProblem & { action: ExportsAction }) | null
}

export interface ExportsStoreDeps {
  /** An organisation's exports or the person's own. */
  kind: DataExport['kind']
  api: ExportsApi
  /** Opens a download link (default: `followDownloadLink`). */
  open?: (url: string) => void
  later?: (run: () => void, ms: number) => unknown
  cancel?: (handle: unknown) => void
  newKey?: () => string
}

export const FIRST_POLL_MS = 2000
export const MAX_POLL_MS = 10_000
/** Failed reads of the list in a row before the store stops watching and says so. */
export const MAX_POLL_FAILURES = 5

const UNFINISHED = new Set<DataExport['status']>(['queued', 'running'])

/** Whether an export is still being made. */
export function unfinished(item: Pick<DataExport, 'status'>): boolean {
  return UNFINISHED.has(item.status)
}

/** Whether this person can download it now: ready, and they asked for it. */
export function downloadable(item: Pick<DataExport, 'status' | 'requestedByMe'>): boolean {
  return item.status === 'ready' && item.requestedByMe
}

/**
 * Follows a signed link through a hidden link, as the workspace page saves a large file (`host/page.ts`): the link
 * answers with `Content-Disposition: attachment`, so the browser saves the archive and the page stays; `rel` keeps the
 * storage service from seeing an opener or the page's address.
 */
export function followDownloadLink(url: string): void {
  const link = document.createElement('a')
  link.href = url
  link.rel = 'noopener noreferrer'
  link.hidden = true
  document.body.appendChild(link)
  link.click()
  link.remove()
}

function newestFirst(items: DataExport[]): DataExport[] {
  return [...items].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
}

export class ExportsStore {
  private snap: ExportsSnapshot = { status: 'idle', exports: [], starting: false, downloading: null, watching: null, failed: false, problem: null }
  private readonly listeners = new Set<() => void>()
  private readonly kind: DataExport['kind']
  private readonly api: ExportsApi
  private readonly open: (url: string) => void
  private readonly later: (run: () => void, ms: number) => unknown
  private readonly cancel: (handle: unknown) => void
  private readonly newKey: () => string
  private timer: unknown = null
  private delay = FIRST_POLL_MS
  private pollFailures = 0
  private disposed = false
  /** Each list read; an older answer never replaces a newer one. */
  private reads = 0

  constructor(deps: ExportsStoreDeps) {
    this.kind = deps.kind
    this.api = deps.api
    this.open = deps.open ?? followDownloadLink
    this.later = deps.later ?? ((run, ms) => setTimeout(run, ms))
    this.cancel = deps.cancel ?? (handle => clearTimeout(handle as ReturnType<typeof setTimeout>))
    this.newKey = deps.newKey ?? createIdempotencyKey
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  readonly snapshot = (): ExportsSnapshot => this.snap

  private set(next: Partial<ExportsSnapshot>): void {
    if (this.disposed) return
    this.snap = { ...this.snap, ...next }
    for (const listener of this.listeners) listener()
  }

  /** The first read of the list (and Retry); also after `dispose()`, when the page shows again. */
  async load(): Promise<void> {
    this.disposed = false
    this.set({ status: this.snap.status === 'ready' ? 'ready' : 'loading', problem: null })
    const read = ++this.reads
    try {
      const items = await this.api.list()
      if (read !== this.reads) return
      this.apply(items)
      this.set({ status: 'ready' })
    } catch (error) {
      if (read !== this.reads) return
      this.set({ status: 'error', problem: { ...exportProblem(error, 'load'), action: 'load' } })
    }
  }

  /** Asks for a new export; a press while one is being asked for does nothing. */
  async start(): Promise<void> {
    if (this.snap.starting) return
    this.set({ starting: true, failed: false, problem: null })
    try {
      const { exportId } = await this.api.create(this.newKey())
      // Listed at once as queued; the next read of the list replaces the row with the server's
      const queued: DataExport = { exportId, kind: this.kind, status: 'queued', createdAt: new Date().toISOString(), finishedAt: null, requestedByMe: true }
      const known = this.snap.exports.some(item => item.exportId === exportId)
      this.set({ starting: false, watching: exportId, exports: known ? this.snap.exports : [queued, ...this.snap.exports] })
      this.restartPolling()
    } catch (error) {
      this.set({ starting: false, problem: { ...exportProblem(error, 'start', this.max), action: 'start' } })
    }
  }

  /** Asks for the export's link and opens it. */
  async download(exportId: string): Promise<void> {
    if (this.snap.downloading) return
    this.set({ downloading: exportId, problem: null })
    try {
      const item = await this.api.get(exportId)
      this.replace(item)
      if (item.url) this.open(item.url)
      else this.set({ problem: { key: item.status === 'expired' ? 'web.privacy.export.expired' : 'web.privacy.export.noLink', action: 'download' } })
    } catch (error) {
      this.set({ problem: { ...exportProblem(error, 'download'), action: 'download' } })
    } finally {
      this.set({ downloading: null })
    }
  }

  /** Stops watching (the page left); answers that arrive later change nothing. */
  dispose(): void {
    this.stopPolling()
    this.disposed = true
    this.reads += 1
  }

  private get max(): number {
    return this.kind === 'org' ? ORG_EXPORTS_PER_DAY : PERSONAL_EXPORTS_PER_DAY
  }

  private replace(item: DataExport): void {
    this.set({ exports: this.snap.exports.map(existing => (existing.exportId === item.exportId ? item : existing)) })
  }

  private apply(items: DataExport[]): void {
    const exports = newestFirst(items)
    const watching = this.snap.watching
    const watched = watching ? exports.find(item => item.exportId === watching) : undefined
    const settled = watched && !unfinished(watched)
    this.set({
      exports,
      watching: settled ? null : watching,
      failed: this.snap.failed || watched?.status === 'failed',
    })
    if (exports.some(unfinished)) this.schedule()
    else this.stopPolling()
  }

  private restartPolling(): void {
    this.stopPolling()
    this.delay = FIRST_POLL_MS
    this.pollFailures = 0
    this.schedule()
  }

  private schedule(): void {
    if (this.disposed || this.timer !== null) return
    const wait = this.delay
    this.delay = Math.min(Math.round(this.delay * 1.5), MAX_POLL_MS)
    this.timer = this.later(() => {
      this.timer = null
      void this.poll()
    }, wait)
  }

  private stopPolling(): void {
    if (this.timer !== null) this.cancel(this.timer)
    this.timer = null
  }

  private async poll(): Promise<void> {
    if (this.disposed) return
    const read = ++this.reads
    try {
      const items = await this.api.list()
      if (read !== this.reads) return
      this.pollFailures = 0
      this.apply(items)
    } catch (error) {
      if (read !== this.reads) return
      const problem = exportProblem(error, 'load')
      this.pollFailures += 1
      // The session handles a 401 (it signs the tab out or in again): nothing more to watch
      if (problem.silent || this.pollFailures >= MAX_POLL_FAILURES) {
        this.set({ watching: null, problem: problem.silent ? null : { ...problem, action: 'load' } })
        return
      }
      this.delay = MAX_POLL_MS
      this.schedule()
    }
  }
}

const KIB = 1024
const MIB = 1024 * KIB
const GIB = 1024 * MIB

/** An archive's size, 1024-based, in the person's language: "820 kB", "3.4 MB", "1.2 GB". */
export function formatExportSize(bytes: number, locale: string): string {
  const [value, unit] = bytes >= GIB ? [bytes / GIB, 'gigabyte'] : bytes >= MIB ? [bytes / MIB, 'megabyte'] : [Math.max(bytes / KIB, bytes > 0 ? 0.1 : 0), 'kilobyte']
  const digits = value < 10 ? 1 : 0
  try {
    return new Intl.NumberFormat(locale, { style: 'unit', unit, unitDisplay: 'short', maximumFractionDigits: digits }).format(value)
  } catch {
    return new Intl.NumberFormat('en', { style: 'unit', unit, unitDisplay: 'short', maximumFractionDigits: digits }).format(value)
  }
}
