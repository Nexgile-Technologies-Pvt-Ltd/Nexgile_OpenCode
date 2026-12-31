/** Runs that a step of another run starts: each has a row, a record and an id of its own, in the case of its parent, on the same release or on that of another package. */
import { chatAgentOf } from '@nexgile/agent-spec/chats'
import { callsFrom } from '@nexgile/agent-spec/others'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { type BudgetDesk, OverBudget, toldOf } from '../budgets/index.ts'
import { chooserOf, choose, chooseBelow, type Chosen, type ConnectionChoices, keysOf, type NamedChoices, saysWrong } from '../connection-choices/index.ts'
import type { ClassDesk } from '../classes/index.ts'
import type { Clock, DurableEngine, Json } from '../contracts/index.ts'
import { CannotRun, cancelRun, checkedWorkflow, type InnerRuns, type InterpreterServices, NoRoomNow, PROGRAM, type Releases, type Repeats, type RunStart, startedBefore, StepProblem, trialInside } from '../interpreter/index.ts'
import type { StoredOthers } from '../others/index.ts'
import { addRun, type AreaTx, FINAL_RUN_STATES, getRun, getRunsAbove, holdRelease, holdRun, listAskedRuns, listOpenInnerRuns, listSameWork, listStartsOfRuns, type RunState, type RunSummary, sha256, type Store } from '../store/index.ts'
import { classByWorkflow } from '../triggers/checked-start.ts'
import { RunIsOver, type StoredJournal } from './journal.ts'

export interface InnerRunsOptions {
  store: Store
  clock: Pick<Clock, 'now'>
  journal: StoredJournal
  releases: Releases
  engine: Pick<DurableEngine, 'start' | 'signal' | 'cancel' | 'status'>
  approvals: InterpreterServices['approvals']
  /** The budgets of the area, which a call of another package has to ask. */
  budgets?: Pick<BudgetDesk, 'ready' | 'call' | 'noteRefused'>
  others?: Pick<StoredOthers, 'opened'>
  /** Where the case gets the class that the workflow of the inner run says (GRD-3). */
  classes?: Pick<ClassDesk, 'stateIn'>
  /** `StartsOptions.choices` */
  choices?(areaId: string): ConnectionChoices
}

const isOver = (state: RunState): boolean => (FINAL_RUN_STATES as readonly RunState[]).includes(state)

/** The same step of the same run always starts the same run. In the form of a UUID, as every id of a run. */
export function innerRunId(parentRunId: string, key: string): string {
  const digest = sha256(`${parentRunId.length} ${parentRunId} ${key}`)
  return `${digest.slice(0, 8)}-${digest.slice(8, 12)}-8${digest.slice(13, 16)}-8${digest.slice(17, 20)}-${digest.slice(20, 32)}`
}

export class StoredInnerRuns implements InnerRuns {
  constructor(private readonly options: InnerRunsOptions) {}

  async start({ parent, key, workflow, input, rests, subject, other, connections: named, askedBy = [], content = null }: Parameters<InnerRuns['start']>[0]): Promise<string> {
    const { store, clock, engine, classes } = this.options
    const { scope } = parent
    const { areaId } = scope
    const parentRunId = scope.runId
    const runId = innerRunId(parentRunId, key)
    const at = clock.now()
    const { trial, repeats: _, begunAt: __, connections: ___, ...above } = parent
    const known = askedBy.length > 0 ? await store.inArea(areaId, tx => askedBefore(tx, parent, key), 'runs.asked-before') : parent.repeats && (await store.inArea(areaId, tx => this.before(tx, parent, key), 'runs.repeated-inner'))
    const { repeats } = known ?? {}
    const start: RunStart = {
      ...above, ...(trial && { trial: trialInside(trial, key) }), scope: { ...scope, runId, ...(other && { releaseDigest: other.digest }) }, workflow, input, rests, content,
      startedBy: { kind: 'workflow', id: parent.workflow, ...(other && { package: other.calledBy }), ...(askedBy[0] !== undefined && { agent: askedBy[0] }) }, startedAt: (known?.startedAt ?? at).toISOString(), level: parent.level + 1, parentRunId, ...(repeats && { repeats }),
    }
    const kept = await store.keep(areaId, `runs/${runId}`, input)
    const chosen = await this.chosen(parent, workflow, other?.digest ?? null, named)
    const pkg = await this.packageOf(start)
    const deadlineMs = pkg && checkedWorkflow(pkg, workflow).deadlineMs
    const asks = other && (await this.asksBudgets(areaId, start, other.digest))
    const { startedAt, connections } = await store.inArea(areaId, async tx => {
      // a release before the runs, as everywhere. It stays as it is until this is written: who revokes its key afterwards finds this run, and stops it
      const theirs = other && (await holdRelease(tx, other.id))
      const held = await holdRun(tx, parentRunId)
      if (!held || isOver(held.state)) throw new RunIsOver('The run that starts another one is over')
      const there = await getRun(tx, runId)
      if (there) return { startedAt: there.createdAt, connections: there.connections }
      const above = (await getRun(tx, parentRunId))!
      const { isTest, caseKey } = above
      if (other && theirs?.state !== 'installed' && theirs?.state !== 'retired') throw new StepProblem('other_missing', `Nobody trusts the key any more that signed ${other.package} ${other.version}.`)
      if ('wrong' in chosen) throw new StepProblem('choice_wrong', `The run has to say which connection it works with. ${saysWrong(chosen.wrong)}`)
      const { connections } = chosen
      await addRun(tx, {
        id: runId, caseId: scope.caseId, releaseId: other?.id ?? above.releaseId, package: other?.package ?? above.package, workflow, parentRunId, state: 'queued', startedBy: { kind: 'workflow', id: parent.workflow }, isTest, input: kept, connections, at,
        ...(subject !== null && subject !== caseKey && { subject }),
        parentStep: key, ...(askedBy.length > 0 && { askedBy }),
        ...(deadlineMs !== null && { deadlineAt: new Date(at.getTime() + deadlineMs) }),
        ...(known && { repeats: { runId: known.repeats.runId, from: known.repeats.from ? [...known.repeats.from] : null, origin: { runId: known.repeats.origin, at: known.startedAt } } }),
      })
      if (pkg) await classByWorkflow(tx, classes, pkg, { runId, caseId: scope.caseId, workflow, input, at })
      // the last thing, as for every start: all starts of the area come through here one after the other
      if (asks) {
        const { callers, workflows, personId, accessKey } = await getRunsAbove(tx, parentRunId)
        const may = await asks.budgets.call(tx, { runId, pkg: asks.pkg, workflow, other: asks.other, callers, personId, accessKey, at, until: deadlineMs === null ? null : new Date(at.getTime() + deadlineMs) }, { mayWait: !above.isTry && workflows.every(id => chatAgentOf(id) === null) })
        if (may.kind !== 'begins') throw may.kind === 'waits' ? new OverBudget(may.stop!) : new Refused(may.stop)
      }
      return { startedAt: at, connections }
    }, 'runs.start-inner').catch(error => (asks && error instanceof OverBudget ? this.overBudget(areaId, parentRunId, asks, error) : Promise.reject(error)))
    // begun twice, because the program was stopped in between: the first time counts
    await engine.start({ runId, program: PROGRAM, input: { ...start, ...(connections && { connections: keysOf(connections) }), ...(known ? { begunAt: startedAt.toISOString() } : { startedAt: startedAt.toISOString() }) } as unknown as Json })
    // The parent may have been canceled in between, and with it this run, before the engine knew it
    const row = await store.inArea(areaId, tx => getRun(tx, runId), 'runs.start-inner')
    if (row?.state === 'canceled') await engine.cancel(runId, 'The run that started it was canceled.')
    return runId
  }

  /**
   * With which connections it works, where the area has several under one name: as the run above, but for what the step names. Another package begins with
   * its usual ones. Whoever began the first run of them all needs the right to what is chosen, so nobody comes to an account by a way around.
   */
  private async chosen({ scope }: RunStart, workflow: string, other: string | null, named: NamedChoices | undefined): Promise<Chosen> {
    const { store, choices, releases } = this.options
    const all = choices?.(scope.areaId) ?? {}
    const { above, chooser } = await store.inArea(scope.areaId, async tx => {
      const above = (await getRun(tx, scope.runId))?.connections ?? null
      if (Object.keys(all).length === 0) return { above, chooser: 'area' as const }
      const { personId, accessKey } = await getRunsAbove(tx, scope.runId)
      return { above, chooser: personId === null && accessKey === null ? 'area' as const : await chooserOf(tx, { personId, accessKey }) }
    }, 'runs.choices')
    if (Object.keys(all).length === 0 && !named) return { connections: other === null ? above : null }
    const [pkg, from] = [await releases.open(scope.areaId, other ?? scope.releaseDigest), { part: 'workflows', id: workflow } as const]
    return other === null ? chooseBelow(all, pkg, from, above, named, chooser) : choose(all, pkg, from, named, chooser)
  }

  /** Undefined: the area has no budgets. */
  private async asksBudgets(areaId: string, { workflow, uses = [] }: RunStart, digest: string) {
    const { budgets, others, releases } = this.options
    const there = await budgets?.ready(areaId)
    if (!budgets || !there) return undefined
    const pkg = await releases.open(areaId, digest)
    return { budgets, timeZone: there.timeZone, pkg, other: callsFrom(pkg, { kind: 'workflow', id: workflow }).length > 0 ? await others?.opened(areaId, uses) : undefined }
  }

  /** Nothing of the run stays. The record of the area gets the first time of each window. */
  private async overBudget(areaId: string, runId: string, { budgets, timeZone }: { budgets: Pick<BudgetDesk, 'noteRefused'>; timeZone: string }, error: OverBudget): Promise<never> {
    await budgets.noteRefused(areaId, error.stop, { runId })
    const isRefused = error instanceof Refused
    const { message, until, isHeld } = toldOf(error.stop, { timeZone, does: isRefused ? 'refused' : 'waits' })
    throw isRefused ? new StepProblem('budget_over', message) : new NoRoomNow(message, { until: new Date(until), isHeld })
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
    return run ? sameWorkAs(run, repeats!.askedIn, there.from) : null
  }

  /** For the pages. The run itself reads it from its release; one that cannot be read fails there and says why. */
  private async packageOf({ scope, workflow }: RunStart): Promise<AgentPackage | null> {
    try {
      const pkg = await this.options.releases.open(scope.areaId, scope.releaseDigest)
      checkedWorkflow(pkg, workflow)
      return pkg
    } catch (error) {
      if (error instanceof CannotRun) return null
      throw error
    }
  }
}

/** Its budget says that new runs are refused, and not that they wait. */
class Refused extends OverBudget {}

function sameWorkAs(run: RunSummary, askedIn: string, from?: readonly string[]): { repeats: Repeats; startedAt: Date } {
  const origin = run.repeats?.origin ?? { runId: run.id, at: run.createdAt }
  return { repeats: { runId: run.id, origin: origin.runId, askedIn, ...(from && { from }) }, startedAt: origin.at }
}

/**
 * What an agent has asked the same agent of another package before, with the same call: in an earlier attempt of its step, or in a run that this one
 * repeats. The other one works anew, and as the same work: an action whose key names the run is not done a second time.
 */
async function askedBefore(tx: AreaTx, { scope, repeats }: RunStart, key: string): Promise<{ repeats: Repeats; startedAt: Date } | null> {
  for (const runId of repeats ? await listSameWork(tx, scope.runId) : [scope.runId]) {
    const [last] = (await listAskedRuns(tx, runId, sameCall(key))).filter((one) => one.key !== key || runId !== scope.runId)
    const run = last && (await getRun(tx, last.runId))
    if (run) return sameWorkAs(run, repeats?.askedIn ?? scope.runId)
  }
  return null
}

/** A call of a helper without the attempts of the steps around it: `assess/attempt-2/clerk/1` is `assess/clerk/1` once more. */
export const sameCall = (key: string): string => key.replace(/\/attempt-\d+(?=\/)/g, '')
