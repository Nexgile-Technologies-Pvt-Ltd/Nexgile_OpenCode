/** What the steps that ask a model have in common: whether their input fits before anything is paid, and whether a second attempt can go better. */
import type { Danger } from '@nexgile/agent-spec/danger'
import { type AnswerSources, checkData, type ObjectData, type Retry } from '@nexgile/agent-spec/schema'
import type { AgentStepRequest, AgentStepResult } from '../agent-step/index.ts'
import type { SameLetter } from '../came-again/before.ts'
import { beginsWithThanks } from '../came-again/only-thanks.ts'
import type { PromisedInWork } from '../promises/told.ts'
import { type ActionRequest, type FitRules, type Json, type JsonObject, KINDS_FOR_WORK, type SentencesRule } from '../contracts/index.ts'
import { knownValues } from './hidden.ts'
import { StepProblem } from './problems.ts'
import type { LetterAsk } from '../store/index.ts'
import type { RunStart } from './services.ts'
import type { Read } from './work.ts'
import type { WorkflowRun } from './workflow-run.ts'

/** Failures of an agent that a second attempt would only meet again, or must not. */
export const FINAL_FOR_AGENTS: ReadonlySet<string> = new Set([
  'content_refused', 'off_topic', 'no_sense', 'action_unknown', 'not_wanted', 'budget_reached', 'too_many_tokens', 'too_many_calls', 'price_unknown', 'not_allowed', 'not_set_up', 'model_gone', 'not_for_agent', 'step_too_large', 'filtered', 'in_circles', 'not_known', 'no_workbench', 'data_deleted', 'not_sourced',
])

/**
 * What a step hands on has to be what the other one takes, as for whoever starts a workflow from outside. Of a hidden value, the true one
 * counts. Reads, actions, code and exact rules look at their input themselves. Call it in the durable step that begins the work.
 */
export async function mustFit(run: WorkflowRun, input: Read<JsonObject>, takes: ObjectData | undefined, who: string): Promise<void> {
  if (takes === undefined) return
  const shown = (input as { value: JsonObject }).value
  const { value } = await knownValues(run.services.content, run.scope, shown, KINDS_FOR_WORK)
  const [wrong] = checkData(takes, value)
  if (wrong) throw new StepProblem('input', `The input does not fit ${who}${wrong.path.length > 0 ? `, at "${wrong.path.join('.')}"` : ''}. ${wrong.whenHidden !== undefined && at(shown, wrong.path) !== at(value, wrong.path) ? wrong.whenHidden : wrong.message}`)
}

const at = (value: unknown, path: readonly (string | number)[]): unknown => path.reduce<unknown>((inside, part) => (inside as Record<string, unknown> | undefined)?.[part], value)

export function mayGoAgain(retry: Retry | undefined, result: Pick<Extract<AgentStepResult, { kind: 'failed' }>, 'code' | 'receipts'>): boolean {
  if (FINAL_FOR_AGENTS.has(result.code)) return false
  // Proven that nothing has happened: the agent has done no action
  return retry?.errors === 'any_error' || result.receipts.length === 0
}


export const untilOf = (deadline: Date | null): { until?: Date } => (deadline === null ? {} : { until: deadline })
/** What ends a wait: its own time, or the deadline of the run when that comes first. */
export const earlier = (deadline: Date | null, own: Date): Date => (deadline !== null && deadline < own ? deadline : own)
export const later = (time: Date, ms: number): Date => new Date(time.getTime() + ms)

/** For the gateway: what the systems of a try say without being asked. */
export const pinnedReads = ({ trial }: RunStart): Pick<ActionRequest, 'pinned'> => (trial?.pins && { pinned: trial.pins.reads }) ?? {}

/** What the rules of the area ask of an attempt: of the text that comes in, and of the sentences of the answer. */
export type AskedByRules = {
  sourcesRule: SentencesRule | null
  /** `FitRules`, as they are kept. Left out also in what a version before GRD-5 has kept: then nothing is asked. */
  fitRules?: JsonObject | null
  /** What in this work is asked about somebody's own data, and people have it before them. Left out: nothing. */
  ownData?: LetterAsk[]
  /** What the company has promised before in this matter, or to this person, and nothing was done since. Left out: nothing. */
  promised?: PromisedInWork
  /** What in this work says that somebody was hurt, or can be, and people have it before them. Left out: nothing. */
  danger?: Danger[]
  /** The letter with which the run began says nothing but thanks. Left out: it says more, or nobody has written one. */
  onlyThanks?: true
  /** It had come before, and what became of it then, with the names of the actions in their files. Left out: it had not. */
  sameLetter?: SameLetter
}
/**
 * What the rules ask now. Without `input`, somebody talks with the agent. Ask in the durable step in which an attempt begins, and hand the answer to `agentRequest`: a program that goes on with the run
 * then holds the text and the answer to the same, whatever has changed meanwhile.
 */
export const askedByRules = async ({ services: { content, ownData: desk, promises, dangers, sameLetter: letters }, scope, start: { workflow, startedBy, input: begunWith, letterBefore } }: WorkflowRun, input?: Json): Promise<AskedByRules> => {
  const { areaId, caseId, runId } = scope
  const of = { areaId, caseId, about: { run: runId, workflow } }
  const [sourcesRule, fitRules, ownData = [], promised = null, danger = [], sameLetter = null] = await Promise.all([content.sourcesRule?.(of), content.fitRules?.(of), desk?.inWork({ areaId, runId }, input), promises?.before(scope, { isTalk: input === undefined }), dangers?.inWork({ areaId, caseId, runId }, input), input !== undefined && letterBefore ? letters?.of(areaId, letterBefore) : null])
  return { sourcesRule: sourcesRule ?? null, ...(fitRules && { fitRules: fitRules as unknown as JsonObject }), ...(ownData.length > 0 && { ownData }), ...(promised && { promised }), ...(danger.length > 0 && { danger }), ...(input !== undefined && startedBy.kind === 'event' && beginsWithThanks(begunWith) && { onlyThanks: true as const }), ...(sameLetter && { sameLetter }) }
}

/** What an agent of this run works on. `key`: its place in the run. */
export function agentRequest(run: WorkflowRun, { id: stepId, title, agent: agentId, sources }: { id: string; title: string; agent: string; sources?: AnswerSources | undefined }, key: string, input: JsonObject, rests: readonly string[], { sourcesRule, fitRules = null, ownData, promised, danger, onlyThanks, sameLetter }: AskedByRules): AgentStepRequest {
  const { services, scope, start, checked: { pkg } } = run
  const { workflow: workflowId, forPerson, startedAt, happenedAt, mailInCopy, repeats, trial } = start
  return services.agents.requestFor({
    pkg, agentId, key, stepTitle: title, scope, workflowId, forPerson, input, observationIds: rests, ...run.seen(rests), startedAt, ...(happenedAt !== undefined && { happenedAt }), ...(mailInCopy && { mailInCopy }), ...(run.run.person && { person: run.run.person }),
    ...(repeats && { origin: repeats.origin }), ...(run.checked.isDeciding(stepId) && { decides: true as const }), ...(trial && { isTrial: true as const }), ...(trial?.model !== undefined && { model: trial.model }), ...pinnedReads(start), ...(sources && { sources }), sourcesRule, fitRules: fitRules as unknown as FitRules | null, ...(ownData && { ownData }), ...(promised && { promised }), ...(danger && { danger }), ...(onlyThanks && { onlyThanks }), ...(sameLetter && { sameLetter: { ...sameLetter, did: sameLetter.did.map(({ action, state }) => ({ action: pkg.actions[action]?.title ?? action, state })) } }),
  })
}
