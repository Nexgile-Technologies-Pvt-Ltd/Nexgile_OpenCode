/** Gives cases to a load installation at a fixed rate, and says yes in the name of a person (SHP-5). */
import { paced } from '../driver/pace.ts'
import { Tally } from '../driver/stats.ts'
import { EVERY_WAITS, invoiceOf, letterOf } from './cases.ts'
import type { Installation } from './installation.ts'
import { openRuns } from './measure.ts'

export interface Given {
  /** The cases for which the API said that it takes them, once each. */
  accepted: Set<string>
  /** From the request to the answer of the API, in milliseconds. */
  startMs: number[]
  tally: Tally
  /** Starts that did not leave, because too many had no answer yet. */
  skipped: number
}

export interface GiveOptions {
  ratePerSecond: number
  count: number
  /** Part of the case's name, so two loads on one installation have cases of their own. */
  run?: string
  workflow?: 'refund' | 'refund-of-others' | 'waits' | 'old-letter'
  /** Every so many cases one is given twice, as a caller does that got no answer. 0: none. */
  twiceEvery?: number
  maxInFlight?: number
  signal?: AbortSignal
}

/** A start is repeated after "too many" and after an answer that did not come, with the same case: so nothing starts twice. */
const TRIES = 8

export async function giveCases(installation: Installation, { ratePerSecond, count, run = '', workflow = 'refund', twiceEvery = 20, maxInFlight = 400, signal }: GiveOptions): Promise<Given> {
  const given: Given = { accepted: new Set(), startMs: [], tally: new Tally(), skipped: 0 }
  const start = async (invoiceId: string): Promise<void> => {
    for (let attempt = 1; attempt <= TRIES; attempt++) {
      const from = performance.now()
      const answer = await installation
        .call('program', 'POST', `/workflows/${workflow}/runs`, { input: { invoiceId, letter: letterOf(invoiceId) } })
        .catch((err: unknown) => ({ status: 0, body: err instanceof Error ? err.message : String(err) }))
      if (answer.status === 201 || answer.status === 200) {
        given.startMs.push(performance.now() - from)
        given.accepted.add(invoiceId)
        given.tally.add((answer.body as { isNew: boolean }).isNew ? 'started' : 'was there already')
        return
      }
      given.tally.add(`answer ${answer.status}`, JSON.stringify(answer.body))
      if (answer.status !== 0 && answer.status !== 429 && answer.status < 500) return
      await Bun.sleep(250 * 2 ** (attempt - 1) * (0.5 + Math.random()))
    }
    given.tally.add('given up')
  }
  const outcome = await paced({ ratePerSecond, durationMs: (count / ratePerSecond) * 1000 + 0.001, maxInFlight, ...(signal && { signal }) }, async (index) => {
    const invoiceId = invoiceOf(index + 1, run)
    await (twiceEvery > 0 && index % twiceEvery === 0 ? Promise.all([start(invoiceId), start(invoiceId)]) : start(invoiceId))
  })
  given.skipped = outcome.skipped
  return given
}

/** Says yes to each approval that has waited `afterMs`, until it is stopped. The person is not the one who made the key of the starts. */
export class Approver {
  readonly tally = new Tally()
  private readonly stopped = new AbortController()
  private readonly loop: Promise<void>
  /** All that is older has its answer, or waits for ever: thousands of those are not looked at twice a second. */
  private from = new Date(0)

  constructor(
    private readonly installation: Installation,
    private readonly afterMs: number,
    /** The cases of this workflow go on waiting. */
    private readonly notOf = '',
  ) {
    this.loop = this.run()
  }

  private async run(): Promise<void> {
    while (!this.stopped.signal.aborted) {
      const from = performance.now()
      const open = await this.waiting()
      const tookMs = performance.now() - from
      for (let at = 0; at < open.length; at += 5) {
        await Promise.all(
          open.slice(at, at + 5).map(async ({ id }) => {
            const { status, body } = await this.installation.call('lead', 'POST', `/approvals/${id}/decide`, { answer: 'yes' }).catch((err: unknown) => ({ status: 0, body: String(err) }))
            this.tally.add(status === 200 ? 'yes' : `answer ${status}`, status === 200 ? undefined : JSON.stringify(body))
          }),
        )
      }
      // with thousands that wait, a look takes some time of the database: at most a fiftieth of it is for this
      if (open.length < 50) await Bun.sleep(Math.min(5_000, Math.max(500, 50 * tookMs)))
    }
  }

  /** Nobody while the database is away. A login that was closed throws at once, and gives no promise that fails. */
  private async waiting(): Promise<Array<{ id: string }>> {
    const until = new Date(Date.now() - this.afterMs)
    try {
      const rows = await this.installation.owner<Array<{ id: string; since: Date }>>`
        select id, created_at as since from approvals a where state = 'open' and created_at between ${this.from} and ${until}
          and not exists (select 1 from runs r where r.area_id = a.area_id and r.id = a.run_id and r.workflow = ${this.notOf}) order by created_at limit 50`
      // one of the breaks is a program whose clock is five minutes behind: what it writes looks older than it is
      this.from = new Date((rows[0]?.since ?? until).getTime() - 6 * 60_000)
      return rows
    } catch {
      return []
    }
  }

  async stop(): Promise<void> {
    this.stopped.abort()
    await this.loop
  }
}

/** Waits until no run is open. Answers how many still are, when the time is over. */
export async function untilQuiet(installation: Installation, atMostMs: number): Promise<number> {
  const end = performance.now() + atMostMs
  for (;;) {
    const open = await openRuns(installation.owner)
    if (open === 0 || performance.now() > end) return open
    await Bun.sleep(1_000)
  }
}

/** Of `count` cases, how many wait for a person. */
export const waiting = (count: number): number => Math.floor(count / EVERY_WAITS)
