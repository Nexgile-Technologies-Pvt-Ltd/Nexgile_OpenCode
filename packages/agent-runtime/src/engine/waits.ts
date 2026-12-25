/**
 * The waits of all runs in the memory of this process behind one timer and one connection: a thousand waiting runs cost one small query
 * a second, and no query and no timer of their own. A run that waits for long is held here for a moment, and then leaves (aside.ts).
 */
import { Client } from 'pg'
import type { Clock } from '../contracts/index.ts'
import type { EngineTables, WaitDecision } from './tables.ts'
import { SIGNAL_CHANNEL } from './tables.ts'

interface Waiter {
  runId: string
  signalName: string | null
  /** For a signal that is for everybody who waits for this name: the waits that whoever waits here had before. Null: it is for one wait. */
  hadBy: readonly string[] | null
  until: number | null
  /** How often the database was asked whether it is over. */
  looks: number
  /** Since when it only waits, on the clock of the process. Undefined while the database is asked. */
  since: number | undefined
  /** Ends the wait for now: with null, the database is asked again. */
  go(decision: WaitDecision | null): void
}

/** The longest a timer of the engine runs: a jump of the clock is seen after this time at the latest. */
const LONGEST_NAP_MS = 60_000

export class Waits {
  /** By the run. */
  private readonly waiters = new Map<string, Set<Waiter>>()
  /** Runs that do not move, because it is being decided whether they leave. */
  private readonly held = new Set<string>()
  private timer: ReturnType<typeof setTimeout> | undefined
  private timerAt = Infinity
  private listener: Client | undefined
  private looking = false
  private stopped = false

  constructor(
    private readonly tables: EngineTables,
    private readonly clock: Clock,
    private readonly databaseUrl: string,
    private readonly lookEveryMs: number,
    private readonly workerId: string,
  ) {}

  /** Waits for the signal or the deadline. A canceled run ends it with the reason of `canceled`. */
  async wait(input: { runId: string; waitKey: string; signalName: string | null; hadBy: readonly string[] | null; until: Date | null }, canceled: AbortSignal): Promise<WaitDecision> {
    const waiter: Waiter = { runId: input.runId, signalName: input.signalName, hadBy: input.hadBy, until: input.until?.getTime() ?? null, looks: 0, since: undefined, go: () => {} }
    const stop = () => this.wake(waiter)
    canceled.addEventListener('abort', stop, { once: true })
    this.add(waiter)
    try {
      await this.tables.openWait(input.runId, input.waitKey, input.signalName, input.until)
      for (;;) {
        // Before the look at the database, so that a signal that comes meanwhile is not lost
        const woken = new Promise<WaitDecision | null>((resolve) => {
          waiter.go = resolve
        })
        if (canceled.aborted) throw canceled.reason
        const decision = await this.tables.decideWait(input.runId, input.waitKey, { overdue: this.overdue(waiter), hadBy: input.hadBy, workerId: this.workerId })
        if (decision) {
          if (decision.kind === 'signal' && input.hadBy) this.wakeOthers(waiter)
          return decision
        }
        if (canceled.aborted) throw canceled.reason
        this.plan(waiter)
        waiter.since = performance.now()
        const told = await woken
        if (told) return told
        waiter.since = undefined
        waiter.looks++
      }
    } finally {
      this.remove(waiter)
      canceled.removeEventListener('abort', stop)
    }
  }

  private add(waiter: Waiter): void {
    const mine = this.waiters.get(waiter.runId)
    if (mine) mine.add(waiter)
    else this.waiters.set(waiter.runId, new Set([waiter]))
  }

  private remove(waiter: Waiter): void {
    const mine = this.waiters.get(waiter.runId)
    if (mine?.delete(waiter) && mine.size === 0) this.waiters.delete(waiter.runId)
  }

  private wake(waiter: Waiter): void {
    if (!this.held.has(waiter.runId)) waiter.go(null)
  }

  /** A signal that is for them too counts as taken from now on, so no later look would find it for them. */
  private wakeOthers({ runId, signalName }: Waiter): void {
    for (const other of this.waiters.get(runId) ?? []) if (other.hadBy && other.signalName === signalName) this.wake(other)
  }

  private *all(): Iterable<Waiter> {
    for (const mine of this.waiters.values()) yield* mine
  }

  /** The runs of which every wait has lasted for `ms` and lasts for as long again, as far as its deadline says. */
  *still(ms: number): Iterable<string> {
    const [since, until] = [performance.now() - ms, this.clock.now().getTime() + ms]
    for (const [runId, mine] of this.waiters) {
      if (!this.held.has(runId) && [...mine].every((waiter) => waiter.since !== undefined && waiter.since <= since && (waiter.until === null || waiter.until > until))) yield runId
    }
  }

  /** Nothing wakes the waits of this run, until `goOn` or `leave`. */
  hold(runId: string): void {
    this.held.add(runId)
  }

  /** The run stays here. What would have woken it meanwhile is looked at now. */
  goOn(runId: string): void {
    this.held.delete(runId)
    for (const waiter of this.waiters.get(runId) ?? []) {
      waiter.since = undefined
      waiter.go(null)
    }
  }

  /** No program holds the run any more. */
  leave(runId: string): void {
    this.held.delete(runId)
    for (const waiter of this.waiters.get(runId) ?? []) waiter.go({ kind: 'elsewhere' })
  }

  /** What a run waits for, or null while the database is asked about one of its waits. */
  of(runId: string): Array<{ signal: string | null; until: Date | null; looks: number }> | null {
    const mine = [...(this.waiters.get(runId) ?? [])]
    return mine.some((waiter) => waiter.since === undefined || this.overdue(waiter)) ? null : mine.map(({ signalName, until, looks }) => ({ signal: signalName, until: until === null ? null : new Date(until), looks }))
  }

  /** Looks at once: somebody has set the clock, and a deadline can be over by now. */
  lookNow(): void {
    if (this.looking || this.stopped) return
    clearTimeout(this.timer)
    void this.look()
  }

  private overdue(waiter: Waiter): boolean {
    return waiter.until !== null && waiter.until <= this.clock.now().getTime()
  }

  /** Sets the one timer to the next deadline, and to the next look at the latest. With a `waiter`, only this one is new since the last time. */
  private plan(waiter?: Waiter): void {
    if (this.stopped || this.looking) return
    const now = this.clock.now().getTime()
    let nap = Math.min(this.lookEveryMs, LONGEST_NAP_MS)
    for (const { until } of waiter && this.timer ? [waiter] : this.all()) if (until !== null) nap = Math.min(nap, Math.max(until - now, 1))
    const at = performance.now() + nap
    if (this.timer && this.timerAt <= at + 1) return
    clearTimeout(this.timer)
    this.timerAt = at
    this.timer = setTimeout(() => void this.look(), nap)
  }

  private async look(): Promise<void> {
    this.timer = undefined
    this.looking = true
    try {
      for (const waiter of this.all()) if (this.overdue(waiter)) this.wake(waiter)
      const named = [...this.all()].filter((w) => w.signalName !== null)
      if (named.length > 0) {
        const there = new Set((await this.tables.runsWithSignals([...new Set(named.map((w) => w.runId))])).map((s) => `${s.runId}\n${s.name}`))
        for (const waiter of named) if (there.has(`${waiter.runId}\n${waiter.signalName}`)) this.wake(waiter)
      }
      if (!this.listener) await this.listen()
    } catch {
      // The database is away: the next look tries again
    } finally {
      this.looking = false
      if (this.waiters.size > 0) this.plan()
    }
  }

  /** Listens for signals, so that a run goes on at once. Behind a pooler that cannot do it, the looks are enough. */
  async listen(): Promise<void> {
    const client = new Client({ connectionString: this.databaseUrl, application_name: 'agent-engine-signals' })
    const lost = () => {
      if (this.listener === client) this.listener = undefined
      void client.end().catch(() => {})
    }
    client.on('error', lost)
    client.on('end', lost)
    client.on('notification', ({ payload }) => {
      for (const waiter of this.waiters.get(payload ?? '') ?? []) this.wake(waiter)
    })
    await client.connect()
    await client.query(`listen ${SIGNAL_CHANNEL}`)
    if (this.stopped) return lost()
    this.listener = client
  }

  async stop(): Promise<void> {
    this.stopped = true
    clearTimeout(this.timer)
    this.waiters.clear()
    const client = this.listener
    this.listener = undefined
    await client?.end().catch(() => {})
  }
}
