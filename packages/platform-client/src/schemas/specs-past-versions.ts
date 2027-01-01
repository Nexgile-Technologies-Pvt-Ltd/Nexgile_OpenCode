/**
 * The history a document had before Nexgile (JSY-5, docs/specs/past-versions.md): earlier versions with who wrote and
 * approved them, taken over from a file, a connected document system, a table or by hand.
 *
 * GET    /api/v1/orgs/:orgId/documents/:documentId/past-versions              specs.pastVersions.list        specs.document.read
 * POST   /api/v1/orgs/:orgId/documents/:documentId/past-versions              specs.pastVersions.add         specs.version.restore (201; Idempotency-Key)
 * POST   /api/v1/orgs/:orgId/documents/:documentId/past-versions/read         specs.pastVersions.read        specs.version.restore
 * POST   /api/v1/orgs/:orgId/documents/:documentId/past-versions/from-source  specs.pastVersions.fromSource  specs.version.restore
 * POST   /api/v1/orgs/:orgId/documents/:documentId/past-versions/confirm      specs.pastVersions.confirm     specs.version.restore
 * DELETE /api/v1/orgs/:orgId/documents/:documentId/past-versions              specs.pastVersions.remove      specs.version.restore
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/past-versions/table     specs.pastVersions.table       specs.version.restore on the project
 *
 * An entry is a record of what another system or a paper says, in its own words: names are text, never people of the
 * organisation. It is no version of the document (`specs.versions.*` does not list it, nothing can be restored from it)
 * and no approval of a phase. What the agent read and what a connected source lists is `proposed` until a person
 * confirms it; only people who may confirm it see it.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Timestamp } from './common.ts'
import { KnowledgeOriginalPlace } from './knowledge-originals.ts'
import { AgentJob, AgentJobAnswer } from './specs-agent-jobs.ts'
import { AgentReadiness } from './specs-agent-readiness.ts'
import { AcceptRestricted } from './specs-restricted.ts'

export const PAST_VERSION_LIMITS = {
  versionChars: 100,
  nameChars: 200,
  meaningChars: 200,
  quoteChars: 600,
  urlChars: 2000,
  /** Entries one document keeps, the proposed ones among them. */
  perDocument: 500,
  /** Entries one request confirms or removes. */
  perRequest: 200,
  /** The table for many documents: its size and its rows. */
  tableBytes: 1_000_000,
  tableRows: 2000,
  /** Changes one person makes in a minute. */
  changesPerMinute: 60,
  /** Tables one person has read or taken over, and lists of versions they ask a connected source for, in a minute. */
  readsPerMinute: 20,
  /** Files one person has the agent read in an hour. */
  agentReadsPerHour: 20,
} as const

/**
 * Where an entry comes from: `file` (the agent read it in a file), `source` (a connected document system listed it),
 * `table` (a row of a CSV file), `person` (written by hand).
 */
export const PAST_VERSION_ORIGINS = ['file', 'source', 'table', 'person'] as const
export type PastVersionOrigin = (typeof PAST_VERSION_ORIGINS)[number]

/** A day as the calendar has it (`2023-03-12`), from the year 1 on. */
export const PastDay = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((day) => day >= '0001' && !Number.isNaN(Date.parse(`${day}T00:00:00Z`)) && new Date(`${day}T00:00:00Z`).toISOString().startsWith(day), 'is not a day of the calendar')

const words = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((text) => !/[\u0000-\u001f\u007f]/.test(text), 'must be one line')
    .refine(noBidiControls, BIDI_CONTROLS_MESSAGE)

/** What an entry says. One of the two days is needed to take it over, and something beside the day. */
const facts = {
  /** The version as the original counts it: `2.0`. */
  version: words(PAST_VERSION_LIMITS.versionChars).nullable(),
  /** The day this version was made. */
  datedOn: PastDay.nullable(),
  author: words(PAST_VERSION_LIMITS.nameChars).nullable(),
  /** Who approved it, as written; several names stand in one text. */
  approvedBy: words(PAST_VERSION_LIMITS.nameChars).nullable(),
  approvedOn: PastDay.nullable(),
  /** What the approval stands for, as written: `Released for production`, `Head of Quality`. */
  meaning: words(PAST_VERSION_LIMITS.meaningChars).nullable(),
}
export const PastVersionFacts = z.strictObject(facts)
export const PAST_VERSION_FACTS = ['version', 'datedOn', 'author', 'approvedBy', 'approvedOn', 'meaning'] as const satisfies ReadonlyArray<keyof typeof facts>
export type PastVersionFacts = z.infer<typeof PastVersionFacts>

export const PastVersionProof = z.strictObject({
  /** The knowledge file and its version; `fileId` is null once the file is gone, its name and sum stay. */
  fileId: Id.nullable(),
  fileVersion: z.number().int().min(1).nullable(),
  fileName: z.string().max(255).nullable(),
  /** SRC-11: that version's text alone is kept here: nothing to download, the file is there. Absent while its bytes are here, and for who may not read it. */
  atSource: KnowledgeOriginalPlace.optional(),
  /** The sum of that version's bytes, as they were stored. */
  sha256: z.string().length(64).nullable(),
  /** SRC-19: since when the file is gone because its original had to go, with its name, its address and the words quoted from it. */
  removedAt: Timestamp.nullable(),
  url: z.string().max(PAST_VERSION_LIMITS.urlChars).nullable(),
})
export type PastVersionProof = z.infer<typeof PastVersionProof>

export const PastVersion = z.strictObject({
  id: Id,
  documentId: Id,
  state: z.enum(['proposed', 'taken_over']),
  origin: z.enum(PAST_VERSION_ORIGINS),
  ...facts,
  /** The moment the version was made, when the source knows it. */
  datedAt: Timestamp.nullable(),
  /** The words the entry rests on, as the file or the table has them. */
  quote: z.string().max(PAST_VERSION_LIMITS.quoteChars).nullable(),
  /** The connected source's name, for `source`. */
  sourceName: z.string().max(100).nullable(),
  proof: PastVersionProof,
  /** The person who took it over chose to leave its names out. */
  namesLeftOut: z.boolean(),
  /** What that person changed before: these are their words, not the original's. Absent when they changed nothing. */
  corrected: z.array(z.enum(PAST_VERSION_FACTS)).optional(),
  /** Null for a proposed entry; `takenOverByName` also for a deleted account. */
  takenOverBy: Id.nullable(),
  takenOverByName: z.string().max(200).nullable(),
  takenOverAt: Timestamp.nullable(),
})
export type PastVersion = z.infer<typeof PastVersion>

export const PastVersionList = z.strictObject({
  /** The entries taken over, the latest first. */
  items: z.array(PastVersion).max(PAST_VERSION_LIMITS.perDocument),
  /** What waits for a person, in the order of the file or the source; empty for people who may not confirm it. */
  proposed: z.array(PastVersion).max(PAST_VERSION_LIMITS.perDocument),
  /** The day the document was made here (UTC): no entry has a later one. */
  madeOn: PastDay,
  /** Null for people who may not take over history. */
  manage: z
    .strictObject({
      /** Off while a kill switch is. */
      enabled: z.boolean(),
      agent: z.strictObject({ enabled: z.boolean(), readiness: AgentReadiness, job: AgentJob.nullable() }),
      /** The kinds of connected sources whose versions can be listed here. */
      sourceKinds: z.array(z.string().max(40)).max(50),
    })
    .nullable(),
})
export type PastVersionList = z.infer<typeof PastVersionList>

const HttpsUrl = z
  .string()
  .trim()
  .max(PAST_VERSION_LIMITS.urlChars)
  .refine((text) => {
    try {
      const url = new URL(text)
      return url.protocol === 'https:' && url.username === '' && url.password === ''
    } catch {
      return false
    }
  }, 'must be an https address without a sign-in in it')

/** Written by hand: the facts and what proves them, a knowledge file the person can read or a link. */
export const AddPastVersionBody = z
  .strictObject({ ...facts, fileId: Id.nullable(), url: HttpsUrl.nullable() })
  .refine((body) => body.fileId !== null || body.url !== null, { path: ['fileId'], message: 'a file or a link is needed as proof' })
export type AddPastVersionBody = z.infer<typeof AddPastVersionBody>

export const PastVersionFileBody = z.strictObject({ fileId: Id })

export const PastVersionsProposed = z.strictObject({
  /** New proposals. */
  proposed: z.number().int().min(0),
  /** Left out: the document has them already. */
  already: z.number().int().min(0),
  /** Left out: made after the document was made here. */
  tooNew: z.number().int().min(0),
  /** Left out: the document keeps no more entries. */
  tooMany: z.number().int().min(0),
})
export type PastVersionsProposed = z.infer<typeof PastVersionsProposed>

export const ConfirmPastVersionsBody = z.strictObject({
  /** The proposed entries as the person confirms them, corrected or not. */
  entries: z.array(z.strictObject({ id: Id, ...facts })).min(1).max(PAST_VERSION_LIMITS.perRequest),
  /** Takes them over without the names, and without the words they rest on, which hold them. */
  withoutNames: z.boolean().default(false),
})
export type ConfirmPastVersionsBody = z.input<typeof ConfirmPastVersionsBody>

export const RemovePastVersionsBody = z.strictObject({
  ids: z.array(Id).min(1).max(PAST_VERSION_LIMITS.perRequest),
  /** To discard what waits: an entry that somebody took over meanwhile stays, and stops it (422 `decided`). */
  onlyProposed: z.boolean().default(false),
})

/** Why a row of the table is not taken over. */
export const PAST_VERSION_ROW_PROBLEMS = ['document_missing', 'document_unknown', 'document_ambiguous', 'day_missing', 'day_unreadable', 'day_too_new', 'nothing_said', 'too_long', 'link_invalid', 'too_many'] as const
export type PastVersionRowProblem = (typeof PAST_VERSION_ROW_PROBLEMS)[number]

export const PastVersionTableRow = z.strictObject({
  /** The row as a spreadsheet counts it. */
  row: z.number().int().min(1),
  /** The document as the table names it, cut to 200 characters. */
  document: z.string().max(200),
  documentId: Id.nullable(),
  documentTitle: z.string().max(400).nullable(),
  state: z.enum(['new', 'already', 'problem']),
  problem: z.enum(PAST_VERSION_ROW_PROBLEMS).nullable(),
  /** The column a problem is in, as the table names it. */
  column: z.string().max(100).nullable(),
  ...facts,
})
export type PastVersionTableRow = z.infer<typeof PastVersionTableRow>

export const PastVersionTableBody = z.strictObject({
  /** A CSV file of the project's or the organisation's knowledge. */
  fileId: Id,
  /** Absent: only read it. The sum the person saw: takes the rows without a problem over (409 when the file changed since). */
  confirm: z.string().length(64).optional(),
  withoutNames: z.boolean().default(false),
})
export type PastVersionTableBody = z.input<typeof PastVersionTableBody>

export const PastVersionTable = z.strictObject({
  sha256: z.string().length(64),
  /** The columns it found, by what they are for; a column of the table that means nothing to it is in `ignored`. */
  columns: z.array(z.enum(['document', 'date', 'version', 'author', 'approved_by', 'approved_on', 'meaning', 'link'])),
  ignored: z.array(z.string().max(100)).max(50),
  rows: z.array(PastVersionTableRow).max(PAST_VERSION_LIMITS.tableRows),
  counts: z.strictObject({ new: z.number().int().min(0), already: z.number().int().min(0), problem: z.number().int().min(0), documents: z.number().int().min(0) }),
  /** How many were taken over; 0 while it was only read. */
  taken: z.number().int().min(0),
})
export type PastVersionTable = z.infer<typeof PastVersionTable>

const DocumentParams = z.strictObject({ orgId: Id, documentId: Id })
const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const PAST = '/api/v1/orgs/:orgId/documents/:documentId/past-versions'

export const SPECS_PAST_VERSION_ROUTES = {
  'specs.pastVersions.list': defineRoute({
    id: 'specs.pastVersions.list',
    method: 'GET',
    path: PAST,
    params: DocumentParams,
    response: PastVersionList,
    auth: 'session',
    scope: 'org',
  }),
  'specs.pastVersions.add': defineRoute({
    id: 'specs.pastVersions.add',
    method: 'POST',
    path: PAST,
    params: DocumentParams,
    body: AddPastVersionBody,
    response: PastVersion,
    status: 201,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'specs.pastVersions.read': defineRoute({
    id: 'specs.pastVersions.read',
    method: 'POST',
    path: `${PAST}/read`,
    params: DocumentParams,
    body: PastVersionFileBody.extend({ acceptRestricted: AcceptRestricted }),
    response: AgentJobAnswer,
    status: 202,
    idempotency: 'supported',
    auth: 'session',
    scope: 'org',
  }),
  'specs.pastVersions.fromSource': defineRoute({
    id: 'specs.pastVersions.fromSource',
    method: 'POST',
    path: `${PAST}/from-source`,
    params: DocumentParams,
    body: PastVersionFileBody,
    response: PastVersionsProposed,
    auth: 'session',
    scope: 'org',
  }),
  'specs.pastVersions.confirm': defineRoute({
    id: 'specs.pastVersions.confirm',
    method: 'POST',
    path: `${PAST}/confirm`,
    params: DocumentParams,
    body: ConfirmPastVersionsBody,
    response: z.strictObject({ taken: z.number().int().min(0) }),
    auth: 'session',
    scope: 'org',
  }),
  'specs.pastVersions.remove': defineRoute({
    id: 'specs.pastVersions.remove',
    method: 'DELETE',
    path: PAST,
    params: DocumentParams,
    body: RemovePastVersionsBody,
    response: z.strictObject({ removed: z.number().int().min(0) }),
    auth: 'session',
    scope: 'org',
  }),
  'specs.pastVersions.table': defineRoute({
    id: 'specs.pastVersions.table',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/past-versions/table',
    params: ProjectParams,
    body: PastVersionTableBody,
    response: PastVersionTable,
    auth: 'session',
    scope: 'org',
  }),
} as const
