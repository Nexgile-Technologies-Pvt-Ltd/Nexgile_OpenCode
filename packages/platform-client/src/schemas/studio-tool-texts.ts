/**
 * Better texts for the tools out of a service (TOL-3, docs/agents/tool-texts.md): an agent chooses a tool by its name and its description, and the file of
 * a service often says only "gets obj". A model proposes other texts, a program looks at them, and a person takes them over, one by one or together. A
 * measure of 20 questions says whether an agent chooses better with them.
 *
 * Behind `studio.gaps.cnx`. Under /api/v1/orgs/:orgId/studio/projects/:projectId/map/tool-texts:
 *
 * GET    /                 studio.toolTexts.get       studio.project.view   the sources, and of one of them its round and what a program finds in its texts
 * GET    /calls            studio.toolTexts.calls     studio.project.view   its calls, each with its texts and what is proposed
 * POST   /estimate         studio.toolTexts.estimate  studio.package.edit   what a round would cost; it changes nothing
 * POST   /rounds           studio.toolTexts.start     studio.package.edit
 * POST   /rounds/:roundId  studio.toolTexts.work      studio.package.edit   stop it, go on with it, measure
 * POST   /take             studio.toolTexts.take      studio.package.edit   takes texts over: proposed ones, or those that the person wrote
 * POST   /leave            studio.toolTexts.leave     studio.package.edit   leaves proposals, or opens them again
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Timestamp } from './common.ts'
import { STUDIO_ANSWER_ERRORS } from './studio-assistant.ts'
import { STUDIO_PACKAGE_WORK, StudioPerson } from './studio-projects.ts'
import { studioPeople, studioRead } from './studio-rights.ts'

export const STUDIO_TOOL_TEXTS_LIMITS = {
  /** Calls on one page. */
  page: 20,
  /** Calls of one round, and texts that are taken over in one go. */
  calls: 1_000,
  /** The longest of each text, as `LONGEST` of `@nexgile/agent-ontology/better-texts`. What a file says can be longer. */
  title: 80,
  when: 600,
  whenNot: 400,
  word: 40,
  words: 12,
  field: 300,
  /** Fields of one call that have a text. */
  fields: 60,
  /** Pairs and promises that are named on the page. */
  findings: 50,
  sources: 200,
} as const
const L = STUDIO_TOOL_TEXTS_LIMITS

const Count = z.number().int().min(0)
const EntryId = z.string().min(1).max(64)
export const StudioToolTextsKey = z.strictObject({ kind: z.enum(['read', 'action']), id: EntryId })
export type StudioToolTextsKey = z.infer<typeof StudioToolTextsKey>
/** `service`: a file (OpenAPI, WSDL, Postman). `tool`: an MCP server. `ref`: how the map names it. */
export const StudioToolTextsSource = z.strictObject({ kind: z.enum(['service', 'tool']), ref: z.string().min(1).max(1_000) })
export type StudioToolTextsSource = z.infer<typeof StudioToolTextsSource>

/** Why a text is weak: nobody wrote one, it says little, it has short forms that nobody explains, or an input that nobody explains. */
export const STUDIO_TOOL_TEXTS_WEAK = ['no_text', 'says_little', 'short_forms', 'fields'] as const
export const STUDIO_TOOL_TEXTS_FROM = ['place', 'name', 'fields', 'answer', 'neighbours', 'text'] as const
/** What a program took out of a proposal: an order to a model, a text that is too long or has a sign that no text may have, an example that does not fit, a key. */
export const STUDIO_TOOL_TEXTS_THROWN = ['order', 'too_long', 'sign', 'example', 'secret'] as const

const Field = z.strictObject({ place: z.string(), text: z.string() })
export const StudioToolTexts = z.strictObject({
  /** The name of the tool. */
  name: z.string(),
  title: z.string(),
  when: z.string(),
  whenNot: z.string(),
  words: z.array(z.string()),
  /** Only those that have a text. */
  fields: z.array(Field),
})
export type StudioToolTexts = z.infer<typeof StudioToolTexts>

export const StudioToolTextsProposal = StudioToolTexts.extend({
  /** Why the name stays: agents call it by that already (it is approved, or a file of the package has it), it says it already, or there is no title to make one of. */
  nameStays: z.enum(['in_use', 'same', 'no_title']).nullable(),
  /** Places whose text the model changed. */
  changed: z.array(z.string()),
  /** Fields about which the file does not say what they hold: a person has to. */
  unclear: z.array(z.string()),
  examples: z.array(z.strictObject({ place: z.string(), example: z.string() })),
  /** The call that is right when this one is not: its name stands in `whenNot`. */
  instead: z.string().nullable(),
  from: z.array(z.enum(STUDIO_TOOL_TEXTS_FROM)),
  thrown: z.array(z.strictObject({ place: z.string(), why: z.enum(STUDIO_TOOL_TEXTS_THROWN) })),
})
export type StudioToolTextsProposal = z.infer<typeof StudioToolTextsProposal>

const Promised = z.enum(['deletes', 'pays', 'sends', 'changes'])
export const StudioToolTextsCall = StudioToolTextsKey.extend({
  revision: Count,
  /** `GET /v2/ord/{id}/st` */
  place: z.string(),
  isApproved: z.boolean(),
  weak: z.array(z.enum(STUDIO_TOOL_TEXTS_WEAK)),
  /** What it says now, and every field that can have a text. */
  now: StudioToolTexts,
  fields: z.array(z.strictObject({ place: z.string(), name: z.string(), needed: z.boolean() })),
  /** Places whose text a person wrote. No proposal replaces them. */
  mine: z.array(z.string()),
  state: z.enum(['waiting', 'none', 'open', 'taken', 'left']).nullable(),
  proposal: StudioToolTextsProposal.nullable(),
  /** The proposed text, or the one of now, promises something that the call does not do. */
  promises: z.strictObject({ does: Promised, word: z.string() }).nullable(),
})
export type StudioToolTextsCall = z.infer<typeof StudioToolTextsCall>

export const StudioToolTextsMeasure = z.strictObject({
  of: Count,
  before: Count,
  after: Count,
  at: Timestamp,
  questions: z.array(z.strictObject({ question: z.string(), /** The right one, by its name of now. */ right: z.string(), before: z.string().nullable(), after: z.string().nullable(), wasRight: z.boolean(), isRight: z.boolean() })),
})
export type StudioToolTextsMeasure = z.infer<typeof StudioToolTextsMeasure>

export const StudioToolTextsRound = z.strictObject({
  id: Id,
  work: z.enum(['propose', 'measure']),
  /** `ended`: nothing is done now. */
  state: z.enum(['running', 'ended']),
  /** Why the last answer did not come to its end. */
  error: z.enum([...STUDIO_ANSWER_ERRORS, 'stopped', 'no_measure']).nullable(),
  startedBy: StudioPerson.nullable(),
  startedAt: Timestamp,
  asked: Count,
  waiting: Count,
  open: Count,
  taken: Count,
  left: Count,
  none: Count,
  costUsd: z.number(),
  measure: StudioToolTextsMeasure.nullable(),
})
export type StudioToolTextsRound = z.infer<typeof StudioToolTextsRound>

export const StudioToolTextsLook = z.strictObject({
  source: StudioToolTextsSource,
  calls: Count,
  weak: Count,
  /** Texts that people wrote, and who they are. */
  written: z.strictObject({ texts: Count, people: z.array(StudioPerson) }),
  round: StudioToolTextsRound.nullable(),
  /** Two that say almost the same, by their names: with the proposed texts where there are some. */
  close: z.array(z.strictObject({ names: z.tuple([z.string(), z.string()]), keys: z.tuple([StudioToolTextsKey, StudioToolTextsKey]) })),
  promises: z.array(StudioToolTextsKey.extend({ name: z.string(), does: Promised, word: z.string() })),
})
export type StudioToolTextsLook = z.infer<typeof StudioToolTextsLook>
export const StudioToolTextsAnswer = z.strictObject({
  /** The services and MCP servers of which the map has calls. */
  sources: z.array(StudioToolTextsSource.extend({ calls: Count })),
  /** Of the one that was asked for, or of the first. Null: there is none. */
  look: StudioToolTextsLook.nullable(),
})
export type StudioToolTextsAnswer = z.infer<typeof StudioToolTextsAnswer>
export const StudioToolTextsQuery = z.strictObject({ kind: z.enum(['service', 'tool']).optional(), ref: z.string().min(1).max(1_000).optional() })

export const STUDIO_TOOL_TEXTS_SHOWN = ['open', 'weak', 'all', 'taken', 'left'] as const
export const StudioToolTextsCallsQuery = z.strictObject({
  kind: z.enum(['service', 'tool']),
  ref: z.string().min(1).max(1_000),
  show: z.enum(STUDIO_TOOL_TEXTS_SHOWN).default('all'),
  search: z.string().max(200).default(''),
  /** From which one on. */
  from: z.coerce.number().int().min(0).max(100_000).default(0),
  /** `read/ord_st_get`: the page on which this call is, when it is among them. */
  call: z.string().min(1).max(80).optional(),
})
export const StudioToolTextsCalls = z.strictObject({ calls: z.array(StudioToolTextsCall), total: Count, /** Which one the first of them is. */ from: Count })
export type StudioToolTextsCalls = z.infer<typeof StudioToolTextsCalls>

/** Which calls a round is about. Approved entries only when they are named: other texts have to be approved again. */
export const StudioToolTextsFor = z.union([z.enum(['weak', 'all']), z.array(StudioToolTextsKey).min(1).max(L.calls)])
export type StudioToolTextsFor = z.infer<typeof StudioToolTextsFor>
export const StudioToolTextsStart = z.strictObject({ source: StudioToolTextsSource, calls: StudioToolTextsFor })
export const StudioToolTextsEstimate = z.strictObject({
  calls: Count,
  /** Calls whose texts are all written by a person: nothing is asked about them. */
  written: Count,
  questions: Count,
  /** Null: nobody knows a price for the model. */
  costUsd: z.number().nullable(),
  /** The most that one answer may cost here. After that the round stops, and can go on. */
  mostUsd: z.number(),
  model: z.string().nullable(),
})
export type StudioToolTextsEstimate = z.infer<typeof StudioToolTextsEstimate>
export const StudioToolTextsWork = z.strictObject({ do: z.enum(['stop', 'go_on', 'measure']) })
export type StudioToolTextsWork = z.infer<typeof StudioToolTextsWork>
export const StudioToolTextsStarted = z.strictObject({ round: StudioToolTextsRound })
export type StudioToolTextsStarted = z.infer<typeof StudioToolTextsStarted>

/** A person may write more than a model: together the texts still have to fit into the entry. */
const line = (most: number) => z.string().max(most * 2.5)
/** What a person wrote. A place that is not named stays as it is; an empty text takes the old one away. */
export const StudioToolTextsWritten = z.strictObject({
  name: EntryId.refine(noBidiControls, BIDI_CONTROLS_MESSAGE).optional(),
  title: line(L.title).refine(noBidiControls, BIDI_CONTROLS_MESSAGE).optional(),
  when: line(L.when).optional(),
  whenNot: line(L.whenNot).optional(),
  words: z.array(line(L.word)).max(L.words).optional(),
  fields: z.array(z.strictObject({ place: z.string().min(1).max(400), text: line(L.field) })).max(L.fields).optional(),
})
export type StudioToolTextsWritten = z.infer<typeof StudioToolTextsWritten>
export const StudioToolTextsTake = z.union([
  z.strictObject({
    source: StudioToolTextsSource,
    /** `revision`: what the person saw. Without `written` the proposal is taken over. */
    calls: z.array(StudioToolTextsKey.extend({ revision: Count, written: StudioToolTextsWritten.optional() })).min(1).max(L.page),
  }),
  /** Every open proposal of the round, when there are as many as the person was told. */
  z.strictObject({ source: StudioToolTextsSource, round: Id, open: z.number().int().min(1).max(L.calls) }),
])
export type StudioToolTextsTake = z.infer<typeof StudioToolTextsTake>
export const StudioToolTextsTaken = z.strictObject({
  taken: Count,
  /** The version of the project, when one of them stands in the package. */
  version: Count.nullable(),
  /** From the old name to the new one. */
  renamed: z.array(z.strictObject({ kind: z.enum(['read', 'action']), from: EntryId, to: EntryId })),
})
export type StudioToolTextsTaken = z.infer<typeof StudioToolTextsTaken>
export const StudioToolTextsLeave = z.strictObject({ source: StudioToolTextsSource, calls: z.array(StudioToolTextsKey).min(1).max(L.page), /** False: a proposal that was left is open again. */ leave: z.boolean() })
export const StudioToolTextsLeft = z.strictObject({ changed: Count })

/** `details` of 409 `conflict`: the entry changed, it is gone, there is no proposal, or there are more or fewer than the person saw. */
export const STUDIO_TOOL_TEXTS_REFUSALS = ['changed', 'not_there', 'no_proposal', 'other_number', 'running', 'not_running', 'nothing_to_ask', 'nothing_to_measure', 'name_taken', 'name_stays', 'no_name', 'says_nothing_new'] as const
export const StudioToolTextsConflict = z.strictObject({ reason: z.enum(STUDIO_TOOL_TEXTS_REFUSALS), entry: StudioToolTextsKey.optional() })
export type StudioToolTextsConflict = z.infer<typeof StudioToolTextsConflict>

const TEXTS = '/api/v1/orgs/:orgId/studio/projects/:projectId/map/tool-texts'
const ofProject = z.strictObject({ orgId: Id, projectId: Id })
const ofRound = z.strictObject({ orgId: Id, projectId: Id, roundId: Id })
export const STUDIO_TOOL_TEXTS_ROUTES = {
  'studio.toolTexts.get': defineRoute({ ...studioRead, id: 'studio.toolTexts.get', ...STUDIO_PACKAGE_WORK, method: 'GET', path: TEXTS, params: ofProject, query: StudioToolTextsQuery, response: StudioToolTextsAnswer }),
  'studio.toolTexts.calls': defineRoute({ ...studioRead, id: 'studio.toolTexts.calls', ...STUDIO_PACKAGE_WORK, method: 'GET', path: `${TEXTS}/calls`, params: ofProject, query: StudioToolTextsCallsQuery, response: StudioToolTextsCalls }),
  'studio.toolTexts.estimate': defineRoute({ ...studioPeople('assistant'), id: 'studio.toolTexts.estimate', ...STUDIO_PACKAGE_WORK, method: 'POST', repeatable: true, path: `${TEXTS}/estimate`, params: ofProject, body: StudioToolTextsStart, response: StudioToolTextsEstimate }),
  'studio.toolTexts.start': defineRoute({ ...studioPeople('assistant'), id: 'studio.toolTexts.start', ...STUDIO_PACKAGE_WORK, method: 'POST', status: 201, path: `${TEXTS}/rounds`, params: ofProject, body: StudioToolTextsStart, response: StudioToolTextsStarted, idempotency: 'supported' }),
  'studio.toolTexts.work': defineRoute({ ...studioPeople('assistant'), id: 'studio.toolTexts.work', ...STUDIO_PACKAGE_WORK, method: 'POST', path: `${TEXTS}/rounds/:roundId`, params: ofRound, body: StudioToolTextsWork, response: StudioToolTextsStarted, idempotency: 'supported' }),
  'studio.toolTexts.take': defineRoute({ ...studioPeople('assistant'), id: 'studio.toolTexts.take', ...STUDIO_PACKAGE_WORK, method: 'POST', path: `${TEXTS}/take`, params: ofProject, body: StudioToolTextsTake, response: StudioToolTextsTaken, idempotency: 'supported' }),
  'studio.toolTexts.leave': defineRoute({ ...studioPeople('assistant'), id: 'studio.toolTexts.leave', method: 'POST', repeatable: true, path: `${TEXTS}/leave`, params: ofProject, body: StudioToolTextsLeave, response: StudioToolTextsLeft }),
} as const
