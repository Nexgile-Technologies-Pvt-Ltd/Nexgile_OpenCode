/**
 * One call of a helper (TMS-1): an agent that asks helpers sees each one as a tool, and this is what happens when it calls it. The helper is
 * an agent step of its own, with its own tools and limits, and works for the time of this one call. What it gives back is a text to read for
 * the agent that asked, whatever stands in it, and a helper that fails is an answer too and not the end of the case.
 */
import type { Lists, ObjectData } from '@nexgile/agent-spec/schema'
import { type Actor, asHelperOf, type Json, type JsonObject, type Problem, recordedProblem, type RunEvent } from '../contracts/index.ts'
import type { Decided } from '../knowledge/compare.ts'
import type { SharedBudget } from './budget.ts'
import { markAsData, MAX_TOOL_TEXT, shorten } from './data-text.ts'
import type { Deed } from '../claims/index.ts'
import { inputInShort } from './older-messages.ts'
import { fitsShort } from './short-lists.ts'
import { type OtherAnswer, type OtherHelper, ofOther } from './other-helper.ts'
import type { Places } from './places.ts'
import type { SameQuestions } from './same-questions.ts'
import { RECORD_OPTIONS } from './steps.ts'
import type { ReadThing } from './read-here.ts'
import type { ToolOutcome } from './tool-step.ts'
import type { AgentStepRequest, AgentStepResult, AgentStepServices } from './types.ts'

/** Another agent that this one may ask: one of the same package, or one of another package that has a run of its own. */
export type StepHelper = HelperTool & ({ /** The step of the helper for one call. */ requestFor(call: { key: string; input: JsonObject; observationIds: readonly string[] }): AgentStepRequest; other?: undefined } | { other: OtherHelper; requestFor?: undefined })

interface HelperTool {
  /** As the record names it. One of another package has the name of that one in front: `credit-check/credit-expert`. */
  agentId: string
  /** The name by which the model calls it. */
  name: string
  /** As people call it. */
  title?: string
  description: string
  /** JSON Schema of what it is given, and the same as the package writes it: it also knows amounts, which a JSON Schema cannot compare. */
  input: JsonObject
  takes: ObjectData
  /** It has an action. Such helpers work one after the other. */
  writes: boolean
  /** Every sentence of its answer needs a source, so it hears what the agent that asks has read. */
  needsSources?: true
  /** What its answer says that was done has to be true, so it hears what was done before. */
  needsDeeds?: true
  /** The objects that it may change while it works. */
  handsOver: readonly string[]
}

export interface HelperCall {
  helper: StepHelper
  /** The key of the helper's own step: `assess/clerk/1` for the first call of `clerk` in `assess`. */
  key: string
  input: JsonObject
  /** What the agent that asks has seen so far. */
  observationIds: readonly string[]
}

/** What the calls of one agent have in common. */
export interface Asking {
  request: AgentStepRequest
  services: AgentStepServices
  budgets: readonly SharedBudget[]
  sameQuestions: SameQuestions
  places: Places
  /** How long the agent that asks may still work. */
  leftMs: number
  /** What the agent that asks has read so far, and whether it needs to hear what its helpers read. */
  things: readonly ReadThing[]
  collects: boolean
  /** What was done before this call, by whoever asks too. */
  deeds: readonly Deed[]
  /** `runAgentStep`. */
  run: (request: AgentStepRequest, services: AgentStepServices) => Promise<AgentStepResult>
}

/** What the agent that asked takes over from a helper: what it used, what it saw and what it has done. */
export type HeardOfHelper = Pick<AgentStepResult, 'costUsd' | 'models' | 'observationIds' | 'receipts' | 'things'> & {
  use: Pick<AgentStepResult['use'], 'tokens' | 'unsaid'>
  /** The actions that it and its own helpers have done, by the names of their tools. */
  did: readonly string[]
  /** The same with what it was done with, and with what did not work. */
  deeds: readonly Deed[]
  /** What its answer names and it was given nowhere, and the addresses in it that it has read nowhere. */
  nowhere: readonly string[]
  unread?: AgentStepResult['unread']
  /** "Herr Kim" in its answer, where nothing that it was given says so. */
  salutations?: AgentStepResult['salutations']
  /** The time of the run is over, and it says so. */
  overdue: string | null
}

/** `heard` is null when the helper did not begin. */
export interface HelperAnswer {
  outcome: ToolOutcome
  heard: HeardOfHelper | null
  /** Its answer, when it searches for a decision: that one was held to its documents. */
  decided: Decided | null
}

/** What a helper would have been given does not fit its form, so it did not begin. The record says what was asked, and that it was refused. */
export async function refuseHelper({ request, services }: Pick<Asking, 'request' | 'services'>, { helper, key, input }: Pick<HelperCall, 'helper' | 'key'> & { input: unknown }): Promise<void> {
  const { ctx, record } = services
  const { scope, agent } = request
  const { agentId } = helper
  const isObject = typeof input === 'object' && input !== null && !Array.isArray(input)
  const asked: RunEvent = { type: 'helper.asked', v: 1, step: key, helper: agentId, input: isObject ? (input as JsonObject) : {}, handsOver: [] }
  const problem = { code: 'bad_input', message: 'What it was given did not have the shape that the helper takes.' }
  const ended: RunEvent = { type: 'step.finished', v: 2, step: key, result: 'failed', output: null, problem: recordedProblem(problem), observationIds: [] }
  const lead: Actor = { kind: 'agent', id: agent.id }
  await ctx.step(
    `${key}@refused`,
    async () => {
      const { retries } = ctx
      await record.append({ scope, eventKey: keyOf(asked, key, retries), actor: lead, event: asked })
      await record.append({ scope, eventKey: keyOf(ended, key, retries), actor: { ...lead, id: agentId, calledBy: agent.id }, event: ended })
      return null
    },
    RECORD_OPTIONS,
  )
}

const keyOf = (event: RunEvent, key: string, retries: number): string => (event.type === 'helper.asked' ? `${event.type}:${key}` : `${event.type}:${key}:${retries}`)

export async function askHelper(asking: Asking, call: HelperCall): Promise<HelperAnswer> {
  const { request, services } = asking
  const { helper, key, input } = call
  const { ctx, record, rights } = services
  const { scope, agent } = request
  const { agentId, handsOver } = helper
  const lead: Actor = { kind: 'agent', id: agent.id }
  const own: Actor = { ...lead, id: agentId, calledBy: agent.id }
  const write = async (retries: number, actor: Actor, event: RunEvent) => void (await record.append({ scope, eventKey: keyOf(event, key, retries), actor, event }))
  const ends = (problem: Problem, observationIds: string[]): RunEvent => ({ type: 'step.finished', v: 2, step: key, result: 'failed', output: null, problem: recordedProblem(problem), observationIds })

  const begun = await ctx.step(
    `${key}@asked`,
    async (): Promise<{ retries: number; problem: { code: string; message: string } | null }> => {
      const { retries } = ctx
      await write(retries, lead, { type: 'helper.asked', v: 1, step: key, helper: agentId, input, handsOver: [...handsOver] })
      await write(retries, own, { type: 'step.started', v: 1, step: key, kind: 'helper' })
      const right = handsOver.length === 0 ? ({ has: true } as const) : await rights.give({ scope, step: request.key, agentId: agent.id, calledBy: request.calledBy ?? null }, { agentId, step: key }, handsOver)
      if (right.has) return { retries, problem: null }
      const problem = { code: 'not_the_writer', message: `The right to change "${right.object}" cannot be handed over: in this case, the agent "${right.holder}" has it.` }
      await write(retries, own, ends(problem, []))
      return { retries, problem }
    },
    RECORD_OPTIONS,
  )
  if (begun.problem) return { outcome: failed(agentId, begun.problem, NOTHING_DONE), heard: null, decided: null }

  const { end, ...answer } = helper.other ? await askOther(asking, call, helper.other) : await askOwn(asking, call, helper.requestFor({ key, input, observationIds: call.observationIds }))
  await ctx.step(
    `${key}@end`,
    async () => {
      if (handsOver.length > 0) await rights.takeBack(scope, key, request.calledBy === undefined ? null : { agentId: agent.id, step: request.key })
      const { observationIds: seen } = answer.heard
      await write(begun.retries, own, 'output' in end ? { type: 'step.finished', v: 2, step: key, result: 'done', output: end.output, problem: null, observationIds: seen } : ends(end, seen))
      return null
    },
    RECORD_OPTIONS,
  )
  return answer
}

/** `end`: for the record. */
type Asked = HelperAnswer & { heard: HeardOfHelper; end: { output: Json } | { code: string; message: string } }

async function askOwn({ request, services, budgets, sameQuestions, places, leftMs, things, collects, deeds, run }: Asking, { helper }: HelperCall, of: AgentStepRequest): Promise<Asked> {
  const { agent, until = null, waitsForModel = false, waitsForRepair = [], isWatched, reader, asksOther, allowed } = request
  const { agentId } = helper
  const { limits } = of.agent
  const result = await run(
    {
      ...of, ...asHelperOf(agent.id, request), until, allowed, waitsForModel, waitsForRepair, budgets, sameQuestions, places,
      ...(isWatched && { isWatched }), ...(reader && { reader }), ...(asksOther && { asksOther }), ...(collects && { readBefore: things, tellsThings: true }), ...(deeds.length > 0 && { done: deeds }),
      agent: { ...of.agent, limits: { ...limits, activeMs: Math.min(limits.activeMs, leftMs) } },
    },
    services,
  )
  const ms = result.use.activeMs
  const did = [...doneBy(of, result), ...result.helpersDid]
  const heard: HeardOfHelper = { ...result, did, overdue: result.kind === 'failed' && result.code === 'overdue' ? result.message : null }
  if (result.kind === 'failed') {
    const outcome: ToolOutcome = result.attemptId === null ? { ...failed(agentId, result, did.length === 0 ? NOTHING_DONE : `Before that it did this, and it stays done: ${did.join(', ')}.`), ms } : { kind: 'unknown', attemptId: result.attemptId, ms }
    return { outcome, heard, decided: null, end: { code: result.code, message: result.message } }
  }
  const { output } = of.agent
  const decided = output && of.agent.tools.some(({ documents }) => documents?.use === 'decide') ? { output, answer: result.output } : null
  return { outcome: { ...done(agentId, result.output, agent.lists), ms }, heard, decided, end: { output: result.output } }
}

/** One of another package: it takes from the budgets of whoever asks, and what it needed stands in its own run. */
async function askOther({ request, budgets, collects }: Asking, { helper: { agentId, title = agentId }, key, input, observationIds }: HelperCall, other: OtherHelper): Promise<Asked> {
  const { agent, asksOther, waitsForModel = false } = request
  const answer: OtherAnswer = asksOther
    ? await asksOther({ helper: other, key, input, observationIds, asked: asHelperOf(agent.id, request), budgets, waitsForModel })
    : { kind: 'failed', runId: null, observationIds: [], code: 'cannot_run', message: 'Agents of other packages cannot be asked here.' }
  const { runId, observationIds: seen } = answer
  const mayHaveActed = other.expects.changes === true && runId !== null
  const heard: HeardOfHelper = {
    costUsd: '0', use: { tokens: 0, unsaid: 0 }, models: [], observationIds: seen, did: [], nowhere: [],
    deeds: mayHaveActed ? [{ title, tool: null, receipt: runId, when: 'now', state: answer.kind === 'done' ? 'done' : 'unknown', with: inputInShort(input), said: answer.kind === 'done' ? inputInShort(answer.output) : null }] : [],
    // whoever asks does not begin anew when something may have been done. What it was, the other run knows
    receipts: mayHaveActed ? [runId] : [],
    things: collects && answer.kind === 'done' ? [ofOther(other, answer.output)] : [],
    overdue: answer.kind === 'overdue' ? OVERDUE : null,
  }
  if (answer.kind === 'done') return { outcome: done(agentId, answer.output, request.agent.lists), heard, decided: null, end: { output: answer.output } }
  const problem = answer.kind === 'overdue' ? { code: 'overdue', message: OVERDUE } : { code: answer.code, message: answer.message }
  if (problem.code === 'action_unknown') return { outcome: { kind: 'unknown', attemptId: null, message: problem.message, ms: 0 }, heard, decided: null, end: problem }
  return { outcome: failed(agentId, problem, mayHaveActed ? 'It may have changed something before that, and that stays done.' : NOTHING_DONE), heard, decided: null, end: problem }
}

const OVERDUE = 'The time of the run was over before the answer came.'
const NOTHING_DONE = 'It has changed nothing.'

/** Nothing in these texts may differ between two calls that gave the same: the agent that asks is told when it goes in circles. */
function done(agentId: string, output: Json, lists: Lists | undefined): ToolOutcome {
  const all = JSON.stringify(output, null, 2)
  const text = all.length > MAX_TOOL_TEXT && fitsShort(output, lists) ? all : shorten(all).text
  return { kind: 'told', text: `The helper is done. Its answer:\n${markAsData(`helper ${agentId}`, text)}`, isError: false, receipt: null, ms: 0 }
}

/** `did`: a sentence about what it did before it failed. */
function failed(agentId: string, { code, message }: { code: string; message: string }, did: string): ToolOutcome {
  const text = `The helper failed (${code}) and gave no answer. ${did} Why it failed:\n${markAsData(`helper ${agentId}`, shorten(message).text)}\nDo not guess what it would have said. The same question gets the same end: ask it something else, or say in your answer what is missing.`
  return { kind: 'told', text, isError: true, receipt: null, ms: 0 }
}

/** The actions that a helper has done itself, by the names of their tools. */
function doneBy({ agent }: AgentStepRequest, { messages }: AgentStepResult): string[] {
  const actions = new Set(agent.tools.filter(({ ref }) => ref.kind === 'action').map(({ name }) => name))
  return messages.flatMap((message) => (message.role === 'tool' && !message.isError && actions.has(message.name) ? [message.name] : []))
}
