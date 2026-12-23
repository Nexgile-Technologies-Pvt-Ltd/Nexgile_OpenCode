/**
 * The demands of a tender, a contract or a regulation (SCP-1, docs/specs/demands.md): lists of what somebody asks for,
 * found in knowledge files and quoted from them, each with the project's answer. `lists` is
 * /api/v1/orgs/:orgId/spec-projects/:projectId/demand-lists and `list` is `lists`/:listId.
 *
 * GET    lists                         specs.demandLists.list        specs.document.read
 * POST   lists                         specs.demandLists.create      specs.document.edit (201)
 * GET    list                          specs.demandLists.get         specs.document.read
 * PATCH  list                          specs.demandLists.update      specs.document.edit
 * DELETE list                          specs.demandLists.delete      specs.project.manage (204)
 * POST   list/editions                 specs.demandLists.newEdition  specs.document.edit
 * GET    list/sections                 specs.demandSections.list     specs.document.read
 * GET    list/sections/:sectionId      specs.demandSections.get      specs.document.read
 * POST   list/sections/read            specs.demandSections.read     specs.document.edit
 * GET    list/demands                  specs.demands.list            specs.document.read
 * POST   list/demands                  specs.demands.create          specs.document.edit (201)
 * PATCH  list/demands/:demandId        specs.demands.update          specs.document.edit
 * POST   list/decisions                specs.demands.decide          specs.document.edit
 *
 * What the agent or a person finds in a section waits (`found`) until somebody accepts it. An answer names the
 * `revision` it was made from: 409 `stale_revision` when somebody changed it meanwhile. A source that cannot be read, or
 * is too long for one list, is 422 `demands_refused` with `details.problem`. Past 50 lists a project answers 422
 * `limit_reached` (`demand_lists_per_project`), past 2,000 demands a list (`demands_per_list`).
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Timestamp } from './common.ts'
import { KNOWLEDGE_NAME_MAX_CHARS } from './specs-knowledge.ts'

export const DEMAND_LIST_KINDS = ['tender', 'contract', 'regulation', 'other'] as const
export type DemandListKind = (typeof DEMAND_LIST_KINDS)[number]

/** What the source asks for (`DemandKind` of `@nexgile/spec-model/demands`). `information` is something to know, not to do. */
export const DEMAND_KINDS = ['must', 'should', 'information'] as const

/** A project's answer. `met` needs a requirement or a reason, `partly_met` says what is missing, `refused` why. */
export const DEMAND_STATES = ['open', 'met', 'partly_met', 'refused', 'not_a_demand'] as const
export type DemandState = (typeof DEMAND_STATES)[number]

/** `found` waits for a person, `listed` counts, `declined` is no demand, `dropped` is gone in a later version of the source. */
export const DEMAND_STATUSES = ['found', 'listed', 'declined', 'dropped'] as const

/** Why a source is refused (`demands_refused`, `details.problem`). */
export const DEMAND_SOURCE_PROBLEMS = [
  'not_found',
  'no_text',
  /** More places that look like a demand than one list takes (`details.places`, `details.max`), or too many sections. */
  'too_long',
  /** The file has another text than the one the list was made from. */
  'changed',
  /** Found demands of the version before still wait for a decision. */
  'waiting',
  'nothing_new',
  'quote_not_found',
  'number_not_found',
] as const
export type DemandSourceProblem = (typeof DEMAND_SOURCE_PROBLEMS)[number]

export const DEMAND_LIMITS = {
  listsPerProject: 50,
  /** Demands of one version of a list's source; a source with more places that look like one is refused before it is read. */
  perList: 2_000,
  filesPerList: 10,
  /** Sections one version of a source is read in. */
  sectionsPerEdition: 2_000,
  nameChars: 200,
  /** The longest demand and number (`DEMAND_TEXT_MAX_CHARS`, `DEMAND_NUMBER_MAX_CHARS` of `@nexgile/spec-model/demands`; a test keeps them equal). */
  textChars: 4_000,
  numberChars: 60,
  answerChars: 4_000,
  reasonChars: 1_000,
  /** Demands of one page, and of one decision. */
  page: 100,
  decide: 200,
  /** Sections a person reads in one call. */
  readSections: 200,
} as const

const L = DEMAND_LIMITS
const NO_CONTROLS = /^[^\p{Cc}\u2028\u2029]*$/u
const line = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .regex(NO_CONTROLS, { message: 'must not contain control characters' })
    .refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })
const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .regex(/^(?:[^\p{Cc}]|[\n\t\r])*$/u, { message: 'must not contain control characters' })
    .refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })
const Name = line(L.nameChars).min(1)
const FileIds = z.array(Id).min(1).max(L.filesPerList)
const Revision = z.number().int().min(1).max(2_147_483_647)
const Count = z.number().int().min(0)
/** The source's own words: a character can count for two here. */
const Source = z.string().max(2 * L.textChars)
const HeadingPath = z.array(z.string().max(400)).max(20)
/** A day without a time. */
const Day = z.iso.date()

const DemandFile = z.strictObject({
  fileId: Id,
  /** Null when the caller may not open the file. */
  name: z.string().max(KNOWLEDGE_NAME_MAX_CHARS).nullable(),
  /** The version that was read. */
  version: z.number().int().min(1),
  /** The file has a newer version than the one that was read. */
  isNewer: z.boolean(),
})

export const DemandList = z.strictObject({
  id: Id,
  projectId: Id,
  name: z.string().max(L.nameChars),
  kind: z.enum(DEMAND_LIST_KINDS),
  /** Which version of the source is read: 1 is the first. */
  edition: z.number().int().min(1),
  editionStartedAt: Timestamp,
  /** Its files; one that was deleted for good is not listed. */
  files: z.array(DemandFile).max(L.filesPerList),
  sections: z.strictObject({ total: Count, read: Count }),
  /** Places of the source that look like a demand, and what was found in it. */
  places: Count,
  found: Count,
  counts: z.strictObject({
    /** Demands that count, whatever their answer. */
    listed: Count,
    /** What waits for a person: found demands, and changes of listed ones. */
    waiting: Count,
    open: Count,
    met: Count,
    partly_met: Count,
    refused: Count,
    not_a_demand: Count,
  }),
  /** What the last comparison of two versions said; null for a first version. `ready`: every section was read, and it was compared. */
  comparison: z
    .strictObject({ ready: z.boolean(), same: Count, changed: Count, renumbered: Count, added: Count, dropped: Count })
    .nullable(),
  revision: Revision,
  createdAt: Timestamp,
  updatedAt: Timestamp,
})

export const DemandLists = z.strictObject({
  /** False while the switch `specs.demands` is off: the lists can be read, and nothing changed. */
  enabled: z.boolean(),
  items: z.array(DemandList).max(L.listsPerProject),
})

export const CreateDemandListBody = z.strictObject({
  name: Name,
  kind: z.enum(DEMAND_LIST_KINDS).default('tender'),
  /** Knowledge files of the project or the organisation, in the order they are read. */
  fileIds: FileIds,
})
export const UpdateDemandListBody = z.strictObject({ name: Name.optional(), kind: z.enum(DEMAND_LIST_KINDS).optional(), revision: Revision })
export const NewDemandEditionBody = z.strictObject({ fileIds: FileIds, revision: Revision })

export const DemandSection = z.strictObject({
  id: Id,
  position: Count,
  fileId: Id.nullable(),
  title: z.string().max(1_000),
  headingPath: HeadingPath,
  /** How many places of it look like a demand. */
  places: Count,
  /** The demands it has, waiting ones too; the ones a person declined. */
  found: Count,
  declined: Count,
  /** Null: nobody read it yet. `same`: the version before had the same text. */
  readBy: z.enum(['agent', 'person', 'same']).nullable(),
  readAt: Timestamp.nullable(),
})
export const DemandSectionList = z.strictObject({ items: z.array(DemandSection).max(L.sectionsPerEdition) })

export const DemandPlace = z.strictObject({ number: z.string().max(L.numberChars).nullable(), text: z.string().max(20_000), kind: z.enum(DEMAND_KINDS) })
/** A section with its text, and its places that no demand covers. */
export const DemandSectionDetail = z.strictObject({
  section: DemandSection,
  /** Null when the caller may not open the file, or its text changed since. */
  text: z.string().max(40_000).nullable(),
  missed: z.array(DemandPlace).max(2_000),
})

/** Sections a person read, or lets be read by the rules alone: their places wait as found demands. */
export const ReadDemandSectionsBody = z.strictObject({
  /** Null: the next sections nobody read yet, up to 200 in one call (`left` says how many remain). */
  sectionIds: z.array(Id).min(1).max(L.readSections).nullable(),
  /** `places`: what looks like a demand waits for a decision. `none`: the section holds no more demands. */
  take: z.enum(['places', 'none']),
})
export const ReadDemandSectionsResult = z.strictObject({ sections: Count, found: Count, left: Count })

export const Demand = z.strictObject({
  id: Id,
  listId: Id,
  sectionId: Id.nullable(),
  number: z.string().max(L.numberChars).nullable(),
  /** The words of the source. */
  text: Source,
  kind: z.enum(DEMAND_KINDS),
  headingPath: HeadingPath,
  fileId: Id.nullable(),
  fileVersion: z.number().int().min(1).nullable(),
  /** The row of the sheet, when the source is an Excel file. */
  row: z.number().int().min(1).nullable(),
  status: z.enum(DEMAND_STATUSES),
  /** What a person decides: a new demand, other words or another number for `replaces`, or that a listed one is gone. */
  pending: z.enum(['add', 'change', 'number', 'drop']).nullable(),
  /** The demand a change is about, as it is now. */
  replaces: z.strictObject({ id: Id, number: z.string().max(L.numberChars).nullable(), text: Source }).nullable(),
  /** What the last comparison changed, and its words and number before. */
  change: z.enum(['new', 'changed', 'renumbered', 'dropped']).nullable(),
  changeEdition: z.number().int().min(2).nullable(),
  previousNumber: z.string().max(L.numberChars).nullable(),
  previousText: Source.nullable(),
  source: z.enum(['agent', 'person']),
  state: z.enum(DEMAND_STATES),
  answer: z.string().max(L.answerChars),
  /** Why it is refused, what is missing, or why it needs no requirement. */
  reason: z.string().max(L.reasonChars),
  ownerUserId: Id.nullable(),
  ownerName: z.string().max(200).nullable(),
  dueOn: Day.nullable(),
  /** Why it is open again. */
  note: z.enum(['demand_changed', 'requirement_gone']).nullable(),
  noteDetail: z.string().max(500).nullable(),
  /** Counts the changes of the answer; 0 while there is none. */
  revision: z.number().int().min(0),
  updatedAt: Timestamp,
})

export const DemandPage = z.strictObject({ items: z.array(Demand).max(L.page), total: Count, nextCursor: z.string().max(200).nullable() })

/** `waiting`: what a person decides. `listed`: the demands that count. */
export const DEMAND_VIEWS = ['listed', 'waiting', 'declined', 'dropped'] as const
export const DemandQuery = z.strictObject({
  view: z.enum(DEMAND_VIEWS).default('listed'),
  state: z.enum(DEMAND_STATES).optional(),
  kind: z.enum(DEMAND_KINDS).optional(),
  /** What the last comparison changed. */
  change: z.enum(['new', 'changed', 'renumbered']).optional(),
  sectionId: Id.optional(),
  ownerUserId: Id.optional(),
  /** Words of the demand, its number or its answer. */
  q: z.string().trim().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(L.page).default(L.page),
  cursor: z.string().max(200).optional(),
})

/** A demand a person adds: one the reading missed (`sectionId`: its words are looked for there), or one said elsewhere. */
export const CreateDemandBody = z.strictObject({
  text: text(L.textChars).min(1),
  number: line(L.numberChars).min(1).nullable().default(null),
  kind: z.enum(DEMAND_KINDS).default('must'),
  sectionId: Id.nullable().default(null),
})

export const UpdateDemandBody = z.strictObject({
  revision: z.number().int().min(0).max(2_147_483_647),
  kind: z.enum(DEMAND_KINDS).optional(),
  state: z.enum(DEMAND_STATES).optional(),
  answer: text(L.answerChars).optional(),
  reason: text(L.reasonChars).optional(),
  ownerUserId: Id.nullable().optional(),
  dueOn: Day.nullable().optional(),
})

export const DecideDemandsBody = z.strictObject({ decision: z.enum(['accept', 'decline']), demandIds: z.array(Id).min(1).max(L.decide) })
/** `skipped`: somebody else decided them meanwhile. */
export const DecideDemandsResult = z.strictObject({ decided: Count, skipped: Count })

export type DemandList = z.infer<typeof DemandList>
export type DemandLists = z.infer<typeof DemandLists>
export type CreateDemandListBody = z.infer<typeof CreateDemandListBody>
export type UpdateDemandListBody = z.infer<typeof UpdateDemandListBody>
export type NewDemandEditionBody = z.infer<typeof NewDemandEditionBody>
export type DemandSection = z.infer<typeof DemandSection>
export type DemandSectionDetail = z.infer<typeof DemandSectionDetail>
export type ReadDemandSectionsBody = z.infer<typeof ReadDemandSectionsBody>
export type Demand = z.infer<typeof Demand>
export type DemandPage = z.infer<typeof DemandPage>
export type DemandQuery = z.infer<typeof DemandQuery>
export type CreateDemandBody = z.infer<typeof CreateDemandBody>
export type UpdateDemandBody = z.infer<typeof UpdateDemandBody>
export type DecideDemandsBody = z.infer<typeof DecideDemandsBody>

const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const ListParams = z.strictObject({ orgId: Id, projectId: Id, listId: Id })
const LISTS = '/api/v1/orgs/:orgId/spec-projects/:projectId/demand-lists' as const
const LIST = `${LISTS}/:listId` as const

export const SPECS_DEMAND_ROUTES = {
  'specs.demandLists.list': defineRoute({ id: 'specs.demandLists.list', method: 'GET', path: LISTS, params: ProjectParams, response: DemandLists, auth: 'session', scope: 'org' }),
  'specs.demandLists.create': defineRoute({
    id: 'specs.demandLists.create',
    method: 'POST',
    path: LISTS,
    params: ProjectParams,
    body: CreateDemandListBody,
    response: DemandList,
    status: 201,
    idempotency: 'supported',
    auth: 'session',
    scope: 'org',
  }),
  'specs.demandLists.get': defineRoute({ id: 'specs.demandLists.get', method: 'GET', path: LIST, params: ListParams, response: DemandList, auth: 'session', scope: 'org' }),
  'specs.demandLists.update': defineRoute({
    id: 'specs.demandLists.update',
    method: 'PATCH',
    path: LIST,
    params: ListParams,
    body: UpdateDemandListBody,
    response: DemandList,
    auth: 'session',
    scope: 'org',
  }),
  'specs.demandLists.delete': defineRoute({
    id: 'specs.demandLists.delete',
    method: 'DELETE',
    path: LIST,
    params: ListParams,
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'org',
  }),
  'specs.demandLists.newEdition': defineRoute({
    id: 'specs.demandLists.newEdition',
    method: 'POST',
    path: `${LIST}/editions`,
    params: ListParams,
    body: NewDemandEditionBody,
    response: DemandList,
    idempotency: 'supported',
    auth: 'session',
    scope: 'org',
  }),
  'specs.demandSections.list': defineRoute({ id: 'specs.demandSections.list', method: 'GET', path: `${LIST}/sections`, params: ListParams, response: DemandSectionList, auth: 'session', scope: 'org' }),
  'specs.demandSections.get': defineRoute({
    id: 'specs.demandSections.get',
    method: 'GET',
    path: `${LIST}/sections/:sectionId`,
    params: z.strictObject({ ...ListParams.shape, sectionId: Id }),
    response: DemandSectionDetail,
    auth: 'session',
    scope: 'org',
  }),
  'specs.demandSections.read': defineRoute({
    id: 'specs.demandSections.read',
    method: 'POST',
    path: `${LIST}/sections/read`,
    params: ListParams,
    body: ReadDemandSectionsBody,
    response: ReadDemandSectionsResult,
    auth: 'session',
    scope: 'org',
  }),
  'specs.demands.list': defineRoute({ id: 'specs.demands.list', method: 'GET', path: `${LIST}/demands`, params: ListParams, query: DemandQuery, response: DemandPage, auth: 'session', scope: 'org' }),
  'specs.demands.create': defineRoute({
    id: 'specs.demands.create',
    method: 'POST',
    path: `${LIST}/demands`,
    params: ListParams,
    body: CreateDemandBody,
    response: Demand,
    status: 201,
    idempotency: 'supported',
    auth: 'session',
    scope: 'org',
  }),
  'specs.demands.update': defineRoute({
    id: 'specs.demands.update',
    method: 'PATCH',
    path: `${LIST}/demands/:demandId`,
    params: z.strictObject({ ...ListParams.shape, demandId: Id }),
    body: UpdateDemandBody,
    response: Demand,
    auth: 'session',
    scope: 'org',
  }),
  'specs.demands.decide': defineRoute({
    id: 'specs.demands.decide',
    method: 'POST',
    path: `${LIST}/decisions`,
    params: ListParams,
    body: DecideDemandsBody,
    response: DecideDemandsResult,
    auth: 'session',
    scope: 'org',
  }),
} as const
