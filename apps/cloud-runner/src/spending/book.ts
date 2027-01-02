/**
 * What the runner has to remember about money (CTL-1), on the volume: which purses are open and what was used from each, what calls used that no report holds
 * yet, and which calls are on their way. A runner that is killed at any moment finds here what it owes, and reports it once.
 *
 * Every change is written at once: temporary file, fsync, rename. Nothing of a chat is in it, only ids, names of models and numbers.
 */
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeSync } from 'node:fs'
import { dirname } from 'node:path'
import type { SpendWork } from '@nexgile/platform-client'
import type { RunnerSpendState, SpendPayer } from '@nexgile/platform-client/internal'
import type { UsedTokens } from './measure.ts'

export interface Who {
  payer: SpendPayer
  work: SpendWork
}

export interface KeptPurse extends Who {
  id: string
  /** Millionths of a dollar that reports said. */
  used: number
}

export interface ModelUse {
  tokens: UsedTokens
  /** Millionths of a dollar. */
  cost: number
  priced: boolean
}

/** What the calls of one agent used since its last report. */
export interface KeptUse extends Who {
  /** Null: no budget held for it. */
  purse: string | null
  /** The chat that the agent works for, when it still is one. */
  sessionId: string | null
  connectionKind: 'byok' | 'platform'
  models: Record<string, ModelUse>
}

/** A call on its way: what it used in any case, if nobody hears how it ended. */
export interface KeptCall {
  agent: string
  model: string
  tokens: UsedTokens
  cost: number
  priced: boolean
  use: Omit<KeptUse, 'models'>
}

interface Kept {
  version: 1
  purses: KeptPurse[]
  uses: Record<string, KeptUse>
  calls: Record<string, KeptCall>
  /** The last reports that were counted: one that is sent again after a crash counts once. */
  reports: string[]
  /** What was reported from here of a chat whose engine may still count it in its next turn. */
  early: Record<string, { tokens: UsedTokens; cost: number }>
  /** What the platform said last (`spend` of its heartbeat answer); null: nothing yet, or that it keeps no budgets. */
  state: RunnerSpendState | null
}

/** Which part of what was measured a report holds: all of it, what one model used, or that many millionths of a dollar. */
export type Replaces = 'all' | { model: string } | number

const REPORTS_KEPT = 200
const empty = (): Kept => ({ version: 1, purses: [], uses: {}, calls: {}, reports: [], early: {}, state: null })
/** What was measured of a turn that is over: the agent's id with that of its report. */
const asideOf = (agent: string, note: string): string => `${agent}#${note}`
/** The agent of a use, and whether the report of that turn is on its way. */
export const agentOf = (key: string): { agent: string; isAside: boolean } => {
  const at = key.indexOf('#')
  return at < 0 ? { agent: key, isAside: false } : { agent: key.slice(0, at), isAside: true }
}
export const NO_TOKENS: UsedTokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
export const addTokens = (a: UsedTokens, b: UsedTokens): UsedTokens => ({
  input: a.input + b.input,
  output: a.output + b.output,
  cacheRead: a.cacheRead + b.cacheRead,
  cacheWrite: a.cacheWrite + b.cacheWrite,
  ...(a.cacheWriteLong || b.cacheWriteLong ? { cacheWriteLong: (a.cacheWriteLong ?? 0) + (b.cacheWriteLong ?? 0) } : {}),
  ...(a.searchUsd || b.searchUsd ? { searchUsd: (a.searchUsd ?? 0) + (b.searchUsd ?? 0) } : {}),
})
export const costOfUse = (use: Pick<KeptUse, 'models'>): number => Object.values(use.models).reduce((sum, one) => sum + one.cost, 0)

export class SpendBook {
  private kept: Kept = empty()

  constructor(
    private readonly file: string,
    private readonly unreadable: (reason: string) => void = () => {},
  ) {
    if (!existsSync(file)) return
    try {
      const read = JSON.parse(readFileSync(file, 'utf8')) as Partial<Kept>
      if (read.version !== 1 || !Array.isArray(read.purses) || typeof read.uses !== 'object' || typeof read.calls !== 'object' || !Array.isArray(read.reports)) throw new Error('not a book')
      this.kept = { version: 1, purses: read.purses, uses: read.uses ?? {}, calls: read.calls ?? {}, reports: read.reports, early: read.early ?? {}, state: read.state ?? null }
    } catch (error) {
      // What it held is not lost: the platform counts what a purse was granted and nobody reported
      this.unreadable(error instanceof Error ? error.message.slice(0, 120) : 'unreadable')
      try {
        renameSync(file, `${file}.corrupt`)
      } catch {
        // gone already
      }
    }
  }

  state(): RunnerSpendState | null {
    return this.kept.state
  }

  keepState(state: RunnerSpendState): void {
    if (this.kept.state?.budgets === state.budgets && this.kept.state.version === state.version) return
    this.kept.state = { budgets: state.budgets, version: state.version }
    this.write()
  }

  purses(): readonly KeptPurse[] {
    return this.kept.purses
  }

  uses(): ReadonlyArray<[string, KeptUse]> {
    return Object.entries(this.kept.uses)
  }

  calls(): ReadonlyArray<[string, KeptCall]> {
    return Object.entries(this.kept.calls)
  }

  use(agent: string): KeptUse | undefined {
    return this.kept.uses[agent]
  }

  /** The turn `note` of this agent is over: what was measured until now waits for its report, apart from what the agent uses next. */
  putAside(agent: string, note: string): void {
    const use = this.kept.uses[agent]
    if (!use) return
    delete this.kept.uses[agent]
    this.kept.uses[asideOf(agent, note)] = use
    this.write()
  }

  /** What was measured from this purse and is in no report yet. */
  measuredFrom(purse: string): number {
    return Object.values(this.kept.uses).reduce((sum, use) => sum + (use.purse === purse ? costOfUse(use) : 0), 0)
  }

  usedFrom(purse: string): number {
    return this.kept.purses.find(({ id }) => id === purse)?.used ?? 0
  }

  open(purse: KeptPurse): void {
    this.kept.purses.push(purse)
    this.write()
  }

  close(purse: string): void {
    this.kept.purses = this.kept.purses.filter(({ id }) => id !== purse)
    this.write()
  }

  begin(id: string, call: KeptCall): void {
    this.kept.calls[id] = call
    this.write()
  }

  /** The call is over. `used` null: it never reached the model, and cost nothing. */
  end(id: string, used: ModelUse | null): void {
    const call = this.kept.calls[id]
    if (!call) return
    delete this.kept.calls[id]
    if (used) this.add(call.agent, call.use, call.model, used)
    this.write()
  }

  private add(agent: string, whose: Omit<KeptUse, 'models'>, model: string, used: ModelUse): void {
    const use = (this.kept.uses[agent] ??= { ...whose, models: {} })
    // What was measured without a purse gets the one that is there now
    use.purse ??= whose.purse
    const had = use.models[model]
    use.models[model] = { tokens: addTokens(had?.tokens ?? NO_TOKENS, used.tokens), cost: (had?.cost ?? 0) + used.cost, priced: used.priced && (had?.priced ?? true) }
  }

  isReported(report: string): boolean {
    return this.kept.reports.includes(report)
  }

  /**
   * A report holds what was measured of this agent (`all`), or that much of it, and takes its place in the purse. Counted once for each report, however often
   * it is said again after a crash.
   */
  report(report: string, r: { agent: string | null; note?: string; purse: string | null; cost: number; replaces: Replaces }): void {
    if (this.isReported(report)) return
    this.kept.reports = [...this.kept.reports, report].slice(-REPORTS_KEPT)
    const purse = this.kept.purses.find(({ id }) => id === r.purse)
    if (purse) purse.used += r.cost
    if (r.agent !== null && r.replaces === 'all') {
      delete this.kept.uses[r.note === undefined ? r.agent : asideOf(r.agent, r.note)]
      delete this.kept.early[agentOf(r.agent).agent]
    } else if (r.agent !== null && typeof r.replaces === 'object') this.takeEarly(r.agent, r.replaces.model)
    else if (r.agent !== null) this.lessen(r.agent, r.replaces as number)
    this.write()
  }

  /** What one model used is reported from here, before the engine said anything. */
  private takeEarly(agent: string, model: string): void {
    const use = this.kept.uses[agent]
    const one = use?.models[model]
    if (!use || !one) return
    const { [model]: _taken, ...others } = use.models
    if (Object.keys(others).length > 0) use.models = others
    else delete this.kept.uses[agent]
    const chat = agentOf(agent).agent
    if (use.sessionId !== chat) return
    const had = this.kept.early[chat]
    this.kept.early[chat] = { tokens: addTokens(had?.tokens ?? NO_TOKENS, one.tokens), cost: (had?.cost ?? 0) + one.cost }
  }

  /**
   * An engine that counts a whole chat (Claude's) names with its next turn also what a turn before it used that was broken off, and that was reported from
   * here meanwhile. Whether it does shows in the amount: more than its own calls used, by about that much.
   */
  reportedEarly(agent: string, cost: number, note: string): { tokens: UsedTokens; cost: number } | null {
    const early = this.kept.early[agent]
    const use = this.kept.uses[asideOf(agent, note)]
    return early && early.cost > 0 && cost - (use ? costOfUse(use) : 0) > early.cost / 2 ? early : null
  }

  private lessen(agent: string, by: number): void {
    const use = this.kept.uses[agent]
    if (!use) return
    const whole = costOfUse(use)
    if (by >= whole) {
      delete this.kept.uses[agent]
      return
    }
    const left = (whole - by) / whole
    for (const one of Object.values(use.models)) {
      const { tokens } = one
      one.cost = Math.round(one.cost * left)
      one.tokens = { input: Math.round(tokens.input * left), output: Math.round(tokens.output * left), cacheRead: Math.round(tokens.cacheRead * left), cacheWrite: Math.round(tokens.cacheWrite * left) }
    }
  }

  /** The runner was gone: calls that nobody heard the end of count with what is certain. */
  settleCalls(): number {
    const calls = this.calls()
    for (const [, call] of calls) this.add(call.agent, call.use, call.model, { tokens: call.tokens, cost: call.cost, priced: call.priced })
    this.kept.calls = {}
    if (calls.length > 0) this.write()
    return calls.length
  }

  /** The organisation keeps no budgets any more. */
  forget(): void {
    this.kept = empty()
    try {
      if (existsSync(this.file)) unlinkSync(this.file)
    } catch {
      this.write()
    }
  }

  private write(): void {
    mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 })
    const tmp = `${this.file}.tmp`
    const fd = openSync(tmp, 'w', 0o600)
    try {
      writeSync(fd, JSON.stringify(this.kept))
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
    renameSync(tmp, this.file)
  }
}
