/**
 * The open door on the tables of the Runtime (ADK-7): the runs of outside agents, the release that they work with, and their approvals.
 *
 * A case of an outside agent is a case of its workflow, and has a run like every case. The engine does not run that run: the agent does
 * the work, and each of its calls is checked, counted and recorded in it. So the pages, the record, the limits for a case and a stop of a
 * run work for it as for every run.
 */
import { choose, type ConnectionChoices, isSameChoice, type NamedChoices, saysWrong } from '../connection-choices/index.ts'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { type BudgetDesk, OverBudget, toldOf } from '../budgets/index.ts'
import type { HidesInName } from '../content-checks/index.ts'
import type { ActionGateway, Approvals, Clock, RunScope } from '../contracts/index.ts'
import { CannotRun, checkedWorkflow, type Journal } from '../interpreter/index.ts'
import { dayOf, keyedDigests } from '../ledger/index.ts'
import type { RuntimeKeys } from '../record/index.ts'
import { doorRun, doorRunById, doorRequest, doorRunOfCase, type DoorRunRow, findReleaseByDigest, getArea, getRun, letGoOfDoorCase, listOverdueDoorRuns, listSeenByRun, noteDoorKey, openDoorRun, releaseForNewRun, type Store, type WholeRoom } from '../store/index.ts'
import { OpenDoor, type DoorRelease, type DoorRun, type DoorRuns, type OutsideAgent, type WaitingRequest } from './door.ts'

/** An action rests on the last answers to so many different questions of its run. What was asked before these is not compared (docs/agents/open-door.md). */
export const MOST_SEEN = 200

export interface StoredDoorOptions {
  store: Store
  gateway: ActionGateway
  approvals: Pick<Approvals, 'get'> & {
    /** Nobody waits for the approvals of this run any more. */
    withdraw(areaId: string, runId: string, reason: string): Promise<void>
  }
  /** Writes the beginning and the end of a run into its record. */
  journal: Pick<Journal, 'runBegins' | 'runEnds'>
  releases: { load(areaId: string, digest: string): Promise<AgentPackage | null> }
  keys: RuntimeKeys
  hidesInName: HidesInName
  clock: Pick<Clock, 'now'>
  /** The budgets of the areas (ORG-2). Left out: no area has one. */
  budgets?: BudgetDesk
  /** The storage of the whole Runtime, where it has a limit. */
  room?: WholeRoom | undefined
  /** `StartsOptions.choices` */
  choices?(areaId: string): ConnectionChoices
}

/** Nothing of the case is written. */
class NoRoom extends Error {}
class WrongChoiceOfCase extends Error {}

export interface StoredDoor {
  door: OpenDoor
  /**
   * Ends the runs of outside agents whose time is over: the deadline of their workflow, counted from the first call of the case. The
   * program calls it every minute for each area. Gives how many it ended.
   *
   * - Repeat: a run that is over stays as it is.
   */
  endOverdue(areaId: string): Promise<number>
}

export function createStoredDoor(options: StoredDoorOptions): StoredDoor {
  const { store, gateway, approvals, releases, keys, hidesInName, clock } = options
  const digests = keyedDigests(keys, 'requests of outside agents: digest')
  const runs = new StoredDoorRuns(options)

  const release = async (agent: OutsideAgent, digest?: string): Promise<DoorRelease | null> => {
    const found = await store.inArea(
      agent.areaId,
      async (tx) => ({ area: await getArea(tx), active: await releaseForNewRun(tx, agent.package), older: digest === undefined ? null : await findReleaseByDigest(tx, digest) }),
      'door.release',
    )
    // a release whose key nobody trusts any more is not used for something new
    if (!found.area || found.active.kind !== 'ready') return null
    // the release of an open case: an older one of the same package, which the area still has
    const row = digest === undefined ? found.active.release : found.older?.package === agent.package ? found.older : null
    if (!row) return null
    const pkg = await releases.load(agent.areaId, row.digest)
    if (!pkg || !canRun(pkg, agent.workflowId)) return null
    const today = dayOf(clock.now(), found.area.timeZone)
    return { id: row.id, digest: row.digest, pkg, today }
  }

  const waiting = async (areaId: string, approvalId: string): Promise<WaitingRequest | null> => {
    const approval = await approvals.get(areaId, approvalId)
    if (!approval) return null
    const { scope, requestKey, actionId, input, observationIds } = approval.request
    return { state: approval.state, scope, requestKey, actionId, input, observationIds }
  }

  const keyed = (digest: string): [string, ...string[]] => {
    const [first, ...others] = digests(digest)
    return [first.digest, ...others.map((one) => one.digest), digest]
  }

  return {
    door: new OpenDoor({ gateway, release, runs, waiting, keyed, hidesInName, clock }),
    endOverdue: async (areaId) => {
      const overdue = await store.inArea(areaId, (tx) => listOverdueDoorRuns(tx, clock.now()), 'door.overdue')
      for (const { runId } of overdue) await runs.end(areaId, runId, 'overdue')
      return overdue.length
    },
  }
}

class StoredDoorRuns implements DoorRuns {
  constructor(private readonly options: StoredDoorOptions) {}

  async open(agent: OutsideAgent, release: DoorRelease, caseId: string | null, named?: NamedChoices): Promise<DoorRun | { overBudget: string } | { wrongChoice: string } | 'runtime_full' | null> {
    const { store, clock, journal, budgets, room } = this.options
    const grant = { package: agent.package, agent: agent.agentId, workflow: agent.workflowId }
    // it can be read: without that the agent had no release, and so no door
    const { deadlineMs } = checkedWorkflow(release.pkg, agent.workflowId)
    const chosen = choose(this.options.choices?.(agent.areaId) ?? {}, release.pkg, { part: 'agents', id: agent.agentId }, named, { roles: [], keys: [agent.keyId] })
    // twice: the run that is there may be over its time, and then the next one begins
    for (let round = 0; round < 2; round++) {
      const at = clock.now()
      const until = new Date(at.getTime() + deadlineMs)
      const there = await budgets?.ready(agent.areaId)
      const opened = await store.inArea(agent.areaId, async (tx) => {
        // a case that is open goes on with what it has, whatever an administrator has changed since then
        const held = 'wrong' in chosen && caseId !== null ? await doorRunOfCase(tx, grant, caseId) : null
        if ('wrong' in chosen && !held) throw new WrongChoiceOfCase(`This has to say which connection it works with, in the header Nexgile-Connections. ${saysWrong(chosen.wrong)} This call did nothing.`)
        const found = await openDoorRun(tx, { ...grant, key: caseId, runId: Bun.randomUUIDv7(), caseId: Bun.randomUUIDv7(), releaseId: release.id, accessKey: agent.keyId, connections: 'wrong' in chosen ? null : chosen.connections, at, deadlineAt: until })
        if (named && found !== 'taken' && !found.isNew && !isSameChoice(named, (await getRun(tx, found.run.runId))?.connections ?? null)) {
          throw new WrongChoiceOfCase('This case is open with another choice than the header Nexgile-Connections names. This call did nothing. Close the case first, or take another id for the other one.')
        }
        if (found !== 'taken' && found.isNew && room?.hasRoom() === false) throw new NoRoom()
        if (there && found !== 'taken' && found.isNew) {
          // nobody can wait in a call: the agent hears it, and asks again later
          const may = await budgets!.enter(tx, { runId: found.run.runId, pkg: release.pkg, workflow: agent.workflowId, personId: null, accessKey: agent.keyId, at, until, isOutside: true }, { mayWait: false })
          if (may.kind === 'refused') throw new OverBudget(may.stop)
        }
        return found
      }, 'door.open').catch((error: unknown) => {
        if (error instanceof OverBudget) return error
        if (error instanceof WrongChoiceOfCase) return { wrongChoice: error.message }
        if (error instanceof NoRoom) return 'runtime_full' as const
        throw error
      })
      if (opened === 'taken') return null
      if (opened === 'runtime_full' || 'wrongChoice' in opened) return opened
      if (opened instanceof OverBudget) {
        await budgets!.noteRefused(agent.areaId, opened.stop)
        return { overBudget: toldOf(opened.stop, { timeZone: there!.timeZone, does: 'refused' }).message }
      }
      const { run } = opened
      if (!opened.isNew && run.deadlineAt !== null && run.deadlineAt <= at) {
        await this.end(agent.areaId, run.runId, 'overdue')
        continue
      }
      // before the call asks for anything: whoever made a key that asks in the run approves nothing in it
      if (!opened.hasKey) await store.inArea(agent.areaId, (tx) => noteDoorKey(tx, run.runId, agent.keyId), 'door.key')
      const scope: RunScope = { areaId: agent.areaId, runId: run.runId, caseId: run.caseId, releaseDigest: run.releaseDigest }
      // also for a run that another call made a moment ago, or whose process stopped before this was written: the second time changes nothing
      if (opened.isNew || !run.isBegun) await journal.runBegins({ scope, workflow: agent.workflowId, startedBy: { kind: 'api', id: agent.keyId }, forPerson: null, input: {}, content: null, startedAt: at.toISOString(), level: 1, parentRunId: null })
      return this.toRun(scope, run)
    }
    return null
  }

  /** The gateway keeps what a read saw, with its run. Nothing is written a second time. */
  async saw(): Promise<void> {}

  async find(agent: OutsideAgent, runId: string): Promise<DoorRun | null> {
    const { store, clock } = this.options
    const read = () => store.inArea(agent.areaId, (tx) => doorRun(tx, { package: agent.package, agent: agent.agentId }, runId), 'door.find')
    let run = await read()
    // the look of each minute may not have come yet, for example after a time without the program
    if (run?.isOpen && run.deadlineAt !== null && run.deadlineAt <= clock.now()) {
      await this.end(agent.areaId, run.runId, 'overdue')
      run = await read()
    }
    return run && this.toRun({ areaId: agent.areaId, runId: run.runId, caseId: run.caseId, releaseDigest: run.releaseDigest }, run)
  }

  async close(scope: RunScope): Promise<void> {
    await this.end(scope.areaId, scope.runId, 'done')
  }

  async releaseOf(agent: OutsideAgent, caseId: string): Promise<string | null> {
    const { store, clock } = this.options
    const run = await store.inArea(agent.areaId, (tx) => doorRunOfCase(tx, { package: agent.package, agent: agent.agentId, workflow: agent.workflowId }, caseId), 'door.case')
    // a run whose time is over is ended by the next call, and that call begins a new one
    return run && !(run.deadlineAt !== null && run.deadlineAt <= clock.now()) ? run.releaseDigest : null
  }

  async asked({ areaId, runId }: RunScope, requestKeys: readonly string[]): Promise<string | null> {
    return this.options.store.inArea(areaId, (tx) => doorRequest(tx, runId, requestKeys), 'door.asked')
  }

  async closeCase(agent: OutsideAgent, caseId: string): Promise<boolean> {
    const run = await this.options.store.inArea(agent.areaId, (tx) => doorRunOfCase(tx, { package: agent.package, agent: agent.agentId, workflow: agent.workflowId }, caseId), 'door.case')
    if (!run) return false
    await this.end(agent.areaId, run.runId, 'done')
    return true
  }

  /**
   * The run is over: its key is free for the next run of the case, and nobody is asked about it any more. An approval that was given and
   * not used is taken back too, so nothing happens later for a case that its agent has closed.
   */
  async end(areaId: string, runId: string, result: 'done' | 'overdue'): Promise<void> {
    const { store, clock, journal, approvals } = this.options
    const run = await store.inArea(areaId, async (tx) => {
      await letGoOfDoorCase(tx, runId, clock.now())
      return doorRunById(tx, runId)
    }, 'door.end')
    if (!run) return
    await approvals.withdraw(areaId, runId, result === 'done' ? 'The agent has closed the case.' : 'The time of the case was over.')
    const problem = result === 'overdue' ? { code: 'overdue', message: 'The time of the case was over before its agent closed it.' } : null
    await journal.runEnds({ areaId, runId, caseId: run.caseId, releaseDigest: run.releaseDigest }, { result, output: null, problem, observationIds: [], retries: 0 })
  }

  private async toRun(scope: RunScope, run: DoorRunRow): Promise<DoorRun> {
    const observationIds = await this.options.store.inArea(scope.areaId, (tx) => listSeenByRun(tx, scope.runId, MOST_SEEN), 'door.seen')
    return { scope, observationIds: observationIds.reverse(), isOfOneCall: !run.namedCase, isOver: !run.isOpen }
  }
}

/** False: the release has no such workflow, or one that this Runtime cannot read. Then nobody works on its cases, and the agent has no door. */
function canRun(pkg: AgentPackage, workflowId: string): boolean {
  try {
    checkedWorkflow(pkg, workflowId)
    return true
  } catch (error) {
    if (error instanceof CannotRun) return false
    throw error
  }
}
