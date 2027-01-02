/**
 * A question of a step to a model, without an agent (FLW-6): a class, points for a list, a judgement. Everything is around it that is around a call
 * of an agent: the stops, the rules of the area for what a model may read, the budgets of the step and of its case, and the record. A model that
 * gives no usable answer is told what is wrong with it, twice at most.
 */
import type { JsonSchema, Validator } from '@earendil-works/pi-schema'
import { compileSchema, readAnswer } from '../agent-step/answer.ts'
import type { Budgets, SharedBudget } from '../agent-step/budget.ts'
import { CallRecord } from '../agent-step/call-record.ts'
import { askPerson, checkAnswer, checkForModel, cleanAnswer, kindsWith, looksAtAnswers, whyHeld } from '../agent-step/content-step.ts'
import { emptyUse } from '../agent-step/limits.ts'
import { callModel, type ToRepair } from '../agent-step/model-step.ts'
import type { CallsAtWork } from '../agent-step/calls-at-work.ts'
import type { CodeDesk } from '../code/index.ts'
import type { CallRoom } from '../agent-step/room.ts'
import type { AgentStepFailure } from '../agent-step/types.ts'
import type { ContentAbout, ContentAllowed, ContentChecks, DurableContext, Json, ModelAnswer, ModelClient, ModelMessage, ModelRequest, Questions, RunRecord, RunScope, Stops } from '../contracts/index.ts'

/** How often the model may repair an answer that has another shape. */
export const MOST_REPAIRS = 2

export interface AskServices {
  ctx: DurableContext
  models: ModelClient
  stops: Stops
  content: ContentChecks
  questions: Questions
  budgets: Budgets
  /** The budgets of the area that are asked before each call. Left out: none is. */
  room?: CallRoom
  /** Keeps each call while it is on its way. Left out: nobody does. */
  callsAtWork?: CallsAtWork
  record: Pick<RunRecord, 'append'>
  /** The boxes, for a judge that is a program of the package. Left out: this server has none. */
  code?: CodeDesk | null | undefined
}

/** For whom a model is asked. All questions of one step have the same one. */
export interface Asker {
  scope: RunScope
  workflowId: string
  /** The key of the step, for its events. */
  step: string
  /** What people call it, in a question about it. */
  title?: string
  /** That of the step, and those of its case. */
  shared: readonly SharedBudget[]
  /** Time at work of one question, with its repairs. */
  activeMs: number
  until: Date | null
  waitsForModel: boolean
  waitsForRepair: readonly ToRepair[]
  /** What a person let go to a model in this step. A yes to one question holds for the others too. */
  allowed: ContentAllowed[]
}

export interface Asking {
  /** A role of `models.yaml`. */
  role: string
  instructions: string
  text: string
  /** What was said before in this question: an answer that whoever asks could not read, and what is wrong with it. */
  before?: { answer: string; message: string }
  /** Of the answer. The same object gives the same check. Null: a text, which whoever asks reads. */
  form: Form | null
  mostTokens: number
  modelLabels?: readonly string[]
  /** As in `ModelRequest`. */
  chances?: ModelRequest['chances']
}
/** The shape of an answer, and what checks it. */
export interface Form {
  schema: JsonSchema
  validator: Validator
}
export const formOf = (schema: JsonSchema): Form => ({ schema, validator: compileSchema(schema) })

export type NotAsked = { kind: 'failed'; code: AgentStepFailure; message: string }
type Answered = Extract<ModelAnswer, { kind: 'answer' }>
export type Asked = ({ kind: 'answered'; value: Json } & Pick<Answered, 'model' | 'chances'>) | NotAsked

const OVERDUE: NotAsked = { kind: 'failed', code: 'overdue', message: 'The time of the run was over before the step had its answer.' }

/** One question. `key`: its place in the run, for its durable steps. */
export async function askModel(key: string, { role, instructions, text, before, form, mostTokens, modelLabels, chances: wanted }: Asking, of: Asker, services: AskServices): Promise<Asked> {
  const { ctx, content, record, questions, callsAtWork } = services
  const { scope, workflowId, step, until, allowed } = of
  const about: ContentAbout = { run: scope.runId, workflow: workflowId }
  const actor = { kind: 'workflow', id: workflowId } as const
  const written = new CallRecord({ ctx, record, scope, step, actor, thoughts: { content, about, ...(modelLabels?.length && { modelLabels }) }, ...(callsAtWork && { atWork: callsAtWork }) })
  const messages: ModelMessage[] = [{ role: 'user', text }, ...(before ? [{ role: 'assistant' as const, text: before.answer, toolCalls: [], vendor: null }, { role: 'user' as const, text: before.message }] : [])]
  const use = emptyUse()
  let counted = { messages: 0, tokens: 0 }
  for (let asked = 1; ; asked++) {
    const request: ModelRequest = {
      areaId: scope.areaId, runId: scope.runId, releaseDigest: scope.releaseDigest, role, instructions, messages: [...messages], tools: [], maxOutputTokens: mostTokens, ...(modelLabels?.length && { labels: modelLabels }), ...(wanted && { chances: wanted }),
    }
    const result = await callModel({
      ...services,
      key: `${key}/model-${asked}`,
      step,
      scope,
      who: { agentIds: [], workflowId },
      request,
      check: (one, signal) => checkForModel(content, scope, one, allowed, signal, about),
      clean: (answer, signal, opened) => cleanAnswer(content, scope, answer, request, signal, about, opened),
      ask: async (callKey, note) => {
        const isAllowed = await askPerson({ ctx, questions }, { scope, key: callKey, agent: null, step: of.title, note, until })
        if (isAllowed) allowed.push(...kindsWith(note, 'ask'))
        return isAllowed
      },
      // the budgets hold the money and the tokens. A call that got no answer is no repair: how often it is tried again is not counted here
      limits: { costUsd: null, tokens: null, modelCalls: Number.MAX_SAFE_INTEGER, toolCalls: 0, activeMs: of.activeMs },
      shared: of.shared,
      until,
      waitsForModel: of.waitsForModel,
      waitsForRepair: of.waitsForRepair,
      isWatched: false,
      use,
      counted,
      atWork: written,
      report: (callKey, answer, note, more) => written.call(callKey, request, answer, note, more),
    })
    switch (result.kind) {
      case 'limit': return { kind: 'failed', ...result.hit }
      case 'held': return until !== null && ctx.now() >= until ? OVERDUE : { kind: 'failed', code: 'content_refused', message: whyHeld(result.note) }
      case 'not_wanted':
      case 'overdue': return OVERDUE
      case 'failed': return whyNoAnswer(result.answer, result.triedOften)
    }
    const { message, usage, model, chances } = result.answer
    const read = readAsked(result.answer, form, mostTokens)
    let wrong: Wrong
    if (read.kind === 'wrong') wrong = read
    else {
      const { value } = read
      const checked = (await looksAtAnswers({ ctx, content }, scope, `${key}/answer-${asked}`, about))
        ? await checkAnswer({ ctx, content, record }, { scope, name: `${key}/answer-${asked}`, actor, output: value, isForPerson: false, about, ...(modelLabels?.length && { modelLabels }) })
        : { output: value, why: null }
      if (checked.why === null) return { kind: 'answered', value: checked.output, model, ...(chances && { chances }) }
      wrong = { kind: 'wrong', code: 'content_refused', problem: `${checked.why} Write the whole answer again without that.` }
    }
    if (asked > MOST_REPAIRS) return neverUsable(wrong, asked)
    messages.push(message, { role: 'user', text: wrong.problem })
    // the vendor has counted what stands before the last message
    counted = { messages: messages.length - 1, tokens: usage.input + usage.cacheRead + usage.cacheWrite + usage.output }
  }
}

type Wrong = { kind: 'wrong'; code: AgentStepFailure; /** For the model. */ problem: string }
/** The value of an answer, or what the model has to repair. */
export function readAsked({ message, ended }: Pick<Answered, 'message' | 'ended'>, form: Form | null, mostTokens: number): { kind: 'value'; value: Json } | Wrong {
  if (ended === 'length') return { kind: 'wrong', code: 'answer_cut', problem: `The answer was cut off at ${mostTokens} tokens. Answer again, and shorter.` }
  if (form === null) return { kind: 'value', value: message.text }
  const reading = readAnswer(message.text, form.validator)
  return reading.ok ? { kind: 'value', value: reading.value } : { kind: 'wrong', code: 'answer_invalid', problem: reading.message }
}
export const neverUsable = ({ code, problem }: Wrong, asked: number): NotAsked => ({ kind: 'failed', code, message: `The model gave no usable answer in ${asked} tries. The last problem: ${problem}` })

export function whyNoAnswer({ code, message }: Extract<ModelAnswer, { kind: 'failed' }>, triedOften: boolean): NotAsked {
  if (code === 'too_long') return { kind: 'failed', code: 'step_too_large', message: `What the step gives its model is longer than it can read. Give the step less. (${message})` }
  if (triedOften) return { kind: 'failed', code: 'model_unavailable', message: `The model did not answer in several tries. The last answer: ${message}` }
  return { kind: 'failed', code: code as AgentStepFailure, message }
}
