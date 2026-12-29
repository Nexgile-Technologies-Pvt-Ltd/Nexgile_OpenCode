/**
 * The tests of a package, run again because the models of an area are other ones now (CNX-2, docs/agents/models.md#whose-tests-have-to-run-again).
 * Somebody of the area presses a button, the Runtime asks Studio, and Studio orders them for an area for tests of this same Runtime. The order has the
 * id under which they were asked for. So whoever runs it finds here with the models of which area: Studio does not hear of that area, and an order that
 * nobody here has asked for never gets its models.
 */
import type { ModelInTests } from '@nexgile/agent-spec/test-report'
import type { StudioLinkTestsTaken, StudioLinkTestsWanted } from '@nexgile/agent-spec/studio-link'
import type { Clock, Json } from '../contracts/index.ts'
import { addAreaEvent } from '../record/index.ts'
import { areaOfAskedTests, askTests, type AskedTestsRow, type AskedTestsState, deleteOldAskedTests, endedAskedTests, type EndedTestsRow, moveAskedTests, newestAskedTests, type Store } from '../store/index.ts'
import { StudioAway, StudioRefused } from './client.ts'

const MINUTE = 60_000
/** After so long without a word nobody works on them any more. Studio takes an order back that nobody took in 15 minutes, and gives one whose program ended to the next one after two. */
const PATIENCE: Partial<Record<AskedTestsState, number>> = { asking: MINUTE, waiting: 20 * MINUTE, running: 10 * MINUTE }
const OPEN = ['asking', 'waiting', 'running'] as const
const KEEP_MS = 90 * 24 * 60 * MINUTE
/** With so many tests somebody can compare models. */
const MOST_ENDED = 200

/** `asking` is part of `waiting` for people. */
export interface AskedTestsNow extends Omit<AskedTestsRow, 'state'> {
  state: Exclude<AskedTestsState, 'asking'>
}

export type AskResult = { kind: 'asked'; asked: AskedTestsNow } | { kind: 'refused'; why: string; message: string | null }

/** How the tests ran. `byModel`: what each model and each agent did in them. `not_run`: `why` is a word, `message` a sentence for people. */
export type TestsEnd =
  | { state: 'passed' | 'failed'; testedVersion: string; testedDigest: string; models: Json; tests: number; testsRight: number; byModel?: ModelInTests[] }
  | { state: 'not_run'; why: string; message: string | null }

export interface WantedTestsOptions {
  store: Store
  clock: Clock
  /** Asks Studio. Null: this Runtime is not connected with one. */
  ask(wanted: StudioLinkTestsWanted): Promise<StudioLinkTestsTaken | null>
}

const isLost = ({ state, seenAt }: Pick<AskedTestsRow, 'state' | 'seenAt'>, now: Date): boolean => now.getTime() - seenAt.getTime() > (PATIENCE[state] ?? Number.POSITIVE_INFINITY)

function shown(row: AskedTestsRow, now: Date): AskedTestsNow {
  if (isLost(row, now)) return { ...row, state: 'not_run', why: row.state === 'running' ? 'lost' : 'not_taken', message: null, endedAt: row.seenAt }
  return { ...row, state: row.state === 'asking' ? 'waiting' : row.state }
}

export class WantedTests {
  constructor(private readonly options: WantedTestsOptions) {}

  /** The ones that somebody asked for last, by their package. */
  async of(area: string): Promise<Map<string, AskedTestsNow>> {
    const rows = await this.options.store.inArea(area, newestAskedTests, 'asked_tests.newest')
    const now = this.options.clock.now()
    return new Map(rows.map((row) => [row.package, shown(row, now)]))
  }

  /** Those that ended with a report, the newest first: whoever tries one model after the other compares all of them. */
  reported(area: string): Promise<EndedTestsRow[]> {
    return this.options.store.inArea(area, (tx) => endedAskedTests(tx, MOST_ENDED), 'asked_tests.reported')
  }

  /** `release`: the one that is active in the area. `place`: the area for tests. Pressed twice, they run once. */
  async ask(area: string, { release, place, by }: { release: { package: string; version: string; digest: string }; place: string; by: string }): Promise<AskResult> {
    const { store, clock, ask } = this.options
    const [id, at] = [Bun.randomUUIDv7(), clock.now()]
    const { package: name, version, digest } = release
    const asked = await store.inArea(area, async (tx) => {
      const before = (await newestAskedTests(tx)).find((row) => row.package === name)
      if (before && isLost(before, at)) await moveAskedTests(tx, before.id, OPEN, { state: 'not_run', at, why: before.state === 'running' ? 'lost' : 'not_taken' })
      const row = await askTests(tx, { id, package: name, version, releaseDigest: digest, place, askedBy: by, askedAt: at })
      if (!row) return null
      await addAreaEvent(tx, clock, { type: 'tests.asked', v: 1, actor: { kind: 'person', id: by }, details: { tests: id, package: name, version, digest, place } })
      await deleteOldAskedTests(tx, new Date(at.getTime() - KEEP_MS))
      return row
    }, 'asked_tests.ask')
    if (!asked) return { kind: 'refused', why: 'tests_running', message: null }
    const { problem, message = null } = await ask({ id, package: name, version, digest, area: place }).then((taken) => taken ?? { problem: 'not_connected' }, (error: unknown): StudioLinkTestsTaken => {
      // the order can be there all the same. Then it finds its row, and goes on
      if (error instanceof StudioAway) return { problem: 'studio_away' }
      if (error instanceof StudioRefused) return { problem: error.code === 'not_found' ? 'studio_too_old' : error.code }
      throw error
    })
    if (problem !== null) {
      await store.inArea(area, (tx) => moveAskedTests(tx, id, ['asking'], { state: 'not_run', at: clock.now(), why: problem, message }), 'asked_tests.refused')
      return { kind: 'refused', why: problem, message }
    }
    // a program can have begun already
    await store.inArea(area, (tx) => moveAskedTests(tx, id, ['asking'], { state: 'waiting', at: clock.now() }), 'asked_tests.taken')
    return { kind: 'asked', asked: { ...asked, state: 'waiting' } }
  }

  // ── for whoever runs them ──────────────────────────────────────────────────

  /** With the models of which area this order runs. Null: nobody here has asked for it. */
  areaOf(order: string): Promise<string | null> {
    return this.options.store.asAdministrator((tx) => areaOfAskedTests(tx, order), 'asked_tests.area')
  }

  /** They run. Said again every minute, because a program can be killed. */
  async runs(area: string, order: string): Promise<void> {
    await this.options.store.inArea(area, (tx) => moveAskedTests(tx, order, [...OPEN, 'not_run'], { state: 'running', at: this.options.clock.now() }), 'asked_tests.runs')
  }

  async ended(area: string, order: string, end: TestsEnd): Promise<void> {
    const { store, clock } = this.options
    await store.inArea(area, async (tx) => {
      if (!(await moveAskedTests(tx, order, [...OPEN, 'not_run'], { ...end, at: clock.now() }))) return
      await addAreaEvent(tx, clock, { type: 'tests.ended', v: 1, actor: { kind: 'system' }, details: { tests: order, state: end.state, ...(end.state === 'not_run' ? { why: end.why } : { version: end.testedVersion, digest: end.testedDigest }) } })
    }, 'asked_tests.ended')
  }
}
