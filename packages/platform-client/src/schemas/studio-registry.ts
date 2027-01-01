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
 * GET    /fields, /values and more      studio-registry-values.ts: notes of one's own (BLD-3)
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
import { line, NoControls, words } from './studio-registry-line.ts'
import {
  STUDIO_FIELD_KINDS, STUDIO_VALUES_LIMITS as V, StudioAgentNotes, StudioAgentRef, StudioField, StudioFieldChange, StudioFieldInput, StudioFieldKept, StudioFields, StudioNoteFilter, StudioNoteName, StudioNoteOffer, StudioNoteValue, StudioRowNote, StudioValuesFileLook,
  StudioValuesFileLooked, StudioValuesFileTake, StudioValuesFileTaken, StudioValuesInput, StudioValuesOffered, StudioValuesQuery, StudioValuesSet,
} from './studio-registry-values.ts'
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
  /** Values of one filter: the agent has to have one of them. */
  values: 30,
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

// ── what an agent is like, out of its package (BLD-3) ─────────────────────────

/**
 * What can begin the work of an agent: a person who presses a button (`hand`), a time, something that happened elsewhere, a program, somebody who
 * writes to it here or in a chat program (`channel`), or another agent that asks it. The first four are the starts of the workflows that use it.
 */
export const STUDIO_AGENT_STARTS = ['hand', 'schedule', 'event', 'chat', 'channel', 'program', 'agent'] as const
export type StudioAgentStart = (typeof STUDIO_AGENT_STARTS)[number]
/** `text`: its answer is one text and nothing else. `object`: several fields. `file`: it writes files too. */
export const STUDIO_AGENT_ANSWERS = ['text', 'object', 'file'] as const
export type StudioAgentAnswer = (typeof STUDIO_AGENT_ANSWERS)[number]
/**
 * `shell`: it types commands on a computer of its own, a workbench. `repositories`: copies of the company's code lie there. `public`: people without an
 * account talk with it, as a Runtime told.
 */
export const STUDIO_AGENT_CAN = ['files', 'search', 'write_files', 'browser', 'code', 'shell', 'repositories', 'memory', 'public'] as const
export type StudioAgentCan = (typeof STUDIO_AGENT_CAN)[number]

export const StudioAgentFacts = z.strictObject({
  starts: z.array(z.enum(STUDIO_AGENT_STARTS)),
  answer: z.array(z.enum(STUDIO_AGENT_ANSWERS)),
  can: z.array(z.enum(STUDIO_AGENT_CAN)),
  /** In which language its instructions are written, as a code of two letters. Null: too few words to tell. */
  language: z.string().nullable(),
  /** The versions that are active where it does real work, or else in tests, or else the last release. Empty: no release has it. */
  versions: z.array(z.string()).max(STUDIO_AGENTS_LIMITS.places),
  /** The last release, when one of `versions` is older. */
  newer: z.string().nullable(),
})
export type StudioAgentFacts = z.infer<typeof StudioAgentFacts>

const noted = {
  /** Of an agent of another platform, and of one whose package was not read yet: null. */
  facts: StudioAgentFacts.nullable(),
  /** When its file came into the project, and when it was changed last. Of an agent of another platform: when it came into the list. */
  madeAt: Timestamp.nullable(),
  changedAt: Timestamp.nullable(),
  /** The fields of the organisation, and the other notes that are columns of this list. */
  notes: z.array(StudioRowNote).max(V.fields + V.columns),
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

/**
 * `name`: as in a book, and what has the searched words in its name first. The others: the most, or the last, first. `note:` and a field or the
 * name of a note: as in a book, the smallest number, the first day. Those without a value come last.
 */
export const STUDIO_REGISTRY_SORTS = ['name', 'used', 'runs', 'failed', 'cost', 'owner', 'made', 'changed', 'version'] as const
export type StudioRegistrySort = (typeof STUDIO_REGISTRY_SORTS)[number] | `note:${string}`
const NoteOf = z.string().max(V.name + 5).regex(/^note:/).refine((said) => z.union([Id, StudioNoteName]).safeParse(said.slice(5)).success, { message: 'Write the name of a note after "note:".' }) as unknown as z.ZodType<`note:${string}`, `note:${string}`>

/** Columns that a person can choose beside the name. */
export const STUDIO_REGISTRY_COLUMNS = ['does', 'starts', 'answer', 'can', 'version', 'state', 'owner', 'folder', 'tags', 'model', 'project', 'cost', 'runs', 'used', 'made', 'changed', 'language'] as const
export type StudioRegistryColumn = (typeof STUDIO_REGISTRY_COLUMNS)[number] | `note:${string}`

/** `within_7`, `within_30`: in so many days until now. `over_30`, `over_90`: the last time is longer ago. `never`: nobody has told of any use. */
export const STUDIO_AGENT_USED = ['within_7', 'within_30', 'over_30', 'over_90', 'never'] as const
export type StudioAgentUsed = (typeof STUDIO_AGENT_USED)[number]

/** One value, or several of which an agent has to have one: `state=works`, `state=works&state=tried`. */
const some = <T extends z.ZodType>(of: T) => z.union([of, z.array(of).min(1).max(L.values)]).optional()
/** The values of a filter as a list. */
export const manyOf = <T>(value: T | readonly T[] | undefined): readonly T[] => (value === undefined ? [] : Array.isArray(value) ? (value as readonly T[]) : [value as T])

const DAYS = /^(\d{4}-\d{2}-\d{2})?\.\.(\d{4}-\d{2}-\d{2})?$/
const isDay = (day: string | undefined): boolean => day === undefined || z.iso.date().safeParse(day).success
/** `2026-06-01..2026-09-30`: from the first to the last of these days, in universal time. One end can be open. */
const DaysBetween = z.string().regex(DAYS, { message: 'Write two days: "2026-06-01..2026-09-30". One of them can be missing.' })
  .refine((value) => { const [, from, to] = DAYS.exec(value) ?? []; return isDay(from) && isDay(to) && (from ?? to) !== undefined && (from ?? '') <= (to ?? '9999-12-31') }, { message: 'Write two days, the earlier one first: "2026-06-01..2026-09-30". One of them can be missing.' })
const MONEY = /^(\d{1,9}(?:\.\d{1,6})?)?\.\.(\d{1,9}(?:\.\d{1,6})?)?$/
/** `10..100`: US dollars, both ends with it. One end can be open. */
const MoneyBetween = z.string().regex(MONEY, { message: 'Write two amounts: "10..100". One of them can be missing.' })
  .refine((value) => { const [, from, to] = MONEY.exec(value) ?? []; return (from ?? to) !== undefined && (to === undefined || Number(from ?? 0) <= Number(to)) }, { message: 'Write two amounts, the smaller one first: "10..100". One of them can be missing.' })
/** The two ends of such a value. */
export const endsOf = (between: string): [from: string | null, to: string | null] => {
  const [from, to] = between.split('..')
  return [from || null, to || null]
}

const filters = {
  /** Words that the name, the description, the tools, the project, the tags, the folder or whoever answers for it have. */
  search: z.string().trim().max(STUDIO_AGENTS_LIMITS.search).regex(NoControls, { message: 'must be one line' }).default(''),
  // An agent has to pass every filter that is there. Of a filter with several values, one is enough.
  does: some(z.enum(STUDIO_AGENT_DOES)),
  /** `works` leaves all of `STATES_AT_WORK`. */
  state: some(z.enum(STUDIO_AGENT_STATES)),
  kind: some(z.enum(STUDIO_REGISTRY_KINDS)),
  folder: some(z.union([z.literal('none'), Id])),
  tag: some(z.string().trim().min(1).max(L.tag).regex(NoControls)),
  owner: some(StudioOwnerKey),
  /** The role of a model in the packages. */
  model: some(z.string().min(1).max(100).regex(NoControls)),
  /** `read:get-invoice` */
  tool: some(z.string().min(1).max(120).regex(NoControls)),
  runtime: some(Id),
  project: some(Id),
  /** Those that work and have done nothing for 90 days. */
  unused: z.literal('yes').optional(),
  /** `newest`: no place has an older one than the last release. `older`: one has. Or exactly this version: `1.8.0`. */
  version: some(z.string().min(1).max(60).regex(NoControls)),
  starts: some(z.enum(STUDIO_AGENT_STARTS)),
  answer: some(z.enum(STUDIO_AGENT_ANSWERS)),
  can: some(z.enum(STUDIO_AGENT_CAN)),
  /** A code of two letters: `de`. `none`: too few words to tell. */
  language: some(z.string().regex(/^(?:[a-z]{2}|none)$/)),
  /** Between two days: its file came into the project, and it was changed last. */
  made: DaysBetween.optional(),
  changed: DaysBetween.optional(),
  used: some(z.enum(STUDIO_AGENT_USED)),
  /** What its models cost in the last 30 days. */
  cost: MoneyBetween.optional(),
  /** `SAP module:FI`, see `StudioNoteFilter`. Several of one note: one is enough. */
  note: some(StudioNoteFilter),
  /** Those of which a field that must be there is empty. */
  incomplete: z.literal('yes').optional(),
  sort: z.union([z.enum(STUDIO_REGISTRY_SORTS), NoteOf]).default('name'),
  /** The columns that the person has chosen, in their order. It leaves no agent out. */
  columns: z.union([z.enum(STUDIO_REGISTRY_COLUMNS), NoteOf, z.array(z.union([z.enum(STUDIO_REGISTRY_COLUMNS), NoteOf])).min(1).max(V.columns)]).optional(),
}
export const StudioRegistryFilters = z.strictObject(filters)
export type StudioRegistryFilters = z.infer<typeof StudioRegistryFilters>
/** The days in `made` and `changed` are those of whoever asks. A list that is kept has no time zone: everybody reads it in their own. */
const timeZone = z.string().min(1).max(100).default('UTC')
export const StudioRegistryQuery = z.strictObject({ ...filters, timeZone, /** `next` of the page before. */ after: z.coerce.number().int().min(0).max(20_000).default(0) })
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
    newest: Count, older: Count, versions: choice({ version: z.string() }),
    starts: z.record(z.enum(STUDIO_AGENT_STARTS), Count),
    answers: z.record(z.enum(STUDIO_AGENT_ANSWERS), Count),
    can: z.record(z.enum(STUDIO_AGENT_CAN), Count),
    used: z.record(z.enum(STUDIO_AGENT_USED), Count),
    languages: choice({ language: z.string() }),
    /** The notes by which a list can be filtered and sorted, and which can be columns. Their values: `studio.registry.offerValues`. */
    notes: z.array(StudioNoteOffer).max(V.names),
  }),
  /** The names of people in the filters for notes, by their id. */
  people: z.array(z.strictObject({ id: Id, name: z.string() })).max(L.values),
  /** What every agent of the organisation has. */
  fields: z.array(StudioField).max(V.fields),
  /** Of all that the person may see: those for which nobody answers, those that work and have done nothing for 90 days, and those of which a field that must be there is empty. */
  named: z.strictObject({ nobody: Count, unused: Count, incomplete: Count }),
  /** What the signed-in person has to do: the agents for which they answer, with the fields that must be there and are empty. */
  todo: z.strictObject({
    total: Count,
    agents: z.array(z.strictObject({ of: StudioAgentRef, name: z.string(), project: z.string().nullable(), fields: z.array(z.strictObject({ id: Id, name: z.string(), kind: z.enum(STUDIO_FIELD_KINDS), mayChange: z.boolean() })).max(V.fields) })).max(20),
  }),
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
  z.strictObject({
    reason: z.literal('changed'),
    agents: z.array(z.strictObject({ name: z.string(), by: StudioPerson.nullable() })).max(20),
    total: Count,
    /** For `studio.registry.setValues`: which of the `changes` were refused, by their place, and what stands there now. The first 20 say its value. */
    notes: z.array(z.strictObject({ nth: Count, revision: Count, value: StudioNoteValue.nullable().optional() })).max(V.atOnce).optional(),
  }),
  z.strictObject({ reason: z.literal('name_taken'), name: z.string() }),
  /** Somebody gave the folder another name than the one that the person saw. */
  z.strictObject({ reason: z.literal('renamed'), name: z.string() }),
  /** Somebody changed the field meanwhile, or a file would write something else than the person saw. */
  z.strictObject({ reason: z.literal('field_changed'), name: z.string() }),
  z.strictObject({ reason: z.literal('other_values') }),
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
/** 1,000 values. The longest ones need several requests. */
const VALUES_BYTES = 4 * 1024 * 1024
const FILE_BYTES = Math.ceil(V.fileBytes / 3) * 4 + 64 * 1024
const ofField = z.strictObject({ orgId: Id, fieldId: Id })

export const STUDIO_REGISTRY_ROUTES = {
  'studio.registry.list': defineRoute({ ...studioRead, id: 'studio.registry.list', ...STUDIO_PACKAGE_WORK, method: 'GET', path: PATH, params: ofOrg, query: StudioRegistryQuery, response: StudioRegistryList }),
  'studio.registry.csv': defineRoute({ ...studioRead, id: 'studio.registry.csv', ...STUDIO_PACKAGE_WORK, method: 'GET', path: `${PATH}/csv`, params: ofOrg, query: StudioRegistryFilters.extend({ ...SpreadsheetQuery.shape, timeZone }), response: { kind: 'stream', contentTypes: ['text/csv'] } }),
  'studio.registry.agent': defineRoute({ ...studioRead, id: 'studio.registry.agent', ...STUDIO_PACKAGE_WORK, method: 'GET', path: `${PATH}/agents/:projectId/:agent`, params: z.strictObject({ orgId: Id, projectId: Id, agent: AgentId }), response: StudioAgentPage }),
  'studio.registry.note': defineRoute({ ...studioWrite, id: 'studio.registry.note', method: 'POST', path: `${PATH}/notes`, params: ofOrg, body: StudioRegistryNote, response: StudioRegistryNoted, idempotency: 'supported', maxBodyBytes: NOTE_BYTES }),
  'studio.registry.makeFolder': defineRoute({ ...studioWrite, id: 'studio.registry.makeFolder', method: 'POST', path: `${PATH}/folders`, params: ofOrg, body: StudioFolderInput, response: StudioFolder, status: 201, idempotency: 'supported' }),
  'studio.registry.renameFolder': defineRoute({ ...studioWrite, id: 'studio.registry.renameFolder', method: 'PATCH', repeatable: true, path: `${PATH}/folders/:folderId`, params: z.strictObject({ orgId: Id, folderId: Id }), body: StudioFolderRename, response: StudioFolder }),
  'studio.registry.deleteFolder': defineRoute({ ...studioWrite, id: 'studio.registry.deleteFolder', method: 'DELETE', repeatable: true, path: `${PATH}/folders/:folderId`, params: z.strictObject({ orgId: Id, folderId: Id }), ...gone }),
  'studio.registry.addOutside': defineRoute({ ...studioWrite, id: 'studio.registry.addOutside', method: 'POST', path: `${PATH}/outside`, params: ofOrg, body: StudioOutsideInput, response: StudioOutsidePage, status: 201, idempotency: 'supported' }),
  'studio.registry.outside': defineRoute({ ...studioRead, id: 'studio.registry.outside', method: 'GET', path: `${PATH}/outside/:outsideId`, params: z.strictObject({ orgId: Id, outsideId: Id }), response: StudioOutsidePage }),
  'studio.registry.changeOutside': defineRoute({ ...studioWrite, id: 'studio.registry.changeOutside', method: 'PATCH', repeatable: true, path: `${PATH}/outside/:outsideId`, params: z.strictObject({ orgId: Id, outsideId: Id }), body: StudioOutsideChange, response: StudioOutsidePage }),
  'studio.registry.deleteOutside': defineRoute({ ...studioWrite, id: 'studio.registry.deleteOutside', method: 'DELETE', repeatable: true, path: `${PATH}/outside/:outsideId`, params: z.strictObject({ orgId: Id, outsideId: Id }), ...gone }),
  'studio.registry.readCard': defineRoute({ ...studioWrite, id: 'studio.registry.readCard', method: 'POST', repeatable: true, path: `${PATH}/card`, params: ofOrg, body: StudioCardAsk, response: StudioCardRead, maxBodyBytes: 2 * L.card }),
  'studio.registry.views': defineRoute({ ...studioRead, id: 'studio.registry.views', method: 'GET', path: `${PATH}/views`, params: ofOrg, response: StudioRegistryViews }),
  'studio.registry.keepView': defineRoute({ ...studioWrite, id: 'studio.registry.keepView', method: 'POST', path: `${PATH}/views`, params: ofOrg, body: StudioRegistryKeep, response: StudioRegistryView, status: 201, idempotency: 'supported' }),
  'studio.registry.deleteView': defineRoute({ ...studioWrite, id: 'studio.registry.deleteView', method: 'DELETE', repeatable: true, path: `${PATH}/views/:viewId`, params: z.strictObject({ orgId: Id, viewId: Id }), ...gone }),
  'studio.registry.fields': defineRoute({ ...studioRead, id: 'studio.registry.fields', ...STUDIO_PACKAGE_WORK, method: 'GET', path: `${PATH}/fields`, params: ofOrg, response: StudioFields }),
  'studio.registry.makeField': defineRoute({ ...studioPeople('settings'), id: 'studio.registry.makeField', method: 'POST', path: `${PATH}/fields`, params: ofOrg, body: StudioFieldInput, response: StudioFieldKept, status: 201, idempotency: 'supported' }),
  'studio.registry.changeField': defineRoute({ ...studioPeople('settings'), id: 'studio.registry.changeField', method: 'PATCH', repeatable: true, path: `${PATH}/fields/:fieldId`, params: ofField, body: StudioFieldChange, response: StudioFieldKept }),
  'studio.registry.deleteField': defineRoute({ ...studioPeople('settings'), id: 'studio.registry.deleteField', method: 'DELETE', repeatable: true, path: `${PATH}/fields/:fieldId`, params: ofField, ...gone }),
  'studio.registry.agentNotes': defineRoute({ ...studioRead, id: 'studio.registry.agentNotes', method: 'GET', path: `${PATH}/agents/:projectId/:agent/notes`, params: z.strictObject({ orgId: Id, projectId: Id, agent: AgentId }), response: StudioAgentNotes }),
  'studio.registry.outsideNotes': defineRoute({ ...studioRead, id: 'studio.registry.outsideNotes', method: 'GET', path: `${PATH}/outside/:outsideId/notes`, params: z.strictObject({ orgId: Id, outsideId: Id }), response: StudioAgentNotes }),
  'studio.registry.offerValues': defineRoute({ ...studioRead, id: 'studio.registry.offerValues', ...STUDIO_PACKAGE_WORK, method: 'GET', path: `${PATH}/values`, params: ofOrg, query: StudioValuesQuery, response: StudioValuesOffered }),
  'studio.registry.setValues': defineRoute({ ...studioWrite, id: 'studio.registry.setValues', method: 'POST', path: `${PATH}/values`, params: ofOrg, body: StudioValuesInput, response: StudioValuesSet, idempotency: 'supported', maxBodyBytes: VALUES_BYTES }),
  'studio.registry.lookValuesFile': defineRoute({ ...studioWrite, id: 'studio.registry.lookValuesFile', ...STUDIO_PACKAGE_WORK, method: 'POST', repeatable: true, path: `${PATH}/values-file/look`, params: ofOrg, body: StudioValuesFileLook, response: StudioValuesFileLooked, maxBodyBytes: FILE_BYTES }),
  'studio.registry.takeValuesFile': defineRoute({ ...studioWrite, id: 'studio.registry.takeValuesFile', ...STUDIO_PACKAGE_WORK, method: 'POST', path: `${PATH}/values-file`, params: ofOrg, body: StudioValuesFileTake, response: StudioValuesFileTaken, idempotency: 'supported', maxBodyBytes: FILE_BYTES }),
  'studio.registry.settings': defineRoute({ ...studioPeople('settings'), id: 'studio.registry.settings', method: 'PUT', repeatable: true, path: `${PATH}/settings`, params: ofOrg, body: StudioRegistrySettings, response: StudioRegistrySettings }),
} as const
