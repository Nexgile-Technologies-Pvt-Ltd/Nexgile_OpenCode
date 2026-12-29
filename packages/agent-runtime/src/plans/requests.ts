/** The agent of a step `plan` in its three parts: whoever plans, one worker, and whoever puts the results together (FLW-7). Each is an agent step like every other one, and none of them has more than the agent and the step allow. */
import type { DataSchema, ObjectData } from '@nexgile/agent-spec/schema'
import { jsonSchemaOf } from '@nexgile/agent-spec/schema'
import { PLAN_TEXTS } from '@nexgile/agent-spec/plans'
import { asMoney, moneyToBillionths, ofInput, type AgentStepRequest, type BudgetLimits, type ReadThing, type SharedBudget, type StepEnds, type StepLimits, type StepPart } from '../agent-step/index.ts'
import type { Json, JsonObject } from '../contracts/index.ts'

type Agent = AgentStepRequest['agent']

const text = (description: string, maxLength: number): DataSchema => ({ type: 'string', description, maxLength })
const list = (description: string, items: DataSchema): DataSchema => ({ type: 'array', description, items })
const PLAN_FIELDS = (hasTools: boolean) => ({
  why: text('Why the work is shared out like this, in one or two sentences.', PLAN_TEXTS.why),
  jobs: list('The jobs.', {
    type: 'object',
    properties: {
      id: text('A short name in small letters, with digits and hyphens: prices-of-lines.', 40),
      title: text('What it is, in a few words, as people read it.', PLAN_TEXTS.title),
      what: text('What the worker has to do and to find out, with all that it has to know for it.', PLAN_TEXTS.what),
      parts: list('Shares of the job, each for a worker of its own. Left out: one worker does all of it.', text('One share.', PLAN_TEXTS.part)),
      needs: list('The ids of the jobs whose results it needs first.', { type: 'string' }),
      ...(hasTools && { tools: list('The names of the tools that its workers may use.', { type: 'string' }) }),
    },
    required: ['id', 'title', 'what', ...(hasTools ? ['tools'] : [])],
  }),
}) satisfies Record<string, DataSchema>

/** What the planner answers. `isFirst`: there is nothing to look at yet. */
export function formOfPlan(isFirst: boolean, hasTools: boolean): ObjectData {
  const { why, jobs } = PLAN_FIELDS(hasTools)
  if (isFirst) return { type: 'object', properties: { why, jobs }, required: ['why', 'jobs'] }
  return {
    type: 'object',
    properties: { why, enough: { type: 'boolean', description: 'Nothing more has to be done.' }, jobs, missing: list('With "enough": what the goal asks for and nobody could find out.', text('One thing.', PLAN_TEXTS.missing)) },
    required: ['why', 'enough', 'jobs'],
  }
}

/** What a worker answers. */
export const WORKER_FORM: ObjectData = {
  type: 'object',
  properties: { result: text('What came out, with everything that matters.', PLAN_TEXTS.result), missing: list('What you could not find out.', text('One thing.', PLAN_TEXTS.missing)) },
  required: ['result'],
}
/** What is wrong with the answer of a worker that fits this form. */
export function problemOfResult(answer: Json): string | null {
  const { result, missing = [] } = answer as { result: string; missing?: string[] }
  return result.trim() === '' && missing.length === 0 ? 'Your answer is empty. Write what came out into "result", or into "missing" what you could not find out.' : null
}

const withForm = (output: ObjectData): Pick<Agent, 'output' | 'outputSchema'> => ({ output, outputSchema: jsonSchemaOf(output) as JsonObject })

/** Whoever makes the plan: it has no tool, and remembers and writes nothing. Its know-how stays. */
export function plannerOf(request: AgentStepRequest, { part, isFirst, hasTools, accepts, limits }: { part: StepPart; isFirst: boolean; hasTools: boolean; accepts: (answer: Json) => string | null; limits: StepLimits }): AgentStepRequest {
  const { memory: _memory, calculate: _calculate, opensFiles: _opensFiles, writes: _writes, sources: _sources, team: _team, ...agent } = request.agent
  return { ...request, part, accepts, agent: { ...agent, tools: [], rules: [], ...withForm(formOfPlan(isFirst, hasTools)), limits } }
}

/** One worker: only with the tools of its job. It remembers nothing and writes no file into the case, because nobody would know which of many did. */
export function workerOf(request: AgentStepRequest, { part, tools, model, ends, limits }: { part: StepPart; tools: ReadonlySet<string>; model: string; ends: StepEnds; limits: StepLimits }): AgentStepRequest {
  const { memory: _memory, writes: _writes, sources, team: _team, opensFiles, ...agent } = request.agent
  const own = agent.tools.filter(({ name }) => tools.has(name))
  return {
    ...request, part, ends, accepts: problemOfResult, ...(sources && { tellsThings: true as const }),
    agent: { ...agent, model, tools: own, rules: agent.rules.filter(({ name }) => tools.has(name)), ...(opensFiles && own.length > 0 && { opensFiles }), ...withForm(WORKER_FORM), limits },
  }
}

/** Whoever puts it together: it looks nothing up any more. What it rests on is what the workers have read. */
export function lastOf(request: AgentStepRequest, { part, things, limits }: { part: StepPart; things: readonly ReadThing[]; limits: StepLimits }): AgentStepRequest {
  const { opensFiles: _opensFiles, ...agent } = request.agent
  return { ...request, part, readBefore: [ofInput(request.input), ...things], agent: { ...agent, tools: [], rules: [], limits } }
}

/** The tools of the agent that a step names, by the names that its model knows. Null in `named`: all of them. */
export function toolsFor({ agent }: Pick<AgentStepRequest, 'agent'>, named: readonly string[] | null): Array<{ name: string; ref: string; description: string }> {
  const all = [...agent.tools.map(({ name, ref, description }) => ({ name, ref: `${ref.kind}:${ref.id}`, description })), ...agent.rules.map(({ name, id, description }) => ({ name, ref: `rule:${id}`, description }))]
  return named === null ? all : all.filter(({ ref }) => named.includes(ref))
}

// --- Limits -------------------------------------------------------------------------------------------------------------------------------

/** So much of the budget and of the time of the step the plans and the workers may use. The rest is for putting it together. */
const PART_OF_WORK = 0.8
export const forWork = (ms: number): number => Math.floor(ms * PART_OF_WORK)

/** The budget of the work inside that of the step. Each call of a planner or a worker takes from both. */
export function budgetOfWork(step: SharedBudget, key: string, owner: string): SharedBudget {
  const { costUsd, tokens } = step
  return { ...step, key, owner, costUsd: costUsd === null ? null : asMoney(Math.floor(moneyToBillionths(costUsd) * PART_OF_WORK)), tokens: tokens === null ? null : Math.floor(tokens * PART_OF_WORK) }
}

/** The smaller one of each: what the file of the agent says, what the step says for one worker, and the time that is left. */
export function limitsWithin(agent: StepLimits, own: { budget?: BudgetLimits | undefined; modelCalls?: number | undefined; activeMs?: number | undefined }, leftMs: number): StepLimits {
  const { budget, modelCalls = Infinity, activeMs = Infinity } = own
  const blocked = agent.blocked ?? budget?.blocked
  return {
    costUsd: budget?.costUsd == null ? agent.costUsd : agent.costUsd === null || moneyToBillionths(budget.costUsd) < moneyToBillionths(agent.costUsd) ? budget.costUsd : agent.costUsd,
    tokens: budget?.tokens == null ? agent.tokens : Math.min(budget.tokens, agent.tokens ?? Infinity),
    modelCalls: Math.min(agent.modelCalls, modelCalls),
    toolCalls: agent.toolCalls,
    activeMs: Math.max(1, Math.min(agent.activeMs, activeMs, leftMs)),
    ...(blocked && { blocked }),
  }
}
