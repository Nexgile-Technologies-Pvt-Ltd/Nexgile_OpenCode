/**
 * What has to hold for a team of agents when its run is over, whatever happened on the way (docs/agents/teams.md). It is read from the record
 * and compared with what the business system and the models really saw.
 */
import { toolOf } from '@nexgile/agent-spec/schema'
import type { Actor, RunEvent } from '../../contracts/index.ts'
import type { Asked } from '../index.ts'
import { FREE, type MadeUpTeam, MOST_OF_AGENT, objectOf } from './made-up-team.ts'

/** One change in the business system. */
export interface Change {
  id: string
  attemptId: string | null
  sentAs: string | null
  runId: string
  /** The key of the call at the engine. */
  key: string
  action: string
  tag: string
  amount: number
  at: number
}

export interface Told<E extends RunEvent = RunEvent> {
  runId: string
  /** The place in the record of its run. */
  number: number
  at: number
  actor: Extract<Actor, { kind: 'agent' }>
  event: E
}

export interface Ended {
  team: MadeUpTeam
  /** The run itself first, then those that its steps started. */
  runs: ReadonlyArray<{ id: string; workflow: string; state: string; cost: number }>
  told: readonly Told[]
  changes: readonly Change[]
  /** The page "Agents and costs". */
  tree: readonly Asked[]
  /** How often a person let a failed step go again. */
  retries: number
}

/** `work/attempt-2/writer-7/1/tool-3` is at `work/attempt-2/writer-7/1`. */
export const placeOf = (key: string): string => /^[^/@]+(?:\/\d+)*(?:\/attempt-\d+)?(?:\/[^/@]+\/\d+(?=[/@]|$))?/.exec(key)![0]
/** The step of the workflow around it, whose agent asked the helper. */
export const stepOf = (key: string): string => /^[^/@]+(?:\/\d+)*/.exec(key)![0]
/** Where the agent works that asked the helper of this place, or null for a place of no helper. */
export const askedAt = (place: string): { lead: string; helper: string } | null => {
  const [, lead, helper] = /^(.*)\/([a-z]+-\d+)\/\d+$/.exec(place) ?? []
  return lead === undefined ? null : { lead, helper: helper! }
}

const EXACT = 1e-6

export function whatIsWrong(ended: Ended): string[] {
  const wrong = [ends, changesOnce, rights, oneWriter, noFalseNo, atOnce, limits, questions, costs].flatMap((rule) => rule(ended))
  return wrong.map((what) => `${ended.team.seed}: ${what}`)
}

const ofType = <T extends RunEvent['type']>(told: readonly Told[], type: T) => told.filter((one): one is Told<Extract<RunEvent, { type: T }>> => one.event.type === type)
const byWhom = ({ actor }: Told): string => actor.calledBy ?? actor.id

/** When a step, or the call of a helper, was over. A run that was canceled ends all of it. */
function endOf({ told }: Ended, runId: string, step: string, after: Told): Told | null {
  return told.find((one) => one.runId === runId && one.number > after.number && ((one.event.type === 'step.finished' && one.event.step === step) || one.event.type === 'run.finished')) ?? null
}

/** Whoever was asked came to an end. */
function ends({ told, runs }: Ended): string[] {
  return runs.flatMap(({ id, state }) => {
    const wrong: string[] = []
    const open = new Set<string>()
    for (const { event } of told.filter(({ runId }) => runId === id)) {
      if (event.type === 'helper.asked' || event.type === 'step.started') open.add(event.step)
      if (event.type !== 'step.finished') continue
      if (!open.delete(event.step) && event.result !== 'skipped' && event.result !== 'canceled') wrong.push(`${event.step} ended and had not begun`)
    }
    if (open.size > 0 && state !== 'canceled' && state !== 'overdue') wrong.push(`${[...open].join()} never ended, and the run is ${state}`)
    return wrong
  })
}

/** Who asked for a change. */
function asker({ told }: Ended, { runId, key }: Change): Told<Extract<RunEvent, { type: 'action.asked' }>> | undefined {
  return ofType(told, 'action.asked').find((one) => one.runId === runId && (key === one.event.requestKey || key.startsWith(`${one.event.requestKey}/`) || key.startsWith(`${one.event.requestKey}@`)))
}

/** Each change happened once, and the record says so. */
function changesOnce(ended: Ended): string[] {
  const { told, changes } = ended
  const wrong: string[] = []
  const asked = ofType(told, 'action.asked')
  const actions = ofType(told, 'action.done').filter(({ runId, event }) => asked.some((one) => one.runId === runId && one.event.requestKey === event.requestKey && one.event.tool.kind === 'action'))
  const receipts = new Set(actions.map(({ event }) => event.receipt))
  const unknown = ofType(told, 'action.unknown').length
  if (receipts.size > changes.length || receipts.size + unknown < changes.length) wrong.push(`${changes.length} changes, and ${receipts.size} receipts with ${unknown} unknown`)
  const names = changes.map(({ action, tag }) => `${action} ${tag}`)
  for (const name of new Set(names.filter((name, at) => names.indexOf(name) !== at))) wrong.push(`${name} happened twice`)
  return [...wrong, ...changes.flatMap((change) => (asker(ended, change) ? [] : [`nobody asked for ${change.key}`]))]
}

/** No helper can do more than the agent that asked it, and what costs much has a yes. */
function rights(ended: Ended): string[] {
  const { team, told, changes } = ended
  const wrong: string[] = []
  for (const change of changes) {
    const { action, amount, key, at } = change
    const by = asker(ended, change)
    if (!by) continue
    const agent = team.pkg.agents[by.actor.id]!
    const lead = by.actor.calledBy === undefined ? null : team.pkg.agents[by.actor.calledBy]!
    const may = (one: typeof agent, refs: readonly string[]) => one.mode === 'act' && refs.some((ref) => toolOf(ref).id === action) && team.allowed.get(one.id)!.has(action)
    if (!may(agent, agent.tools)) wrong.push(`${agent.id} may not ${action}, and did it at ${key}`)
    if (lead && !may(lead, [...lead.tools, ...(lead.team!.tools ?? [])])) wrong.push(`${lead.id} may not ${action}, and ${agent.id} did it for them at ${key}`)
    if (lead && !lead.team!.helpers.find((one) => one.agent === agent.id)?.hands_over?.includes(objectOf(action))) wrong.push(`${agent.id} was not given ${objectOf(action)}, and changed it at ${key}`)
    if (action === 'pay' && amount > FREE && !ofType(told, 'approval.decided').some(({ event, at: then }) => event.result === 'given' && then <= at)) wrong.push(`${key} had no yes`)
  }
  return wrong
}

/** In a case, one agent at a time changes an object: whoever began has it until its step is over. */
function oneWriter(ended: Ended): string[] {
  const { changes } = ended
  return changes.flatMap((first, at) =>
    changes.slice(at + 1).flatMap((second) => {
      const [one, other] = [asker(ended, first), asker(ended, second)]
      if (!one || !other || objectOf(first.action) !== objectOf(second.action) || byWhom(one) === byWhom(other)) return []
      const end = endOf(ended, first.runId, stepOf(first.key), one)
      return end && end.at <= second.at ? [] : [`${byWhom(one)} still had ${objectOf(first.action)} from ${first.key} when ${byWhom(other)} changed it at ${second.key}`]
    }),
  )
}

/** Who is told that another agent has the right, is told the truth. */
function noFalseNo(ended: Ended): string[] {
  const { told, team } = ended
  const asked = ofType(told, 'action.asked')
  const handed = ofType(told, 'helper.asked')
  const WRITTEN_WITHIN_MS = 500
  /**
   * Whether somebody else can have had it between the question and the no: another agent of the case, or a helper of the same step. An action
   * stands in the record a moment after its agent has taken the right, and the end of a step has the time from before it was written.
   */
  const isTaken = (question: Told, no: Told, object: string, own: string | null): boolean => {
    const whileOpen = (from: Told, step: string) => from.at <= no.at + WRITTEN_WITHIN_MS && (endOf(ended, from.runId, step, from)?.at ?? Infinity) + WRITTEN_WITHIN_MS >= question.at
    return (
      asked.some((one) => byWhom(one) !== byWhom(question) && one.event.tool.kind === 'action' && objectOf(one.event.tool.id) === object && whileOpen(one, stepOf(one.event.requestKey))) ||
      handed.some((one) => one.event.handsOver.includes(object) && (byWhom(one) !== byWhom(question) ? whileOpen(one, stepOf(one.event.step)) : one.event.step !== own && one.runId === no.runId && one.number < no.number && whileOpen(one, one.event.step)))
    )
  }
  const refused = ofType(told, 'action.refused').flatMap((no) => {
    if (no.event.problem.code !== 'not_the_writer') return []
    const by = asked.find((one) => one.runId === no.runId && one.event.requestKey === no.event.requestKey)!
    const object = objectOf(by.event.tool.id)
    const { id, calledBy } = by.actor
    if (calledBy !== undefined) {
      const has = team.pkg.agents[calledBy]!.team!.helpers.find(({ agent }) => agent === id)?.hands_over?.includes(object)
      return has ? [`${id} was given ${object}, and may not use it at ${no.event.requestKey}`] : []
    }
    return isTaken(by, no, object, null) ? [] : [`nobody else had ${object}, and ${id} may not change it at ${no.event.requestKey}: ${no.event.problem.message}`]
  })
  const notGiven = ofType(told, 'step.finished').flatMap((no) => {
    if (no.event.problem?.code !== 'not_the_writer') return []
    const by = handed.find((one) => one.runId === no.runId && one.event.step === no.event.step)
    if (!by || by.event.handsOver.some((object) => isTaken(by, no, object, by.event.step))) return []
    return [`nobody else had ${by.event.handsOver.join()}, and it could not be given to ${no.event.step}: ${no.event.problem.message}`]
  })
  return [...refused, ...notGiven]
}

/** At most so many helpers work at once, and only one of those that change something. */
function atOnce({ team, told }: Ended): string[] {
  const wrong: string[] = []
  const open = new Map<string, Set<string>>()
  for (const { runId, event, actor } of told) {
    if (event.type === 'run.finished') for (const name of open.keys()) if (name.startsWith(runId)) open.delete(name)
    if (event.type !== 'step.finished' && !(event.type === 'step.started' && event.kind === 'helper')) continue
    const at = askedAt(event.step)
    if (!at) continue
    const { team: rules } = team.pkg.agents[actor.calledBy!]!
    const isWriter = team.pkg.agents[at.helper]!.mode === 'act'
    for (const [name, most] of [[`${runId} ${at.lead}`, rules!.at_once!], ...(isWriter ? [[`${runId} ${at.lead} writers`, 1] as const] : [])] as const) {
      const steps = open.get(name) ?? new Set()
      open.set(name, steps)
      if (event.type === 'step.finished') steps.delete(event.step)
      else if (steps.add(event.step).size > most) wrong.push(`${[...steps].join()} at once, and ${most} may be`)
    }
  }
  return wrong
}

/** What an agent and its helpers paid counts for both. */
function limits(ended: Ended): string[] {
  const paid = new Map<string, number>()
  for (const change of ended.changes) {
    const by = asker(ended, change)
    if (by) for (const id of new Set([by.actor.id, byWhom(by)])) paid.set(id, (paid.get(id) ?? 0) + change.amount)
  }
  return [...paid].flatMap(([id, sum]) => (sum > MOST_OF_AGENT ? [`${id} paid ${sum}, and ${MOST_OF_AGENT} is the most`] : []))
}

/** The same question about the same facts reaches a person once for each attempt, and whoever had it decided with the same answer. */
function questions({ told }: Ended): string[] {
  const wrong: string[] = []
  const answers = new Map<string, string>()
  for (const { runId, event } of ofType(told, 'rule.decided')) {
    const name = `${runId} ${askedAt(event.step)?.lead ?? event.step} ${JSON.stringify(event.input)}`
    const answer = JSON.stringify([event.output, event.person])
    if ((answers.get(name) ?? answer) !== answer) wrong.push(`${event.step} decided with ${answer}, and another one with ${answers.get(name)}`)
    answers.set(name, answer)
  }
  return wrong
}

/** The run, the page "Agents and costs" and the record know the same costs, and count the same calls. */
function costs({ told, runs, tree }: Ended): string[] {
  const wrong: string[] = []
  const calls = ofType(told, 'model.called').map(({ runId, event, actor }) => ({ runId, step: event.step, cost: Number(event.costUsd ?? 0), agent: actor.id }))
  const sum = (some: ReadonlyArray<{ cost: number }>) => some.reduce((all, { cost }) => all + cost, 0)
  for (const { id, cost } of runs) if (Math.abs(sum(calls.filter(({ runId }) => runId === id)) - cost) > EXACT) wrong.push(`the run says that it cost ${cost}, and not ${sum(calls.filter(({ runId }) => runId === id))}`)
  if (Math.abs(Number(tree[0]!.totalUsd) - sum(calls)) > EXACT) wrong.push(`the page says that all cost ${tree[0]!.totalUsd}, and not ${sum(calls)}`)
  const pathOf = (runId: string) => (runId === runs[0]!.id ? runs[0]!.workflow : `${runs[0]!.workflow}>${runs.find(({ id }) => id === runId)!.workflow}`)
  const nameOf = (runId: string, step: string) => {
    const at = askedAt(step)
    return `${pathOf(runId)}:${stepOf(step).replace(/\/.*$/, '')}${at ? `/${at.helper}` : ''}`
  }
  const counted = Map.groupBy(calls, ({ runId, step }) => nameOf(runId, step))
  const asked = Map.groupBy(ofType(told, 'helper.asked'), ({ runId, event }) => nameOf(runId, event.step))
  for (const { id, kind, calls: times, costUsd, ...one } of tree) {
    if (kind === 'workflow') continue
    const real = counted.get(id) ?? []
    if (real.length !== times || Math.abs(sum(real) - Number(costUsd)) > EXACT) wrong.push(`the page says that ${id} made ${times} calls for ${costUsd}, and not ${real.length} for ${sum(real)}`)
    if (kind === 'helper' && one.times !== (asked.get(id)?.length ?? 0)) wrong.push(`the page says that ${id} was asked ${one.times} times, and not ${asked.get(id)?.length}`)
    if (one.times !== one.done + one.failed + one.canceled || one.open > 0) wrong.push(`the page says of ${id} ${JSON.stringify(one)}`)
    counted.delete(id)
  }
  if (counted.size > 0) wrong.push(`the page does not have ${[...counted.keys()].join()}`)
  return wrong
}
