/**
 * The one events outbox of the runner (RUN-01 step 1, "Internal API"). Every runner issue that sends
 * PLT-15 `events` (RUN-05, RUN-08, RUN-12) calls `enqueueRunnerEvents`; the entries wait in
 * `${NEXGILE_CONFIG_DIR}/cloud-events-outbox.jsonl` (on the volume, so they survive a restart) until
 * `flushRunnerEvents` posts them in order, in batches of at most 100, once a session token exists
 * (RUN-04's `register`). `startEventsFlusher` (index.ts) sends at start, after each enqueue, every 30 s and at the
 * stop. In dev mode without `NEXGILE_PLATFORM_URL` they only wait in the file.
 *
 * At most 1,000 entries: when full, the oldest are dropped and counted in the log. The event schemas
 * are PLT-15's `RUNNER_EVENT_TYPES`; the outbox does not check them.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { logEvent } from './log.ts'
import type { PlatformApi } from './platform-api.ts'

export type RunnerEventEntry = { id: string; type: string; at: string } & Record<string, unknown>

export const OUTBOX_FILE = 'cloud-events-outbox.jsonl'
export const OUTBOX_MAX_ENTRIES = 1_000
export const EVENTS_BATCH_MAX = 100

let outboxPath: string | null = null
let knownCount: number | null = null

/** Points the outbox at a config folder (the runner does this at start; tests use a temp folder). */
export function configureEventsOutbox(configDir: string): void {
  outboxPath = join(configDir, OUTBOX_FILE)
  knownCount = null
}

function path(): string {
  if (outboxPath) return outboxPath
  const dir = process.env.NEXGILE_CONFIG_DIR
  if (!dir) throw new Error('the events outbox needs NEXGILE_CONFIG_DIR (configureEventsOutbox)')
  return join(dir, OUTBOX_FILE)
}

/** The waiting entries, oldest first (a line that cannot be parsed is skipped). */
export function readOutbox(): RunnerEventEntry[] {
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
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  const tmp = `${file}.tmp`
  writeFileSync(tmp, entries.map(e => JSON.stringify(e)).join('\n') + (entries.length ? '\n' : ''), { mode: 0o600 })
  renameSync(tmp, file)
  knownCount = entries.length
}

/** Adds events at the end of the outbox, in order. */
export function enqueueRunnerEvents(events: RunnerEventEntry[]): void {
  if (events.length === 0) return
  const file = path()
  if (knownCount === null) knownCount = readOutbox().length
  if (knownCount + events.length <= OUTBOX_MAX_ENTRIES) {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
    appendFileSync(file, events.map(e => JSON.stringify(e)).join('\n') + '\n', { mode: 0o600 })
    knownCount += events.length
    return
  }
  const all = [...readOutbox(), ...events]
  const dropped = all.length - OUTBOX_MAX_ENTRIES
  writeOutbox(all.slice(dropped))
  logEvent('runner.events_outbox', { result: 'full', dropped, kept: OUTBOX_MAX_ENTRIES }, 'warn')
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
 * batch (PLT-15 answers each one as accepted or lists it as rejected). Stops at the first failed call.
 */
export async function flushRunnerEvents(api: PlatformApi, sessionToken: string): Promise<FlushResult> {
  const rejected: FlushResult['rejected'] = []
  let sent = 0
  for (;;) {
    const batch = readOutbox().slice(0, EVENTS_BATCH_MAX)
    if (batch.length === 0) return { sent, rejected, remaining: 0 }
    let answer: { accepted?: number; rejected?: Array<{ id: string; reason: string }> }
    try {
      answer = await api.call({ method: 'POST', route: 'events', token: sessionToken, body: { events: batch } }) ?? {}
    } catch (error) {
      return { sent, rejected, remaining: readOutbox().length, error: error instanceof Error ? error.message : String(error) }
    }
    const done = new Set(batch.map(e => e.id))
    // Re-read: events enqueued while the call was in flight stay, after the ones still waiting.
    writeOutbox(readOutbox().filter(e => !done.has(e.id)))
    const batchRejected = Array.isArray(answer.rejected) ? answer.rejected.filter(r => r && typeof r.id === 'string') : []
    for (const r of batchRejected) {
      rejected.push({ id: r.id, reason: String(r.reason) })
      logEvent('runner.events_outbox', { result: 'rejected', id: r.id, reason: String(r.reason).slice(0, 40) }, 'warn')
    }
    sent += batch.length - batchRejected.length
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
