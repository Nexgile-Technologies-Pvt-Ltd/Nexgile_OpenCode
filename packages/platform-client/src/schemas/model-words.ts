/**
 * CWK-7: three words in place of the names of models: **Recommended**, **Strong**, **Quick**.
 *
 * GET    /api/v1/orgs/:orgId/ai-model-words                        ai.modelWords.get     org.read            what stands behind each word, and what may
 * PUT    /api/v1/orgs/:orgId/ai-model-words                        ai.modelWords.put     org.update
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/model-words  specs.modelWords.get  specs.project.view  the choice at an item, a run, an automation
 *
 * A person says how hard the work is, never which model does it. The organisation says once which model stands behind each word. Until it
 * does, `chosen` is null: Recommended then leaves every piece of work to the model that did it before, and Strong and Quick take what
 * `suggested` names.
 *
 * **Recommended** decides by the work: building and checking go to the strong model, reading, sorting and summaries to the quick one, and
 * the rest to the one in the middle, which the settings name for Recommended. The agents of one run have a table of their own
 * (`RUN_MODEL_KINDS`): those that read before it builds have to understand the code, so theirs is the one in the middle.
 *
 * TIM-2 (`specs.full_depth`): a chat with the project's agent, a draft beside a page and an automation have the same three words. A chat keeps the
 * word and never the name behind it, so a new model comes by itself; each answer keeps what its word stood for (`AnswerModel`).
 *
 * A model that is no longer offered (its connection is gone or not shared any more, or the policy leaves it out) is not an error: the next
 * one that fits does the work, and the answer names both.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { AI_CONNECTION_MODELS_MAX, AI_CONNECTIONS_PER_ORG, AiConnectionSlug, AiModelId } from './ai-settings.ts'
import { Id, Timestamp } from './common.ts'

/** The words, in the order they are offered. */
export const MODEL_WORDS = ['recommended', 'strong', 'quick'] as const
export type ModelWord = (typeof MODEL_WORDS)[number]
export const ModelWordChoice = z.enum(MODEL_WORDS)

/** What stands behind the words: `middle` is what the settings name for Recommended. */
export const MODEL_KINDS = ['strong', 'middle', 'quick'] as const
export type ModelKind = (typeof MODEL_KINDS)[number]
export const MODEL_WORD_OF_KIND = { strong: 'strong', middle: 'recommended', quick: 'quick' } as const satisfies Record<ModelKind, ModelWord>

/** The kinds of work that Recommended tells apart. */
export const MODEL_WORKS = ['build', 'check', 'read', 'sort', 'summary', 'other'] as const
export type ModelWork = (typeof MODEL_WORKS)[number]
export const MODEL_KIND_OF_WORK = { build: 'strong', check: 'strong', read: 'quick', sort: 'quick', summary: 'quick', other: 'middle' } as const satisfies Record<ModelWork, ModelKind>

/** The agents of a cloud run: who builds, the second agent that checks, those that read first, the one that tries it out, and who sums up. */
export const RUN_MODEL_ROLES = ['builder', 'checker', 'readers', 'tester', 'summary'] as const
export type RunModelRole = (typeof RUN_MODEL_ROLES)[number]
export const RUN_MODEL_KINDS = { builder: 'strong', checker: 'strong', readers: 'middle', tester: 'middle', summary: 'quick' } as const satisfies Record<RunModelRole, ModelKind>

/** The kind of model for a piece of work, by the word that a person chose for it. */
export const modelKindFor = (word: ModelWord, work: ModelWork): ModelKind => (word === 'recommended' ? MODEL_KIND_OF_WORK[work] : word)
/** The same for an agent of a run. */
export const runModelKindFor = (word: ModelWord, role: RunModelRole): ModelKind => (word === 'recommended' ? RUN_MODEL_KINDS[role] : word)

/** A model of one of the organisation's shared connections. */
export const ModelBehindWord = z.strictObject({ connection: AiConnectionSlug, model: AiModelId })
export type ModelBehindWord = z.infer<typeof ModelBehindWord>
export const ModelsBehindWords = z.strictObject({ recommended: ModelBehindWord, strong: ModelBehindWord, quick: ModelBehindWord })
export type ModelsBehindWords = z.infer<typeof ModelsBehindWords>

/** Why another model did the work than the one that stands behind its word: that one is no longer offered, or it did not answer. */
export const MODEL_REPLACED_WHY = ['not_offered', 'no_answer'] as const
export type ModelReplacedWhy = (typeof MODEL_REPLACED_WHY)[number]

export const OrgModelWords = z.strictObject({
  /** What an admin chose; null: nothing was chosen, and Recommended leaves everything as it was. */
  chosen: ModelsBehindWords.nullable(),
  /** What fits, worked out from the names of the models on offer; null while there is none. */
  suggested: ModelsBehindWords.nullable(),
  /** The words whose chosen model is no longer offered. `standIns` names what does the work meanwhile. */
  gone: z.array(ModelWordChoice).max(MODEL_WORDS.length),
  standIns: ModelsBehindWords.partial(),
  /** Every model of the shared connections that the policy allows, by connection. */
  models: z.array(ModelBehindWord.extend({ connectionName: z.string().max(100) })).max(AI_CONNECTIONS_PER_ORG * AI_CONNECTION_MODELS_MAX),
  /** You may change it. */
  mayChange: z.boolean(),
  version: z.int().min(0),
  updatedAt: Timestamp.nullable(),
})
export type OrgModelWords = z.infer<typeof OrgModelWords>

export const PutOrgModelWordsBody = z.strictObject({
  /** The `version` that the page read. */
  expectedVersion: z.int().min(0).max(2_147_483_647),
  /** Null takes the choice back: everything works as it did without one. */
  models: ModelsBehindWords.nullable(),
})
export type PutOrgModelWordsBody = z.input<typeof PutOrgModelWordsBody>

/**
 * TIM-2: what about one piece of work costs, in US dollars. Null: nobody entered a price for the model and none is known, which is said in words
 * and never as 0.
 */
const AboutUsd = z.number().positive().nullable()
const PriceOfWords = z.strictObject({ recommended: AboutUsd, strong: AboutUsd, quick: AboutUsd })
export type PriceOfWords = z.infer<typeof PriceOfWords>
/** The work whose price differs, for an answer, a draft or a run: to find something, to answer, to check, to write. A run that builds is `build`. */
export const PRICED_WORKS = ['read', 'other', 'check', 'build'] as const satisfies readonly ModelWork[]
export type PricedWork = (typeof PRICED_WORKS)[number]
export const pricedWork = (work: ModelWork): PricedWork => (work === 'sort' || work === 'summary' ? 'read' : work)

/** Whose work the words are asked for: the project's agent (its answers, drafts and automations), or a run in a cloud workspace. */
export const MODEL_WORDS_FOR = ['agent', 'run'] as const
export type ModelWordsFor = (typeof MODEL_WORDS_FOR)[number]
export const ModelWordsQuery = z.strictObject({ for: z.enum(MODEL_WORDS_FOR).optional() })

/** What a word stands for now, for its tooltip. A guest of the project reads it too, so it does not name the organisation's connection. */
const WordNow = z.strictObject({
  model: AiModelId,
  /** The model that was chosen for it and is no longer offered. */
  insteadOf: AiModelId.nullable(),
})

export const ProjectModelWords = z.strictObject({
  /** There is something to choose: at least two models. Else the choice is not shown, and every word means the same. */
  canChoose: z.boolean(),
  /** Recommended decides by the work: an admin said what stands behind the words, or what is suggested stands there (TIM-2, for the project's agent). */
  isSet: z.boolean(),
  /** Null while the organisation has no shared connection with a model. */
  words: z.strictObject({ recommended: WordNow, strong: WordNow, quick: WordNow }).nullable(),
  /** TIM-2: with `for`, what each kind of work costs by each word. Absent for a guest: what the organisation pays is not theirs to know. */
  prices: z.partialRecord(z.enum(PRICED_WORKS), PriceOfWords).optional(),
})
export type ProjectModelWords = z.infer<typeof ProjectModelWords>

/** TIM-2: how an answer came to its model: the word of its chat, or of its skill, and what was different this time. */
export const AnswerModel = z.strictObject({
  word: ModelWordChoice,
  kind: z.enum(MODEL_KINDS),
  model: AiModelId,
  /** The model that stands behind the word and is not offered now: this one stood in for it. */
  insteadOf: AiModelId.optional(),
  /** What the same word stood for in the person's last answer before this one, when that was another model. */
  before: AiModelId.optional(),
  /** The model of its helpers, when they had another one. */
  helpers: AiModelId.optional(),
})
export type AnswerModel = z.infer<typeof AnswerModel>

/** The name of a model as a workspace says it: one that nobody named may be anything that its own connection has. */
export const ModelNameSaid = z.string().min(1).max(200)

/** A model that did a part of a step of a cloud run. */
export const CloudRunStepModel = z.strictObject({
  role: z.enum(RUN_MODEL_ROLES),
  /** Null: no word stood for it (the model that the workspace takes by itself). */
  kind: z.enum(MODEL_KINDS).nullable(),
  model: ModelNameSaid,
  /** US dollars; null for who may not see costs. */
  costUsd: z.number().min(0).nullable(),
  /** The model that should have done it, and why it did not. */
  insteadOf: z.strictObject({ model: ModelNameSaid, why: z.enum(MODEL_REPLACED_WHY) }).nullable(),
})
export type CloudRunStepModel = z.infer<typeof CloudRunStepModel>
/** Of one step: each agent with its model, and with the one that took over. */
export const CLOUD_RUN_STEP_MODELS_MAX = 12

export const MODEL_WORDS_ROUTES = {
  'ai.modelWords.get': defineRoute({
    id: 'ai.modelWords.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/ai-model-words',
    params: z.strictObject({ orgId: Id }),
    response: OrgModelWords,
    auth: 'session',
    scope: 'org',
  }),
  'ai.modelWords.put': defineRoute({
    id: 'ai.modelWords.put',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/ai-model-words',
    params: z.strictObject({ orgId: Id }),
    body: PutOrgModelWordsBody,
    response: OrgModelWords,
    auth: 'session',
    scope: 'org',
    maxBodyBytes: 4096,
    idempotency: 'supported',
  }),
  'specs.modelWords.get': defineRoute({
    id: 'specs.modelWords.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/model-words',
    params: z.strictObject({ orgId: Id, projectId: Id }),
    query: ModelWordsQuery,
    response: ProjectModelWords,
    auth: 'session',
    scope: 'org',
  }),
} as const
