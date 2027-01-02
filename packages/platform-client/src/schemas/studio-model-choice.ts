/**
 * Studio proposes a model for an agent of a draft (BLD-2, docs/agents/models.md#studio-proposes-one): what must be so, how hard the work is, and three models with their price. Nobody
 * is asked before somebody presses: then a model of the company says how hard the work is, or the tests of the project run with each of the three.
 *
 * Under /api/v1/orgs/:orgId/studio/projects/:projectId, all of it behind the switch `studio.gaps.mdl`:
 *
 * GET    /agents/:agent/model                    studio.modelChoice.get     studio.project.view   the proposal for the newest version, with what was asked and tried
 * POST   /agents/:agent/model/ask                studio.modelChoice.ask     studio.package.edit   a model of the area says how hard the work is
 * POST   /agents/:agent/model/tries              studio.modelChoice.try     studio.package.edit   the tests in which the agent works run with each of these models
 * POST   /agents/:agent/model/tries/:setId/stop  studio.modelChoice.stop    studio.package.edit   stops the ones that did not end
 * POST   /agents/:agent/model/take               studio.modelChoice.take    studio.package.edit   the role and its reserve go into the draft, as a new version
 * GET    /model-hints                            studio.modelChoice.hints   studio.project.view   agents for which a cheaper model did as well in the last tests
 *
 * The words for a condition, a level and a reason are those of `@nexgile/agent-spec/pick-model`. This package does not know the format of agents, so they come through as words.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { STUDIO_PACKAGE_WORK, StudioPerson, StudioSaved } from './studio-projects.ts'
import { STUDIO_RELEASE_LIMITS } from './studio-releases.ts'
import { studioRead, studioWrite } from './studio-rights.ts'

export const STUDIO_MODEL_CHOICE_LIMITS = {
  /** Models that are tried at once. */
  tries: 4,
  /** Tries of an agent that are kept, the newest ones. */
  sets: 20,
} as const

/** The id of an agent or the name of a role in a package. */
const Ref = z.string().min(1).max(100).regex(/^[a-z0-9][a-z0-9_-]*$/, 'has small letters, digits, "-" and "_"')
const Area = z.string().regex(/^[a-z][a-z0-9-]{0,62}$/, 'is the id of an area')
const Word = z.string().max(60)
const Count = z.number().int().min(0)
const Usd = z.number().min(0)
const Model = z.string().max(2_048)

/** An area for tests of a connected Runtime. */
export const StudioModelPlace = z.strictObject({
  runtimeId: Id, name: z.string(), area: Area,
  /** Something was heard of the Runtime in the last minutes. */
  isThere: z.boolean(),
  /** An administrator of the area lets Studio know what its models cost and can. Without it, Studio has only their names and the prices of its own list. */
  tellsFacts: z.boolean(),
  /** Its settings take the tests of a draft, and a question to a model. */
  takesTests: z.boolean(), takesQuestions: z.boolean(),
})
export type StudioModelPlace = z.infer<typeof StudioModelPlace>

/** What the tests in which the agent works have said about one model. */
export const StudioModelResult = z.strictObject({ tests: Count, right: Count, runs: Count, /** A run on average. */ costUsd: Usd.nullable(), /** The run in the middle. */ ms: Count.nullable() })
export type StudioModelResult = z.infer<typeof StudioModelResult>

export const StudioPickedModel = z.strictObject({
  /** `other`: a price is missing, so nobody knows whether it is cheaper or stronger. */
  as: z.enum(['proposal', 'cheaper', 'stronger', 'other']),
  role: Ref, model: Model,
  /** For 1,000 usual runs. `tests`: counted from what the tests cost. `prices`: worked out from the price and the size of a usual run. */
  costOf1000: z.strictObject({ usd: Usd, from: z.enum(['tests', 'prices']) }).nullable(),
  /** Who said the price: the Runtime, or the list of prices that comes with Studio. */
  priceFrom: z.enum(['runtime', 'list']).nullable(),
  firstWordMs: Count.nullable(),
  result: StudioModelResult.nullable(),
  /** So many tests fewer than the best one, where that is more than chance. */
  fewer: Count,
  /** The first word comes later than somebody who talks with it wants to wait. */
  isSlow: z.boolean(),
  /** A usual run can need more than one step of the agent may cost, and then the Runtime ends it. */
  isOver: z.boolean(),
  /** The day on which its maker turns it off. */
  ends: z.string().max(10).nullable(), endsSoon: z.boolean(),
  labels: z.array(z.string().max(100)).max(20).nullable(),
  /** What nobody has said of it, by the words of the conditions. */
  unsaid: z.array(Word).max(20),
})
export type StudioPickedModel = z.infer<typeof StudioPickedModel>

export const StudioModelAsked = z.strictObject({
  state: z.enum(['waiting', 'running', 'done', 'failed']),
  /** The model that was asked. Null: nobody has said its name yet. */
  model: Model.nullable(),
  level: Word.nullable(),
  /** In its words. Gone after 30 days. */
  reason: z.string().max(4_000).nullable(),
  /** Why there is no answer. */
  message: z.string().max(4_000).nullable(),
})
export type StudioModelAsked = z.infer<typeof StudioModelAsked>

export const StudioModelTry = z.strictObject({
  id: Id, version: z.number().int().min(1), runtime: z.string(), area: Area, startedBy: StudioPerson.nullable(), startedAt: Timestamp,
  isOpen: z.boolean(),
  /** The agent is another one now, or what its tests say. So the results do not count for the proposal. */
  isOld: z.boolean(),
  models: z.array(z.strictObject({
    role: Ref, model: Model, state: z.enum(['waiting', 'running', 'done', 'failed', 'stopped']), result: StudioModelResult.nullable(), message: z.string().max(4_000).nullable(),
  })).max(STUDIO_MODEL_CHOICE_LIMITS.tries),
})
export type StudioModelTry = z.infer<typeof StudioModelTry>

export const StudioModelHint = z.strictObject({
  agent: z.strictObject({ id: Ref, title: z.string() }),
  /** The cheaper one. */
  role: Ref, model: Model,
  /** The one that the agent has now. */
  now: Model,
  /** Of 100 cents that the runs of the tests cost with the one of now, so many are saved. */
  savesPercent: z.number().int().min(1).max(100),
  right: Count, rightNow: Count, tests: Count,
})
export type StudioModelHint = z.infer<typeof StudioModelHint>

export const StudioModelChoice = z.strictObject({
  agent: z.strictObject({ id: Ref, title: z.string(), role: z.string().max(100) }),
  version: z.number().int().min(1),
  places: z.array(StudioModelPlace).max(STUDIO_RELEASE_LIMITS.testPlaces),
  /** The one for which the rest is said. Null: no Runtime with an area for tests is connected. */
  place: z.strictObject({ runtimeId: Id, area: Area }).nullable(),
  /** All that the area has, also those that only work for the search. */
  models: Count,
  /** What the work asks for. */
  needs: z.strictObject({
    tools: Count, actions: Count, helpers: Count, looksUp: z.boolean(), files: Count, pictures: z.enum(['must', 'may', 'no']), readsTokens: Count, answerTokens: Count, language: z.string().max(10).nullable(),
    beginsWithinMs: Count.nullable(), labels: z.array(z.string().max(100)).max(100), calls: Count,
    /** One usual run, as the amounts of money count it. */
    usual: z.strictObject({ calls: Count, reads: Count, writes: Count }),
    /** What one step of it may cost. */
    budget: z.strictObject({ amount: z.string().max(40), currency: z.string().max(3) }),
  }),
  level: z.strictObject({ level: Word, byRules: Word, reasons: z.array(z.strictObject({ reason: Word, count: Count })).max(20) }),
  /** What a model said to it, when one was asked for the agent as it is now. */
  asked: StudioModelAsked.nullable(),
  /** One condition after the other, and how many models are left after it. */
  steps: z.array(z.strictObject({ condition: Word, left: Count })).max(20),
  /** Why the proposed one: the tests, the level of the work, or only the order of the area. Null: no model is left. */
  by: z.enum(['tests', 'level', 'order']).nullable(),
  /** The proposal first. */
  picked: z.array(StudioPickedModel).max(3),
  reserve: z.strictObject({ role: Ref, model: Model, isApart: z.boolean() }).nullable(),
  /** The tests of the project in which this agent works, those that are locked not among them. */
  tests: Count,
  lastTry: StudioModelTry.nullable(),
})
export type StudioModelChoice = z.infer<typeof StudioModelChoice>

const Version = z.number().int().min(1)
/** `version`: the newest one that the person sees. When there is a newer one, the answer is 409 `newer_version`. */
const At = { version: Version, runtimeId: Id, area: Area }

export const StudioModelAsk = z.strictObject(At)
export type StudioModelAsk = z.infer<typeof StudioModelAsk>
export const StudioModelTryNew = z.strictObject({
  ...At,
  roles: z.array(Ref).min(1).max(STUDIO_MODEL_CHOICE_LIMITS.tries).refine((roles) => new Set(roles).size === roles.length, 'names a role twice'),
})
export type StudioModelTryNew = z.infer<typeof StudioModelTryNew>
export const StudioModelTake = z.strictObject({ ...At, role: Ref, reserve: Ref.nullable() }).refine(({ role, reserve }) => role !== reserve, { path: ['reserve'], message: 'is the same role, and a model cannot be its own reserve' })
export type StudioModelTake = z.infer<typeof StudioModelTake>

const PROJECT = '/api/v1/orgs/:orgId/studio/projects/:projectId'
const MODEL = `${PROJECT}/agents/:agent/model` as const
const ofProject = z.strictObject({ orgId: Id, projectId: Id })
const ofAgent = ofProject.extend({ agent: Ref })

export const STUDIO_MODEL_CHOICE_ROUTES = {
  'studio.modelChoice.get': defineRoute({
    ...studioRead, id: 'studio.modelChoice.get', ...STUDIO_PACKAGE_WORK, method: 'GET', path: MODEL, params: ofAgent,
    /** Without them, the first area that is there. */
    query: z.strictObject({ runtimeId: Id.optional(), area: Area.optional() }), response: StudioModelChoice,
  }),
  'studio.modelChoice.ask': defineRoute({ ...studioWrite, id: 'studio.modelChoice.ask', ...STUDIO_PACKAGE_WORK, method: 'POST', path: `${MODEL}/ask`, params: ofAgent, body: StudioModelAsk, response: StudioModelChoice, idempotency: 'supported' }),
  'studio.modelChoice.try': defineRoute({ ...studioWrite, id: 'studio.modelChoice.try', ...STUDIO_PACKAGE_WORK, method: 'POST', path: `${MODEL}/tries`, params: ofAgent, body: StudioModelTryNew, response: StudioModelChoice, idempotency: 'supported' }),
  'studio.modelChoice.stop': defineRoute({ ...studioWrite, id: 'studio.modelChoice.stop', method: 'POST', repeatable: true, path: `${MODEL}/tries/:setId/stop`, params: ofAgent.extend({ setId: Id }), response: z.undefined(), status: 204 }),
  'studio.modelChoice.take': defineRoute({ ...studioWrite, id: 'studio.modelChoice.take', ...STUDIO_PACKAGE_WORK, method: 'POST', path: `${MODEL}/take`, params: ofAgent, body: StudioModelTake, response: StudioSaved, idempotency: 'supported' }),
  'studio.modelChoice.hints': defineRoute({ ...studioRead, id: 'studio.modelChoice.hints', ...STUDIO_PACKAGE_WORK, method: 'GET', path: `${PROJECT}/model-hints`, params: ofProject, response: z.strictObject({ hints: z.array(StudioModelHint).max(100) }) }),
} as const
