/**
 * CMP-5 (#2437): projects of Studio take things, objects, links, numbers and words from the company map, and give their own ones to it (docs/agents/from-company-map.md). A project holds a copy,
 * such as `ontology/numbers/turnover.yaml`, whose `company_map` says since when this text counted in the map. So nothing changes in a project, and in no release, before a person takes it there.
 *
 * Under /api/v1/orgs/:orgId, all of it behind the switch `cloud.company_map`. Everything about an entry of the map goes by what the caller may see of it there, beside their right on the project:
 *
 * GET  /studio/projects/:projectId/company-map              studio.companyMap.ofProject     studio.project.view
 * GET  /studio/projects/:projectId/company-map/entries      studio.companyMap.entries       studio.project.view   company_map.view
 * POST /studio/projects/:projectId/company-map/effect       studio.companyMap.effect        studio.project.view   company_map.view
 * POST /studio/projects/:projectId/company-map/take         studio.companyMap.take          studio.package.edit   company_map.view
 * POST /studio/projects/:projectId/company-map/given        studio.companyMap.given         studio.project.view   company_map.write
 * POST /studio/projects/:projectId/company-map/give         studio.companyMap.give          studio.project.view   company_map.write
 * GET  /studio/company-map/projects                         studio.companyMap.projects      studio.project.view   company_map.view
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { CompanyMapVersionMark } from './company-map.ts'
import { BIDI_CONTROLS_MESSAGE, Id, NAME_CURSOR_CHARS, noBidiControls, Timestamp } from './common.ts'
import { StudioFinding } from './studio-finding.ts'
import { StudioMapChange } from './studio-map.ts'
import { STUDIO_CONFLICT_KINDS, STUDIO_PACKAGE_WORK, STUDIO_PROJECT_LIMITS, StudioConflict, StudioMessage, StudioSaved } from './studio-projects.ts'
import { studioPeople } from './studio-rights.ts'

/** What goes from one to the other. */
export const STUDIO_SHARED_KINDS = ['object', 'thing', 'link', 'number', 'word', 'match'] as const
export type StudioSharedKind = (typeof STUDIO_SHARED_KINDS)[number]

export const STUDIO_COMPANY_MAP_LIMITS = {
  /** Entries that a person chooses for one step. What they name comes along. */
  chosen: 1_000,
  /** Entries on one page of the search. */
  page: 50,
  search: 200,
  /** Places about which a person decides in one step. */
  decisions: 2_000,
  /** Names of sources in one step. */
  sources: 100,
  /** Entries, tests and findings that are named. The rest is counted. */
  named: 100,
  /** Changes of one entry that are shown. */
  changes: 50,
  /** Why somebody gives an entry to the map. */
  note: 500,
  /** Projects whose copies the page "Versions" of the map shows. */
  projects: 20,
} as const
const L = STUDIO_COMPANY_MAP_LIMITS

const Count = z.number().int().min(0)
const ProjectVersion = z.number().int().min(1).max(STUDIO_PROJECT_LIMITS.versionNumber)
const EntryId = z.string().min(1).max(64)
export const StudioSharedKey = z.strictObject({ kind: z.enum(STUDIO_SHARED_KINDS), id: EntryId })
export type StudioSharedKey = z.infer<typeof StudioSharedKey>
/** What the package of a project calls one of its connections. */
const ConnectionName = z.string().regex(/^[a-z][a-z0-9-]{0,63}$/, 'is the name of a connection: small letters, digits and "-"')
/** As the package writes it. */
const RoleSchema = z.string().regex(/^role:[a-z0-9][a-z0-9-]{0,63}$/, 'is a role: "role:" and small letters, digits and "-"')
const SourceKey = z.string().min(1).max(300)
const Keys = z.array(StudioSharedKey).max(L.chosen)

// ── what a project has ───────────────────────────────────────────────────────

/**
 * How a copy stands for the caller. `newer`: the map says something else by now. `gone`: it does not count there any more, or not for them, and which of the two is not said. `part`: they see only a
 * part of it in the map, so somebody else has to take a newer text. `closed`: it was never there for them, and nobody tells them more than what the project has.
 */
export const STUDIO_COPY_STATES = ['same', 'newer', 'gone', 'part', 'closed'] as const
export const StudioMapCopy = StudioSharedKey.extend({
  title: z.string(),
  state: z.enum(STUDIO_COPY_STATES),
  /** The project says something else than the text that it took. */
  changed: z.boolean(),
  /** The last version of the map in which this text counted. Null: closed. */
  version: CompanyMapVersionMark.nullable(),
})
export type StudioMapCopy = z.infer<typeof StudioMapCopy>
/** An entry that the project wrote itself. `inMap`: the map has one with this id too, as far as the caller sees it. */
export const StudioOwnEntry = StudioSharedKey.extend({ title: z.string(), inMap: z.boolean() })
export type StudioOwnEntry = z.infer<typeof StudioOwnEntry>

/** A source that the project reaches, and what the map has about it that the project does not have yet. */
export const StudioMapOffer = z.strictObject({ key: z.string(), name: z.string(), connection: z.string(), entries: Count })
export type StudioMapOffer = z.infer<typeof StudioMapOffer>

export const StudioProjectCompanyMap = z.strictObject({
  version: ProjectVersion,
  /** The version of the map that counts now, as the caller sees it. Null: nothing counts there for them. */
  map: CompanyMapVersionMark.nullable(),
  /** The last version of the map in which every copy counted that the caller can compare. Null: there is none. */
  copyOf: CompanyMapVersionMark.nullable(),
  copies: z.array(StudioMapCopy),
  own: z.array(StudioOwnEntry),
  offers: z.array(StudioMapOffer),
  may: z.strictObject({ take: z.boolean(), give: z.boolean() }),
})
export type StudioProjectCompanyMap = z.infer<typeof StudioProjectCompanyMap>

// ── what the map has ─────────────────────────────────────────────────────────

const SourceName = z.strictObject({ key: z.string(), name: z.string() })
export const StudioMapEntryToTake = StudioSharedKey.extend({
  title: z.string(),
  about: z.string(),
  sources: z.array(SourceName),
  /** `copy`: the project has it from the map. `own`: it has another entry with this id. */
  here: z.enum(['no', 'copy', 'own']),
})
export type StudioMapEntryToTake = z.infer<typeof StudioMapEntryToTake>
export const StudioMapEntriesQuery = z.strictObject({
  search: z.string().max(L.search).default(''),
  kind: z.enum(STUDIO_SHARED_KINDS).optional(),
  source: SourceKey.optional(),
  after: z.string().max(NAME_CURSOR_CHARS).optional(),
})
export const StudioMapEntriesPage = z.strictObject({
  map: CompanyMapVersionMark.nullable(),
  entries: z.array(StudioMapEntryToTake).max(L.page),
  total: Count,
  next: z.string().nullable(),
})
export type StudioMapEntriesPage = z.infer<typeof StudioMapEntriesPage>

// ── taking ───────────────────────────────────────────────────────────────────

/** What a person says about a place that both changed, named as the conflict was. `here`: what the project says stays. `map`: what the map says. A place without a path is the whole file. */
export const StudioTakeDecision = z.strictObject({
  file: z.string().max(300),
  path: z.array(z.string().max(1_000)).max(40),
  what: z.enum(STUDIO_CONFLICT_KINDS),
  nth: z.int().min(1).max(10_000).optional(),
  take: z.enum(['here', 'map']),
})
export type StudioTakeDecision = z.infer<typeof StudioTakeDecision>

const taking = {
  /** Without any: every copy of which the map has a newer text. */
  entries: Keys,
  /** By the key of a source of the map, what the project calls it. One that the project does not have yet is written into its connections.yaml. */
  connections: z.record(SourceKey, ConnectionName).refine((names) => Object.keys(names).length <= L.sources, `names more than ${L.sources} sources`).default({}),
  decisions: z.array(StudioTakeDecision).max(L.decisions).default([]),
  /** A role of the project that sees every row of the tables for which the map says nothing about rows. Without it nobody sees one there, until somebody says so in the project. */
  rowsFor: RoleSchema.optional(),
}
export const StudioTakeEffectBody = z.strictObject(taking)
export type StudioTakeEffectBody = z.input<typeof StudioTakeEffectBody>

/** Why an entry cannot be taken. `missing`: it names something that does not count today. `part`: the caller sees only a part of it. `gone`: it is not there for them. */
export const STUDIO_NOT_TAKEN = ['gone', 'missing', 'part', 'broken'] as const
/** What becomes of the file of the project, as `takeEntries` of `@nexgile/agent-spec/library` says it. */
export const STUDIO_TAKEN_AS = ['new', 'same', 'newer', 'joined', 'conflict', 'replaced', 'kept'] as const
export const StudioTakenEntry = StudioSharedKey.extend({
  title: z.string(),
  becomes: z.enum(STUDIO_TAKEN_AS),
  /** Somebody chose it. False: another one names it. */
  chosen: z.boolean(),
  /** Since when this text counts in the map. Whoever takes it says it again: 409 `newer_map` when it is another one by then. */
  at: Timestamp,
  /** What is different in the project then. */
  changes: z.array(StudioMapChange).max(L.changes),
  moreChanges: Count,
  /** Somebody approved it in the project, and has to do so again. */
  approveAgain: z.boolean(),
  /** A thing that is also in a source which the caller may not ask. They see only the rest of it, and the project gets no more than that: its agents can find other ones than the map does. */
  inPart: z.literal(true).optional(),
})
export type StudioTakenEntry = z.infer<typeof StudioTakenEntry>

/** One number over the rows that a test makes up, now and then. `by`: the total is the same, and it differs by this field. */
const NumberThen = z.strictObject({ id: z.string(), title: z.string(), by: z.string().nullable(), before: z.string().nullable(), after: z.string().nullable() })
export const StudioTakeEffect = z.strictObject({
  map: CompanyMapVersionMark.nullable(),
  projectVersion: ProjectVersion,
  entries: z.array(StudioTakenEntry).max(L.chosen * STUDIO_SHARED_KINDS.length),
  conflicts: z.array(StudioConflict.extend({ nth: z.int().optional() })).max(L.decisions),
  refused: z.array(StudioSharedKey.extend({ title: z.string().nullable(), why: z.enum(STUDIO_NOT_TAKEN) })),
  /** `new`: this connection is written into connections.yaml. `there`: the project has it. */
  sources: z.array(SourceName.extend({ connection: z.string(), is: z.enum(['there', 'new']) })),
  /**
   * Tables that are new in the project and for which the map has no rule about rows, and the roles of the project to choose from for `rowsFor`. `own`: the names of the sources that show each person
   * only their own rows of them. That rule stands on the connection of the platform, so it does not come along.
   */
  rows: z.strictObject({ tables: Count, roles: z.array(RoleSchema).max(L.named), own: z.array(z.string()) }),
  /** Everybody in the project reads what is taken. `closed`: the names of the sources that not all of them may ask. */
  readers: z.strictObject({ people: Count, closed: z.array(z.string()) }),
  /** Entries that rest on a document which not everybody in the project may open: its name and its words stay in the map. */
  withoutPaper: Count,
  tests: z.strictObject({
    count: Count,
    /** Over their own rows a number that they ask for comes out differently. */
    other: z.array(z.strictObject({ id: z.string(), title: z.string(), numbers: z.array(NumberThen) })),
    otherCount: Count,
    /** They ask tables that change, and nobody can say without a run whether the answer does. */
    unsure: z.array(z.strictObject({ id: z.string(), title: z.string() })),
    unsureCount: Count,
  }),
  findings: z.array(StudioFinding),
  moreFindings: Count,
})
export type StudioTakeEffect = z.infer<typeof StudioTakeEffect>

export const StudioMapTake = z.strictObject({
  ...taking,
  /** As the person saw them: since when each text counts, and whether it was only a part of it. When one of both is another one by now: 409 `newer_map`. */
  entries: z.array(StudioSharedKey.extend({ at: Timestamp, inPart: z.literal(true).optional() })).min(1).max(L.chosen * STUDIO_SHARED_KINDS.length),
  /** The newest version of the project that the person saw. 409 `newer_version`. */
  base: ProjectVersion,
  message: StudioMessage.default(''),
})
export type StudioMapTake = z.input<typeof StudioMapTake>

// ── giving ───────────────────────────────────────────────────────────────────

const giving = {
  entries: Keys.min(1),
  /** By the name of a connection of the project, or of a database in which something was found, the key of the source of the map. */
  sources: z.record(z.string().min(1).max(300), SourceKey).refine((names) => Object.keys(names).length <= L.sources, `names more than ${L.sources} sources`).default({}),
}
/**
 * What becomes of it in the map. `new`: a draft. `beside`: a proposal beside the entry that is there, which nothing overwrites. `same`: the map says this already. `taken`: the map keeps this id
 * for something that is not for the caller, or that somebody took out. `source`: nobody said which source of the map a connection is, or the caller may not ask it. `missing`: it names
 * something that neither has. `broken`: its file has a mistake.
 */
export const STUDIO_GIVEN_AS = ['new', 'beside', 'same', 'taken', 'source', 'missing', 'broken'] as const
export const StudioGivenEntry = StudioSharedKey.extend({
  title: z.string(),
  becomes: z.enum(STUDIO_GIVEN_AS),
  chosen: z.boolean(),
  /** What is different from what the map says. */
  changes: z.array(StudioMapChange).max(L.changes),
  /** Left out: these are all. */
  moreChanges: Count.optional(),
})
export type StudioGivenEntry = z.infer<typeof StudioGivenEntry>
export const StudioGiveEffect = z.strictObject({
  projectVersion: ProjectVersion,
  entries: z.array(StudioGivenEntry),
  /** The connections of what is given. `source` null: a person says which source of the map it is. */
  connections: z.array(z.strictObject({ name: z.string(), source: SourceName.nullable() })),
  /** Every source that the caller may ask, to choose from. */
  sources: z.array(SourceName),
})
export type StudioGiveEffect = z.infer<typeof StudioGiveEffect>
export const StudioMapGive = z.strictObject({
  ...giving,
  base: ProjectVersion,
  note: z.string().trim().max(L.note).refine(noBidiControls, BIDI_CONTROLS_MESSAGE).default(''),
})
export type StudioMapGive = z.input<typeof StudioMapGive>
export const StudioGiven = z.strictObject({ entries: z.array(StudioSharedKey.extend({ title: z.string(), becomes: z.enum(['new', 'beside', 'same']) })) })
export type StudioGiven = z.infer<typeof StudioGiven>

// ── on the page "Versions" of the map ────────────────────────────────────────

export const StudioMapProject = z.strictObject({
  project: z.strictObject({ id: Id, title: z.string() }),
  version: ProjectVersion,
  copyOf: CompanyMapVersionMark.nullable(),
  copies: Count,
  /** Copies of which the map has a newer text, by their kind. */
  newer: z.record(z.enum(STUDIO_SHARED_KINDS), Count),
  /** Its own entries, for the person who gives one to the map: at most three, those first that the map has too. */
  own: z.array(StudioOwnEntry).max(3),
  ownCount: Count,
  may: z.strictObject({ take: z.boolean(), give: z.boolean() }),
})
export type StudioMapProject = z.infer<typeof StudioMapProject>
export const StudioMapProjects = z.strictObject({ map: CompanyMapVersionMark.nullable(), projects: z.array(StudioMapProject).max(L.projects), more: Count })
export type StudioMapProjects = z.infer<typeof StudioMapProjects>

const OF_PROJECT = '/api/v1/orgs/:orgId/studio/projects/:projectId/company-map'
const ofProject = z.strictObject({ orgId: Id, projectId: Id })
/** A right of a program for Studio opens nothing of the map, which shows each person what they may see of it. */
const people = studioPeople('company_map')

export const STUDIO_COMPANY_MAP_ROUTES = {
  'studio.companyMap.ofProject': defineRoute({ ...people, id: 'studio.companyMap.ofProject', ...STUDIO_PACKAGE_WORK, method: 'GET', path: OF_PROJECT, params: ofProject, response: StudioProjectCompanyMap }),
  'studio.companyMap.entries': defineRoute({ ...people, id: 'studio.companyMap.entries', ...STUDIO_PACKAGE_WORK, method: 'GET', path: `${OF_PROJECT}/entries`, params: ofProject, query: StudioMapEntriesQuery, response: StudioMapEntriesPage }),
  'studio.companyMap.effect': defineRoute({ ...people, id: 'studio.companyMap.effect', ...STUDIO_PACKAGE_WORK, method: 'POST', repeatable: true, path: `${OF_PROJECT}/effect`, params: ofProject, body: StudioTakeEffectBody, response: StudioTakeEffect }),
  'studio.companyMap.take': defineRoute({ ...people, id: 'studio.companyMap.take', ...STUDIO_PACKAGE_WORK, method: 'POST', path: `${OF_PROJECT}/take`, params: ofProject, body: StudioMapTake, response: StudioSaved, idempotency: 'supported' }),
  'studio.companyMap.given': defineRoute({ ...people, id: 'studio.companyMap.given', ...STUDIO_PACKAGE_WORK, method: 'POST', repeatable: true, path: `${OF_PROJECT}/given`, params: ofProject, body: z.strictObject(giving), response: StudioGiveEffect }),
  'studio.companyMap.give': defineRoute({ ...people, id: 'studio.companyMap.give', ...STUDIO_PACKAGE_WORK, method: 'POST', path: `${OF_PROJECT}/give`, params: ofProject, body: StudioMapGive, response: StudioGiven, idempotency: 'supported' }),
  'studio.companyMap.projects': defineRoute({ ...people, id: 'studio.companyMap.projects', ...STUDIO_PACKAGE_WORK, method: 'GET', path: '/api/v1/orgs/:orgId/studio/company-map/projects', params: z.strictObject({ orgId: Id }), response: StudioMapProjects }),
} as const
