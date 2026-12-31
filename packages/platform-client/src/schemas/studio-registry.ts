/**
 * What an organisation notes about its agents (LIB-1, docs/agents/agents-list.md): who answers for each one, its folder and its tags; the agents
 * that run on other platforms; how each one does in the connected Runtimes; and the lists that a person keeps. The agents themselves are those
 * of `studio.agents.list`: what one is for and what it may do stands in its file.
 *
 * Every route needs the switch `studio.gaps.lib` beside `studio.enabled`. Under /api/v1/orgs/:orgId/studio/registry:
 *
 * GET    /                              studio.registry.list            studio.project.view
 * GET    /csv                           studio.registry.csv             studio.project.view (text/csv)
 * GET    /agents/:projectId/:agent      studio.registry.agent           studio.project.view
 * POST   /notes                         studio.registry.note            studio.package.edit
 * POST   /folders                       studio.registry.makeFolder      studio.package.edit
 * PATCH  /folders/:folderId             studio.registry.renameFolder    studio.package.edit
 * DELETE /folders/:folderId             studio.registry.deleteFolder    studio.package.edit
 * POST   /outside                       studio.registry.addOutside      studio.package.edit
 * GET    /outside/:outsideId            studio.registry.outside         studio.project.view
 * PATCH  /outside/:outsideId            studio.registry.changeOutside   studio.package.edit
 * DELETE /outside/:outsideId            studio.registry.deleteOutside   studio.package.edit
 * POST   /card                          studio.registry.readCard        studio.package.edit
 * GET    /views                         studio.registry.views           studio.project.view
 * POST   /views                         studio.registry.keepView        studio.project.view
 * DELETE /views/:viewId                 studio.registry.deleteView      studio.project.view
 * PUT    /settings                      studio.registry.settings        studio.runtime.manage
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, SpreadsheetQuery, Timestamp } from './common.ts'
import { STUDIO_AGENT_DOES, STUDIO_AGENTS_LIMITS, StudioAgentItem, StudioAgentPlace } from './studio-agents.ts'
import { STUDIO_PACKAGE_WORK, StudioPerson } from './studio-projects.ts'
import { studioPeople, studioRead, studioWrite } from './studio-rights.ts'

export const STUDIO_REGISTRY_LIMITS = {
  page: 50,
  folders: 200,
  /** Characters of the name of a folder, of a kept view, of an agent of another platform and of its platform. */
  name: 200,
  /** Tags of one agent, and characters of one. */
  tags: 20,
  tag: 60,
  /** Characters of a role that answers for an agent. */
  role: 100,
  /** Agents that one request puts into a folder, gives a tag or a person who answers for them. */
  atOnce: 1_000,
  /** Agents of other platforms. */
  outside: 1_000,
  address: 2_000,
  text: 2_000,
  /** Views that a person keeps. */
  views: 50,
  /** Choices that a filter offers, those with the most agents first. */
  choices: 300,
  /** The numbers of a row are about so many days, and so many days without work are named. */
  days: 30,
  unusedDays: 90,
  /** An agent of another platform is asked for its card so often. */
  askMinutes: 60,
  /** Bytes of a card that somebody puts in, or that an address answers with. */
  card: 256 * 1024,
  /** Skills of a card that are kept. */
  skills: 100,
  /** Releases that the page of an agent names. */
  versions: 20,
} as const
const L = STUDIO_REGISTRY_LIMITS

const Count = z.number().int().min(0)
/** One line, and no half of a character that takes two places. */
const NoControls = /^[^\p{Cc}\p{Cs}\u2028\u2029]*$/u
/** The same with new lines. */
const Printed = /^(?:[^\p{Cc}\p{Cs}]|[\t\n\r])*$/u
/** One line that a person typed, as it was typed. */
const line = (max: number) => z.string().trim().min(1).max(max).regex(NoControls, { message: 'must be one line' }).refine(noBidiControls, BIDI_CONTROLS_MESSAGE)
const words = (max: number) => z.string().trim().min(1).max(max).regex(Printed, { message: 'has a character that nobody can see' }).refine(noBidiControls, BIDI_CONTROLS_MESSAGE)

/** Two names are the same when only capital letters or the way in which a letter is written are different: `EU only`, `eu Only`. */
export const registryKeyOf = (name: string): string => name.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase()

/** A tag, with single spaces: `customer data`. */
export const StudioTag = line(L.tag).transform((tag) => tag.replace(/\s+/g, ' '))
const Tags = z.array(StudioTag).max(L.tags)

/** Whoever answers for an agent: a member, or a role that the organisation names, such as `it-lead`. */
export const StudioOwner = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('person'), id: Id, name: z.string().max(200).nullable() }),
  z.strictObject({ kind: z.literal('role'), name: z.string() }),
])
export type StudioOwner = z.infer<typeof StudioOwner>
export const StudioOwnerInput = z.discriminatedUnion('kind', [z.strictObject({ kind: z.literal('person'), id: Id }), z.strictObject({ kind: z.literal('role'), name: line(L.role) })])
export type StudioOwnerInput = z.infer<typeof StudioOwnerInput>

/** As it stands in an address: `nobody`, `person:<id>` or `role:<name>`. */
export const ownerKey = (owner: StudioOwnerInput | null): string => (owner === null ? 'nobody' : owner.kind === 'person' ? `person:${owner.id}` : `role:${owner.name}`)
export const StudioOwnerKey = z.string().max(5 + L.role).regex(NoControls).refine((key) => key === 'nobody' || (key.startsWith('person:') && Id.safeParse(key.slice(7)).success) || (key.startsWith('role:') && key.length > 5), { message: 'is nobody, person:<id> or role:<name>' })

export const StudioFolder = z.strictObject({ id: Id, name: z.string() })
export type StudioFolder = z.infer<typeof StudioFolder>

export const STUDIO_REGISTRY_KINDS = ['own', 'outside'] as const
export type StudioRegistryKind = (typeof STUDIO_REGISTRY_KINDS)[number]

/**
 * How an agent is, the state that needs a person first:
 * - `no_answer`: the harmless question got no answer the last time;
 * - `not_heard`: its Runtime has said nothing for a while, so what is shown is as old as that;
 * - `answers`: the harmless question was answered;
 * - `works`: active in an area with real work, and its package has no question, or nobody asked it yet;
 * - `tried`, `released`, `draft`: as `StudioAgentStage`;
 * - `not_asked`: an agent of another platform without the address of a card.
 */
export const STUDIO_AGENT_STATES = ['no_answer', 'not_heard', 'answers', 'works', 'tried', 'released', 'draft', 'not_asked'] as const
export type StudioAgentState = (typeof STUDIO_AGENT_STATES)[number]
/** The filter `works` leaves everything that is active in an area with real work, whatever the question said. */
export const STATES_AT_WORK: readonly StudioAgentState[] = ['no_answer', 'not_heard', 'answers', 'works']

/** What came of the harmless question. */
export const StudioAgentSign = z.strictObject({
  answers: z.boolean(),
  askedAt: Timestamp,
  /** Since when it answers, or does not. */
  since: Timestamp,
  tookMs: Count,
  /** A word for the reason: `timeout`, `key_refused`, `http_503`, `no_card`. */
  problem: z.string().nullable(),
})
export type StudioAgentSign = z.infer<typeof StudioAgentSign>

/** The last 30 days in areas with real work. Tests are not in it. */
export const StudioAgentUse = z.strictObject({
  /** Runs in which it worked, and those in which it failed. */
  runs: Count,
  failed: Count,
  /** What its models cost, in US dollars as text. */
  costUsd: z.string(),
})
export type StudioAgentUse = z.infer<typeof StudioAgentUse>

export const StudioOutsideAgent = z.strictObject({
  id: Id,
  name: z.string(),
  platform: z.string(),
  /** Where people or programs reach it. Empty: nobody wrote it down. */
  address: z.string(),
  purpose: z.string(),
  does: z.enum(STUDIO_AGENT_DOES),
  /** Which data it gets to see. */
  sees: z.string(),
  contractUntil: z.iso.date().nullable(),
  cardAddress: z.string().nullable(),
})
export type StudioOutsideAgent = z.infer<typeof StudioOutsideAgent>

const noted = {
  owner: StudioOwner.nullable(),
  folder: StudioFolder.nullable(),
  tags: z.array(z.string()).max(L.tags),
  /** Goes up with each change of these three. 0: nobody noted anything yet. */
  revision: Count,
  state: z.enum(STUDIO_AGENT_STATES),
  sign: StudioAgentSign.nullable(),
  /** The last word of its Runtime, for `not_heard`. */
  heardAt: Timestamp.nullable(),
  /** Null: no Runtime tells it. An older Runtime does not. */
  use: StudioAgentUse.nullable(),
  /** When it worked last, within the days for which the numbers are kept. */
  lastUsedAt: Timestamp.nullable(),
  /** It works, and has done nothing for `unusedDays` days. */
  isUnused: z.boolean(),
  /** The person may only look at its project (ORG-1), so they note nothing about it. What their role allows is not in it. */
  onlyLooks: z.boolean(),
}
export const StudioRegistryOwn = z.strictObject({ kind: z.literal('own'), agent: StudioAgentItem, ...noted })
export type StudioRegistryOwn = z.infer<typeof StudioRegistryOwn>
export const StudioRegistryOutside = z.strictObject({ kind: z.literal('outside'), outside: StudioOutsideAgent, ...noted })
export type StudioRegistryOutside = z.infer<typeof StudioRegistryOutside>
export const StudioRegistryItem = z.discriminatedUnion('kind', [StudioRegistryOwn, StudioRegistryOutside])
export type StudioRegistryItem = z.infer<typeof StudioRegistryItem>

// ── the list ─────────────────────────────────────────────────────────────────

/** `name`: as in a book, and what has the searched words in its name first. The others: the most, or the last, first. */
export const STUDIO_REGISTRY_SORTS = ['name', 'used', 'runs', 'failed', 'cost', 'owner'] as const
export type StudioRegistrySort = (typeof STUDIO_REGISTRY_SORTS)[number]

const filters = {
  /** Words that the name, the description, the tools, the project, the tags, the folder or whoever answers for it have. */
  search: z.string().trim().max(STUDIO_AGENTS_LIMITS.search).regex(NoControls, { message: 'must be one line' }).default(''),
  does: z.enum(STUDIO_AGENT_DOES).optional(),
  /** `works` leaves all of `STATES_AT_WORK`. */
  state: z.enum(STUDIO_AGENT_STATES).optional(),
  kind: z.enum(STUDIO_REGISTRY_KINDS).optional(),
  folder: z.union([z.literal('none'), Id]).optional(),
  tag: z.string().trim().min(1).max(L.tag).regex(NoControls).optional(),
  owner: StudioOwnerKey.optional(),
  /** The role of a model in the packages. */
  model: z.string().min(1).max(100).regex(NoControls).optional(),
  /** `read:get-invoice` */
  tool: z.string().min(1).max(120).regex(NoControls).optional(),
  runtime: Id.optional(),
  project: Id.optional(),
  /** Those that work and have done nothing for 90 days. */
  unused: z.literal('yes').optional(),
  sort: z.enum(STUDIO_REGISTRY_SORTS).default('name'),
}
export const StudioRegistryFilters = z.strictObject(filters)
export type StudioRegistryFilters = z.infer<typeof StudioRegistryFilters>
export const StudioRegistryQuery = z.strictObject({ ...filters, /** `next` of the page before. */ after: z.coerce.number().int().min(0).max(20_000).default(0) })
export type StudioRegistryQuery = z.infer<typeof StudioRegistryQuery>

const choice = <T extends z.ZodRawShape>(of: T) => z.array(z.strictObject({ ...of, count: Count })).max(L.choices)

export const StudioRegistryList = z.strictObject({
  items: z.array(StudioRegistryItem).max(L.page),
  next: Count.nullable(),
  /** Those that the words and the filters leave. */
  total: Count,
  /** All that the person may see. */
  all: Count,
  /** What each filter offers, with how many it leaves beside the words and the other filters. */
  choices: z.strictObject({
    /** Every folder, by its name, also an empty one. */
    folders: z.array(z.strictObject({ id: Id, name: z.string(), count: Count })).max(L.folders),
    inNoFolder: Count,
    inAnyFolder: Count,
    tags: choice({ tag: z.string() }),
    owners: choice({ owner: StudioOwner }),
    nobody: Count,
    models: choice({ model: z.string() }),
    tools: choice({ kind: z.enum(['read', 'action', 'rule']), id: z.string() }),
    runtimes: choice({ id: Id, name: z.string() }),
    projects: choice({ id: Id, title: z.string() }),
    states: z.record(z.enum(STUDIO_AGENT_STATES), Count),
    does: z.record(z.enum(STUDIO_AGENT_DOES), Count),
    kinds: z.record(z.enum(STUDIO_REGISTRY_KINDS), Count),
  }),
  /** Of all that the person may see: those for which nobody answers, and those that work and have done nothing for 90 days. */
  named: z.strictObject({ nobody: Count, unused: Count }),
  /** Files that were not read yet: ask again. */
  waiting: Count,
  /** There are more agents than one answer looks at. */
  isCut: z.boolean(),
  /** A release needs somebody who answers for each agent. */
  ownersNeeded: z.boolean(),
  /** When this was put together. */
  at: Timestamp,
})
export type StudioRegistryList = z.infer<typeof StudioRegistryList>

// ── notes ────────────────────────────────────────────────────────────────────

/** `agent`: the name of its file. */
const AgentId = z.string().min(1).max(200).regex(NoControls)
const Seen = { /** `revision` of the row that the person saw. */ revision: Count }
export const StudioRegistryRef = z.union([z.strictObject({ projectId: Id, agent: AgentId, ...Seen }), z.strictObject({ outsideId: Id, ...Seen })])
export type StudioRegistryRef = z.infer<typeof StudioRegistryRef>

/** What is left out stays as it is. */
export const StudioRegistryNote = z
  .strictObject({
    agents: z.array(StudioRegistryRef).min(1).max(L.atOnce),
    /** Null: out of its folder. */
    folder: Id.nullable().optional(),
    /** Null: nobody answers for it any more. */
    owner: StudioOwnerInput.nullable().optional(),
    addTags: Tags.default([]),
    takeTags: Tags.default([]),
  })
  .refine(({ folder, owner, addTags, takeTags }) => folder !== undefined || owner !== undefined || addTags.length + takeTags.length > 0, { message: 'Say what to change: folder, owner, addTags or takeTags.' })
export type StudioRegistryNote = z.input<typeof StudioRegistryNote>
/** `changed`: how many are different now. */
export const StudioRegistryNoted = z.strictObject({ changed: Count })
export type StudioRegistryNoted = z.infer<typeof StudioRegistryNoted>
/** `details` of 409 `conflict`. `changed`: somebody noted something else about these meanwhile, and nothing was written. */
export const StudioRegistryConflict = z.discriminatedUnion('reason', [
  z.strictObject({ reason: z.literal('changed'), agents: z.array(z.strictObject({ name: z.string(), by: StudioPerson.nullable() })).max(20), total: Count }),
  z.strictObject({ reason: z.literal('name_taken'), name: z.string() }),
  /** Somebody gave the folder another name than the one that the person saw. */
  z.strictObject({ reason: z.literal('renamed'), name: z.string() }),
])
export type StudioRegistryConflict = z.infer<typeof StudioRegistryConflict>

export const StudioFolderInput = z.strictObject({ name: line(L.name) })
export type StudioFolderInput = z.input<typeof StudioFolderInput>
/** The name that the person saw goes with a change, so that nobody changes back what somebody else has just changed. */
export const StudioFolderRename = z.strictObject({ name: line(L.name), before: z.string().min(1).max(L.name) })
export type StudioFolderRename = z.input<typeof StudioFolderRename>

// ── agents of other platforms ────────────────────────────────────────────────

const cardAddress = z.string().trim().max(L.address).regex(/^https:\/\/\S+$/, { message: 'must begin with https://' })
const outsideInput = {
  name: line(L.name),
  platform: line(L.name),
  address: z.string().trim().max(L.address).regex(NoControls, { message: 'must be one line' }).refine(noBidiControls, BIDI_CONTROLS_MESSAGE).default(''),
  purpose: words(L.text),
  does: z.enum(STUDIO_AGENT_DOES),
  sees: words(L.text),
  contractUntil: z.iso.date().nullable().default(null),
  /** Where its card of the A2A protocol stands. It is asked for the card each hour. */
  cardAddress: cardAddress.nullable().default(null),
}
export const StudioOutsideInput = z.strictObject({ ...outsideInput, owner: StudioOwnerInput.nullable().default(null), folder: Id.nullable().default(null), tags: Tags.default([]) })
export type StudioOutsideInput = z.input<typeof StudioOutsideInput>
/** All of it, as the person sees it now. Its owner, folder and tags are changed as those of every agent. */
export const StudioOutsideChange = z.strictObject({ ...outsideInput, ...Seen })
export type StudioOutsideChange = z.input<typeof StudioOutsideChange>

export const StudioCardSkill = z.strictObject({ name: z.string(), description: z.string() })
/** What a card of the A2A protocol says, as far as it is of use here. */
export const StudioAgentCard = z.strictObject({
  name: z.string(),
  description: z.string(),
  /** The organisation behind it. */
  provider: z.string().nullable(),
  /** Where it takes work. */
  address: z.string().nullable(),
  /** Of the agent, and of the protocol. */
  version: z.string().nullable(),
  protocol: z.string().nullable(),
  skills: z.array(StudioCardSkill).max(L.skills),
})
export type StudioAgentCard = z.infer<typeof StudioAgentCard>
/** The address of the agent or of its card, or the card itself as text. */
export const StudioCardAsk = z.union([z.strictObject({ address: cardAddress }), z.strictObject({ card: z.string().min(2).max(L.card) })])
export type StudioCardAsk = z.input<typeof StudioCardAsk>
export const StudioCardRead = z.strictObject({ card: StudioAgentCard, /** Where it was found. Null: somebody put it in. */ cardAddress: z.string().nullable() })
export type StudioCardRead = z.infer<typeof StudioCardRead>
/**
 * `details.reason` of 400 `validation_failed` of `studio.registry.readCard`, and `problem` of an agent of another platform. `not_allowed`: the
 * address is one of a private network, where Studio asks nobody. `sign_in`: whoever asks there has to sign in.
 */
export const STUDIO_CARD_PROBLEMS = ['not_reached', 'not_allowed', 'sign_in', 'not_found', 'no_card', 'too_large'] as const
export type StudioCardProblem = (typeof STUDIO_CARD_PROBLEMS)[number]

export const StudioOutsidePage = z.strictObject({
  item: StudioRegistryOutside,
  card: StudioAgentCard.nullable(),
  addedBy: StudioPerson.nullable(),
  addedAt: Timestamp,
  changedBy: StudioPerson.nullable(),
  changedAt: Timestamp,
})
export type StudioOutsidePage = z.infer<typeof StudioOutsidePage>

// ── the page of one agent ────────────────────────────────────────────────────

export const StudioAgentWork = z.strictObject({ day: z.iso.date(), runs: Count, failed: Count, costUsd: z.string() })
export type StudioAgentWork = z.infer<typeof StudioAgentWork>

export const StudioAgentPage = z.strictObject({
  item: StudioRegistryOwn,
  /** Where it is active, with how it does there. */
  places: z.array(z.strictObject({ ...StudioAgentPlace.shape, sign: StudioAgentSign.nullable(), /** Nothing was heard of the Runtime for a while. */ isSilent: z.boolean(), heardAt: Timestamp.nullable(), use: StudioAgentUse.nullable(), lastUsedAt: Timestamp.nullable() })).max(STUDIO_AGENTS_LIMITS.places),
  /** What uses it in its package: the workflows with a step for it, and the agents that ask it. */
  usedBy: z.array(z.strictObject({ kind: z.enum(['workflow', 'agent']), id: z.string(), title: z.string().nullable() })).max(200),
  /** The releases that have it, the newest first. `isChanged`: its file is another one than in the release before. */
  versions: z.array(z.strictObject({ version: z.string(), at: Timestamp, forTests: z.boolean(), isTakenBack: z.boolean(), isChanged: z.boolean(), projectVersion: z.number().int().min(1) })).max(L.versions),
  /** Null: there is no report about the newest version or a release of it. */
  tests: z.strictObject({
    at: Timestamp, result: z.enum(['passed', 'failed', 'passed_with_exception']), cases: Count, passed: Count,
    /** Of the package as it was in this version of the project. Null: nobody knows. */ projectVersion: z.number().int().min(1).nullable(), isNewest: z.boolean(),
  }).nullable(),
  /** One line for each of the last 30 days on which it worked, the first day first. */
  days: z.array(StudioAgentWork).max(L.days + 2),
  /** Whether its package has a harmless question for it. */
  hasQuestion: z.boolean(),
  /** The skills and texts that it always reads, in its order, and then those that it opens when it needs them. */
  knows: z.array(z.strictObject({ name: z.string(), isAlways: z.boolean() })).max(STUDIO_AGENTS_LIMITS.knows),
  /** What people noted, by whom and when. */
  notedBy: StudioPerson.nullable(),
  notedAt: Timestamp.nullable(),
})
export type StudioAgentPage = z.infer<typeof StudioAgentPage>

// ── views, settings ──────────────────────────────────────────────────────────

export const StudioRegistryView = z.strictObject({ id: Id, name: z.string(), filters: StudioRegistryFilters })
export type StudioRegistryView = z.infer<typeof StudioRegistryView>
export const StudioRegistryViews = z.strictObject({ views: z.array(StudioRegistryView).max(L.views) })
export type StudioRegistryViews = z.infer<typeof StudioRegistryViews>
export const StudioRegistryKeep = z.strictObject({ name: line(L.name), filters: StudioRegistryFilters, /** Put it in the place of the one that has this name. */ again: z.boolean().default(false) })
export type StudioRegistryKeep = z.input<typeof StudioRegistryKeep>

export const StudioRegistrySettings = z.strictObject({ ownersNeeded: z.boolean() })
export type StudioRegistrySettings = z.infer<typeof StudioRegistrySettings>

const ofOrg = z.strictObject({ orgId: Id })
const PATH = '/api/v1/orgs/:orgId/studio/registry'
const gone = { response: z.undefined(), status: 204 } as const
/** A request about 1,000 agents with their projects. */
const NOTE_BYTES = 512 * 1024

export const STUDIO_REGISTRY_ROUTES = {
  'studio.registry.list': defineRoute({ ...studioRead, id: 'studio.registry.list', ...STUDIO_PACKAGE_WORK, method: 'GET', path: PATH, params: ofOrg, query: StudioRegistryQuery, response: StudioRegistryList }),
  'studio.registry.csv': defineRoute({ ...studioRead, id: 'studio.registry.csv', ...STUDIO_PACKAGE_WORK, method: 'GET', path: `${PATH}/csv`, params: ofOrg, query: StudioRegistryFilters.extend(SpreadsheetQuery.shape), response: { kind: 'stream', contentTypes: ['text/csv'] } }),
  'studio.registry.agent': defineRoute({ ...studioRead, id: 'studio.registry.agent', ...STUDIO_PACKAGE_WORK, method: 'GET', path: `${PATH}/agents/:projectId/:agent`, params: z.strictObject({ orgId: Id, projectId: Id, agent: AgentId }), response: StudioAgentPage }),
  'studio.registry.note': defineRoute({ ...studioWrite, id: 'studio.registry.note', method: 'POST', path: `${PATH}/notes`, params: ofOrg, body: StudioRegistryNote, response: StudioRegistryNoted, idempotency: 'supported', maxBodyBytes: NOTE_BYTES }),
  'studio.registry.makeFolder': defineRoute({ ...studioWrite, id: 'studio.registry.makeFolder', method: 'POST', path: `${PATH}/folders`, params: ofOrg, body: StudioFolderInput, response: StudioFolder, status: 201, idempotency: 'supported' }),
  'studio.registry.renameFolder': defineRoute({ ...studioWrite, id: 'studio.registry.renameFolder', method: 'PATCH', path: `${PATH}/folders/:folderId`, params: z.strictObject({ orgId: Id, folderId: Id }), body: StudioFolderRename, response: StudioFolder }),
  'studio.registry.deleteFolder': defineRoute({ ...studioWrite, id: 'studio.registry.deleteFolder', method: 'DELETE', path: `${PATH}/folders/:folderId`, params: z.strictObject({ orgId: Id, folderId: Id }), ...gone }),
  'studio.registry.addOutside': defineRoute({ ...studioWrite, id: 'studio.registry.addOutside', method: 'POST', path: `${PATH}/outside`, params: ofOrg, body: StudioOutsideInput, response: StudioOutsidePage, status: 201, idempotency: 'supported' }),
  'studio.registry.outside': defineRoute({ ...studioRead, id: 'studio.registry.outside', method: 'GET', path: `${PATH}/outside/:outsideId`, params: z.strictObject({ orgId: Id, outsideId: Id }), response: StudioOutsidePage }),
  'studio.registry.changeOutside': defineRoute({ ...studioWrite, id: 'studio.registry.changeOutside', method: 'PATCH', path: `${PATH}/outside/:outsideId`, params: z.strictObject({ orgId: Id, outsideId: Id }), body: StudioOutsideChange, response: StudioOutsidePage }),
  'studio.registry.deleteOutside': defineRoute({ ...studioWrite, id: 'studio.registry.deleteOutside', method: 'DELETE', path: `${PATH}/outside/:outsideId`, params: z.strictObject({ orgId: Id, outsideId: Id }), ...gone }),
  'studio.registry.readCard': defineRoute({ ...studioWrite, id: 'studio.registry.readCard', method: 'POST', path: `${PATH}/card`, params: ofOrg, body: StudioCardAsk, response: StudioCardRead, maxBodyBytes: 2 * L.card }),
  'studio.registry.views': defineRoute({ ...studioRead, id: 'studio.registry.views', method: 'GET', path: `${PATH}/views`, params: ofOrg, response: StudioRegistryViews }),
  'studio.registry.keepView': defineRoute({ ...studioWrite, id: 'studio.registry.keepView', method: 'POST', path: `${PATH}/views`, params: ofOrg, body: StudioRegistryKeep, response: StudioRegistryView, status: 201, idempotency: 'supported' }),
  'studio.registry.deleteView': defineRoute({ ...studioWrite, id: 'studio.registry.deleteView', method: 'DELETE', path: `${PATH}/views/:viewId`, params: z.strictObject({ orgId: Id, viewId: Id }), ...gone }),
  'studio.registry.settings': defineRoute({ ...studioPeople('settings'), id: 'studio.registry.settings', method: 'PUT', path: `${PATH}/settings`, params: ofOrg, body: StudioRegistrySettings, response: StudioRegistrySettings }),
} as const
