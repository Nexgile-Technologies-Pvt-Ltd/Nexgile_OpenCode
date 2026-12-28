/** Runs that a step of another run starts: each has a row, a record and an id of its own, in the case and on the release of its parent. */
import type { Clock, DurableEngine, Json } from '../contracts/index.ts'
import { CannotRun, cancelRun, checkedWorkflow, type InnerRuns, type InterpreterServices, PROGRAM, type Releases, type Repeats, type RunStart, startedBefore } from '../interpreter/index.ts'
import { addRun, type AreaTx, FINAL_RUN_STATES, getRun, holdRun, listOpenInnerRuns, listSameWork, listStartsOfRuns, type RunState, sha256, type Store } from '../store/index.ts'
import { RunIsOver, type StoredJournal } from './journal.ts'

export interface InnerRunsOptions {
  store: Store
  clock: Pick<Clock, 'now'>
  journal: StoredJournal
  releases: Releases
  engine: Pick<DurableEngine, 'start' | 'signal' | 'cancel' | 'status'>
  approvals: InterpreterServices['approvals']
}

const isOver = (state: RunState): boolean => (FINAL_RUN_STATES as readonly RunState[]).includes(state)

/** The same step of the same run always starts the same run. In the form of a UUID, as every id of a run. */
export function innerRunId(parentRunId: string, key: string): string {
  const digest = sha256(`${parentRunId.length} ${parentRunId} ${key}`)
  return `${digest.slice(0, 8)}-${digest.slice(8, 12)}-8${digest.slice(13, 16)}-8${digest.slice(17, 20)}-${digest.slice(20, 32)}`
}

export class StoredInnerRuns implements InnerRuns {
  constructor(private readonly options: InnerRunsOptions) {}

  async start({ parent, key, workflow, input, rests, subject }: Parameters<InnerRuns['start']>[0]): Promise<string> {
    const { store, clock, engine } = this.options
    const { scope } = parent
    const { areaId } = scope
    const parentRunId = scope.runId
    const runId = innerRunId(parentRunId, key)
    const at = clock.now()
    const { trial, repeats: _, begunAt: __, ...above } = parent
    const known = parent.repeats && (await store.inArea(areaId, tx => this.before(tx, parent, key), 'runs.repeated-inner'))
    const { repeats } = known ?? {}
    const start: RunStart = {
      ...above, ...(trial && { trial: trial.model === undefined ? {} : { model: trial.model } }), scope: { ...scope, runId }, workflow, input, rests, content: null, startedBy: { kind: 'workflow', id: parent.workflow }, startedAt: (known?.startedAt ?? at).toISOString(), level: parent.level + 1, parentRunId, ...(repeats && { repeats }),
    }
    const kept = await store.keep(areaId, `runs/${runId}`, input)
    const deadlineMs = await this.deadlineOf(start)
    const startedAt = await store.inArea(areaId, async tx => {
      const held = await holdRun(tx, parentRunId)
      if (!held || isOver(held.state)) throw new RunIsOver('The run that starts another one is over')
      const there = await getRun(tx, runId)
      if (there) return there.createdAt
      const { releaseId, package: name, isTest, caseKey } = (await getRun(tx, parentRunId))!
      await addRun(tx, {
        id: runId, caseId: scope.caseId, releaseId, package: name, workflow, parentRunId, state: 'queued', startedBy: { kind: 'workflow', id: parent.workflow }, isTest, input: kept, at,
        ...(subject !== null && subject !== caseKey && { subject }),
        ...(deadlineMs !== null && { deadlineAt: new Date(at.getTime() + deadlineMs) }),
        ...(known && { repeats: { runId: known.repeats.runId, from: known.repeats.from ? [...known.repeats.from] : null, origin: { runId: known.repeats.origin, at: known.startedAt } } }),
      })
      return at
    }, 'runs.start-inner')
    // begun twice, because the program was stopped in between: the first time counts
    await engine.start({ runId, program: PROGRAM, input: { ...start, ...(known ? { begunAt: startedAt.toISOString() } : { startedAt: startedAt.toISOString() }) } as unknown as Json })
    // The parent may have been canceled in between, and with it this run, before the engine knew it
    const row = await store.inArea(areaId, tx => getRun(tx, runId), 'runs.start-inner')
    if (row?.state === 'canceled') await engine.cancel(runId, 'The run that started it was canceled.')
    return runId
  }

  resultOf(areaId: string, runId: string): ReturnType<InnerRuns['resultOf']> {
    return this.options.journal.resultOf(areaId, runId)
  }

  async cancelAll(areaId: string, parentRunId: string, reason: string): Promise<void> {
    const { store, engine, journal, approvals } = this.options
    const open = await store.inArea(areaId, tx => listOpenInnerRuns(tx, parentRunId), 'runs.open-inner')
    for (const runId of open) await cancelRun({ engine, journal, approvals, runs: this }, { areaId, runId, parentRunId, reason })
  }

  /** What the same step had started in the run that this one repeats, in one before that, or in another repeat of them: an action whose key names the run has the same key in all of them. */
  private async before(tx: AreaTx, { scope, repeats }: RunStart, key: string): Promise<{ repeats: Repeats; startedAt: Date } | null> {
    const earlier: Array<{ runId: string; keys: string[] }> = []
    for (const runId of (await listSameWork(tx, scope.runId)).slice(1)) earlier.push({ runId, keys: await listStartsOfRuns(tx, runId) })
    const there = startedBefore(repeats!, key, earlier)
    const run = there && (await getRun(tx, innerRunId(there.runId, there.key)))
    if (!run) return null
    const origin = run.repeats?.origin ?? { runId: run.id, at: run.createdAt }
    return { repeats: { runId: run.id, origin: origin.runId, askedIn: repeats!.askedIn, ...(there.from && { from: there.from }) }, startedAt: origin.at }
  }

  /** For the pages. The run itself reads it from its release; one that cannot be read fails there and says why. */
  private async deadlineOf({ scope, workflow }: RunStart): Promise<number | null> {
    try {
      return checkedWorkflow(await this.options.releases.open(scope.areaId, scope.releaseDigest), workflow).deadlineMs
    } catch (error) {
      if (error instanceof CannotRun) return null
      throw error
    }
  }
}
