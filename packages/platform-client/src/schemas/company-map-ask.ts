/**
 * USE-10 (#2474): Ask, one line for everybody, without a workspace (docs/cloud/company-map-ask.md). Somebody types a question and gets a card: the number, what it rests on, and
 * whether it was counted in two ways. A model works out what to count, with tools that only read; every number is one that the source gave.
 *
 * GET    /api/v1/orgs/:orgId/company-map/ask                       companyMap.ask.start     org.read: whether the person can ask here, and what fits them
 * POST   /api/v1/orgs/:orgId/company-map/ask                       companyMap.ask           data.ask
 * GET    /api/v1/orgs/:orgId/company-map/ask/questions             companyMap.ask.questions data.ask, and their own alone: words that were asked more than once, one time
 * DELETE /api/v1/orgs/:orgId/company-map/ask/questions             companyMap.ask.forgetAll data.ask, and their own alone
 * DELETE /api/v1/orgs/:orgId/company-map/ask/questions/:questionId companyMap.ask.forget    data.ask, and their own alone: each time that its words were asked
 *
 * USE-2 (#2466): a program on somebody's computer, signed in as them or with a token of theirs that has `data:read`, asks the same way (docs/terminal/data.md):
 *
 * GET    /api/v1/company-map/places                                companyMap.places       data:read or company_map:ask, and the sign-in of the desktop app: in which organisations it can ask, and where not, why
 *
 * What is kept of a question: its words, and how it was counted. Never a number, a row or a word of the answer: an answer is counted again when somebody opens it, with the
 * rights of that moment. While `cloud.company_map` is off every route answers 403 `feature_disabled`.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { AiModelId, CoworkRulesKnown, CoworkRulesLine } from './ai-settings.ts'
import { BudgetEnd } from './budgets.ts'
import { Id, Page, PageQuery, Timestamp } from './common.ts'
import { DATA_LIMITS } from './data-connections.ts'
import { DataAnswerCard, DataNoAnswer } from './data-pages.ts'
import { TimeZone } from './workspaces.ts'

export const MAP_ASK_LIMITS = {
  questionChars: 4_000,
  /** What somebody asked is kept so long. */
  keptDays: 90,
  /** Of one person: the oldest go first. */
  kept: 2_000,
  /** Questions before this one that it can be about ("and in France?"). */
  follows: 6,
  examples: 8,
  /** What can be answered instead, beside a question that cannot. */
  closest: 3,
  /** Of a question back. */
  options: 4,
  /** What an example says. */
  exampleChars: 200,
} as const

/** What can be asked: a page that somebody kept, a word that people of the organisation explained, or a table. */
export const MAP_ASK_EXAMPLES = ['page', 'term', 'table'] as const
export const MapAskExample = z.strictObject({ kind: z.enum(MAP_ASK_EXAMPLES), text: z.string().max(600), connection: z.string().max(DATA_LIMITS.nameChars) })
export type MapAskExample = z.infer<typeof MapAskExample>

/** `card`: it has a number, or rows. `none`: nobody can answer it here, and `reasons` says why. `which`: it can mean several things. `no`: the source gave no answer now. */
export const MAP_ASK_RESULTS = ['card', 'none', 'which', 'no'] as const
export type MapAskResult = (typeof MAP_ASK_RESULTS)[number]

/** Somebody's own question, as the list shows it. `result` null: it did not come to an end. */
export const MapAskQuestion = z.strictObject({
  id: Id,
  question: z.string().max(MAP_ASK_LIMITS.questionChars),
  /** The question that this one went on from. */
  follows: z.strictObject({ id: Id, question: z.string().max(MAP_ASK_LIMITS.questionChars) }).nullable(),
  result: z.enum(MAP_ASK_RESULTS).nullable(),
  at: Timestamp,
})
export type MapAskQuestion = z.infer<typeof MapAskQuestion>

/** Why somebody cannot ask now. `right`: who may only read asks no source. `off`: databases are switched off. `source`: none is connected, or none that is open for them. `ready`: there is one, and it cannot be asked yet. `model`: no model answers here. */
export const MAP_ASK_WAITS = ['right', 'off', 'source', 'ready', 'model'] as const
export const MapAskStart = z.strictObject({
  waits: z.enum(MAP_ASK_WAITS).nullable(),
  /** What this person can do about it themselves. */
  may: z.strictObject({ connect: z.boolean(), setModel: z.boolean() }),
  /** The sources that this person may ask now, by their names. */
  sources: z.array(z.strictObject({ name: z.string().max(DATA_LIMITS.nameChars), about: z.string().max(DATA_LIMITS.aboutChars) })).max(DATA_LIMITS.connections),
  examples: z.array(MapAskExample).max(MAP_ASK_LIMITS.examples),
})
export type MapAskStart = z.infer<typeof MapAskStart>

/**
 * Why a question has no answer here. The app says it in its own words; `of` is a part of the question itself, never a word of the model.
 * `meaning`: nobody has said what the word means. `missing`: what may be asked has nothing about it. `future`: the sources know what was. `hidden`: it may not be seen.
 * `list`: somebody wants entries and not a number. `reason`: they want to know why. `change`: Ask only reads. `other`: it is no question about what the company has.
 * `unsure`: two ways of counting did not give the same.
 */
export const MAP_ASK_REASONS = ['meaning', 'missing', 'future', 'hidden', 'list', 'reason', 'change', 'other', 'unsure'] as const
export type MapAskReason = (typeof MAP_ASK_REASONS)[number]

export const MapAnswer = z.strictObject({
  id: Id,
  /** As it was asked. Where a rule for messages hid something, a sign stands there. */
  question: z.string().max(MAP_ASK_LIMITS.questionChars),
  follows: Id.nullable(),
  result: z.enum(MAP_ASK_RESULTS),
  card: DataAnswerCard.nullable(),
  /** Where it was asked. Null with a card: with the names of the company map, over as many sources as it needed, and `card.across` has the question. */
  connection: z.strictObject({ id: Id, name: z.string().max(DATA_LIMITS.nameChars) }).nullable(),
  reasons: z.array(z.strictObject({ why: z.enum(MAP_ASK_REASONS), of: z.string().max(MAP_ASK_LIMITS.exampleChars).nullable() })).max(3),
  closest: z.array(MapAskExample).max(MAP_ASK_LIMITS.closest),
  /** `question` null: the app asks it in its own words. */
  which: z.strictObject({ question: z.string().max(400).nullable(), options: z.array(z.string().max(200)).min(2).max(MAP_ASK_LIMITS.options) }).nullable(),
  no: DataNoAnswer.nullable(),
  /** It was counted as the same question was before, without a model. */
  isAgain: z.boolean(),
  /** What the model cost. Null: nobody knows its price. */
  usd: z.number().min(0).nullable(),
  seconds: z.number().min(0),
})
export type MapAnswer = z.infer<typeof MapAnswer>

/** `read`: it looks at what is in a source. `look`: it looks at some rows. `count`: it counts, in two ways. `wait`: the same question is being answered already. */
export const MAP_ASK_STEPS = ['read', 'look', 'count', 'wait'] as const
export type MapAskStep = (typeof MAP_ASK_STEPS)[number]
/** The lines of an answer (NDJSON); an empty one only says that it goes on. Those of the rules for messages come as in `ai.cowork`. */
export const MapAskLine = z.union([
  z.object({ step: z.object({ do: z.enum(MAP_ASK_STEPS), source: z.string().nullable() }) }),
  z.object({ answer: MapAnswer }),
  /**
   * Why there is no answer, in the words of `ai.cowork`, and: `access` (the person may not go on), `steps` (it found no end), `rules` (the rules for messages could not
   * be checked), `source` (there is none that this person may ask now), `off`, `gone` (the question was deleted while it was answered), `unavailable` (the platform's own
   * database does not answer).
   */
  z.object({ error: z.string(), end: BudgetEnd.optional() }),
  CoworkRulesLine,
])
export type MapAskLine = z.infer<typeof MapAskLine>

export const MapAskBody = z.strictObject({
  /** Made by whoever asks: the same question sent twice is answered once, and both get the answer. */
  id: Id,
  /** Left out: the question of theirs with this id is opened again, and its words need not travel. */
  question: z.string().trim().min(1).max(MAP_ASK_LIMITS.questionChars).optional(),
  /** Beside a question: the one that it goes on from. */
  follows: Id.nullable().default(null),
  timeZone: TimeZone.optional(),
  modelId: AiModelId.optional(),
  rules: CoworkRulesKnown.optional(),
})
export type MapAskBody = z.input<typeof MapAskBody>

const Org = z.strictObject({ orgId: Id })
const at = '/api/v1/orgs/:orgId/company-map/ask' as const
const people = { auth: 'session', scope: 'org' } as const
/** Of a person. The token of a service has none, whose rights would say what it may be told. */
const asks = { auth: 'session_or_token', scopes: ['data:read'], scope: 'org' } as const

export const MAP_ASK_ROUTES = {
  'companyMap.ask.start': defineRoute({ id: 'companyMap.ask.start', method: 'GET', path: at, params: Org, response: MapAskStart, ...people }),
  'companyMap.ask': defineRoute({
    id: 'companyMap.ask', method: 'POST', path: at, params: Org, body: MapAskBody, response: { kind: 'stream', contentTypes: ['application/x-ndjson'] }, maxBodyBytes: 64 * 1024,
    idempotency: { refuse: 'the answer holds numbers of a customer; the id in the body does what a key would do' }, ...asks,
  }),
  'companyMap.ask.questions': defineRoute({
    id: 'companyMap.ask.questions', method: 'GET', path: `${at}/questions`, params: Org, query: PageQuery.extend({ query: z.string().trim().min(1).max(200).optional() }), response: Page(MapAskQuestion), ...people,
  }),
  'companyMap.ask.forgetAll': defineRoute({ id: 'companyMap.ask.forgetAll', method: 'DELETE', path: `${at}/questions`, params: Org, response: z.strictObject({ forgotten: z.number().int().min(0) }), ...people }),
  'companyMap.ask.forget': defineRoute({ id: 'companyMap.ask.forget', method: 'DELETE', path: `${at}/questions/:questionId`, params: Org.extend({ questionId: Id }), response: z.strictObject({ forgotten: z.number().int().min(0) }), ...people }),
} as const

/**
 * `off`: the company map or questions to databases are switched off there. `rights`: the role, or the token, may not ask. `closed`: an administrator keeps programs out that are not ours, and
 * this is a token. `sign_in`: the person may ask there, and this sign-in of their computer was not asked for it: one more sign-in gives it. The others are the organisation's own rules for
 * everybody.
 */
export const MAP_PLACE_REFUSALS = ['off', 'rights', 'closed', 'sign_in', 'suspended', 'own_key', 'sso_required', 'address_refused'] as const
export type MapPlaceRefusal = (typeof MAP_PLACE_REFUSALS)[number]
export const MapPlace = z.strictObject({
  organisation: z.strictObject({ id: Id, slug: z.string(), name: z.string() }),
  /** Null: whoever calls can ask there. */
  refused: z.enum(MAP_PLACE_REFUSALS).nullable(),
})
export type MapPlace = z.infer<typeof MapPlace>
export const MapPlaces = z.strictObject({
  /** In whose name it asks: the person, or what a token is called. */
  as: z.strictObject({ kind: z.enum(['person', 'token']), name: z.string().max(300) }),
  /** A token that asks only the numbers that a person chose for it (`companyMapNumbers.*`): it has no way to ask in words. */
  onlyNumbers: z.boolean(),
  items: z.array(MapPlace).max(100),
})
export type MapPlaces = z.infer<typeof MapPlaces>
/** Not behind the switch, which is one of each organisation: the answer says where it is off. The desktop app's sign-in of before the map holds `workspaces:connect`, and hears here whether another one is worth it. */
export const MAP_PLACE_ROUTES = {
  'companyMap.places': defineRoute({ id: 'companyMap.places', method: 'GET', path: '/api/v1/company-map/places', response: MapPlaces, auth: 'session_or_token', scopes: ['data:read', 'company_map:ask', 'workspaces:connect'], scope: 'user' }),
} as const
