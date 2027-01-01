/**
 * Usage events for metering (RUN-12 step 9): one `usage.ai_tokens` per turn with that turn's tokens and cost, and one
 * `session.turn_finished` per turn, sent through RUN-01's events outbox to PLT-15 (PLT-11 bills from them).
 *
 * What a turn counts. The engine hands each finished turn's usage to `SessionManager.onTurnUsage`:
 * - input, cache-read and cache-creation tokens are the turn's billed tokens (`billedTokens`, summed over its requests;
 *   without it, the agent's own counts). The session's `tokenUsage.inputTokens` and cache counts are only the last
 *   request's context, so differences of them would undercount every turn after the first;
 * - output tokens and `costUsd` are what the session's `tokenUsage` grew by, so the events add up to the session's
 *   `tokenUsage.outputTokens` and `costUsd` exactly.
 *
 * What is no turn. A chat's title, `call_llm`, a prompt hook, a summary or a second opinion is a request of its own, often
 * to the connection's small model, and no turn's usage holds it. `onSideUsage` sends each as a `usage.ai_tokens` of its
 * model; it is not in the session's `tokenUsage`.
 *
 * Token counts are whole numbers (a fraction is rounded) and never negative (clamped, and logged).
 *
 * Exactly once across crashes. Each session's mark is its running sums of what was sent. An event's id is a UUID v5
 * (namespace `USAGE_EVENT_NAMESPACE`) of `<epoch>:<sessionId>:<input>:<output>:<cacheRead>:<cacheCreation>` with the
 * sums after the turn (a `session.turn_finished` of `<epoch>:<sessionId>:turn:<n>`), so the same turn always gets the
 * same id; `epoch` is made with the marks file, so a file made again never reuses an id.
 * The order of writes:
 *   1. the turn is noted as `open` in `cloud-usage-marks.json` on the volume (temporary file, fsync, rename; mode 0600);
 *   2. the session is saved with the turn in its totals;
 *   3. the new marks and the event as `pending` go to the marks file, and the turn is no longer `open`, at once;
 *   4. `enqueueRunnerEvents`;
 *   5. `pending` is cleared.
 * At start, a `pending` event is queued again with its id (unless the outbox already holds it), and an `open` turn is
 * counted when the saved session has it in its totals (`settle`). PLT-15 ignores a repeated id and PLT-11's key is
 * built from it, so a crash at any point after a turn's end neither loses nor doubles it.
 *
 * What is not billed: a turn that the crash cut off before its end, or whose session was not saved with it any more. What
 * its requests had used until then is in no total after the restart either: the chat shows it only while the turn runs.
 *
 * A torn or
 * unreadable marks file is kept aside as `.corrupt` and a new one (new epoch) is started; nothing already sent is sent
 * again, because amounts come from each turn, not from the marks.
 *
 * `userId` is the `sub` of the person whose message started the turn: the message's `author`, which every way of
 * writing one keeps (a chat, a thread of a project, a comment on an artifact), or else the sender of the session's
 * latest `sessions:sendMessage`. A turn a platform caller, scheduled work, a coordinator or an automation started has
 * none. `model` is the session's model when the turn ended;
 * `connectionKind` is `byok` (the workspace's or the organisation's own keys, RUN-11 and WEB-17), and `platform` for a
 * turn on Nexgile's own model (ACC-5's `org-platform-default`, `connectionKindOf`), which PLT-11 meters as the
 * platform's usage.
 */
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeSync } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { dirname, join } from 'node:path'
import { RunnerProjectSlug } from '@nexgile/platform-client/internal'
import type { RunnerEventEntry } from '../events-outbox.ts'
import { redact } from '../log.ts'
import type { Replaces } from '../spending/book.ts'
import type { UsedTokens } from '../spending/measure.ts'
import type { MetricsRegistry } from './metrics.ts'
import type { OperatorTracer } from './operator-otel.ts'
import type { TurnLedger } from './turn-ledger.ts'

export const MARKS_FILE = 'cloud-usage-marks.json'
/** RUN-12's UUID v5 namespace for usage event ids (fixed: changing it would count every turn again). */
export const USAGE_EVENT_NAMESPACE = '3b0d6a3e-8c55-5d1e-9f4b-6a2e1c7d9f10'

/** RFC 4122 version 5 UUID of `name` in `namespace`. */
export function uuidV5(name: string, namespace: string): string {
  const ns = Buffer.from(namespace.replace(/-/g, ''), 'hex')
  const hash = createHash('sha1').update(ns).update(Buffer.from(name, 'utf8')).digest()
  hash[6] = (hash[6]! & 0x0f) | 0x50
  hash[8] = (hash[8]! & 0x3f) | 0x80
  const hex = hash.subarray(0, 16).toString('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

/**
 * The id of a turn's `usage.ai_tokens`: UUID v5 of `<epoch>:<sessionId>:<input>:<output>:<cacheRead>:<cacheCreation>`,
 * the session's sums after the turn (the issue's name, with the marks file's epoch in front).
 */
export function usageEventId(epoch: string, sessionId: string, mark: Pick<UsageMark, 'input' | 'output' | 'cacheRead' | 'cacheCreation'>): string {
  return uuidV5(`${epoch}:${sessionId}:${mark.input}:${mark.output}:${mark.cacheRead}:${mark.cacheCreation}`, USAGE_EVENT_NAMESPACE)
}

export interface UsageMark {
  input: number
  output: number
  cacheRead: number
  cacheCreation: number
  costUsd: number
  /** Turns finished (the `session.turn_finished` count). */
  turns: number
  /** Cost of turns that had no tokens, sent with the next turn that has some. */
  carryCostUsd?: number
}

interface MarksFile {
  version: 1
  /**
   * Made with the file: part of every id, so a marks file made again (lost or unreadable) cannot give a turn the id
   * an earlier turn had (PLT-15 would ignore it as a repeat).
   */
  epoch: string
  sessions: Record<string, UsageMark>
  pending: RunnerEventEntry[]
  /** Turns that are over, and of which nobody knows yet whether the session is saved with them. */
  open?: OpenTurn[]
  /** What the pending reports take the place of in the budgets, by the id of the report. */
  spent?: Record<string, SpentReport>
}

/** What the budgets have to know of a report (CTL-1, spending/gate.ts). */
export interface SpentReport {
  agent: string | null
  /** The turn that it reports (`turnIsOver`). */
  note?: string
  purse: string | null
  /** Millionths of a dollar. */
  cost: number
  replaces: Replaces
}

/** Whose use a report is, as the event says it. */
export interface SpendFields {
  payer: string | null
  work: string
  purse?: string
  priced: boolean
  budgetUsd?: number
}

/** The budgets of the organisation, while it has some (CTL-1). */
export interface MeteredSpending {
  /**
   * Null while the platform keeps no budgets. `costUsd`: what the engine says. `isBeside`: a request that the chat's own agent made beside its turn, so that
   * what was measured of the agent is not this request alone.
   */
  fieldsOf(use: { agent: string; isBeside?: boolean; sessionId?: string; connectionSlug?: string; model?: string; tokens: UsedTokens; costUsd: number }): SpendFields | null
  /** The turn `note` of this chat is over, and its report comes once the chat is saved: what was measured until now belongs to it, and to no later turn. */
  turnIsOver(agent: string, note: string): void
  /** What the report of this turn holds that was reported before it, of a turn that was broken off. */
  reportedEarly(agent: string, cost: number, note: string): { tokens: UsedTokens; cost: number } | null
  /** False: nobody can take it yet (the runner is just starting). It is kept, and said again with `takeSpent`. */
  reported(report: string, spent: SpentReport): boolean
}

/** A turn with what is known about it only while the runner lives. */
interface OpenTurn {
  id: string
  at: string
  turn: TurnUsageInput
  userId?: string
  connectionKind: 'byok' | 'platform'
  spend?: SpendFields
}

/** The running sums of all side requests (a session's id has no colon). */
const SIDE_MARK = 'side:'

/** One side request (`setSideUsageListener`). */
export interface SideUsageInput {
  /** The session it was made for, when it still is one. */
  sessionId?: string
  /** The agent that made it, by its own id. */
  agent?: string
  /** Whose it is where no chat says so (a dictation). */
  userId?: string
  /** The provider charges for the time and names no tokens (speech). Only the budgets count it. */
  isByTime?: boolean
  connectionSlug?: string
  model?: string
  connectionKind: 'byok' | 'platform'
  tokens: { input: number; output: number; cacheRead: number; cacheWrite: number }
  costUsd: number
  /** The engine never reported it (a turn that was broken off): what the runner measured, of this model. */
  left?: { model: string; fields: SpendFields }
}

/** The session a side request belongs to: a temporary agent's id has the session's in it (`title-<session id>`). */
export function sideSessionId(agentSessionId: string | undefined, sessionIds: Iterable<string>): string | undefined {
  if (!agentSessionId) return undefined
  for (const id of sessionIds) if (agentSessionId.includes(id)) return id
  return undefined
}

/** What the engine reports for one turn (`SessionManager.onTurnUsage`). */
export interface TurnUsageInput {
  sessionId: string
  model?: string
  usage: {
    inputTokens: number
    outputTokens: number
    cacheReadTokens?: number
    cacheCreationTokens?: number
    billedTokens?: { input: number; output: number; cacheRead: number; cacheWrite: number }
  }
  outputTokens: number
  costUsd: number
  /** The session's totals with this turn. */
  totals: SessionTotals
}
export interface SessionTotals {
  outputTokens: number
  costUsd: number
}

/** The session events the meter reads (the engine's `SessionEvent`, structurally). */
export type MeteredSessionEvent =
  | { type: 'user_message'; sessionId: string; status?: string; message?: { author?: { id?: string } } }
  | { type: 'tool_start'; sessionId: string; parentToolUseId?: string }
  | { type: 'error' | 'typed_error'; sessionId: string }
  | { type: 'complete'; sessionId: string }
  | { type: 'interrupted'; sessionId: string }
  | { type: string; sessionId?: string }

/** `noted`: before the session is saved. `session_saved`: after that, before the marks are written. */
export const TEST_KILL_POINTS = ['noted', 'session_saved', 'marks_written', 'queued', 'sent'] as const
export type TestKillPoint = (typeof TEST_KILL_POINTS)[number]

export interface UsageMeterOptions {
  configDir: string
  enqueue: (events: RunnerEventEntry[]) => void
  /** Events already waiting in the outbox (at start, so a pending event is not queued twice). */
  outboxIds?: () => Set<string>
  kick?: () => void
  now?: () => number
  log?: (event: 'usage.event' | 'usage.marks', fields: Record<string, unknown>, level?: 'info' | 'warn' | 'error') => void
  registry?: MetricsRegistry | null
  tracer?: OperatorTracer | null
  /** The session's backend (`claude` or `pi`), for the turn metrics. */
  backendOf?: (sessionId: string) => string
  /** The chat's title, for the list of a person's last chats on their first page; none for a chat that nobody sees. */
  titleOf?: (sessionId: string) => string | undefined
  /** CTL-12: the thread that the chat is, and its project, so that a person finds what a thread cost by its name. */
  placeOf?: (sessionId: string) => { threadId?: string; projectSlug?: string } | undefined
  /** ACC-5: whose key the session's connection holds (`platform` for Nexgile's own model); default `byok`. */
  connectionKindOf?: (sessionId: string) => 'byok' | 'platform'
  /** CTL-1: the budgets of the organisation. */
  spending?: MeteredSpending | null
  /** OPS-04's task durability: told of every turn start and end (turn-ledger.ts). */
  ledger?: Pick<TurnLedger, 'started' | 'ended'> | null
  /** Test hook (`NEXGILE_RUNNER_TEST_USAGE_KILL_AT`, test handlers only): SIGKILL the process at that point of a turn's usage (not of a request beside it, which can end at any moment). */
  killAt?: TestKillPoint
  kill?: () => void
}

interface ActiveTurn {
  startedAt: number
  toolCalls: number
  errored: boolean
  starter?: string
  span?: { end(attributes?: Record<string, unknown>, status?: 'ok' | 'error'): void } | null
  tokens?: { input: number; output: number }
  model?: string
}

const whole = (n: unknown): number => (typeof n === 'number' && Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0)
const ZERO_MARK: UsageMark = { input: 0, output: 0, cacheRead: 0, cacheCreation: 0, costUsd: 0, turns: 0 }

export class UsageMeter {
  private readonly file: string
  private readonly now: () => number
  private marks: MarksFile = { version: 1, epoch: randomUUID(), sessions: {}, pending: [] }
  /** The file holds older marks than `marks`. */
  private isUnwritten = false
  private openAtStart: OpenTurn[] = []
  private readonly active = new Map<string, ActiveTurn>()
  /** The person who sent each session's latest message (`sessions:sendMessage`), or null for a platform caller. */
  private readonly senders = new Map<string, string | null>()

  constructor(private readonly options: UsageMeterOptions) {
    this.file = join(options.configDir, MARKS_FILE)
    this.now = options.now ?? Date.now
  }

  /** Reads the marks and queues again what was pending when the runner stopped. What was open waits for the sessions (`settle`). */
  start(): { resent: number } {
    this.marks = this.read()
    this.openAtStart = this.marks.open ?? []
    const pending = this.marks.pending
    this.takeSpent()
    if (pending.length === 0) return { resent: 0 }
    const waiting = this.options.outboxIds?.() ?? new Set<string>()
    const resend = pending.filter(e => !waiting.has(e.id))
    if (resend.length > 0) this.options.enqueue(resend)
    this.marks = { ...this.marks, pending: [] }
    this.write()
    this.options.log?.('usage.marks', { result: 'pending_resent', resent: resend.length, alreadyQueued: pending.length - resend.length })
    this.options.kick?.()
    return { resent: resend.length }
  }

  /** The budgets hear what the reports of the runner before this one hold. Before it nothing that was measured may be reported again. */
  takeSpent(): void {
    const all = Object.entries(this.marks.spent ?? {})
    const kept = all.filter(([report, spent]) => this.options.spending?.reported(report, spent) === false)
    if (kept.length === all.length) return
    this.marks = { ...this.marks, spent: Object.fromEntries(kept) }
    this.write()
  }

  /** The mark of a session (tests). */
  mark(sessionId: string): UsageMark | undefined {
    const m = this.marks.sessions[sessionId]
    return m ? { ...m } : undefined
  }

  /**
   * Counts the turns that were over when the runner stopped and are in the saved sessions. Called once, as soon as the sessions are read.
   * `savedTotals`: undefined for a session that is not there any more, whose turn was made all the same.
   */
  settle(savedTotals: (sessionId: string) => SessionTotals | undefined): { counted: number; leftOut: number } {
    const open = this.openAtStart
    this.openAtStart = []
    let counted = 0
    for (const note of open) {
      const saved = savedTotals(note.turn.sessionId)
      const { totals } = note.turn
      if (saved && (saved.outputTokens < totals.outputTokens || saved.costUsd < totals.costUsd)) continue
      this.count(note)
      counted++
    }
    const leftOut = open.length - counted
    if (leftOut > 0) {
      const settled = new Set(open.map(({ id }) => id))
      this.marks = { ...this.marks, open: (this.marks.open ?? []).filter(({ id }) => !settled.has(id)) }
      this.write()
    }
    if (open.length > 0) this.options.log?.('usage.marks', { result: 'open_settled', counted, leftOut })
    return { counted, leftOut }
  }

  private read(): MarksFile {
    if (!existsSync(this.file)) return { version: 1, epoch: randomUUID(), sessions: {}, pending: [] }
    try {
      const parsed = JSON.parse(readFileSync(this.file, 'utf8')) as Partial<MarksFile>
      if (parsed.version !== 1 || typeof parsed.epoch !== 'string' || typeof parsed.sessions !== 'object' || parsed.sessions === null || !Array.isArray(parsed.pending)) throw new Error('not a marks file')
      const open = Array.isArray(parsed.open) ? parsed.open.filter(one => one && typeof one.id === 'string' && typeof one.turn?.sessionId === 'string' && one.turn.totals) : []
      return { version: 1, epoch: parsed.epoch, sessions: parsed.sessions as Record<string, UsageMark>, pending: parsed.pending.filter(e => e && typeof e.id === 'string'), open, ...(parsed.spent && typeof parsed.spent === 'object' ? { spent: parsed.spent } : {}) }
    } catch (error) {
      const aside = `${this.file}.corrupt`
      try {
        renameSync(this.file, aside)
      } catch {
        // already gone
      }
      this.options.log?.('usage.marks', { result: 'unreadable', keptAs: MARKS_FILE + '.corrupt', reason: error instanceof Error ? error.message.slice(0, 120) : 'unreadable', effect: 'a new file with a new epoch: new ids, and nothing sent before is sent again' }, 'error')
      return { version: 1, epoch: randomUUID(), sessions: {}, pending: [] }
    }
  }

  /**
   * The marks go to the file. On a full disk they stay in memory and go there with the next write that works (#2305): a turn that is
   * over is over for the person who watches it, and what it used is still reported. A runner that ends before that counts from the
   * older marks, so it may report a turn of the full disk once more with its next one.
   */
  private write(): void {
    try {
      this.writeFile()
    } catch (error) {
      rmSync(`${this.file}.tmp`, { force: true })
      if (!this.isUnwritten) this.options.log?.('usage.marks', { result: 'unwritten', reason: error instanceof Error ? error.message.slice(0, 120) : 'unwritable', effect: 'the marks stay in memory until the file can be written' }, 'error')
      this.isUnwritten = true
      return
    }
    if (this.isUnwritten) this.options.log?.('usage.marks', { result: 'written_again' })
    this.isUnwritten = false
  }

  /** The disk has room again (or may have). */
  writeAgain(): void {
    if (this.isUnwritten) this.write()
  }

  /** Atomic write: temporary file, fsync, rename, then the folder. */
  private writeFile(): void {
    mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 })
    const tmp = `${this.file}.tmp`
    const fd = openSync(tmp, 'w', 0o600)
    try {
      writeSync(fd, JSON.stringify(this.marks))
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
    renameSync(tmp, this.file)
    try {
      const dir = openSync(dirname(this.file), 'r')
      try {
        fsyncSync(dir)
      } finally {
        closeSync(dir)
      }
    } catch {
      // a folder fsync is not possible everywhere
    }
  }

  /** Steps 3 to 5 for `events`, with `mark` as the new mark. `noteId`: the turn that is no longer open. */
  private commit(sessionId: string, mark: UsageMark, events: RunnerEventEntry[], noteId?: string, spent: Record<string, SpentReport> = {}): void {
    const open = (this.marks.open ?? []).filter(({ id }) => id !== noteId)
    this.marks = { ...this.marks, sessions: { ...this.marks.sessions, [sessionId]: mark }, pending: [...this.marks.pending, ...events], open, spent: { ...this.marks.spent, ...spent } }
    this.write()
    const taken = Object.entries(spent).filter(([report, one]) => this.options.spending?.reported(report, one) !== false).map(([report]) => report)
    const ofTurn = sessionId === SIDE_MARK ? [] : events.filter(e => e.type === 'usage.ai_tokens')
    if (this.options.killAt === 'marks_written' && ofTurn.length > 0) this.options.kill?.()
    for (const e of ofTurn) this.queuedTurnUsageIds.add(e.id)
    if (events.length > 0) {
      this.options.enqueue(events)
      if (this.options.killAt === 'queued' && ofTurn.length > 0) this.options.kill?.()
    }
    const ids = new Set(events.map(e => e.id))
    this.marks = { ...this.marks, pending: this.marks.pending.filter(e => !ids.has(e.id)), spent: Object.fromEntries(Object.entries(this.marks.spent ?? {}).filter(([report]) => !taken.includes(report))) }
    this.write()
    if (events.length > 0) this.options.kick?.()
  }

  /**
   * `sessions:sendMessage` arrived from this caller (a person's `sub`, or null for a platform caller), before its
   * turn can start. Returns a function that puts the previous sender back (the message was refused).
   */
  noteSender(sessionId: string, sub: string | null): () => void {
    const had = this.senders.has(sessionId)
    const previous = this.senders.get(sessionId)
    this.senders.set(sessionId, sub)
    return () => {
      if (this.senders.get(sessionId) !== sub) return
      if (had) this.senders.set(sessionId, previous ?? null)
      else this.senders.delete(sessionId)
    }
  }

  /** The engine's report of one finished turn, before the session is saved with it (step 1). What it returns counts the turn: call it once that is done. */
  onTurnUsage(turn: TurnUsageInput): () => void {
    const { sessionId, model, usage: { inputTokens, outputTokens, cacheReadTokens, cacheCreationTokens, billedTokens } } = turn
    const userId = this.active.get(sessionId)?.starter ?? this.senders.get(sessionId) ?? undefined
    const note: OpenTurn = {
      id: randomUUID(),
      at: new Date(this.now()).toISOString(),
      // Only what is counted: what an engine says beside it does not belong on the volume
      turn: { sessionId, ...(model ? { model } : {}), usage: { inputTokens, outputTokens, cacheReadTokens, cacheCreationTokens, billedTokens }, outputTokens: turn.outputTokens, costUsd: turn.costUsd, totals: turn.totals },
      ...(userId ? { userId } : {}),
      connectionKind: this.options.connectionKindOf?.(sessionId) ?? 'byok',
    }
    // Asked now: when the turn is counted, the next one may work for somebody else
    const spend = this.options.spending?.fieldsOf({ agent: sessionId, sessionId, ...(model ? { model } : {}), tokens: { input: billedTokens?.input ?? inputTokens, output: billedTokens?.output ?? turn.outputTokens, cacheRead: billedTokens?.cacheRead ?? cacheReadTokens ?? 0, cacheWrite: billedTokens?.cacheWrite ?? cacheCreationTokens ?? 0 }, costUsd: turn.costUsd })
    if (spend) {
      note.spend = spend
      // Before the note: a crash between the two leaves what was measured to the next start, which reports it without a turn
      this.options.spending?.turnIsOver(sessionId, note.id)
    }
    this.marks = { ...this.marks, open: [...(this.marks.open ?? []), note] }
    this.write()
    if (this.options.killAt === 'noted') this.options.kill?.()
    return () => {
      if (this.options.killAt === 'session_saved') this.options.kill?.()
      this.count(note)
    }
  }

  private count({ id: noteId, at, turn, userId, connectionKind, spend }: OpenTurn): void {
    const billed = turn.usage.billedTokens
    const raw = {
      input: billed ? billed.input : turn.usage.inputTokens,
      cacheRead: billed ? billed.cacheRead : turn.usage.cacheReadTokens ?? 0,
      cacheCreation: billed ? billed.cacheWrite : turn.usage.cacheCreationTokens ?? 0,
      output: turn.outputTokens,
      costUsd: turn.costUsd,
    }
    const negative = Object.entries(raw).filter(([, v]) => typeof v === 'number' && v < 0).map(([k]) => k)
    if (negative.length > 0) this.options.log?.('usage.event', { result: 'clamped', sessionId: turn.sessionId, fields: negative, effect: 'a negative amount counts as 0' }, 'warn')
    const delta = {
      inputTokens: whole(raw.input),
      outputTokens: whole(raw.output),
      cacheReadTokens: whole(raw.cacheRead),
      cacheCreationTokens: whole(raw.cacheCreation),
      costUsd: Number.isFinite(raw.costUsd) ? Math.max(0, raw.costUsd) : 0,
    }
    const early = spend ? this.options.spending?.reportedEarly(turn.sessionId, Math.round(delta.costUsd * 1e6), noteId) : null
    if (early) {
      delta.inputTokens = Math.max(0, delta.inputTokens - early.tokens.input)
      delta.outputTokens = Math.max(0, delta.outputTokens - early.tokens.output)
      delta.cacheReadTokens = Math.max(0, delta.cacheReadTokens - early.tokens.cacheRead)
      delta.cacheCreationTokens = Math.max(0, delta.cacheCreationTokens - early.tokens.cacheWrite)
      delta.costUsd = Math.max(0, delta.costUsd - early.cost / 1e6)
    }
    const spentFor = (report: string, costUsd: number): Record<string, SpentReport> =>
      spend ? { [report]: { agent: turn.sessionId, note: noteId, purse: spend.purse ?? null, cost: Math.round((spend.budgetUsd ?? costUsd) * 1e6), replaces: 'all' } } : {}
    const before = this.marks.sessions[turn.sessionId] ?? ZERO_MARK
    const active = this.active.get(turn.sessionId)
    if (active) {
      active.tokens = { input: delta.inputTokens, output: delta.outputTokens }
      if (turn.model) active.model = turn.model.slice(0, 200)
    }
    if (delta.inputTokens + delta.outputTokens + delta.cacheReadTokens + delta.cacheCreationTokens === 0) {
      // Nothing to bill by token: its cost (if any) goes with the next turn that has tokens
      this.commit(turn.sessionId, delta.costUsd > 0 ? { ...before, carryCostUsd: (before.carryCostUsd ?? 0) + delta.costUsd } : before, [], noteId)
      return
    }
    const costUsd = delta.costUsd + (before.carryCostUsd ?? 0)
    const mark: UsageMark = {
      input: before.input + delta.inputTokens,
      output: before.output + delta.outputTokens,
      cacheRead: before.cacheRead + delta.cacheReadTokens,
      cacheCreation: before.cacheCreation + delta.cacheCreationTokens,
      costUsd: before.costUsd + costUsd,
      turns: before.turns,
    }
    const event: RunnerEventEntry = {
      id: usageEventId(this.marks.epoch, turn.sessionId, mark),
      type: 'usage.ai_tokens',
      at,
      sessionId: turn.sessionId,
      ...this.placeOf(turn.sessionId),
      ...(userId ? { userId } : {}),
      data: {
        model: (turn.model?.trim() || 'unknown').slice(0, 200),
        connectionKind,
        ...delta,
        costUsd,
        ...spend,
      },
    }
    this.commit(turn.sessionId, mark, [event], noteId, spentFor(event.id, costUsd))
    this.options.log?.('usage.event', { result: 'queued', type: 'usage.ai_tokens', id: event.id, sessionId: turn.sessionId, inputTokens: delta.inputTokens, outputTokens: delta.outputTokens })
  }

  /** A side request ended: its tokens as an event of its own (nothing of a turn changes). */
  onSideUsage(side: SideUsageInput): void {
    const delta = {
      inputTokens: whole(side.tokens.input),
      outputTokens: whole(side.tokens.output),
      cacheReadTokens: whole(side.tokens.cacheRead),
      cacheCreationTokens: whole(side.tokens.cacheWrite),
      costUsd: Number.isFinite(side.costUsd) ? Math.max(0, side.costUsd) : 0,
    }
    if (!side.isByTime && delta.inputTokens + delta.outputTokens + delta.cacheReadTokens + delta.cacheCreationTokens === 0) return
    const before = this.marks.sessions[SIDE_MARK] ?? ZERO_MARK
    const mark: UsageMark = {
      input: before.input + delta.inputTokens,
      output: before.output + delta.outputTokens,
      cacheRead: before.cacheRead + delta.cacheReadTokens,
      cacheCreation: before.cacheCreation + delta.cacheCreationTokens,
      costUsd: before.costUsd + delta.costUsd,
      turns: before.turns + 1,
    }
    const userId = side.sessionId ? this.active.get(side.sessionId)?.starter ?? this.senders.get(side.sessionId) ?? undefined : side.userId
    const spend = side.left
      ? side.left.fields
      : side.agent
        ? this.options.spending?.fieldsOf({ agent: side.agent, isBeside: side.agent === side.sessionId, ...(side.sessionId ? { sessionId: side.sessionId } : {}), ...(side.connectionSlug ? { connectionSlug: side.connectionSlug } : {}), ...(side.model ? { model: side.model } : {}), tokens: side.tokens, costUsd: delta.costUsd })
        : null
    if (side.isByTime && !spend) return
    const event: RunnerEventEntry = {
      // The sums of the tokens stay what they were: the count of the requests tells two of these apart
      id: side.isByTime ? uuidV5(`${this.marks.epoch}:${SIDE_MARK}${mark.turns}`, USAGE_EVENT_NAMESPACE) : usageEventId(this.marks.epoch, SIDE_MARK, mark),
      type: 'usage.ai_tokens',
      at: new Date(this.now()).toISOString(),
      ...(side.sessionId ? { sessionId: side.sessionId, ...this.placeOf(side.sessionId) } : {}),
      ...(userId ? { userId } : {}),
      data: { model: (side.model?.trim() || 'unknown').slice(0, 200), connectionKind: side.connectionKind, ...delta, ...spend },
    }
    const cost = Math.round((spend?.budgetUsd ?? delta.costUsd) * 1e6)
    const spent = spend && side.agent ? { [event.id]: { agent: side.agent, purse: spend.purse ?? null, cost, replaces: side.left ? { model: side.left.model } : side.agent === side.sessionId ? cost : 'all' as const } } : {}
    this.commit(SIDE_MARK, mark, [event], undefined, spent)
    this.options.log?.('usage.event', { result: 'queued', type: 'usage.ai_tokens', side: true, id: event.id, ...(side.sessionId ? { sessionId: side.sessionId } : {}), inputTokens: delta.inputTokens, outputTokens: delta.outputTokens })
  }

  /** The session events (the wrapped sink): turn starts, tool calls, errors and ends. */
  onSessionEvent(event: MeteredSessionEvent): void {
    const sessionId = event.sessionId
    if (!sessionId) return
    switch (event.type) {
      case 'user_message': {
        const { status, message } = event as { status?: string; message?: { author?: { id?: string } } }
        if ((status === 'processing' || status === 'accepted') && !this.active.has(sessionId)) {
          const starter = message?.author?.id ?? this.senders.get(sessionId) ?? undefined
          const backend = this.options.backendOf?.(sessionId) ?? 'unknown'
          const span = this.options.tracer?.start('nexgile.turn', { 'nexgile.backend': backend }, { parent: null }) ?? null
          this.active.set(sessionId, { startedAt: this.now(), toolCalls: 0, errored: false, ...(starter ? { starter } : {}), span })
          this.options.registry?.set('runner_sessions_processing', undefined, this.active.size)
          this.options.ledger?.started(sessionId)
        }
        break
      }
      case 'tool_start': {
        const turn = this.active.get(sessionId)
        if (turn && !(event as { parentToolUseId?: string }).parentToolUseId) turn.toolCalls++
        break
      }
      case 'error':
      case 'typed_error': {
        const turn = this.active.get(sessionId)
        if (turn) turn.errored = true
        break
      }
      case 'complete':
      case 'interrupted':
        this.finishTurn(sessionId, event.type === 'interrupted' ? 'interrupted' : undefined)
        break
    }
  }

  private finishTurn(sessionId: string, forced?: 'interrupted'): void {
    const turn = this.active.get(sessionId)
    this.active.delete(sessionId)
    this.options.registry?.set('runner_sessions_processing', undefined, this.active.size)
    this.options.ledger?.ended(sessionId)
    const outcome = forced ?? (turn?.errored ? 'error' : 'ok')
    const backend = this.options.backendOf?.(sessionId) ?? 'unknown'
    const durationMs = turn ? Math.max(0, Math.round(this.now() - turn.startedAt)) : undefined
    this.options.registry?.inc('runner_turns_total', { backend, outcome })
    if (durationMs !== undefined) this.options.registry?.observe('runner_turn_seconds', { backend }, durationMs / 1000)
    turn?.span?.end({ 'nexgile.outcome': outcome, ...(turn.tokens ? { 'nexgile.input_tokens': turn.tokens.input, 'nexgile.output_tokens': turn.tokens.output } : {}) }, outcome === 'error' ? 'error' : 'ok')
    const before = this.marks.sessions[sessionId] ?? ZERO_MARK
    const mark: UsageMark = { ...before, turns: before.turns + 1 }
    const userId = turn?.starter
    // Also of a turn that a schedule began: whoever it runs as reads on the page of their own use what the money went to
    const title = redact(this.options.titleOf?.(sessionId) ?? '').replace(/\s+/g, ' ').trim().slice(0, 200)
    const event: RunnerEventEntry = {
      id: uuidV5(`${this.marks.epoch}:${sessionId}:turn:${mark.turns}`, USAGE_EVENT_NAMESPACE),
      type: 'session.turn_finished',
      at: new Date(this.now()).toISOString(),
      sessionId,
      ...this.placeOf(sessionId),
      ...(userId ? { userId } : {}),
      ...(title ? { title } : {}),
      data: {
        ...(turn?.model ? { model: turn.model } : {}),
        ...(turn ? { toolCalls: turn.toolCalls } : {}),
        ...(durationMs !== undefined ? { durationMs } : {}),
      },
    }
    this.commit(sessionId, mark, [event])
  }

  /** Never in the way of a report: a chat whose place cannot be read is a chat. */
  private placeOf(sessionId: string): { threadId?: string; projectSlug?: string } {
    try {
      const { threadId, projectSlug } = this.options.placeOf?.(sessionId) ?? {}
      return { ...(threadId ? { threadId: threadId.slice(0, 200) } : {}), ...(RunnerProjectSlug.safeParse(projectSlug).success ? { projectSlug } : {}) }
    } catch {
      return {}
    }
  }

  /** Called from the outbox's sent listener for the `sent` test kill point. */
  sentIds(ids: readonly string[]): void {
    if (this.options.killAt === 'sent' && ids.some(id => this.queuedTurnUsageIds.has(id))) this.options.kill?.()
  }

  private readonly queuedTurnUsageIds = new Set<string>()
}
