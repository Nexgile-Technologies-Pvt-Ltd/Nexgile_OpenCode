/**
 * The waits of all runs of this process behind one timer and one connection: a thousand waiting runs cost one small query
 * a second, and no query and no timer of their own.
 */
import { Client } from 'pg'
import type { Clock } from '../contracts/index.ts'
import type { EngineTables, WaitDecision } from './tables.ts'
import { SIGNAL_CHANNEL } from './tables.ts'

interface Waiter {
  runId: string
  signalName: string | null
  until: number | null
  /** How often the database was asked whether it is over. */
  looks: number
  /** It is asked now. */
  isLooking: boolean
  wake(): void
}

/** The longest a timer of the engine runs: a jump of the clock is seen after this time at the latest. */
const LONGEST_NAP_MS = 60_000

export class Waits {
  private readonly waiters = new Set<Waiter>()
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
  ) {}

  /** Waits for the signal or the deadline. A canceled run ends it with the reason of `canceled`. */
  async wait(input: { runId: string; waitKey: string; signalName: string | null; until: Date | null }, canceled: AbortSignal): Promise<WaitDecision> {
    let wake = () => {}
    const waiter: Waiter = { runId: input.runId, signalName: input.signalName, until: input.until?.getTime() ?? null, looks: 0, isLooking: true, wake: () => wake() }
    const stop = () => wake()
    canceled.addEventListener('abort', stop, { once: true })
    this.waiters.add(waiter)
    try {
      await this.tables.openWait(input.runId, input.waitKey, input.signalName, input.until)
      for (;;) {
        // Before the look at the database, so that a signal that comes meanwhile is not lost
        const woken = new Promise<void>((resolve) => {
          wake = resolve
        })
        if (canceled.aborted) throw canceled.reason
        const decision = await this.tables.decideWait(input.runId, input.waitKey, this.overdue(waiter))
        if (decision) return decision
        if (canceled.aborted) throw canceled.reason
        this.plan()
        waiter.isLooking = false
        await woken
        waiter.isLooking = true
        waiter.looks++
      }
    } finally {
      this.waiters.delete(waiter)
      canceled.removeEventListener('abort', stop)
    }
  }

  /** What a run waits for, or null while the database is asked about one of its waits. */
  of(runId: string): Array<{ signal: string | null; until: Date | null; looks: number }> | null {
    const mine = [...this.waiters].filter((waiter) => waiter.runId === runId)
    return mine.some((waiter) => waiter.isLooking || this.overdue(waiter)) ? null : mine.map(({ signalName, until, looks }) => ({ signal: signalName, until: until === null ? null : new Date(until), looks }))
  }

  /** Looks at once: somebody has set the clock, and a deadline can be over by now. */
  lookNow(): void {
    if (this.looking || this.stopped) return
    clearTimeout(this.timer)
    void this.look()
  }

  get size(): number {
    return this.waiters.size
  }

  private overdue(waiter: Waiter): boolean {
    return waiter.until !== null && waiter.until <= this.clock.now().getTime()
  }

  /** Sets the one timer to the next deadline, and to the next look at the latest. */
  private plan(): void {
    if (this.stopped || this.looking) return
    const now = this.clock.now().getTime()
    let nap = Math.min(this.lookEveryMs, LONGEST_NAP_MS)
    for (const { until } of this.waiters) if (until !== null) nap = Math.min(nap, Math.max(until - now, 1))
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
      for (const waiter of this.waiters) if (this.overdue(waiter)) waiter.wake()
      const named = [...this.waiters].filter((w) => w.signalName !== null)
      if (named.length > 0) {
        const there = new Set((await this.tables.runsWithSignals([...new Set(named.map((w) => w.runId))])).map((s) => `${s.runId}\n${s.name}`))
        for (const waiter of named) if (there.has(`${waiter.runId}\n${waiter.signalName}`)) waiter.wake()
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
      for (const waiter of this.waiters) if (waiter.runId === payload) waiter.wake()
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
