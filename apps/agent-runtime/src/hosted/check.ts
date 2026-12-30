/**
 * Whether a hosted Runtime works, seen from inside (RDY-8, docs/agents/hosted-runtime.md#uptime): once a minute somebody outside asks for one small run, which goes the same way as every other run and asks no
 * model. It has an area of its own, `nexgile-check`, which the administrators of the customer see, and in which nothing of the customer lies.
 *
 * - **The customer decides.** Whoever takes the package out of the area, stops it there, or has filled the storage gets `none`: then the page of sign-in and the health count alone.
 * - **It is one run**, also when both places ask at the same moment.
 */
import { getActiveRelease, getRun, type Kept, wasPackageActive } from '@nexgile/agent-runtime/store'
import { errorWords, type Log } from '../log.ts'
import type { Program } from '../program.ts'
import { CHECK_ARCHIVE, CHECK_DIGEST, CHECK_VERSION } from './check-release.ts'
import { CHECK_AREA } from './settings.ts'

const PACKAGE = 'nexgile-check'
const WORKFLOW = 'check'
/** As who starts it, in the record of the area. */
const BY = 'Nexgile'
/** Whoever asks waits no longer than this. */
const ANSWER_MS = 8_000
/** One that worked so short a time ago is the answer for the other place too. */
const SAME_MS = 30_000
const LOOK_MS = 50

export interface CheckAnswer {
  check: 'passed' | 'failed' | 'none'
  /** How long the run took. Null: there was none. */
  ms: number | null
}
const NONE: CheckAnswer = { check: 'none', ms: null }
/** Refusals that are no fault of the Runtime. */
const NOT_OURS: ReadonlySet<string> = new Set(['no_such_workflow', 'runtime_full', 'budget_over'])

export class HostedCheck {
  private asking: Promise<CheckAnswer> | null = null
  private last: { answer: CheckAnswer; at: number } | null = null
  /** The programs in which it was looked whether the package is there. */
  private readonly prepared = new WeakMap<Program, Promise<void>>()

  constructor(private readonly log: Log) {}

  /** `program`: as it runs now. */
  ask(program: Program): Promise<CheckAnswer> {
    const { last } = this
    if (last?.answer.check === 'passed' && performance.now() - last.at < SAME_MS) return Promise.resolve(last.answer)
    return (this.asking ??= this.run(program)
      .catch((err: unknown): CheckAnswer => {
        this.log.warn('hosted_check_failed', errorWords(err))
        return { check: 'failed', ms: null }
      })
      .then((answer) => {
        this.last = { answer, at: performance.now() }
        return answer
      })
      .finally(() => (this.asking = null)))
  }

  /** Its run is over, so the Runtime can be stopped without one that is half done. */
  async settled(): Promise<void> {
    await this.asking
  }

  private async run(program: Program): Promise<CheckAnswer> {
    await this.prepare(program)
    const { starts, stops, store } = program.runtime
    if ((await stops.open(CHECK_AREA)).some(({ covers }) => HOLDS_ALL.has(covers))) return NONE
    const began = performance.now()
    const numbers = Array.from({ length: 5 }, () => Math.floor(Math.random() * 1000))
    const started = await starts.start({ areaId: CHECK_AREA, package: PACKAGE, workflow: WORKFLOW, input: { look: Bun.randomUUIDv7(), numbers }, by: { kind: 'api', id: BY } })
    if (started.kind === 'refused') {
      if (NOT_OURS.has(started.reason)) return NONE
      this.log.warn('hosted_check_failed', { reason: started.reason })
      return { check: 'failed', ms: null }
    }
    for (;;) {
      const run = await store.inArea(CHECK_AREA, (tx) => getRun(tx, started.runId), 'hosted.check')
      const ms = Math.round(performance.now() - began)
      if (run?.endedAt) return { check: run.state === 'done' && isSum(run.output, numbers) ? 'passed' : 'failed', ms }
      if (ms > ANSWER_MS) {
        this.log.warn('hosted_check_failed', { run: started.runId, state: run?.state ?? 'deleted' })
        return { check: 'failed', ms }
      }
      await Bun.sleep(LOOK_MS)
    }
  }

  /** Installs the package once, and a newer version of it. What somebody took out does not come back by itself. */
  private prepare(program: Program): Promise<void> {
    const work = this.prepared.get(program) ?? this.install(program)
    this.prepared.set(program, work)
    // it is tried again with the next run
    work.catch(() => this.prepared.delete(program))
    return work
  }

  private async install({ runtime: { store, releases } }: Program): Promise<void> {
    const isWanted = await store.inArea(CHECK_AREA, async (tx) => (await getActiveRelease(tx, PACKAGE)) !== null || !(await wasPackageActive(tx, PACKAGE)), 'hosted.check')
    if (!isWanted) return
    const actor = { kind: 'system' as const }
    const installed = await releases.install({ areaId: CHECK_AREA, archive: Uint8Array.from(Buffer.from(CHECK_ARCHIVE, 'base64')), expected: CHECK_DIGEST, actor, from: 'Nexgile' })
    if (installed.kind === 'refused') throw new Error(`The package was not taken: ${installed.message}`)
    const active = await releases.activate({ areaId: CHECK_AREA, releaseId: installed.release.id, actor, reason: `Nexgile looks once a minute whether this Runtime works (${CHECK_VERSION}).` })
    if (active.kind === 'refused') throw new Error(`The package did not become active: ${active.message}`)
  }
}

/** Nothing else than this one workflow is in the area. */
const HOLDS_ALL: ReadonlySet<string> = new Set(['runtime', 'area', 'release', 'workflow'])
const isSum = (output: Kept | undefined, numbers: readonly number[]): boolean =>
  output !== undefined && 'inline' in output && (output.inline as { total?: unknown } | null)?.total === numbers.reduce((sum, n) => sum + n, 0)
