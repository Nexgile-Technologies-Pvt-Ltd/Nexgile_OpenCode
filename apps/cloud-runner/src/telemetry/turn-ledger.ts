/**
 * OPS-04's task durability (docs/cloud/slo.md, "Task durability"): of the turns a runner starts, how many reach an end
 * state (finished, failed with a reason, stopped by the person) instead of being lost.
 *
 * - Every turn start counts `runner_turns_started_total` and is written to `<config>/cloud-turn-ledger.json` (atomically)
 *   until the turn ends; an end (`complete`, `interrupted`, after an error) takes it off.
 * - A turn the previous process left open (killed, a host failure, a deploy that cut it) is "cut". It is not lost yet:
 *   RUN-08's automatic resume, or the person's Resume or next message, gives the session a later turn, and when a later
 *   turn of that session ends, the cut turn's task has an end state.
 * - A cut turn whose session saw no ended turn within 24 hours of the cut turn's start is lost: `runner_turns_lost_total`
 *   counts it once (checked at start and every hour; a runner that stays stopped counts it at its next start).
 *
 * The SLI is `1 - rate(runner_turns_lost_total) / rate(runner_turns_started_total)` (the recording rules in
 * infra/observability/alerts/slo-tasks.yaml). The ledger holds session ids and times only, never content. Nothing here
 * throws: a ledger that cannot be read or written counts what it can and logs `turn_ledger.unwritable` once.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { MetricsRegistry } from './metrics.ts'

export const TURN_LEDGER_FILE = 'cloud-turn-ledger.json'
/** A cut turn without an ended turn of its session for this long is lost (the SLI's 24 hours). */
export const LOST_AFTER_MS = 24 * 60 * 60_000
/** How often a running process looks for cut turns that became lost. */
export const LOST_CHECK_INTERVAL_MS = 60 * 60_000
/** At most this many open or cut turns are kept (oldest dropped first, counted lost: they are past saving anyway). */
export const LEDGER_MAX = 2_000

interface LedgerFile {
  version: 1
  /** Turns of this process that have not ended: session id → start (ms since the epoch). */
  open: Record<string, number>
  /** Turns an earlier process left open: session id → that turn's start. */
  cut: Record<string, number>
}

export interface TurnLedgerOptions {
  configDir: string
  registry?: Pick<MetricsRegistry, 'inc'> | null
  now?: () => number
  log?: (event: 'turn_ledger.cut' | 'turn_ledger.lost' | 'turn_ledger.unwritable', fields: Record<string, unknown>, level?: 'info' | 'warn' | 'error') => void
}

export class TurnLedger {
  private readonly file: string
  private readonly now: () => number
  private data: LedgerFile = { version: 1, open: {}, cut: {} }
  private timer: ReturnType<typeof setInterval> | null = null
  private warned = false

  constructor(private readonly options: TurnLedgerOptions) {
    this.file = join(options.configDir, TURN_LEDGER_FILE)
    this.now = options.now ?? Date.now
  }

  /**
   * Reads what the previous process left: its open turns become cut turns. Counts the cut turns that are already lost.
   * Returns how many turns were cut.
   */
  start(): number {
    const read = this.read()
    const cut = { ...read.cut }
    const newlyCut = Object.keys(read.open)
    for (const [sessionId, startedAt] of Object.entries(read.open)) cut[sessionId] = Math.min(cut[sessionId] ?? startedAt, startedAt)
    this.data = { version: 1, open: {}, cut }
    if (newlyCut.length > 0) this.options.log?.('turn_ledger.cut', { count: newlyCut.length }, 'warn')
    this.checkLost()
    this.write()
    return newlyCut.length
  }

  /** Looks for lost turns every hour; the timer never keeps the process alive. */
  startTimer(): void {
    if (this.timer) return
    this.timer = setInterval(() => {
      if (this.checkLost() > 0) this.write()
    }, LOST_CHECK_INTERVAL_MS)
    ;(this.timer as { unref?: () => void }).unref?.()
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  /** A turn of `sessionId` started. */
  started(sessionId: string): void {
    this.options.registry?.inc('runner_turns_started_total')
    this.data.open[sessionId] = this.now()
    this.trim()
    this.write()
  }

  /** A turn of `sessionId` ended (complete, interrupted, or with an error): it and any cut turn of the session are done. */
  ended(sessionId: string): void {
    const had = sessionId in this.data.open || sessionId in this.data.cut
    delete this.data.open[sessionId]
    delete this.data.cut[sessionId]
    if (had) this.write()
  }

  /** Counts the cut turns older than LOST_AFTER_MS as lost and forgets them; returns how many. */
  checkLost(): number {
    const now = this.now()
    let lost = 0
    for (const [sessionId, startedAt] of Object.entries(this.data.cut)) {
      if (now - startedAt < LOST_AFTER_MS) continue
      delete this.data.cut[sessionId]
      lost++
    }
    if (lost > 0) {
      this.options.registry?.inc('runner_turns_lost_total', undefined, lost)
      this.options.log?.('turn_ledger.lost', { count: lost, effect: 'turns cut off 24 hours ago that no later turn finished' }, 'warn')
    }
    return lost
  }

  /** The open and cut turns now (tests and the health check). */
  snapshot(): { open: number; cut: number } {
    return { open: Object.keys(this.data.open).length, cut: Object.keys(this.data.cut).length }
  }

  private trim(): void {
    for (const key of ['open', 'cut'] as const) {
      const entries = Object.entries(this.data[key])
      if (entries.length <= LEDGER_MAX) continue
      entries.sort((a, b) => a[1] - b[1])
      const drop = entries.slice(0, entries.length - LEDGER_MAX)
      for (const [sessionId] of drop) delete this.data[key][sessionId]
      if (key === 'cut') this.options.registry?.inc('runner_turns_lost_total', undefined, drop.length)
    }
  }

  private read(): LedgerFile {
    try {
      const raw = JSON.parse(readFileSync(this.file, 'utf8')) as Partial<LedgerFile>
      const times = (value: unknown): Record<string, number> => {
        const out: Record<string, number> = {}
        if (!value || typeof value !== 'object') return out
        for (const [k, v] of Object.entries(value as Record<string, unknown>)) if (typeof v === 'number' && Number.isFinite(v)) out[k] = v
        return out
      }
      return { version: 1, open: times(raw.open), cut: times(raw.cut) }
    } catch {
      // No ledger yet (a first start) or one that cannot be read: nothing was left open that we know of
      return { version: 1, open: {}, cut: {} }
    }
  }

  private write(): void {
    try {
      mkdirSync(dirname(this.file), { recursive: true })
      const tmp = `${this.file}.tmp`
      writeFileSync(tmp, JSON.stringify(this.data), { mode: 0o600 })
      renameSync(tmp, this.file)
    } catch (error) {
      if (this.warned) return
      this.warned = true
      this.options.log?.('turn_ledger.unwritable', { error: error instanceof Error ? error.message.slice(0, 200) : String(error), effect: 'a turn cut off now may not be counted lost' }, 'error')
    }
  }
}
