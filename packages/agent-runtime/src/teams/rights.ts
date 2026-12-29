/**
 * Many read, one writes (TMS-1): in one case, only one agent has the right to change an object. An agent that a step of the workflow starts
 * takes the right with its first change, when no other agent has it, and has it until its step is over. An agent that asks helpers can hand
 * the right over to one of them for one call, and that one to a helper of its own. Then the last one has it alone, and nobody has to believe a
 * prompt.
 */
import type { RunScope } from '../contracts/index.ts'
import { type AreaTx, endGivenRights, holdRights, openStepAround, putRight, type RightRow, type Store } from '../store/index.ts'

export interface Writer {
  scope: RunScope
  /** The key of the step in which the agent works. For a helper it is that of its call. */
  step: string
  agentId: string
  /** The agent that asked it, or null. */
  calledBy: string | null
}

export type RightAnswer = { has: true } | { has: false; object: string; /** The agent that has it, or null. */ holder: string | null }

export interface WriteRights {
  /** Whether this agent may change the object now. The first one to ask gets the right, and a helper only has what was given to it. */
  take(writer: Writer, object: string): Promise<RightAnswer>
  /** Hands the right to these objects over to a helper, for the step with the key `to.step`. All or none. The same call again is the same. */
  give(from: Writer, to: { agentId: string; step: string }, objects: readonly string[]): Promise<RightAnswer>
  /** The step of the helper is over: what it was given goes back to the helper `to` that had it from somebody else, or, without one, to the agent whose it is. */
  takeBack(scope: RunScope, helperStep: string, to?: { agentId: string; step: string } | null): Promise<void>
}

export interface StoredRightsOptions {
  store: Store
  clock: { now(): Date }
}

export class StoredRights implements WriteRights {
  constructor(private readonly options: StoredRightsOptions) {}

  take(writer: Writer, object: string): Promise<RightAnswer> {
    const { scope } = writer
    return this.options.store.inArea(scope.areaId, async (tx) => {
      const rows = await holdRights(tx, scope.caseId, object)
      if (writer.calledBy !== null) return ofHelper(rows, writer, object)
      const own = await this.ownOf(tx, writer, rows, object)
      if ('has' in own) return own
      if (own.givenTo !== null) return { has: false, object, holder: own.givenTo }
      if (!rows.includes(own)) await putRight(tx, scope.caseId, object, own, this.options.clock.now())
      return { has: true }
    }, 'teams.take-right')
  }

  give(from: Writer, to: { agentId: string; step: string }, objects: readonly string[]): Promise<RightAnswer> {
    const { caseId, areaId } = from.scope
    return this.options.store.inArea(areaId, async (tx) => {
      const given: Array<[string, RightRow]> = []
      // in one order, so that two of them never wait for each other
      for (const object of [...new Set(objects)].sort()) {
        const rows = await holdRights(tx, caseId, object)
        const own = from.calledBy === null ? await this.ownOf(tx, from, rows, object) : givenBefore(rows, from, to, object)
        if ('has' in own) return own
        if (from.calledBy === null && own.givenStep !== null && own.givenStep !== to.step) return { has: false, object, holder: own.givenTo }
        given.push([object, { ...own, givenTo: to.agentId, givenStep: to.step }])
      }
      for (const [object, row] of given) await putRight(tx, caseId, object, row, this.options.clock.now())
      return { has: true }
    }, 'teams.give-right')
  }

  takeBack({ areaId, runId }: RunScope, helperStep: string, to: { agentId: string; step: string } | null = null): Promise<void> {
    return this.options.store.inArea(areaId, (tx) => endGivenRights(tx, runId, helperStep, to), 'teams.take-right-back')
  }

  /** The row of the step around the agent, also when it is not written yet, or the no: another agent has the right. */
  private async ownOf(tx: AreaTx, { scope, step, agentId }: Writer, rows: readonly RightRow[], object: string): Promise<RightRow | RightAnswer> {
    const other = rows.find((row) => row.agentId !== agentId)
    if (other) return { has: false, object, holder: holderOf(other) }
    const around = await openStepAround(tx, scope.runId, step)
    return rows.find((row) => row.runId === scope.runId && row.step === around) ?? { runId: scope.runId, step: around, agentId, givenTo: null, givenStep: null }
  }
}

const holderOf = (row: RightRow): string => row.givenTo ?? row.agentId

/** What a helper hands on it was given itself. `to`: it has handed it on already, and the same call comes again. */
function givenBefore(rows: readonly RightRow[], { scope, step, agentId }: Writer, to: { agentId: string; step: string }, object: string): RightRow | RightAnswer {
  const isWith = (who: { agentId: string; step: string }) => rows.find((row) => row.runId === scope.runId && row.givenStep === who.step && row.givenTo === who.agentId)
  return isWith({ agentId, step }) ?? isWith(to) ?? { has: false, object, holder: rows[0] ? holderOf(rows[0]) : null }
}

export function ofHelper(rows: readonly RightRow[], { scope, step, agentId }: Writer, object: string): RightAnswer {
  const isGiven = rows.some((row) => row.runId === scope.runId && row.givenStep === step && row.givenTo === agentId)
  return isGiven ? { has: true } : { has: false, object, holder: rows[0] ? holderOf(rows[0]) : null }
}
