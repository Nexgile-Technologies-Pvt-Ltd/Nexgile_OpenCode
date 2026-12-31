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
 * POST   list/changes                  specs.demands.changeMany      specs.document.edit
 * POST   list/decisions                specs.demands.decide          specs.document.edit
 * POST   list/demands/:demandId/requirements          specs.demandLinks.create  specs.document.edit
 * DELETE list/demands/:demandId/requirements/:linkId  specs.demandLinks.delete  specs.document.edit
 * POST   list/requirements/decisions   specs.demandLinks.decide      specs.document.edit
 * GET    list/export.csv               specs.demandLists.exportCsv   specs.document.read
 * GET    list/workbook                 specs.demandLists.workbook    specs.document.read
 * POST   list/workbook                 specs.demandLists.fillWorkbook  specs.document.read
 * GET    …/spec-projects/:projectId/demand-requirements   specs.demandRequirements.search  specs.document.read
 * GET    /api/v1/orgs/:orgId/documents/:documentId/demands  specs.documentDemands.list     specs.document.read
 * PUT    list/people                   specs.demandLists.setPeople   specs.document.edit
 * GET    …/spec-projects/:projectId/contract-scope          specs.contractScope.list       specs.document.read
 * PUT    …/spec-projects/:projectId/contract-scope/marks    specs.contractScope.mark       specs.document.edit
 *
 * A demand is linked to the requirements that answer it: a place of a spec, a bug report or a feature document, named as
 * the sources of a requirement are (`anchor`). The agent proposes links, and a person accepts them. A requirement that is
 * deleted sets the demands it answers to `open`, with a note.
 *
 * What the agent or a person finds in a section waits (`found`) until somebody accepts it. An answer names the
 * `revision` it was made from: 409 `stale_revision` when somebody changed it meanwhile. A source that cannot be read, or
 * is too long for one list, is 422 `demands_refused` with `details.problem`, and so is a file that cannot be filled in.
 * A list of the kind `contract` says more of each clause (SCP-2): what is delivered, by when, how it is accepted, whether a
 * penalty stands on it, and how far the work on it is (`clause`). `contract-scope` lists the specs, features and work items
 * that no clause asks for, until a person says why they are done. The switch `specs.contract_scope` stops changes of both.
 *
 * A list can be for named people alone (`people`): everybody else gets 404 for it and for its files, whatever their role,
 * and `limited` tells the people who manage the project that it is there and who may open it.
 *
 * Past 50 lists a project answers 422 `limit_reached` (`demand_lists_per_project`), past 2,000 demands a list
 * (`demands_per_list`), past 20 requirements a demand (`requirements_per_demand`).
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, ExternalUrl, Id, noBidiControls, SpreadsheetQuery, Timestamp } from './common.ts'
import { KNOWLEDGE_NAME_MAX_CHARS } from './limits-and-names.ts'
import { AcceptRestricted } from './specs-restricted.ts'

export const DEMAND_LIST_KINDS = ['tender', 'contract', 'regulation', 'other'] as const
export type DemandListKind = (typeof DEMAND_LIST_KINDS)[number]

/** What the source asks for (`DemandKind` of `@nexgile/spec-model/demands`). `information` is something to know, not to do. */
export const DEMAND_KINDS = ['must', 'should', 'information'] as const

/** A project's answer. `met` needs a requirement or a reason, `partly_met` says what is missing, `refused` why. */
export const DEMAND_STATES = ['open', 'met', 'partly_met', 'refused', 'not_a_demand'] as const
export type DemandState = (typeof DEMAND_STATES)[number]

/**
 * SCP-7: the state of a control (`specs-controls.ts`), which is worked out and never typed. `covered_proved`:
 * every requirement of it passed its tests, or a proof a person added is good. `covered_no_proof`: something covers it,
 * and nothing proves that at the moment. `proof_too_old`: its proof ended. `not_covered`: neither a requirement nor a
 * proof. `not_relevant`: a person said so, and why.
 */
export const CONTROL_STATES = ['covered_proved', 'covered_no_proof', 'proof_too_old', 'not_covered', 'not_relevant'] as const
export type ControlState = (typeof CONTROL_STATES)[number]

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
  /** Only an Excel file (.xlsx) can be filled in, and one with a password or a damaged one cannot. */
  'not_excel',
  /** The list has no demand of this Excel file yet, so there is nothing to write into it. */
  'none_taken',
  /** The Excel file is too large to be filled in. */
  'too_large',
  /** Its document system, where the Excel file stays (SRC-11), does not give it now. */
  'source_away',
  /** The list cannot be kept to named people: a file of it is the organisation's, and somebody else manages that. */
  'file_shared',
  /** The list cannot be opened to everybody: another list for named people is read from the same file. */
  'file_limited',
  /** The list cannot be kept to named people: a list of the organisation, which every member reads, is made from a file of it (SCP-7). */
  'organisations_list',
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
  titleChars: 300,
  answerChars: 4_000,
  reasonChars: 1_000,
  /** Demands of one page, and of one decision. */
  page: 100,
  decide: 200,
  /** Demands changed in one call, and proposed links decided in one. */
  changeMany: 200,
  decideLinks: 200,
  /** Sections a person reads in one call. */
  readSections: 200,
  linksPerDemand: 20,
  linkReasonChars: 500,
  /** The sentence of a requirement that led to a proposed link. */
  quoteChars: 1_000,
  /** Requirements a search answers. */
  foundRequirements: 50,
  /** A demand's words where a requirement shows it. */
  shortTextChars: 300,
  /** What a state is called in the customer's file. */
  stateWordChars: 100,
  exportsPerMinute: 10,
  /** The people one list is for, when it is not for everybody. */
  peoplePerList: 50,
  deliverableChars: 500,
  acceptanceChars: 1_000,
  proofChars: 1_000,
  /** Specs, features and work items of one page outside the contract, and marked in one call. */
  scopePage: 100,
  scopeMarks: 200,
  /** A clause is on its owner's home from so many days before it is due. */
  dueSoonDays: 14,
  /** The largest Excel file that is filled in. */
  workbookBytes: 20 * 1024 * 1024,
} as const

/**
 * How far a clause of a contract is, by the work items (or the tasks) of the requirements that answer it: none begun, some,
 * all of them done; `accepted` is what a person says, with a day and a proof.
 */
export const CLAUSE_DELIVERIES = ['not_started', 'in_work', 'done', 'accepted'] as const
export type ClauseDelivery = (typeof CLAUSE_DELIVERIES)[number]

/** What can stand outside a contract, and why it is done nevertheless. */
export const CONTRACT_SCOPE_TYPES = ['feature', 'spec', 'work_item'] as const
export type ContractScopeType = (typeof CONTRACT_SCOPE_TYPES)[number]
export const CONTRACT_SCOPE_MARKS = ['goodwill', 'change_request', 'internal'] as const
export type ContractScopeMark = (typeof CONTRACT_SCOPE_MARKS)[number]

/** Documents whose places can answer a demand. */
export const DEMAND_REQUIREMENT_KINDS = ['requirements', 'bugfix', 'feature'] as const
/** The last column of an Excel sheet (XFD). */
export const EXCEL_COLUMNS_MAX = 16_384
export const DEMAND_WORKBOOK_MEDIA_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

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
  /** An Excel file: it can be filled in with the answers. */
  isWorkbook: z.boolean(),
})

const PersonName = z.string().max(200)
/** Somebody a list is for; without a name when they left the organisation. */
const ListPerson = z.strictObject({ userId: Id, name: PersonName.nullable() })

export const DemandList = z.strictObject({
  id: Id,
  /** The project that was asked. */
  projectId: Id,
  /** SCP-7: the list is the organisation's: only its Owners and Admins change it, and each project that uses it has answers of its own. */
  isOrganisations: z.boolean(),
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
    /** Demands a requirement answers, and requirements proposed that wait for a person. */
    linked: Count,
    proposed: Count,
  }),
  /** SCP-7: where the official text of a public law is, and the date of the version that is meant. */
  sourceUrl: z.string().max(2_048).nullable(),
  sourceOn: Day.nullable(),
  /** What the last comparison of two versions said; null for a first version. `ready`: every section was read, and it was compared. */
  comparison: z
    .strictObject({ ready: z.boolean(), same: Count, changed: Count, renumbered: Count, added: Count, dropped: Count })
    .nullable(),
  /** The clauses of a contract that name something to deliver, and how far they are; null for a list of another kind. */
  delivery: z.strictObject({ total: Count, not_started: Count, in_work: Count, done: Count, accepted: Count }).nullable(),
  /** The people who may open it and its files, whatever anybody's role is; null: everybody who reads the project. */
  people: z.array(ListPerson).max(L.peoplePerList).nullable(),
  revision: Revision,
  createdAt: Timestamp,
  updatedAt: Timestamp,
})

export const DemandLists = z.strictObject({
  /** False while the switch `specs.demands` is off: the lists can be read, and nothing changed. */
  enabled: z.boolean(),
  /** The project's own, and those of the organisation it uses. */
  items: z.array(DemandList).max(2 * L.listsPerProject),
  /** Lists for named people the caller is not one of, as somebody who manages the project sees them; nobody else is told. */
  limited: z.array(z.strictObject({ id: Id, name: z.string().max(L.nameChars), kind: z.enum(DEMAND_LIST_KINDS), people: z.array(ListPerson).max(L.peoplePerList), revision: Revision })).max(L.listsPerProject),
})

/** The official text of a public law (`sourceUrl`), and the date of the version that is meant. */
const SourceFields = { sourceUrl: ExternalUrl.nullable().optional(), sourceOn: Day.nullable().optional() }

export const CreateDemandListBody = z
  .strictObject({
    name: Name,
    kind: z.enum(DEMAND_LIST_KINDS).default('tender'),
    /** Knowledge files of the project or the organisation, in the order they are read. */
    fileIds: z.array(Id).max(L.filesPerList),
    /** The people it is for, with the caller; null: everybody who reads the project. A list of the organisation is for everybody. */
    people: z.array(Id).max(L.peoplePerList).nullable().default(null),
    /** TRC-9: the `mark` of the restricted sources that the person was told of (409 `confirmation_required`, `details.reason` `restricted_sources`). */
    acceptRestricted: AcceptRestricted,
    ...SourceFields,
  })
  // SCP-7: the text of a standard may be one nobody may copy: its controls are then added by hand
  .refine((b) => b.kind === 'regulation' || b.fileIds.length > 0, { path: ['fileIds'], message: 'must name a file' })
/** Null opens the list and its files to everybody who reads the project. */
export const SetDemandListPeopleBody = z.strictObject({ people: z.array(Id).min(1).max(L.peoplePerList).nullable(), revision: Revision, acceptRestricted: AcceptRestricted })
/** `list` is null when the caller may not open it (any more). */
export const SetDemandListPeopleResult = z.strictObject({ list: DemandList.nullable() })
export const UpdateDemandListBody = z.strictObject({ name: Name.optional(), kind: z.enum(DEMAND_LIST_KINDS).optional(), ...SourceFields, revision: Revision })
export const NewDemandEditionBody = z.strictObject({ fileIds: FileIds, revision: Revision, acceptRestricted: AcceptRestricted })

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

/** A place of a document of the project, as the sources of a requirement name it: `1.2`, `REQ-CHK-003`, `#payment-rules`. */
const PlaceFields = {
  documentId: Id,
  documentKind: z.enum(DEMAND_REQUIREMENT_KINDS),
  /** The spec's title, or the feature document's. */
  title: z.string().max(200),
  /** The spec the document is of; null for a feature document. */
  specSlug: z.string().max(80).nullable(),
  /** A feature document's name; null for a spec's document. */
  documentName: z.string().max(80).nullable(),
  anchor: z.string().max(200),
  /** The words of that place: the criterion's sentence, the requirement's or the heading's title. */
  text: z.string().max(2_000),
}

/** A requirement that answers a demand, or that somebody proposed for it. */
export const DemandRequirement = z.strictObject({
  id: Id,
  ...PlaceFields,
  status: z.enum(['proposed', 'accepted']),
  /** Why the agent thinks so. */
  reason: z.string().max(L.linkReasonChars),
  /**
   * SCP-7: for a place that is more than a sentence (a requirement with its criteria, a section of a feature document),
   * the sentence of it that led the agent to the demand, as the document had it then. Null for a criterion or a rule,
   * whose `text` is that sentence, and for a requirement a person linked.
   */
  quote: z.string().max(L.quoteChars).nullable(),
  source: z.enum(['agent', 'person']),
  /** The document has no such place at the moment, or is deleted. */
  isGone: z.boolean(),
})

/** What a clause of a contract says besides its words, and how far the work on it is. */
export const ContractClause = z.strictObject({
  /** What is handed over; null when it names nothing. */
  deliverable: z.string().max(L.deliverableChars).nullable(),
  /** How the customer accepts it. */
  acceptance: z.string().max(L.acceptanceChars).nullable(),
  /** Null: nobody said yet. */
  hasPenalty: z.boolean().nullable(),
  delivery: z.enum(CLAUSE_DELIVERIES),
  /** The work items of the requirements that answer it (or the tasks, in a spec whose items name none), and how many are done. */
  work: z.strictObject({ total: Count, done: Count }),
  accepted: z.strictObject({ on: Day, proof: z.string().max(L.proofChars), byName: PersonName.nullable() }).nullable(),
})
export type ContractClause = z.infer<typeof ContractClause>

export const Demand = z.strictObject({
  id: Id,
  listId: Id,
  sectionId: Id.nullable(),
  number: z.string().max(L.numberChars).nullable(),
  /** SCP-7: what the source calls it, beside its words. */
  title: z.string().max(L.titleChars).nullable(),
  /** The words of the source; for a text that must not be copied, only where it stands. */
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
  /** For a clause that waits, the day the contract gives. */
  dueOn: Day.nullable(),
  /** In a list of the kind `contract` alone. */
  clause: ContractClause.nullable(),
  /** Why it is open again. */
  note: z.enum(['demand_changed', 'requirement_gone']).nullable(),
  /** The requirement that is gone; for a clause that changed after it was accepted, the day and the proof of that. */
  noteDetail: z.string().max(500).nullable(),
  /** Who gave it its state, and when; null for a person who is deleted, and for a state from before this was kept. */
  stateBy: Id.nullable(),
  stateByName: z.string().max(200).nullable(),
  stateAt: Timestamp.nullable(),
  /** The requirements that answer it, then the proposed ones. */
  requirements: z.array(DemandRequirement).max(L.linksPerDemand),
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
  /** This one alone, when it is in the view. */
  demandId: Id.optional(),
  ownerUserId: Id.optional(),
  /** `none`: no requirement answers it, and none waits for a person. `proposed`: one waits. `linked`: one answers it. */
  requirement: z.enum(['none', 'proposed', 'linked']).optional(),
  /** Clauses of a contract: how far they are. */
  delivery: z.enum(CLAUSE_DELIVERIES).optional(),
  /** `named`: clauses that name something to deliver, without the refused ones: those `delivery` of the list counts. */
  deliverable: z.enum(['named']).optional(),
  /** Words of the demand, its number or its answer. */
  q: z.string().trim().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(L.page).default(L.page),
  cursor: z.string().max(200).optional(),
})

/** A demand a person adds: one the reading missed (`sectionId`: its words are looked for there), or one said elsewhere. */
export const CreateDemandBody = z.strictObject({
  text: text(L.textChars).min(1),
  number: line(L.numberChars).min(1).nullable().default(null),
  title: line(L.titleChars).min(1).nullable().default(null),
  kind: z.enum(DEMAND_KINDS).default('must'),
  sectionId: Id.nullable().default(null),
})

export const UpdateDemandBody = z.strictObject({
  revision: z.number().int().min(0).max(2_147_483_647),
  kind: z.enum(DEMAND_KINDS).optional(),
  title: line(L.titleChars).min(1).nullable().optional(),
  state: z.enum(DEMAND_STATES).optional(),
  answer: text(L.answerChars).optional(),
  reason: text(L.reasonChars).optional(),
  ownerUserId: Id.nullable().optional(),
  dueOn: Day.nullable().optional(),
  /** Of a clause of a contract; an empty text takes it away. */
  deliverable: line(L.deliverableChars).nullable().optional(),
  acceptance: text(L.acceptanceChars).nullable().optional(),
  hasPenalty: z.boolean().nullable().optional(),
  /** The customer accepted what the clause asks for: on this day, by this proof. Null takes it back. */
  accepted: z.strictObject({ on: Day, proof: text(L.proofChars).min(1) }).nullable().optional(),
})
/** What is changed of many demands at once. */
const ManyFields = UpdateDemandBody.omit({ answer: true, title: true, deliverable: true, acceptance: true, hasPenalty: true, accepted: true }).extend({ demandId: Id })

/**
 * Changes of many demands in one step. `isUndo`: it takes back an earlier one, so a demand that is open again shows why it
 * was, as before. What cannot be changed is skipped and named, and the rest is changed.
 */
export const ChangeDemandsBody = z.strictObject({
  changes: z.array(ManyFields).min(1).max(L.changeMany),
  isUndo: z.boolean().default(false),
})
/** `stale`: somebody changed it meanwhile. `needs_reason`: the state needs a reason (or, for met, a requirement). `not_listed`: it is gone, or waits for a decision. */
export const DEMAND_SKIPS = ['stale', 'needs_reason', 'not_listed'] as const
export const ChangeDemandsResult = z.strictObject({
  /** The demands that changed, each with what takes the change back: its new revision and the fields as they were. */
  changed: z.array(ManyFields).max(L.changeMany),
  skipped: z.array(z.strictObject({ demandId: Id, why: z.enum(DEMAND_SKIPS) })).max(L.changeMany),
})

export const DEMAND_DECISIONS = ['accept', 'decline', 'restore'] as const
/** `accept` and `decline` are for what waits; `restore` takes back a declined demand, which counts then. */
export const DecideDemandsBody = z.strictObject({ decision: z.enum(DEMAND_DECISIONS), demandIds: z.array(Id).min(1).max(L.decide) })
/** `skipped`: somebody else decided them meanwhile. */
export const DecideDemandsResult = z.strictObject({ decided: Count, skipped: Count })

export const CreateDemandLinkBody = z.strictObject({ documentId: Id, anchor: z.string().trim().min(1).max(200) })
export const DecideDemandLinksBody = z.strictObject({ decision: z.enum(['accept', 'decline']), linkIds: z.array(Id).min(1).max(L.decideLinks) })

/** A requirement that can be linked. */
export const FoundRequirement = z.strictObject(PlaceFields)
export const FoundRequirementList = z.strictObject({ items: z.array(FoundRequirement).max(L.foundRequirements), isMore: z.boolean() })
export const DemandRequirementQuery = z.strictObject({
  /** Words of the requirement, its ID, or the title of its spec. */
  q: z.string().trim().max(200).optional(),
})

/** The demands the places of a document answer. */
export const DocumentDemand = z.strictObject({
  anchor: z.string().max(200),
  anchorText: z.string().max(2_000),
  status: z.enum(['proposed', 'accepted']),
  demandId: Id,
  listId: Id,
  listName: z.string().max(L.nameChars),
  number: z.string().max(L.numberChars).nullable(),
  /** How it begins. */
  text: z.string().max(2 * L.shortTextChars + 1),
  state: z.enum(DEMAND_STATES),
  /** SCP-7: the state of the control, for a list of the kind `regulation`; null for any other demand. */
  control: z.enum(CONTROL_STATES).nullable(),
})
export const DocumentDemandList = z.strictObject({
  items: z.array(DocumentDemand).max(1_000),
  /** Places that answer a demand of a list for named people the caller is not one of: that there is such a source, and of which kind. */
  limited: z.array(z.strictObject({ anchor: z.string().max(200), anchorText: z.string().max(2_000), kind: z.enum(DEMAND_LIST_KINDS) })).max(1_000),
})

// ── outside the contract ────────────────────────────────────────────────────

/** A spec, a feature or a work item that no clause of the project's contracts asks for. */
export const ContractScopeItem = z.strictObject({
  type: z.enum(CONTRACT_SCOPE_TYPES),
  id: Id,
  title: z.string().max(2_000),
  /** What its address is made of: the spec's slug, the feature document's name, the work item's key. */
  ref: z.string().max(200),
  /** Work items of a spec that are not done; 0 for the others. */
  openItems: Count,
  mark: z
    .strictObject({
      kind: z.enum(CONTRACT_SCOPE_MARKS),
      /** The change request that brings it. */
      changeRequest: z.strictObject({ number: z.number().int().min(1), title: z.string().max(2_000) }).nullable(),
      byName: PersonName.nullable(),
      at: Timestamp,
    })
    .nullable(),
})
export const ContractScopeQuery = z.strictObject({
  /** `open`: what nobody marked yet. */
  view: z.enum(['open', ...CONTRACT_SCOPE_MARKS]).default('open'),
  type: z.enum(CONTRACT_SCOPE_TYPES).optional(),
  limit: z.coerce.number().int().min(1).max(L.scopePage).default(L.scopePage),
  cursor: z.string().max(200).optional(),
})
export const ContractScope = z.strictObject({
  /** False while the switch `specs.contract_scope` is off: it can be read, and nothing marked. */
  enabled: z.boolean(),
  /** Without a list of the kind `contract` nothing is outside of one, and `items` is empty. */
  hasContract: z.boolean(),
  counts: z.strictObject({ open: Count, goodwill: Count, change_request: Count, internal: Count }),
  items: z.array(ContractScopeItem).max(L.scopePage),
  total: Count,
  nextCursor: z.string().max(200).nullable(),
})
const ContractScopeRefs = z.array(z.strictObject({ type: z.enum(CONTRACT_SCOPE_TYPES), id: Id })).max(L.scopeMarks)
const ContractScopeMarking = {
  /** Null takes the mark away. */
  mark: z.enum(CONTRACT_SCOPE_MARKS).nullable(),
  /** The number of the change request that brings it, for the mark `change_request`. */
  changeRequest: z.number().int().min(1).max(2_147_483_647).nullable().default(null),
}
export const MarkContractScopeBody = z.strictObject({
  items: ContractScopeRefs.min(1),
  ...ContractScopeMarking,
  /** Only those that are marked so now (null: not marked), as when a change is taken back: what somebody else marked meanwhile stays. */
  onlyIf: z.strictObject(ContractScopeMarking).optional(),
})
/** `skipped`: deleted meanwhile, marked so already, or not marked as `onlyIf` says. `changed`: the others, for who takes it back. */
export const MarkContractScopeResult = z.strictObject({ marked: Count, skipped: Count, changed: ContractScopeRefs.optional() })
export type ContractScopeItem = z.infer<typeof ContractScopeItem>
export type ContractScopeQuery = z.infer<typeof ContractScopeQuery>
export type ContractScope = z.infer<typeof ContractScope>
export type MarkContractScopeBody = z.infer<typeof MarkContractScopeBody>
export type MarkContractScopeResult = z.infer<typeof MarkContractScopeResult>
export type SetDemandListPeopleBody = z.infer<typeof SetDemandListPeopleBody>

// ── the customer's own file ─────────────────────────────────────────────────

/** 1 is column A. */
const Column = z.number().int().min(1).max(EXCEL_COLUMNS_MAX)
/** What is written into the customer's file, each in a column of its own; null: not at all. */
export const DEMAND_FILL_FIELDS = ['state', 'answer', 'requirement', 'reason'] as const
const FillColumns = z.strictObject({ state: Column.nullable(), answer: Column.nullable(), requirement: Column.nullable(), reason: Column.nullable() })
const isDistinct = (values: ReadonlyArray<string | number | null>) => {
  const given = values.filter((v) => v !== null)
  return new Set(given).size === given.length
}
const StateWord = line(L.stateWordChars)
const StateWords = z.strictObject({ open: StateWord, met: StateWord, partly_met: StateWord, refused: StateWord, not_a_demand: StateWord })

/** The sheets of an Excel file that hold demands of the list, with the columns an answer can go in. */
export const DemandWorkbook = z.strictObject({
  fileId: Id,
  sheets: z
    .array(
      z.strictObject({
        name: z.string().max(100),
        isHidden: z.boolean(),
        /** Demands of the list in it. */
        demands: Count,
        columns: z
          .array(
            z.strictObject({
              column: Column,
              /** What stands over the column in the table's heading; empty for a free one. */
              heading: z.string().max(200),
              /** Rows of demands with something in this column already. */
              filled: Count,
              /** Rows of demands with a formula in it: they are never written over. */
              formulas: Count,
              isHidden: z.boolean(),
              /** What the file lets a person choose there. */
              choices: z.array(z.string().max(200)).max(50),
            }),
          )
          .max(200),
        /** Where the answers would go, by the headings. */
        suggested: FillColumns,
      }),
    )
    .max(200),
  /** What the states would be called, by the choices of the file. */
  words: StateWords,
  /** Demands of the file without a row of their own in it: they are not filled in. */
  withoutRow: Count,
})
export const FillDemandWorkbookBody = z.strictObject({
  fileId: Id,
  sheets: z
    .array(z.strictObject({ name: z.string().max(100), columns: FillColumns.refine((c) => isDistinct(Object.values(c)), { message: 'must name a column once' }) }))
    .min(1)
    .max(200)
    .refine((sheets) => isDistinct(sheets.map((s) => s.name)), { message: 'must name a sheet once' }),
  words: StateWords,
})

export type DemandRequirement = z.infer<typeof DemandRequirement>
export type FoundRequirement = z.infer<typeof FoundRequirement>
export type FoundRequirementList = z.infer<typeof FoundRequirementList>
export type DocumentDemand = z.infer<typeof DocumentDemand>
export type DocumentDemandList = z.infer<typeof DocumentDemandList>
export type ChangeDemandsBody = z.infer<typeof ChangeDemandsBody>
export type ChangeDemandsResult = z.infer<typeof ChangeDemandsResult>
export type CreateDemandLinkBody = z.infer<typeof CreateDemandLinkBody>
export type DemandWorkbook = z.infer<typeof DemandWorkbook>
export type DemandWorkbookSheet = DemandWorkbook['sheets'][number]
export type FillDemandWorkbookBody = z.infer<typeof FillDemandWorkbookBody>
export type DemandFillField = (typeof DEMAND_FILL_FIELDS)[number]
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
export type DemandDecision = DecideDemandsBody['decision']

const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const ListParams = z.strictObject({ orgId: Id, projectId: Id, listId: Id })
const DemandParams = z.strictObject({ ...ListParams.shape, demandId: Id })
const LISTS = '/api/v1/orgs/:orgId/spec-projects/:projectId/demand-lists' as const
const LIST = `${LISTS}/:listId` as const
const SCOPE = '/api/v1/orgs/:orgId/spec-projects/:projectId/contract-scope' as const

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
  'specs.demandLists.setPeople': defineRoute({
    id: 'specs.demandLists.setPeople',
    method: 'PUT',
    path: `${LIST}/people`,
    params: ListParams,
    body: SetDemandListPeopleBody,
    response: SetDemandListPeopleResult,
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
    params: DemandParams,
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
  'specs.demands.changeMany': defineRoute({
    id: 'specs.demands.changeMany',
    method: 'POST',
    path: `${LIST}/changes`,
    params: ListParams,
    body: ChangeDemandsBody,
    response: ChangeDemandsResult,
    auth: 'session',
    scope: 'org',
  }),
  'specs.demandLinks.create': defineRoute({
    id: 'specs.demandLinks.create',
    method: 'POST',
    path: `${LIST}/demands/:demandId/requirements`,
    params: DemandParams,
    body: CreateDemandLinkBody,
    response: Demand,
    auth: 'session',
    scope: 'org',
  }),
  'specs.demandLinks.delete': defineRoute({
    id: 'specs.demandLinks.delete',
    method: 'DELETE',
    path: `${LIST}/demands/:demandId/requirements/:linkId`,
    params: z.strictObject({ ...DemandParams.shape, linkId: Id }),
    response: Demand,
    auth: 'session',
    scope: 'org',
  }),
  'specs.demandLinks.decide': defineRoute({
    id: 'specs.demandLinks.decide',
    method: 'POST',
    path: `${LIST}/requirements/decisions`,
    params: ListParams,
    body: DecideDemandLinksBody,
    response: DecideDemandsResult,
    auth: 'session',
    scope: 'org',
  }),
  'specs.demandLists.exportCsv': defineRoute({
    id: 'specs.demandLists.exportCsv',
    method: 'GET',
    path: `${LIST}/export.csv`,
    params: ListParams,
    query: SpreadsheetQuery,
    response: { kind: 'stream', contentTypes: ['text/csv'] },
    auth: 'session',
    scope: 'org',
  }),
  'specs.demandLists.workbook': defineRoute({
    id: 'specs.demandLists.workbook',
    method: 'GET',
    path: `${LIST}/workbook`,
    params: ListParams,
    query: z.strictObject({ fileId: Id }),
    response: DemandWorkbook,
    auth: 'session',
    scope: 'org',
  }),
  /** A copy of the customer's file with the answers in the named columns; nothing is stored. */
  'specs.demandLists.fillWorkbook': defineRoute({
    id: 'specs.demandLists.fillWorkbook',
    method: 'POST',
    path: `${LIST}/workbook`,
    params: ListParams,
    body: FillDemandWorkbookBody,
    response: { kind: 'stream', contentTypes: [DEMAND_WORKBOOK_MEDIA_TYPE] },
    auth: 'session',
    scope: 'org',
  }),
  'specs.demandRequirements.search': defineRoute({
    id: 'specs.demandRequirements.search',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/demand-requirements',
    params: ProjectParams,
    query: DemandRequirementQuery,
    response: FoundRequirementList,
    auth: 'session',
    scope: 'org',
  }),
  'specs.documentDemands.list': defineRoute({
    id: 'specs.documentDemands.list',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/documents/:documentId/demands',
    params: z.strictObject({ orgId: Id, documentId: Id }),
    response: DocumentDemandList,
    auth: 'session',
    scope: 'org',
  }),
  'specs.contractScope.list': defineRoute({
    id: 'specs.contractScope.list',
    method: 'GET',
    path: SCOPE,
    params: ProjectParams,
    query: ContractScopeQuery,
    response: ContractScope,
    auth: 'session',
    scope: 'org',
  }),
  'specs.contractScope.mark': defineRoute({
    id: 'specs.contractScope.mark',
    method: 'PUT',
    path: `${SCOPE}/marks`,
    params: ProjectParams,
    body: MarkContractScopeBody,
    response: MarkContractScopeResult,
    auth: 'session',
    scope: 'org',
  }),
} as const
