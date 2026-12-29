/**
 * One call of a helper (TMS-1): an agent that asks helpers sees each one as a tool, and this is what happens when it calls it. The helper is
 * an agent step of its own, with its own tools and limits, and works for the time of this one call. What it gives back is a text to read for
 * the agent that asked, whatever stands in it, and a helper that fails is an answer too and not the end of the case.
 */
import type { ObjectData } from '@nexgile/agent-spec/schema'
import { type Actor, type JsonObject, type Problem, recordedProblem, type RunEvent } from '../contracts/index.ts'
import type { Decided } from '../knowledge/compare.ts'
import type { SharedBudget } from './budget.ts'
import { markAsData, shorten } from './data-text.ts'
import type { SameQuestions } from './same-questions.ts'
import { RECORD_OPTIONS } from './steps.ts'
import type { ReadThing } from './read-here.ts'
import type { ToolOutcome } from './tool-step.ts'
import type { AgentStepRequest, AgentStepResult, AgentStepServices } from './types.ts'

/** Another agent of the package that this one may ask. */
export interface StepHelper {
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
  /** The objects that it may change while it works. */
  handsOver: readonly string[]
  /** The step of the helper for one call. */
  requestFor(call: { key: string; input: JsonObject; observationIds: readonly string[] }): AgentStepRequest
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
  /** How long the agent that asks may still work. */
  leftMs: number
  /** What the agent that asks has read so far, and whether it needs to hear what its helpers read. */
  things: readonly ReadThing[]
  collects: boolean
  /** `runAgentStep`. */
  run: (request: AgentStepRequest, services: AgentStepServices) => Promise<AgentStepResult>
}

/** `result` is null when the helper did not begin. */
export interface HelperAnswer {
  outcome: ToolOutcome
  result: AgentStepResult | null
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

export async function askHelper(asking: Asking, { helper, key, input, observationIds }: HelperCall): Promise<HelperAnswer> {
  const { request, services, budgets, sameQuestions, leftMs, things, collects, run } = asking
  const { ctx, record, rights } = services
  const { scope, agent, until = null, waitsForModel = false, waitsForRepair = [] } = request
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
      const right = handsOver.length === 0 ? ({ has: true } as const) : await rights.give({ scope, step: request.key, agentId: agent.id, calledBy: null }, { agentId, step: key }, handsOver)
      if (right.has) return { retries, problem: null }
      const problem = { code: 'not_the_writer', message: `The right to change "${right.object}" cannot be handed over: in this case, the agent "${right.holder}" has it.` }
      await write(retries, own, ends(problem, []))
      return { retries, problem }
    },
    RECORD_OPTIONS,
  )
  if (begun.problem) return { outcome: failed(helper, begun.problem, []), result: null, decided: null }

  const of = helper.requestFor({ key, input, observationIds })
  const { limits } = of.agent
  const result = await run(
    { ...of, until, allowed: request.allowed, waitsForModel, waitsForRepair, ...(request.isWatched && { isWatched: true }), ...(request.reader && { reader: request.reader }), calledBy: agent.id, budgets, sameQuestions, ...(helper.needsSources && { readBefore: things }), ...(collects && { tellsThings: true }), agent: { ...of.agent, limits: { ...limits, activeMs: Math.min(limits.activeMs, leftMs) } } },
    services,
  )
  await ctx.step(
    `${key}@end`,
    async () => {
      if (handsOver.length > 0) await rights.takeBack(scope, key)
      const { observationIds: seen } = result
      await write(begun.retries, own, result.kind === 'done' ? { type: 'step.finished', v: 2, step: key, result: 'done', output: result.output, problem: null, observationIds: seen } : ends({ code: result.code, message: result.message }, seen))
      return null
    },
    RECORD_OPTIONS,
  )
  const ms = result.use.activeMs
  if (result.kind === 'failed' && result.attemptId !== null) return { outcome: { kind: 'unknown', attemptId: result.attemptId, ms }, result, decided: null }
  const outcome = result.kind === 'done' ? done(helper, result) : failed(helper, result, doneBefore(of, result))
  const { output } = of.agent
  const decided = result.kind === 'done' && output && of.agent.tools.some(({ documents }) => documents?.use === 'decide') ? { output, answer: result.output } : null
  return { outcome: { ...outcome, ms }, result, decided }
}

/** Nothing in these texts may differ between two calls that gave the same: the agent that asks is told when it goes in circles. */
function done({ agentId }: StepHelper, { output }: Extract<AgentStepResult, { kind: 'done' }>): ToolOutcome {
  const { text } = shorten(JSON.stringify(output, null, 2))
  return { kind: 'told', text: `The helper is done. Its answer:\n${markAsData(`helper ${agentId}`, text)}`, isError: false, receipt: null, ms: 0 }
}

function failed({ agentId }: StepHelper, { code, message }: { code: string; message: string }, before: readonly string[]): ToolOutcome {
  const did = before.length === 0 ? 'It has changed nothing.' : `Before that it did this, and it stays done: ${before.join(', ')}.`
  const text = `The helper failed (${code}) and gave no answer. ${did} Why it failed:\n${markAsData(`helper ${agentId}`, shorten(message).text)}`
  return { kind: 'told', text, isError: true, receipt: null, ms: 0 }
}

/** The actions that a helper has done, by the names of their tools. */
function doneBefore({ agent }: AgentStepRequest, { messages }: AgentStepResult): string[] {
  const actions = new Set(agent.tools.filter(({ ref }) => ref.kind === 'action').map(({ name }) => name))
  return messages.flatMap((message) => (message.role === 'tool' && !message.isError && actions.has(message.name) ? [message.name] : []))
}
