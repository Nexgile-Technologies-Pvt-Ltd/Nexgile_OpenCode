/**
 * What a run has read with the own access of a person (docs/agents/person-access.md). The business system showed it to them, and may not show
 * it to an operator here. So it is for this person, and for auditors, because the record has to say on what a decision rests. It covers the
 * answer itself and what rests on it: the output of a step, the values of a rule, and the output of the run.
 *
 * What an action was called with stays to be seen: whoever approves it, or finds out what became of it, has to know that.
 */
import type { RunEvent } from '@nexgile/agent-runtime/contracts'
import { getRunFacts, readForOthers, rulesWithout } from '@nexgile/agent-runtime/store'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { Runtime } from '../runtime.ts'
import { packageOf } from './packages.ts'

export interface Reader {
  /** Null: an access key. */
  person: string | null
  isAuditor: boolean
}

export interface OthersData {
  /** There is something that the reader may not see. */
  isThere: boolean
  /** The receipts of what this run has read, and of what the runs have read that belong together with it. */
  receipts: ReadonlySet<string>
  isIn(event: RunEvent): boolean
}
const NOTHING: OthersData = { isThere: false, receipts: new Set(), isIn: () => false }

/** What this reader may not see of the run. */
export async function othersDataOf(runtime: Runtime, area: string, runId: string, reader: Reader): Promise<OthersData> {
  if (reader.isAuditor) return NOTHING
  const { store } = runtime
  const all = await store.inArea(area, (tx) => readForOthers(tx, runId, reader.person), 'runs.others_data')
  if (all.length === 0) return NOTHING
  const facts = await store.inArea(area, (tx) => getRunFacts(tx, runId), 'runs.others_data')
  const pack = facts && (await packageOf(runtime, area, facts.release.digest))
  const own = all.filter(({ tool }) => !isOfTheApplication(pack, tool.id))
  if (own.length === 0) return NOTHING

  const receipts = new Set(own.map(({ id }) => id))
  // a workflow gives its values to the ones that it starts and takes theirs. Runs from before #1463 do not say which of them rest on what the
  // other run has read, so everything counts
  const isShared = own.some((one) => one.runId !== runId)
  // a rule whose step is not over yet does not say on what it rests either
  const free = isShared ? new Set<string>() : await store.inArea(area, (tx) => rulesWithout(tx, runId, [...receipts]), 'runs.others_data')
  return {
    isThere: true,
    receipts,
    isIn(event) {
      if (event.type === 'action.done') return receipts.has(event.receipt)
      if (event.type === 'step.finished') return isShared || event.observationIds.some((id) => receipts.has(id))
      if (event.type === 'rule.decided') return !free.has(event.step)
      // the documents that the person may read, and what they say
      if (event.type === 'sources.compared') return true
      return event.type === 'run.finished' || (isShared && event.type === 'run.started')
    },
  }
}

/** An agent that works for a person can also read with an account of the application. Without the package nobody can say that it was so. */
function isOfTheApplication(pack: AgentPackage | null, read: string): boolean {
  const name = pack && Object.hasOwn(pack.reads, read) ? pack.reads[read]!.connection : null
  const connections = pack?.connections?.connections ?? {}
  return name !== null && Object.hasOwn(connections, name) && connections[name]!.access === 'itself'
}
