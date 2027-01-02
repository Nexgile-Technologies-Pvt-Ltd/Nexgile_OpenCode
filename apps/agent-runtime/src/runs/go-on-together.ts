/**
 * The runs that failed for the same reason, put together, so that an operator lets them go on at once: a business system was away, and now it
 * answers again (#1706). Each one goes on as it does from its own page (`go-on.ts`).
 */
import { getRelease, listFailedRuns, listRuns, repeatsOfRuns, type RunSummary, type RunThatFailed, settledRuns } from '@nexgile/agent-runtime/store'
import { errorWords } from '../log.ts'
import type { Runtime } from '../runtime.ts'
import { type FailedAt, failedAt, letGoOn, type Going } from './go-on.ts'
import { namesOfPackage } from './package-names.ts'
import { packageOf } from './packages.ts'

/** So many go on with one press, and so many of a group stand in the list. */
export const MOST_TOGETHER = 200
/** So many are looked at, those that failed last. */
const MOST_FAILED = 5000
const MOST_GROUPS = 20
/** So many begin at the same time: the others need the database too. */
const AT_ONCE = 4

export interface FailedGroup {
  package: string
  workflow: string
  /** `title`: null when it is no step of the workflow, such as `@output`. */
  step: { id: string; title: string | null; isAgent: boolean }
  workflowTitle: string | null
  /** Of the error. */
  code: string
  /** Somebody has said no: each of them goes on from its own page. */
  isOneByOne: boolean
  count: number
  firstAt: Date
  lastAt: Date
  /** The first ones, `MOST_TOGETHER` at most, in the order in which they failed, but those that have to wait (`after`, `isUnknown`) behind all others. */
  runs: Array<{ run: RunSummary; endedAt: Date; after: (NonNullable<FailedAt['after']> & { workflowTitle: string | null }) | null } & Pick<FailedAt, 'isUnknown'>>
}

export interface FailedTogether {
  /** The largest first. */
  groups: FailedGroup[]
  /** Those that never go on: the time of the run is over, its data was deleted, somebody has repeated it or said that nothing is left to do here, or it did not fail at a step. */
  cannot: number
  /** More have failed than were looked at, or for more reasons. They come when these are gone. */
  hasMore: boolean
}

interface AtStep extends RunThatFailed {
  /** As the engine calls it. */
  engineStep: string
  at: FailedAt
}

export async function failedTogether(runtime: Runtime, area: string, withinMs: number): Promise<FailedTogether> {
  const { store, engine, clock } = runtime
  const now = clock.now()
  const { failed, repeated, settled } = await store.inArea(area, async (tx) => {
    const runs = await listFailedRuns(tx, { endedAfter: new Date(now.getTime() - withinMs), at: now, limit: MOST_FAILED + 1 })
    const ids = runs.map(({ id }) => id)
    return { failed: runs, repeated: await repeatsOfRuns(tx, ids), settled: await settledRuns(tx, ids) }
  }, 'runs.failed')
  const looked = failed.slice(0, MOST_FAILED)
  const stand = await engine.standOf(looked.map(({ id }) => id))
  const canGoOn: Array<Omit<AtStep, 'at'>> = []
  let cannot = 0
  for (const run of looked) {
    const { state, step } = stand.get(run.id) ?? { state: 'done', step: null }
    if (state === 'failed' && step !== null && !run.isOver && !repeated.has(run.id) && !settled.has(run.id)) canGoOn.push({ ...run, engineStep: step })
    // one that is open for the engine goes on already, and its row says so as soon as a worker has it
    else if (state !== 'open') cannot++
  }
  const at = await store.inArea(area, (tx) => failedAt(tx, canGoOn), 'runs.failed_at')
  const groups = [...Map.groupBy(canGoOn.map((run, index): AtStep => ({ ...run, at: at[index]! })), ({ package: pack, workflow, at: { step, code } }) => JSON.stringify([pack, workflow, step, code])).values()]
  const shown = groups.toSorted((a, b) => b.length - a.length).slice(0, MOST_GROUPS)
  return { groups: await Promise.all(shown.map((group) => described(runtime, area, group))), cannot, hasMore: failed.length > MOST_FAILED || groups.length > MOST_GROUPS }
}

/** `group`: at least one, the latest first. */
async function described(runtime: Runtime, area: string, group: readonly AtStep[]): Promise<FailedGroup> {
  const latest = group[0]!
  const hasToWait = ({ at: { after, isUnknown } }: AtStep): number => Number(after !== null || isUnknown)
  const first = group.toReversed().toSorted((a, b) => hasToWait(a) - hasToWait(b)).slice(0, MOST_TOGETHER)
  const { release, runs } = await runtime.store.inArea(area, async (tx) => ({
    release: await getRelease(tx, latest.releaseId),
    runs: new Map((await listRuns(tx, { ids: first.map(({ id }) => id), limit: MOST_TOGETHER })).map((run) => [run.id, run])),
  }), 'runs.failed')
  const pack = release && (await packageOf(runtime, area, release.digest))
  const names = pack && namesOfPackage(pack, latest.workflow)
  const { step, code, isRefused } = latest.at
  const titleOf = (workflow: string): string | null => names?.workflows[workflow] ?? null
  const known = names && Object.hasOwn(names.steps, step) ? names.steps[step]! : null
  return {
    package: latest.package,
    workflow: latest.workflow,
    step: { id: step, title: known?.title ?? null, isAgent: known?.kind === 'agent' || known?.kind === 'improve' },
    workflowTitle: titleOf(latest.workflow),
    code,
    isOneByOne: isRefused,
    count: group.length,
    firstAt: group.at(-1)!.endedAt,
    lastAt: latest.endedAt,
    runs: first.flatMap(({ id, endedAt, at: { after, isUnknown } }) => {
      const run = runs.get(id)
      return run ? [{ run, endedAt, after: after && { ...after, workflowTitle: titleOf(after.workflow) }, isUnknown }] : []
    }),
  }
}

/**
 * Lets each of these runs go on, in their order, and says what became of it. When something breaks in the middle, such as the connection to
 * the database, the rest is not tried and is not in the answer. When it broke before any run was done, it rejects.
 */
export async function letAllGoOn(runtime: Runtime, area: string, { runs, by }: { /** Each with its reason. */ runs: ReadonlyMap<string, string>; by: string }): Promise<Map<string, Going>> {
  const goings = new Map<string, Going>()
  const waiting = [...runs]
  const broken: unknown[] = []
  await Promise.all(
    Array.from({ length: AT_ONCE }, async () => {
      for (let next = waiting.shift(); next !== undefined && broken.length === 0; next = waiting.shift()) {
        const [runId, reason] = next
        try {
          goings.set(runId, await letGoOn(runtime, area, { runId, by, reason }))
        } catch (err) {
          broken.push(err)
        }
      }
    }),
  )
  if (broken.length > 0) {
    if (goings.size === 0) throw broken[0]
    runtime.log.error('steps_run_again_broke_off', { area, done: goings.size, of: runs.size, ...errorWords(broken[0]) })
  }
  return goings
}
