/**
 * What a run has read with the own access of a person (docs/agents/person-access.md). The business system showed it to them, and may not show
 * it to an operator here. So it is for this person, and for auditors, because the record has to say on what a decision rests. It covers the
 * answer itself and what rests on it: the output of a step, the values of a rule, and the output of the run.
 *
 * What an action was called with stays to be seen: whoever approves it, or finds out what became of it, has to know that.
 */
import type { RunEvent } from '@nexgile/agent-runtime/contracts'
import { getRunFacts, madeFor, readForOthers, restingOn, rulesWithout } from '@nexgile/agent-runtime/store'
import { checkTemplate, type ExprReference } from '@nexgile/agent-spec/expr'
import { walkSteps, type AgentPackage } from '@nexgile/agent-spec/schema'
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
  const own = all.filter(({ tool }) => accessOf(pack, tool.id) !== 'itself')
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

export interface OwnData {
  /** `number`: the place of the event in the run. */
  isIn(event: RunEvent, number: number): boolean
}

/**
 * What somebody without a role for the values may see all the same, because the run works in their name (#1561): what they have started it with
 * and answered in it, what was read with their own access, whatever rests on nothing else, and the sentence with which the run ends, when it
 * holds no value that rests on something else. Null: the run is not for them.
 *
 * What a system answered to an account of the application, and what another person said, is not theirs. A step names the reads on which it
 * rests, and none of the other answers, so after the first of those only their own reads and that sentence are certain. A run that another run
 * has started does not say where its input comes from: there it is the same from its beginning on.
 */
export async function ownDataOf(runtime: Runtime, area: string, runId: string, person: string | null): Promise<OwnData | null> {
  if (person === null) return null
  const { store } = runtime
  const run = await store.inArea(area, (tx) => madeFor(tx, runId, person), 'runs.own_data')
  if (!run) return null
  const pack = await packageOf(runtime, area, run.releaseDigest)
  const reads = run.reads.map(({ receipt }) => receipt)
  const own = run.reads.flatMap(({ receipt, read, isForThem }) => (isForThem && accessOf(pack, read) === 'person' ? [receipt] : []))
  const { steps, before } = await store.inArea(area, (tx) => restingOn(tx, runId, { own, reads, person }), 'runs.own_data')
  const receipts = new Set(own)
  const sentences = pack ? openSentences(pack, run) : new Set<string>()
  const isBefore = (number: number) => !run.isInner && (before === null || number < before)
  return {
    isIn(event, number) {
      if (event.type === 'run.started') return !run.isInner
      if (event.type === 'action.done') return receipts.has(event.receipt)
      if (event.type === 'question.answered') return event.person === person
      if (event.type === 'step.finished') return (isBefore(number) && steps.has(event.step)) || sentences.has(event.step.split('/')[0]!)
      if (event.type === 'rule.decided' || event.type === 'sources.compared') return isBefore(number) && steps.has(event.step)
      // the end of a run does not name the reads on which it rests
      return event.type === 'run.finished' && isBefore(number) && own.length === reads.length
    },
  }
}

/** The steps that end the run with a sentence that the package has written whole, or in which there is nothing but what the person has given the run. */
function openSentences(pack: AgentPackage, { workflow: id, isInner }: { workflow: string; isInner: boolean }): ReadonlySet<string> {
  const open = new Set<string>()
  const isOpen = ({ reference: { root } }: ExprReference) => root === 'run' || root === 'index' || (root === 'input' && !isInner)
  if (Object.hasOwn(pack.workflows, id)) walkSteps(pack.workflows[id]!, (step) => {
    if (step.kind === 'end' && checkTemplate(step.message ?? '', {}).references.every(isOpen)) open.add(step.id)
  })
  return open
}

/** With whose account a read asks its system. An agent that works for a person can also read with an account of the application. Null: without the package nobody can say it. */
function accessOf(pack: AgentPackage | null, read: string): 'person' | 'itself' | null {
  const name = pack && Object.hasOwn(pack.reads, read) ? pack.reads[read]!.connection : null
  const connections = pack?.connections?.connections ?? {}
  return name !== null && Object.hasOwn(connections, name) ? connections[name]!.access : null
}
