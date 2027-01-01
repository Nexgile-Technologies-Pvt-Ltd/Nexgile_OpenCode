/**
 * The one events outbox of the runner (RUN-01 step 1, "Internal API"). Every runner issue that sends
 * PLT-15 `events` (RUN-05, RUN-08, RUN-12) calls `enqueueRunnerEvents`; the entries wait in
 * `${NEXGILE_CONFIG_DIR}/cloud-events-outbox.jsonl` (on the volume, so they survive a restart) until
 * `flushRunnerEvents` posts them in order, in batches of at most 100, once a session token exists
 * (RUN-04's `register`). `startEventsFlusher` (index.ts) sends at start, after each enqueue, every 30 s and at the
 * stop. In dev mode without `NEXGILE_PLATFORM_URL` they only wait in the file.
 *
 * At most 1,000 entries: when full, the oldest are dropped and counted in the log, other events before usage events
 * (`usage.ai_tokens` is what PLT-11 bills from). The event schemas are PLT-15's `RUNNER_EVENT_TYPES`; the outbox does
 * not check them, but it keeps one bad event from stopping the others (RUN-12, reported on RUN-01 #391):
 * - an entry whose `data` is over PLT-15's 8 KiB (`RUNNER_EVENT_DATA_MAX_BYTES`), which the platform would reject as
 *   `too_large`, is dropped at enqueue (`runner.events_outbox` `too_large`, with its id and type);
 * - a batch is cut by bytes as well as by count, so the body stays under the route's 1 MiB (`RUNNER_MAX_BODY_BYTES`);
 * - a batch the platform answers 413 (a proxy in front of it may allow less than 1 MiB) is halved, by count and bytes,
 *   until it is answered; a one-event batch that still gets 413 is dropped instead of being sent again forever;
 * - `usage.ai_tokens` and `session.turn_finished` that waited 24 hours are dropped (`expired`).
 * Each dropped or rejected entry reaches `onOutboxDrop` listeners (RUN-12 counts usage events).
 *
 * While the file cannot be written, which is what a full disk does, the entries wait in memory and are sent from there
 * (#2305): whoever enqueues one is never told, because an answer that is over must not go on for its sake.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { RUNNER_EVENT_DATA_MAX_BYTES, RUNNER_MAX_BODY_BYTES, runnerEventDataBytes } from '@nexgile/platform-client/internal'
import { appendLinesSync } from '@nexgile/shared/utils/append-lines'
import { logEvent } from './log.ts'
import { PlatformApiError, type PlatformApi } from './platform-api.ts'

export type RunnerEventEntry = { id: string; type: string; at: string } & Record<string, unknown>

export const OUTBOX_FILE = 'cloud-events-outbox.jsonl'
export const OUTBOX_MAX_ENTRIES = 1_000
export const EVENTS_BATCH_MAX = 100
/** A batch's body stays this far under the route's limit (headroom for the JSON around the events). */
export const EVENTS_BATCH_MAX_BYTES = RUNNER_MAX_BODY_BYTES - 16 * 1024
/** Usage events (RUN-12) are sent for at most this long, then dropped and counted. */
export const USAGE_EVENT_MAX_AGE_MS = 24 * 60 * 60 * 1000
export const USAGE_EVENT_TYPES: ReadonlySet<string> = new Set(['usage.ai_tokens', 'session.turn_finished'])

export type OutboxDropReason = 'too_large' | 'outbox_full' | 'rejected' | 'expired'
type DropListener = (entry: Pick<RunnerEventEntry, 'id' | 'type'>, reason: OutboxDropReason) => void
const dropListeners = new Set<DropListener>()

/** Hears of every entry the outbox drops or the platform rejects. Returns a function that stops it. */
export function onOutboxDrop(listener: DropListener): () => void {
  dropListeners.add(listener)
  return () => { dropListeners.delete(listener) }
}

function dropped(entry: Pick<RunnerEventEntry, 'id' | 'type'>, reason: OutboxDropReason): void {
  for (const listener of dropListeners) {
    try {
      listener({ id: entry.id, type: entry.type }, reason)
    } catch {
      // a listener never stops the outbox
    }
  }
}

const entryBytes = (entry: RunnerEventEntry) => Buffer.byteLength(JSON.stringify(entry), 'utf8')

type SentListener = (ids: readonly string[]) => void
const sentListeners = new Set<SentListener>()

/** Hears the ids of every batch the platform answered (accepted or rejected). Returns a function that stops it. */
export function onOutboxSent(listener: SentListener): () => void {
  sentListeners.add(listener)
  return () => { sentListeners.delete(listener) }
}

let outboxPath: string | null = null
let knownCount: number | null = null
/** All that waits, while the file could not be written and holds something older. */
let unwritten: RunnerEventEntry[] | null = null

let append: typeof appendFileSync = appendFileSync

/** Points the outbox at a config folder (the runner does this at start; tests use a temp folder, and a disk without room). */
export function configureEventsOutbox(configDir: string, files: { append?: typeof appendFileSync } = {}): void {
  outboxPath = join(configDir, OUTBOX_FILE)
  append = files.append ?? appendFileSync
  knownCount = null
  unwritten = null
}

function path(): string {
  if (outboxPath) return outboxPath
  const dir = process.env.NEXGILE_CONFIG_DIR
  if (!dir) throw new Error('the events outbox needs NEXGILE_CONFIG_DIR (configureEventsOutbox)')
  return join(dir, OUTBOX_FILE)
}

/** The waiting entries, oldest first (a line that cannot be parsed is skipped). */
export function readOutbox(): RunnerEventEntry[] {
  if (unwritten) return [...unwritten]
  const file = path()
  if (!existsSync(file)) return []
  const out: RunnerEventEntry[] = []
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (!line.trim()) continue
    try {
      const entry = JSON.parse(line) as RunnerEventEntry
      if (entry && typeof entry.id === 'string') out.push(entry)
    } catch { /* a torn last line after a crash */ }
  }
  return out
}

function writeOutbox(entries: RunnerEventEntry[]): void {
  const file = path()
  const tmp = `${file}.tmp`
  knownCount = entries.length
  try {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
    writeFileSync(tmp, entries.map(e => JSON.stringify(e)).join('\n') + (entries.length ? '\n' : ''), { mode: 0o600 })
    renameSync(tmp, file)
  } catch (error) {
    rmSync(tmp, { force: true })
    keepInMemory(entries, error)
    return
  }
  if (!unwritten) return
  unwritten = null
  logEvent('runner.events_outbox', { result: 'written_again', waiting: entries.length })
}

function keepInMemory(entries: RunnerEventEntry[], error: unknown): void {
  if (!unwritten) logEvent('runner.events_outbox', { result: 'unwritten', waiting: entries.length, reason: error instanceof Error ? error.message.slice(0, 200) : String(error), effect: 'the events wait in memory and are sent from there; a runner that ends before the file can be written again loses what it could not send' }, 'error')
  unwritten = entries
  knownCount = entries.length
}

/** The disk has room again (or may have): what waits in memory goes into the file. */
export function writeOutboxAgain(): void {
  if (unwritten) writeOutbox(unwritten)
}

/** Adds events at the end of the outbox, in order; one the platform would refuse for its size is dropped here. */
export function enqueueRunnerEvents(events: RunnerEventEntry[]): void {
  const fit: RunnerEventEntry[] = []
  for (const event of events) {
    const dataBytes = runnerEventDataBytes(event.data ?? {})
    const bytes = entryBytes(event)
    if (dataBytes > RUNNER_EVENT_DATA_MAX_BYTES || bytes > EVENTS_BATCH_MAX_BYTES) {
      // Names the limit that was hit: an event can be too large as a whole with little data (a long title)
      const limit = dataBytes > RUNNER_EVENT_DATA_MAX_BYTES ? { limit: 'data', dataBytes, maxDataBytes: RUNNER_EVENT_DATA_MAX_BYTES } : { limit: 'entry', entryBytes: bytes, maxEntryBytes: EVENTS_BATCH_MAX_BYTES }
      logEvent('runner.events_outbox', { result: 'too_large', id: event.id, type: String(event.type).slice(0, 100), ...limit }, 'error')
      dropped(event, 'too_large')
      continue
    }
    fit.push(event)
  }
  if (fit.length === 0) return
  const file = path()
  if (knownCount === null) knownCount = readOutbox().length
  if (!unwritten && knownCount + fit.length <= OUTBOX_MAX_ENTRIES) {
    try {
      mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
      appendLinesSync(file, fit.map(e => JSON.stringify(e)).join('\n') + '\n', { mode: 0o600 }, append)
      knownCount += fit.length
    } catch (error) {
      keepInMemory([...readOutbox(), ...fit], error)
    }
    return
  }
  const all = [...readOutbox(), ...fit]
  if (all.length <= OUTBOX_MAX_ENTRIES) return writeOutbox(all)
  let over = all.length - OUTBOX_MAX_ENTRIES
  // The oldest other events go first, then the oldest usage events
  const drop = new Set<number>()
  for (const usage of [false, true]) {
    for (let i = 0; i < all.length && over > 0; i++) {
      if (drop.has(i) || USAGE_EVENT_TYPES.has(all[i]!.type) !== usage) continue
      drop.add(i)
      over--
    }
  }
  writeOutbox(all.filter((_, i) => !drop.has(i)))
  for (const i of drop) dropped(all[i]!, 'outbox_full')
  logEvent('runner.events_outbox', { result: 'full', dropped: drop.size, kept: OUTBOX_MAX_ENTRIES }, 'warn')
}

/** How large a batch may be: at most `count` entries and `bytes` bytes of entries. */
export interface BatchBudget {
  count: number
  bytes: number
}

export const FULL_BATCH_BUDGET: Readonly<BatchBudget> = Object.freeze({ count: EVENTS_BATCH_MAX, bytes: EVENTS_BATCH_MAX_BYTES })

/** Each entry's share of a batch's body: its JSON and the comma or bracket after it. */
const batchShare = (entry: RunnerEventEntry) => entryBytes(entry) + 1

/** The first entries, at most 100 and at most `EVENTS_BATCH_MAX_BYTES` together (always at least one). */
export function nextBatch(entries: readonly RunnerEventEntry[], budget: BatchBudget = FULL_BATCH_BUDGET): RunnerEventEntry[] {
  const batch: RunnerEventEntry[] = []
  let bytes = 0
  for (const entry of entries) {
    if (batch.length >= budget.count) break
    const size = batchShare(entry)
    if (batch.length > 0 && bytes + size > budget.bytes) break
    batch.push(entry)
    bytes += size
  }
  return batch
}

/** The budget after a 413 on `batch` (more than one event): half its count and half its bytes, at least one entry. */
export function halvedBudget(batch: readonly RunnerEventEntry[]): BatchBudget {
  const bytes = batch.reduce((sum, entry) => sum + batchShare(entry), 0)
  return { count: Math.max(1, Math.floor(batch.length / 2)), bytes: Math.max(1, Math.floor(bytes / 2)) }
}

/** Usage events older than 24 hours, removed from the outbox and counted. */
function dropExpired(nowMs: number): void {
  const entries = readOutbox()
  const expired = entries.filter(e => USAGE_EVENT_TYPES.has(e.type) && Number.isFinite(Date.parse(e.at)) && nowMs - Date.parse(e.at) > USAGE_EVENT_MAX_AGE_MS)
  if (expired.length === 0) return
  const ids = new Set(expired.map(e => e.id))
  writeOutbox(readOutbox().filter(e => !ids.has(e.id)))
  for (const e of expired) dropped(e, 'expired')
  logEvent('runner.events_outbox', { result: 'expired', dropped: expired.length, types: [...new Set(expired.map(e => e.type))] }, 'error')
}

export interface FlushResult {
  sent: number
  rejected: Array<{ id: string; reason: string }>
  remaining: number
  /** Set when a call failed; the entries stay for the next flush. */
  error?: string
}

/**
 * Posts the waiting entries in order, at most 100 per call, and removes every entry of an answered
 * batch (PLT-15 answers each one as accepted or lists it as rejected). Stops at the first failed call, except a 413:
 * the batch is halved and sent again (a one-event batch is dropped), and the budget is full again after an answered
 * batch. Every 413 makes the next batch smaller or drops an event, so a flush always ends.
 */
export async function flushRunnerEvents(api: PlatformApi, sessionToken: string, now: () => number = Date.now): Promise<FlushResult> {
  const rejected: FlushResult['rejected'] = []
  let sent = 0
  dropExpired(now())
  let budget: BatchBudget = FULL_BATCH_BUDGET
  for (;;) {
    const batch = nextBatch(readOutbox(), budget)
    if (batch.length === 0) return { sent, rejected, remaining: 0 }
    let answer: { accepted?: number; rejected?: Array<{ id: string; reason: string }> }
    try {
      answer = await api.call({ method: 'POST', route: 'events', token: sessionToken, body: { events: batch } }) ?? {}
    } catch (error) {
      if (batch.length > 1 && error instanceof PlatformApiError && error.status === 413) {
        // Something in front of the route takes less than this batch: send half as much (#391, dev209's review)
        budget = halvedBudget(batch)
        logEvent('runner.events_outbox', { result: 'split', status: 413, batch: batch.length, next: budget.count, nextBytes: budget.bytes }, 'warn')
        continue
      }
      if (batch.length === 1 && error instanceof PlatformApiError && error.status === 413) {
        // One event the route refuses for its size would be sent again forever: drop it
        const [entry] = batch
        writeOutbox(readOutbox().filter(e => e.id !== entry!.id))
        logEvent('runner.events_outbox', { result: 'too_large', id: entry!.id, type: String(entry!.type).slice(0, 100), status: 413 }, 'error')
        dropped(entry!, 'too_large')
        continue
      }
      return { sent, rejected, remaining: readOutbox().length, error: error instanceof Error ? error.message : String(error) }
    }
    budget = FULL_BATCH_BUDGET
    const done = new Set(batch.map(e => e.id))
    // Re-read: events enqueued while the call was in flight stay, after the ones still waiting.
    writeOutbox(readOutbox().filter(e => !done.has(e.id)))
    const batchRejected = Array.isArray(answer.rejected) ? answer.rejected.filter(r => r && typeof r.id === 'string') : []
    const byId = new Map(batch.map(e => [e.id, e]))
    for (const r of batchRejected) {
      rejected.push({ id: r.id, reason: String(r.reason) })
      logEvent('runner.events_outbox', { result: 'rejected', id: r.id, reason: String(r.reason).slice(0, 40) }, 'warn')
      const entry = byId.get(r.id)
      if (entry) dropped(entry, 'rejected')
    }
    sent += batch.length - batchRejected.length
    for (const listener of sentListeners) {
      try {
        listener(batch.map(e => e.id))
      } catch {
        // a listener never stops the outbox
      }
    }
  }
}

/** How often the outbox is sent while events wait (RUN-05: also at once after each enqueue). */
export const EVENTS_FLUSH_MS = 30_000
/** At a stop, the last send waits at most this long. */
export const EVENTS_STOP_FLUSH_MS = 2_000

export interface EventsFlusher {
  /** Sends what waits soon (one send at a time; a kick during a send sends again after it). */
  kick(): void
  /** Sends what waits now and resolves with the result (null when nothing was sent because a stop began). */
  flush(): Promise<FlushResult | null>
  /** Stops the timer, then one last send, time-capped. */
  stop(): Promise<void>
}

/**
 * The runner's sender of the outbox (RUN-05 wired it): a send at start, after each enqueue (`kick`) and every
 * `intervalMs` while the runner runs, and a last one at the stop. A failed send leaves the entries for the next
 * one and logs `runner.events_outbox` `unsent` once until a send works again.
 */
export function startEventsFlusher(opts: { api: PlatformApi; token: () => string; intervalMs?: number; stopFlushMs?: number }): EventsFlusher {
  let running: Promise<FlushResult | null> | null = null
  let again = false
  let stopped = false
  let failing = false
  const once = async (): Promise<FlushResult | null> => {
    let result: FlushResult | null = null
    do {
      again = false
      try {
        result = await flushRunnerEvents(opts.api, opts.token())
      } catch (error) {
        result = { sent: 0, rejected: [], remaining: readOutbox().length, error: error instanceof Error ? error.message : String(error) }
      }
      if (result.error && !failing) {
        failing = true
        logEvent('runner.events_outbox', { result: 'unsent', remaining: result.remaining, reason: result.error.slice(0, 200), effect: 'the events wait for the next send' }, 'warn')
      } else if (!result.error && failing) {
        failing = false
        logEvent('runner.events_outbox', { result: 'sent_again', sent: result.sent, remaining: result.remaining })
      }
    } while (again && !stopped)
    return result
  }
  const flush = (): Promise<FlushResult | null> => {
    if (running) {
      again = true
      return running
    }
    running = once().finally(() => { running = null })
    return running
  }
  const timer = setInterval(() => { if (!stopped) void flush() }, Math.max(100, opts.intervalMs ?? EVENTS_FLUSH_MS))
  timer.unref?.()
  void flush()
  return {
    kick: () => { if (!stopped) void flush() },
    flush: () => (stopped ? Promise.resolve(null) : flush()),
    async stop() {
      if (stopped) return
      clearInterval(timer)
      const last = (async () => {
        await running?.catch(() => null)
        if (readOutbox().length > 0) await once()
      })()
      stopped = true
      await Promise.race([last, Bun.sleep(opts.stopFlushMs ?? EVENTS_STOP_FLUSH_MS)])
    },
  }
}
