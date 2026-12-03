/**
 * The work items outbox (HND-03, issue #435, step 10): status changes and pull request links the cloud could not take
 * (unreachable, turned off, terms to accept, too many requests, sign-in needed) wait here and are sent again: after
 * 1 minute, then with backoff doubling up to 15 minutes (a 429 waits at least its `Retry-After`), at once when the
 * cloud answers again (a list or an item read worked) and at sign-in.
 *
 * - `<CONFIG_DIR>/work-items-outbox.json`, written atomically with mode 0600: item keys, statuses, pull request
 *   addresses and request ids only. No brief, no comment, no blocked reason (a run's blocked reason is read from its
 *   thread when sent).
 * - At most `OUTBOX_MAX_ENTRIES` entries; the newest status of an item replaces the one waiting.
 * - Entries older than `OUTBOX_MAX_AGE_MS` (7 days) are dropped with a log line.
 * - Sign-out of a workspace drops its entries; the file is deleted once it holds none.
 *
 * Comments are never queued: a comment that could not be sent shows "Not sent" with Retry on the item.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { CONFIG_DIR } from '@nexgile/shared/config/paths'
import type { DesktopSetStatus, WorkItemsProblem } from '@nexgile/shared/cloud/work-items'
import { isRetryableProblem } from './specs-mcp-client'

export const OUTBOX_FILE_NAME = 'work-items-outbox.json'
export const OUTBOX_MAX_ENTRIES = 200
export const OUTBOX_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000
export const OUTBOX_FIRST_RETRY_MS = 60_000
export const OUTBOX_MAX_RETRY_MS = 15 * 60_000

/** A status the outbox sends: the person's **Set status**, or what a run sets (blocked too). */
export type OutboxStatus = DesktopSetStatus | 'blocked'

interface OutboxEntryBase {
  workspaceId: string
  /** The organisation's slug (keys are unique within one). */
  organisation?: string
  /** The item's key, such as `NEX-12`. */
  key: string
  /** HND-01's `requestId`: the same change sent twice is written once. */
  requestId: string
  /** ISO time it was first kept. */
  createdAt: string
  /** ISO time of the next try. */
  nextAt: string
  attempts: number
}

export type OutboxEntry =
  | (OutboxEntryBase & { kind: 'status'; status: OutboxStatus; takeOver?: boolean; /** Set by a run started here. */ runId?: string })
  | (OutboxEntryBase & { kind: 'link_pr'; url: string; runId?: string })

/** What a new entry gives (the outbox sets the times). */
export type OutboxChange =
  | { kind: 'status'; workspaceId: string; organisation?: string; key: string; status: OutboxStatus; requestId: string; takeOver?: boolean; runId?: string }
  | { kind: 'link_pr'; workspaceId: string; organisation?: string; key: string; url: string; requestId: string; runId?: string }

/** How a send went: sent, the cloud still cannot take it (kept), or refused for good (dropped). */
export type OutboxSendResult = { ok: true } | { ok: false; problem: WorkItemsProblem }

export interface OutboxClock {
  now(): number
  setTimeout(fn: () => void, ms: number): unknown
  clearTimeout(handle: unknown): void
}

const realClock: OutboxClock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => {
    const handle = setTimeout(fn, ms)
    ;(handle as { unref?: () => void }).unref?.()
    return handle
  },
  clearTimeout: handle => clearTimeout(handle as ReturnType<typeof setTimeout>),
}

export interface WorkItemsOutboxOptions {
  /** The file (default `<CONFIG_DIR>/work-items-outbox.json`). */
  path?: string
  /** Sends one entry. */
  send?: (entry: OutboxEntry) => Promise<OutboxSendResult>
  clock?: OutboxClock
  /** The first wait (default 1 minute). */
  firstRetryMs?: number
  log?: { info(message: string): void; warn(message: string): void }
  /** The outbox changed (an entry kept, sent or dropped): the item's page reloads. */
  changed?: (workspaceId: string, key: string) => void
}

/** The wait before try `attempts` + 1: 1, 2, 4, 8, then 15 minutes. */
export function outboxBackoffMs(attempts: number, firstMs = OUTBOX_FIRST_RETRY_MS): number {
  return Math.min(OUTBOX_MAX_RETRY_MS, firstMs * 2 ** Math.max(0, attempts - 1))
}

/** Problems the outbox keeps a change for: the cloud cannot take it now, but may later. */
export function isOutboxProblem(problem: WorkItemsProblem): boolean {
  return isRetryableProblem(problem) || problem.code === 'needs_sign_in'
}

/** The same item: same workspace and key, and the same organisation when both name one (Set status may name none). */
function sameItem(a: { workspaceId: string; organisation?: string; key: string }, b: { workspaceId: string; organisation?: string; key: string }): boolean {
  return a.workspaceId === b.workspaceId && (!a.organisation || !b.organisation || a.organisation === b.organisation) && a.key.toUpperCase() === b.key.toUpperCase()
}

function line(entry: OutboxEntry): string {
  return entry.kind === 'status' ? `${entry.key} status ${entry.status}` : `${entry.key} pull request link`
}

function isEntry(value: unknown): value is OutboxEntry {
  if (!value || typeof value !== 'object') return false
  const e = value as Record<string, unknown>
  const base = typeof e.workspaceId === 'string' && typeof e.key === 'string' && typeof e.requestId === 'string'
    && typeof e.createdAt === 'string' && typeof e.nextAt === 'string' && typeof e.attempts === 'number'
  if (!base) return false
  if (e.kind === 'status') return e.status === 'in_progress' || e.status === 'in_review' || e.status === 'blocked'
  if (e.kind === 'link_pr') return typeof e.url === 'string'
  return false
}

export class WorkItemsOutbox {
  readonly path: string
  private readonly clock: OutboxClock
  private readonly firstRetryMs: number
  private entries: OutboxEntry[] | null = null
  private timer: unknown = null
  private timerAt = 0
  private flushing: Promise<void> | null = null
  private sendFn: ((entry: OutboxEntry) => Promise<OutboxSendResult>) | null
  /** Sends tried since the app started (the diagnostics export counts them). */
  sends = 0

  constructor(private readonly options: WorkItemsOutboxOptions = {}) {
    this.path = options.path ?? join(CONFIG_DIR, OUTBOX_FILE_NAME)
    this.clock = options.clock ?? realClock
    this.firstRetryMs = options.firstRetryMs ?? OUTBOX_FIRST_RETRY_MS
    this.sendFn = options.send ?? null
  }

  /** Who sends an entry (set once the service exists). */
  setSender(send: (entry: OutboxEntry) => Promise<OutboxSendResult>): void {
    this.sendFn = send
    this.schedule()
  }

  private log(level: 'info' | 'warn', message: string): void {
    this.options.log?.[level](`[work-items] outbox: ${message}`)
  }

  private load(): OutboxEntry[] {
    if (this.entries) return this.entries
    let entries: OutboxEntry[] = []
    try {
      if (existsSync(this.path)) {
        const parsed = JSON.parse(readFileSync(this.path, 'utf-8')) as { entries?: unknown }
        entries = Array.isArray(parsed.entries) ? parsed.entries.filter(isEntry) : []
      }
    } catch (error) {
      this.log('warn', `${this.path} not read (${error instanceof Error ? error.message : String(error)}); starting empty`)
    }
    this.entries = entries
    this.dropOld()
    return this.entries
  }

  private save(): void {
    const entries = this.entries ?? []
    if (entries.length === 0) {
      try {
        if (existsSync(this.path)) unlinkSync(this.path)
      } catch (error) {
        this.log('warn', `not deleted: ${error instanceof Error ? error.message : String(error)}`)
      }
      return
    }
    mkdirSync(dirname(this.path), { recursive: true })
    const tmp = `${this.path}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`
    try {
      writeFileSync(tmp, `${JSON.stringify({ version: 1, entries }, null, 2)}\n`, { mode: 0o600 })
      renameSync(tmp, this.path)
      // A file kept from before: mode 0600 all the same (Windows keeps the folder's permissions)
      if (process.platform !== 'win32') chmodSync(this.path, 0o600)
    } catch (error) {
      try {
        unlinkSync(tmp)
      } catch {
        // gone already
      }
      throw error
    }
  }

  /** Entries older than 7 days go, with a log line each. */
  private dropOld(): boolean {
    const entries = this.entries ?? []
    const now = this.clock.now()
    const kept = entries.filter(entry => {
      const age = now - Date.parse(entry.createdAt)
      if (!(age > OUTBOX_MAX_AGE_MS)) return true
      this.log('warn', `${line(entry)} dropped: kept for more than 7 days without reaching the cloud`)
      return false
    })
    if (kept.length === entries.length) return false
    this.entries = kept
    return true
  }

  /** What waits, oldest first (copies). */
  list(workspaceId?: string): OutboxEntry[] {
    return this.load().filter(entry => !workspaceId || entry.workspaceId === workspaceId).map(entry => ({ ...entry }))
  }

  get size(): number {
    return this.load().length
  }

  /** The status waiting for an item, if any. */
  queuedStatus(item: { workspaceId: string; organisation?: string; key: string }): OutboxStatus | null {
    const entry = this.load().find(e => e.kind === 'status' && sameItem(e, item))
    return entry?.kind === 'status' ? entry.status : null
  }

  /** The pull request links waiting for an item. */
  queuedLinks(item: { workspaceId: string; organisation?: string; key: string }): string[] {
    return this.load().flatMap(e => (e.kind === 'link_pr' && sameItem(e, item) ? [e.url] : []))
  }

  /**
   * Keeps a change the cloud could not take. A status replaces the item's waiting status (the newest wins); a link
   * already waiting is not kept twice. Over `OUTBOX_MAX_ENTRIES`, the oldest entries go.
   */
  add(change: OutboxChange, problem?: WorkItemsProblem): OutboxEntry {
    const entries = this.load()
    const now = this.clock.now()
    const wait = Math.max(this.firstRetryMs, problem?.code === 'rate_limited' ? problem.retryAfterSeconds * 1000 : 0)
    const entry: OutboxEntry = {
      ...change,
      createdAt: new Date(now).toISOString(),
      nextAt: new Date(now + wait).toISOString(),
      attempts: 1,
    } as OutboxEntry
    let next = entries.filter(e => {
      if (!sameItem(e, change)) return true
      if (change.kind === 'status') return e.kind !== 'status'
      return !(e.kind === 'link_pr' && e.url === change.url)
    })
    next.push(entry)
    if (next.length > OUTBOX_MAX_ENTRIES) {
      const over = next.length - OUTBOX_MAX_ENTRIES
      for (const dropped of next.slice(0, over)) this.log('warn', `${line(dropped)} dropped: the outbox holds at most ${OUTBOX_MAX_ENTRIES} changes`)
      next = next.slice(over)
    }
    this.entries = next
    this.save()
    this.log('info', `${line(entry)} kept (${problem ? problemCode(problem) : 'queued'}); next try in ${Math.round(wait / 1000)} s`)
    this.options.changed?.(change.workspaceId, change.key)
    this.schedule()
    return { ...entry }
  }

  /** Takes an item's waiting status out (a newer change was sent, or a person set it from here). */
  removeStatus(item: { workspaceId: string; organisation?: string; key: string }): void {
    const entries = this.load()
    const next = entries.filter(e => !(e.kind === 'status' && sameItem(e, item)))
    if (next.length === entries.length) return
    this.entries = next
    this.save()
    this.schedule()
  }

  /** A workspace was signed out: its entries go (the file too once it holds none). */
  clear(workspaceId: string): void {
    const entries = this.load()
    const next = entries.filter(e => e.workspaceId !== workspaceId)
    if (next.length !== entries.length) this.log('info', `${entries.length - next.length} change(s) of ${workspaceId} dropped at sign-out`)
    this.entries = next
    this.save()
    this.schedule()
  }

  /**
   * Sends what is due (`workspaceId` with `now`: every entry of that workspace, whatever its time, as at sign-in or
   * when the cloud answers again). One flush at a time; a flush asked meanwhile runs after it.
   */
  async flush(options: { workspaceId?: string; now?: boolean } = {}): Promise<void> {
    while (this.flushing) await this.flushing
    const run = this.runFlush(options).finally(() => {
      this.flushing = null
    })
    this.flushing = run
    await run
  }

  private async runFlush(options: { workspaceId?: string; now?: boolean }): Promise<void> {
    if (this.dropOld()) this.save()
    const send = this.sendFn
    if (!send) return
    const at = this.clock.now()
    const due = this.load().filter(e => (!options.workspaceId || e.workspaceId === options.workspaceId) && (options.now || Date.parse(e.nextAt) <= at))
    const stopped = new Set<string>()
    for (const entry of due) {
      // The cloud refused this workspace's last one for a reason that holds for the rest: they wait their turn
      if (stopped.has(entry.workspaceId)) continue
      // Taken out meanwhile (a newer status, a sign-out)
      if (!this.load().some(e => e.requestId === entry.requestId)) continue
      this.sends++
      let result: OutboxSendResult
      try {
        result = await send(entry)
      } catch (error) {
        result = { ok: false, problem: { code: 'unreachable', message: error instanceof Error ? error.message : String(error) } }
      }
      const current = this.load()
      const index = current.findIndex(e => e.requestId === entry.requestId)
      if (index < 0) continue
      if (result.ok) {
        current.splice(index, 1)
        this.log('info', `${line(entry)} sent`)
      } else if (isOutboxProblem(result.problem)) {
        const kept = current[index]!
        kept.attempts += 1
        const wait = Math.max(outboxBackoffMs(kept.attempts, this.firstRetryMs), result.problem.code === 'rate_limited' ? result.problem.retryAfterSeconds * 1000 : 0)
        kept.nextAt = new Date(this.clock.now() + wait).toISOString()
        stopped.add(entry.workspaceId)
        this.log('info', `${line(entry)} still not sent (${problemCode(result.problem)}); next try in ${Math.round(wait / 1000)} s`)
      } else {
        current.splice(index, 1)
        this.log('warn', `${line(entry)} dropped: the cloud refused it (${problemCode(result.problem)})`)
      }
      this.save()
      this.options.changed?.(entry.workspaceId, entry.key)
    }
    this.schedule()
  }

  /** One timer for the earliest entry. */
  private schedule(): void {
    const entries = this.entries ?? this.load()
    if (!this.sendFn || entries.length === 0) {
      if (this.timer !== null) this.clock.clearTimeout(this.timer)
      this.timer = null
      return
    }
    const earliest = Math.min(...entries.map(e => Date.parse(e.nextAt)))
    if (this.timer !== null && this.timerAt === earliest) return
    if (this.timer !== null) this.clock.clearTimeout(this.timer)
    this.timerAt = earliest
    this.timer = this.clock.setTimeout(() => {
      this.timer = null
      void this.flush().catch(error => this.log('warn', `flush failed: ${error instanceof Error ? error.message : String(error)}`))
    }, Math.max(0, earliest - this.clock.now()))
  }

  /** Stops the timer (tests, and the app quitting). */
  dispose(): void {
    if (this.timer !== null) this.clock.clearTimeout(this.timer)
    this.timer = null
  }
}

function problemCode(problem: WorkItemsProblem): string {
  return problem.code === 'tool' ? `tool ${problem.toolCode}` : problem.code
}
