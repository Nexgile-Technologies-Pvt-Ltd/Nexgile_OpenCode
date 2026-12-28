/**
 * CWK-7: which model each agent of a cloud run works with, as the platform names them to the workspace (`threads:startWorkItemThread`,
 * `models`) and as the thread keeps them, and what the workspace says of it: for each step of the run the models that did it, with what
 * each cost.
 *
 * - The platform decides (`apps/platform-api/src/modules/ai-settings/model-words.ts`): a person chose a word, an admin said which model
 *   stands behind it. An agent that it names no model for works with the one it always took.
 * - `next` is asked once, when the first one refuses or is overloaded (`nextRunModel`); what did the work says so (`insteadOf`).
 * - A model that nobody named is told by its name too, without a word: a run says which model did what in every case.
 *
 * The names of the agents and the kinds are the platform's (`packages/platform-client/src/schemas/model-words.ts`); a test of server-core
 * holds the two equal, because this package does not depend on that one. Pure and browser-safe.
 */
import { z } from 'zod'
import type { ErrorCode } from '../agent/errors.ts'

export const RUN_MODEL_ROLES = ['builder', 'checker', 'readers', 'tester', 'summary'] as const
export type RunModelRole = (typeof RUN_MODEL_ROLES)[number]
export const RUN_MODEL_KINDS = ['strong', 'middle', 'quick'] as const
export type RunModelKind = (typeof RUN_MODEL_KINDS)[number]

const NAME_CHARS = 200
const name = z.string().min(1).max(NAME_CHARS)
/** A model and the connection of the workspace that has it (its slug). */
export const runModelSchema = z.object({ connection: name, model: name })
export type RunModel = z.infer<typeof runModelSchema>

const givenSchema = runModelSchema.extend({
  kind: z.enum(RUN_MODEL_KINDS),
  /** The one to ask when this one does not answer. */
  next: runModelSchema.optional(),
  /** The model that should have done it, and why it does not. */
  insteadOf: z.object({ model: name, why: z.enum(['not_offered', 'no_answer']) }).optional(),
})
export type GivenRunModel = z.infer<typeof givenSchema>
export const runModelsSchema = z.object({ builder: givenSchema, checker: givenSchema, readers: givenSchema, tester: givenSchema, summary: givenSchema }).partial()
export type RunModels = z.infer<typeof runModelsSchema>

/** A model that did a part of a step. */
export const runStepModelSchema = z.object({
  role: z.enum(RUN_MODEL_ROLES),
  /** Absent: nobody named it. */
  kind: z.enum(RUN_MODEL_KINDS).optional(),
  model: name,
  costUsd: z.number().min(0),
  insteadOf: givenSchema.shape.insteadOf,
})
export type RunStepModel = z.infer<typeof runStepModelSchema>
/** The most that a step names: each agent with its model, and with the one that took over. */
export const RUN_STEP_MODELS_MAX = 12

/** What a chat has used until now: added up since it began, so that the difference is what a step used. */
export interface RunModelUse {
  /** Which chat: the thread's own, or one of its sub-tasks. */
  key: string
  role: RunModelRole
  model: string
  usd: number
  /** Tells a model without a known price that worked from one that did not. */
  tokens: number
  /** When the chat began (ISO). */
  since?: string
}
export const runModelSeenSchema = z.record(z.string(), z.object({ usd: z.number(), tokens: z.number() }))
export type RunModelSeen = z.infer<typeof runModelSeenSchema>

const usd4 = (n: number): number => Math.round(Math.max(0, n) * 10_000) / 10_000

/** What the chats used since `seen`: of each that worked, only that. */
export function usedSince(uses: readonly RunModelUse[], seen: RunModelSeen): RunModelUse[] {
  return uses.flatMap(use => {
    const before = seen[use.key]
    const usd = usd4(use.usd - (before?.usd ?? 0))
    const tokens = Math.max(0, use.tokens - (before?.tokens ?? 0))
    return tokens > 0 || usd > 0 ? [{ ...use, usd, tokens }] : []
  })
}

/** `models` of a step with what one model did more. Its word comes from `given`, where it is the one that was named. */
export function addStepModel(models: readonly RunStepModel[], use: Pick<RunModelUse, 'role' | 'model' | 'usd'>, given: GivenRunModel | undefined): RunStepModel[] {
  const model = use.model.slice(0, NAME_CHARS)
  const found = models.find(row => row.role === use.role && row.model === model)
  if (found) return models.map(row => (row === found ? { ...row, costUsd: usd4(row.costUsd + use.usd) } : row))
  if (models.length >= RUN_STEP_MODELS_MAX) return [...models]
  const named = given?.model === use.model ? given : undefined
  return [...models, { role: use.role, ...(named ? { kind: named.kind } : {}), model, costUsd: usd4(use.usd), ...(named?.insteadOf ? { insteadOf: named.insteadOf } : {}) }]
}

/** `given` once its model did not answer: the next one, once, with the name of the first. Undefined when there is none, or it was asked already. */
export function nextRunModel(given: GivenRunModel | undefined): GivenRunModel | undefined {
  if (!given?.next) return undefined
  return { connection: given.next.connection, model: given.next.model, kind: given.kind, insteadOf: { model: given.insteadOf?.model ?? given.model, why: 'no_answer' } }
}

/**
 * The models that this workspace can ask: `has` says which connections it has. The platform read them a moment ago, and one can be gone
 * since. An agent whose model is not here takes the next one, and one without either works with the model it always took.
 */
export function modelsHere(models: RunModels, has: (connection: string) => boolean): RunModels {
  return Object.fromEntries(Object.entries(models).flatMap(([role, given]) => {
    const { next, ...own } = given
    const second = next && has(next.connection) ? next : undefined
    if (has(own.connection)) return [[role, { ...own, ...(second ? { next: second } : {}) }]]
    return second ? [[role, { ...second, kind: own.kind, insteadOf: own.insteadOf ?? { model: own.model, why: 'not_offered' as const } }]] : []
  }))
}

/** What a request names, or undefined when it is not as it should be: the run then works with the models it always took. */
export const parseRunModels = (value: unknown): RunModels | undefined => {
  const read = runModelsSchema.safeParse(value)
  return read.success ? read.data : undefined
}

/** What went wrong with a request because of its model, as the errors of a chat are named (`ERROR_DEFINITIONS`). */
const MODEL_ERROR_CODES: ReadonlySet<string> = new Set<ErrorCode>(['service_error', 'service_unavailable', 'provider_error', 'invalid_model', 'model_no_tool_support', 'model_refusal', 'data_policy_error'])

/**
 * Whether a turn failed because of its model, so that another one may do it: it is overloaded, unknown, retired, not for this key, or it
 * refuses. Not a connection that is out of money or whose key is wrong: every model of it would fail the same way. `code` is what the chat
 * calls the error; without one its words are read.
 */
export function isModelFailure({ code, text }: { code?: string; text?: string }): boolean {
  if (code && code !== 'unknown_error') return MODEL_ERROR_CODES.has(code)
  if (!text) return false
  if (/api[_ -]?key|credit balance|insufficient[_ ](quota|balance|funds)|billing|unauthori[sz]ed|\b401\b|\b402\b/i.test(text)) return false
  return /overloaded|\b(529|503)\b|service unavailable|capacity|model[_ -]?not[_ -]?(found|available)|invalid[_ ]model|(model|deployment)\b.{0,100}\b(does not exist|not (found|supported|available|allowed)|no longer)|(unknown|unsupported|retired|deprecated) model|decommissioned|refus(al|ed to answer)|content[_ ]?filter/i.test(text)
}
