/**
 * Who calls an API that a contract of the project describes (IMP-4, docs/specs/api-callers.md): calls in the code of the
 * project's connected repositories, callers in logs that people import, callers that people add, and the plan for a change
 * that breaks some of them.
 *
 * GET    /api/v1/orgs/:orgId/contracts/:documentId/callers                  specs.apiCallers.get         specs.document.read
 * POST   /api/v1/orgs/:orgId/contracts/:documentId/callers/look             specs.apiCallers.look        editor of the project
 * POST   /api/v1/orgs/:orgId/contracts/:documentId/callers/logs             specs.apiCallers.importLog   editor of the project
 * DELETE /api/v1/orgs/:orgId/contracts/:documentId/callers/logs/:logId      specs.apiCallers.deleteLog   editor of the project
 * POST   /api/v1/orgs/:orgId/contracts/:documentId/callers/by-hand          specs.apiCallers.add         editor of the project (201; Idempotency-Key)
 * PUT    /api/v1/orgs/:orgId/contracts/:documentId/callers/by-hand/:callerId   specs.apiCallers.change   editor of the project
 * DELETE /api/v1/orgs/:orgId/contracts/:documentId/callers/by-hand/:callerId   specs.apiCallers.remove   editor of the project
 * PUT    /api/v1/orgs/:orgId/contracts/:documentId/plan                     specs.apiCallers.setPlan     editor of the project
 * DELETE /api/v1/orgs/:orgId/contracts/:documentId/plan                     specs.apiCallers.deletePlan  editor of the project
 *
 * Contracts of a project with the same file name describe the same API, so the next spec's contract knows the callers that
 * were found for the last one's. Only the plan belongs to one contract. The body of the import is the file itself, CSV or
 * `.xlsx`; with `check=true` nothing is stored. A file with a column of personal data is refused as a whole (400
 * `validation_failed`, `details.reason` `personal_data`, `details.columns`).
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Timestamp } from './common.ts'

export const API_CALLER_LIMITS = {
  fileBytes: 10 * 1024 * 1024,
  rows: 50_000,
  cells: 500_000,
  columns: 50,
  sheets: 50,
  columnChars: 100,
  /** Pairs of a route and a caller of one import. */
  pairs: 5_000,
  /** Imports that an API keeps. */
  logs: 60,
  /** Callers that people added to an API, and the routes of one. */
  byHand: 200,
  routesPerCaller: 200,
  nameChars: 200,
  contactChars: 200,
  noteChars: 1000,
  /** Routes, calls in code and callers outside of one answer; the numbers beside them count all. */
  routes: 2_400,
  inside: 1_000,
  outside: 2_000,
  fields: 50,
  owners: 5,
  repositories: 50,
  /** Callers named with one breaking change. */
  perChange: 5,
  planVersionChars: 60,
  planTold: 50,
  planNoteChars: 2000,
  unmatched: 20,
  sampleCells: 3,
  sampleChars: 80,
  filesPerMinute: 30,
  looksPerMinute: 10,
} as const
const L = API_CALLER_LIMITS

const line = (max: number) => z.string().trim().min(1).max(max).regex(/^[^\p{Cc}]*$/u, { message: 'must be one line' })
/** `2026-12-31`. */
export const CalendarDay = z.iso.date()
const Count = z.number().int().min(0)
const Shown = (max: number) => z.string().max(max * 2)
/** A route as the contract names it: `GET /orders/{id}`, `sends orders.created`. */
const RouteId = z.string().min(1).max(1100)

// ---- callers ----

/** The code names the whole address, a setting completes it, or it calls a method of a generated client. */
export const API_CALL_WAYS = ['address', 'configured', 'generated'] as const
export type ApiCallWay = (typeof API_CALL_WAYS)[number]

/** Why nothing is known of a repository's code, or of nothing new. */
export const API_LOOK_MISSING = ['asleep', 'starting', 'not_fetched', 'fetch_failed', 'building', 'timeout', 'no_answer', 'old_version', 'start_failed', 'too_many_repositories', 'repository_removed', 'no_repository', 'no_routes'] as const
export type ApiLookMissing = (typeof API_LOOK_MISSING)[number]

export const ApiCallerRoute = z.strictObject({
  id: RouteId,
  /** Null for a channel. */
  method: z.string().max(20).nullable(),
  path: z.string().max(1100),
  deprecated: z.boolean(),
  /** The contract does not have it (any more), but somebody calls it. */
  isGone: z.boolean(),
  /** Calls in code without those of tests, those of tests, and callers in logs or added by people. */
  inside: Count,
  tests: Count,
  outside: Count,
  /** The last day a log saw it called. */
  lastUse: CalendarDay.nullable(),
  /** Whole months without a call before the end of `period`; null while a log saw it in the last one, or without a period. */
  quietMonths: Count.nullable(),
})
export type ApiCallerRoute = z.infer<typeof ApiCallerRoute>

export const ApiInsideCall = z.strictObject({
  /** Place in `routes`. */
  route: Count,
  repository: z.string().max(512),
  file: z.string().max(4096),
  line: z.number().int().min(1),
  url: z.string().max(4096).nullable(),
  routine: z.string().max(400).nullable(),
  how: z.enum(API_CALL_WAYS),
  isSure: z.boolean(),
  /** The setting that completes the address, and where the repository sets it. */
  through: z.strictObject({ key: z.string().max(400), file: z.string().max(4096).nullable(), line: z.number().int().min(1).nullable() }).nullable(),
  isTest: z.boolean(),
  /** Names of the API's fields that the code near the call has. */
  fields: z.array(z.string().max(400)).max(L.fields),
  /** Who owns the file, as the repository's CODEOWNERS says. */
  owners: z.array(z.string().max(400)).max(L.owners),
})
export type ApiInsideCall = z.infer<typeof ApiInsideCall>

export const ApiOutsideCaller = z.strictObject({
  /** Place in `routes`; null for a caller of whom nobody said which route. */
  route: Count.nullable(),
  name: Shown(L.nameChars),
  /** The log that saw it; null for one that a person added. */
  log: Shown(L.nameChars).nullable(),
  /** As its newest import counted. */
  calls: Count.nullable(),
  lastSeen: CalendarDay.nullable(),
  contact: Shown(L.contactChars).nullable(),
})
export type ApiOutsideCaller = z.infer<typeof ApiOutsideCaller>

/** A caller that a person added, or whose contact they wrote down: a caller of a log has the contact of the same name. */
export const ApiCallerByHand = z.strictObject({
  id: Id,
  name: Shown(L.nameChars),
  contact: Shown(L.contactChars),
  note: Shown(L.noteChars).nullable(),
  routes: z.array(RouteId).max(L.routesPerCaller),
  updatedAt: Timestamp,
  updatedByName: z.string().max(400).nullable(),
})
export type ApiCallerByHand = z.infer<typeof ApiCallerByHand>

export const ApiLook = z.strictObject({
  finishedAt: Timestamp,
  askedByName: z.string().max(400).nullable(),
  /** The routes or fields of the contract changed since. */
  isOld: z.boolean(),
  repositories: z
    .array(
      z.strictObject({
        fullName: z.string().max(512),
        commit: z.string().max(64),
        /** Older than the look when the repository's code could not be read this time. */
        readAt: Timestamp,
        files: Count,
        calls: Count,
        /** Calls past those that were kept. */
        more: Count,
        /** There was no time for every file. */
        isCut: z.boolean(),
      }),
    )
    .max(L.repositories),
  missing: z.array(z.strictObject({ reason: z.enum(API_LOOK_MISSING), repository: z.string().max(512).nullable() })).max(L.repositories * 2),
})
export type ApiLook = z.infer<typeof ApiLook>

export const ApiCallerLog = z.strictObject({
  id: Id,
  name: Shown(L.nameChars),
  from: CalendarDay,
  to: CalendarDay,
  rows: Count,
  /** Rows whose route the contract does not have. */
  unmatched: Count,
  routes: Count,
  callers: Count,
  importedAt: Timestamp,
  importedByName: z.string().max(400).nullable(),
})
export type ApiCallerLog = z.infer<typeof ApiCallerLog>

/** The days that every log covers, each log from its newest import back for as long as its imports follow one another. */
export const ApiLogPeriod = z.strictObject({ from: CalendarDay, to: CalendarDay, months: Count })
export type ApiLogPeriod = z.infer<typeof ApiLogPeriod>

export const ApiCallers = z.strictObject({
  documentId: Id,
  /** The file name that the project's contracts for this API have. */
  name: z.string().max(200),
  mayEdit: z.boolean(),
  /** Whether the contract can be read; its routes are not known otherwise. */
  isReadable: z.boolean(),
  look: ApiLook.nullable(),
  looking: z.strictObject({ askedAt: Timestamp, askedByName: z.string().max(400).nullable(), state: z.enum(['queued', 'waiting']), wake: z.boolean() }).nullable(),
  /** When the last look failed, if none came after it. */
  failedAt: Timestamp.nullable(),
  logs: z.array(ApiCallerLog).max(L.logs),
  period: ApiLogPeriod.nullable(),
  routes: z.array(ApiCallerRoute).max(L.routes),
  /** Routes of a very large contract that are not listed. */
  moreRoutes: Count,
  inside: z.array(ApiInsideCall).max(L.inside),
  moreInside: Count,
  /** Calls in repositories that the person cannot open on their host. */
  hidden: Count,
  outside: z.array(ApiOutsideCaller).max(L.outside),
  moreOutside: Count,
  byHand: z.array(ApiCallerByHand).max(L.byHand),
})
export type ApiCallers = z.infer<typeof ApiCallers>

export const LookForCallersBody = z.strictObject({
  /** Starts the agent's machine when it sleeps. */
  wake: z.boolean().optional(),
})
export type LookForCallersBody = z.input<typeof LookForCallersBody>

export const SetApiCallerBody = z.strictObject({
  name: line(L.nameChars).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE }),
  /** Who is told of a change: a team, a mailbox, a channel. */
  contact: line(L.contactChars),
  note: z.string().trim().max(L.noteChars).nullable().optional(),
  /** The routes it calls; none when nobody knows which. */
  routes: z.array(RouteId).max(L.routesPerCaller),
})
export type SetApiCallerBody = z.input<typeof SetApiCallerBody>
export const ChangeApiCallerBody = SetApiCallerBody.extend({
  /** Its `updatedAt` when the person began: once somebody else changed it, 409 `version_conflict` with it as `details.current`. */
  seenAt: Timestamp.optional(),
})
export type ChangeApiCallerBody = z.input<typeof ChangeApiCallerBody>

// ---- the import of a log ----

/** What a column of the file can be. The method may stand in the route's column (`GET /orders/{id}`). */
export const API_LOG_COLUMNS = ['route', 'method', 'caller', 'calls', 'lastSeen'] as const
export type ApiLogColumn = (typeof API_LOG_COLUMNS)[number]
export const API_LOG_REQUIRED = ['route', 'caller', 'lastSeen'] as const satisfies readonly ApiLogColumn[]
const LogColumns = z.strictObject(Object.fromEntries(API_LOG_COLUMNS.map((c) => [c, line(L.columnChars).optional()])) as Record<ApiLogColumn, z.ZodOptional<ReturnType<typeof line>>>)
export type ApiLogColumns = z.infer<typeof LogColumns>

/** Why a file is not taken: `details.reason` of 400 `validation_failed`. */
export const API_LOG_FAULTS = [
  'unreadable', 'empty', 'one_column', 'old_excel', 'too_large', 'too_many_rows', 'too_many_columns', 'no_rows', 'sheet_unknown', 'column_unknown', 'column_missing', 'column_twice',
  'personal_data', 'name_missing', 'period_missing', 'period_backwards', 'period_future', 'outside_period', 'dates_ambiguous', 'nothing_matched', 'too_many_callers', 'contract_unreadable',
] as const
export type ApiLogFault = (typeof API_LOG_FAULTS)[number]

/** What a refused column holds: names or accounts of people, whole network addresses, another kind of personal data, or keys and passwords. */
export const API_LOG_PERSONAL = ['person', 'email', 'phone', 'address', 'ip_address', 'birth_date', 'national_id', 'iban', 'card', 'secret'] as const
export type ApiLogPersonal = (typeof API_LOG_PERSONAL)[number]

/** How `03/04/2026` is read. */
export const API_LOG_DATES = ['day_first', 'month_first'] as const

const Switch = z.enum(['true', 'false']).default('false')
export const ImportApiLogQuery = z.strictObject({
  check: Switch,
  /** What the log is called. A later import under the same name continues it; one whose days hold an earlier one's takes its place. */
  name: line(L.nameChars).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE }).optional(),
  sheet: z.string().min(1).max(200).optional(),
  ...LogColumns.shape,
  /** What stands in front of the contract's routes in the log (`/shop/v2`), besides the addresses the contract gives. */
  prefix: z.string().trim().max(300).regex(/^\/[^\s?#]*$/, { message: 'must be the start of a path' }).optional(),
  /** The days the log covers. */
  from: CalendarDay.optional(),
  to: CalendarDay.optional(),
  dates: z.enum(API_LOG_DATES).optional(),
})
export type ImportApiLogQuery = z.input<typeof ImportApiLogQuery>

export const ApiLogImport = z.strictObject({
  /** False after `check=true`. */
  isStored: z.boolean(),
  columns: LogColumns,
  /** Columns that an import needs and that nobody chose: nothing is counted then. */
  missing: z.array(z.enum(API_LOG_COLUMNS)).max(API_LOG_REQUIRED.length),
  /** The columns that a file may not have: it is refused while it has one, and nothing is counted. */
  personal: z.array(z.strictObject({ column: Shown(L.columnChars), kind: z.enum(API_LOG_PERSONAL) })).max(L.columns),
  file: z.strictObject({
    sheets: z.array(z.strictObject({ name: z.string().max(200), rows: Count, isRead: z.boolean() })).max(L.sheets),
    rows: Count,
    /** Without samples of a column with personal data. */
    columns: z.array(z.strictObject({ name: Shown(L.columnChars), filled: Count, samples: z.array(Shown(L.sampleChars)).max(L.sampleCells) })).max(L.columns),
  }),
  /** The one given, or one with which more rows have a route. */
  prefix: z.string().max(600).nullable(),
  /** The first and the last day of the column, and how its days are written; `ambiguous`: nobody can tell the day from the month. */
  days: z.strictObject({ first: CalendarDay, last: CalendarDay, order: z.enum(['clear', 'ambiguous', ...API_LOG_DATES]) }).nullable(),
  counts: z.strictObject({
    rows: Count,
    /** Rows with a route of the contract. */
    matched: Count,
    unmatched: Count,
    /** Rows without a caller, a route or a day that can be read. */
    leftOut: Count,
    routes: Count,
    callers: Count,
  }),
  /** Routes of the file that the contract does not have, the most frequent first. They are shown here only, and never stored. */
  unmatched: z.array(z.strictObject({ route: z.string().max(400), rows: Count })).max(L.unmatched),
  /** Earlier imports of the log that this one takes the place of. */
  replaces: Count,
})
export type ApiLogImport = z.infer<typeof ApiLogImport>

/** A CSV file and an Excel workbook. */
export const API_LOG_CONTENT_TYPES = ['text/csv', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'] as const

// ---- a change and those it touches ----

export const SetApiChangePlanBody = z.strictObject({
  /** The version that brings the change. */
  version: line(L.planVersionChars),
  /** The day it comes. */
  due: CalendarDay,
  /** Who is told. */
  told: z.array(line(L.contactChars)).min(1).max(L.planTold),
  note: z.string().trim().max(L.planNoteChars).nullable().optional(),
  /** The breaking changes that the person saw (`ContractChange.id`): one that comes later asks for another look at the plan. */
  changeIds: z.array(z.string().min(1).max(64)).max(1000),
  /**
   * The plan's `updatedAt` when the person began, null when there was none: once somebody else wrote, changed or removed it,
   * 409 `version_conflict` with the plan as `details.current`.
   */
  seenAt: Timestamp.nullable().optional(),
})
export type SetApiChangePlanBody = z.input<typeof SetApiChangePlanBody>

export const ApiChangePlan = z.strictObject({
  version: Shown(L.planVersionChars),
  due: CalendarDay,
  told: z.array(Shown(L.contactChars)).max(L.planTold),
  note: Shown(L.planNoteChars).nullable(),
  updatedAt: Timestamp,
  updatedByName: z.string().max(400).nullable(),
})
export type ApiChangePlan = z.infer<typeof ApiChangePlan>

/** `none_needed`: nothing breaks a client. `incomplete`: a breaking change came after the plan. `unknown`: the change could not be worked out. */
export const API_PLAN_STATES = ['none_needed', 'missing', 'incomplete', 'ready', 'unknown'] as const
export type ApiPlanState = (typeof API_PLAN_STATES)[number]
export const ApiPlanAnswer = z.strictObject({ state: z.enum(API_PLAN_STATES), plan: ApiChangePlan.nullable() })
export type ApiPlanAnswer = z.infer<typeof ApiPlanAnswer>

/** Who one breaking change touches. */
export const ApiTouched = z.strictObject({
  changeId: z.string().min(1).max(64),
  /** What it asks of a caller's code: `field`, those who read `name`; `send`, those who do not send `name`; `route`, all. */
  reach: z.strictObject({ kind: z.enum(['route', 'field', 'send']), name: z.string().max(400).nullable() }),
  /** Calls in code that have to change, and those whose code does not say. */
  inside: Count,
  maybe: Count,
  /** Whether the code was searched for calls of its routes: a route can come into the comparison after the search. */
  isSearched: z.boolean(),
  /** Calls in repositories that the person cannot open. */
  hidden: Count,
  outside: Count,
  calls: z
    .array(ApiInsideCall.pick({ repository: true, file: true, line: true, url: true, routine: true, isSure: true, owners: true }).extend({ route: RouteId, isTouched: z.enum(['yes', 'maybe']) }))
    .max(L.perChange),
  callers: z.array(ApiOutsideCaller.pick({ name: true, calls: true, lastSeen: true, contact: true })).max(L.perChange),
})
export type ApiTouched = z.infer<typeof ApiTouched>

/** What is known of the callers beside a comparison: null while nobody looked or imported, or for somebody who may not see it. */
export const ApiChangeCallers = z.strictObject({
  lookedAt: Timestamp.nullable(),
  period: ApiLogPeriod.nullable(),
  /** For each breaking change of the comparison. */
  changes: z.array(ApiTouched).max(500),
})
export type ApiChangeCallers = z.infer<typeof ApiChangeCallers>

const DocumentParams = z.strictObject({ orgId: Id, documentId: Id })
const PATH = '/api/v1/orgs/:orgId/contracts/:documentId'

export const SPECS_API_CALLER_ROUTES = {
  'specs.apiCallers.get': defineRoute({
    id: 'specs.apiCallers.get',
    method: 'GET',
    path: `${PATH}/callers`,
    params: DocumentParams,
    response: ApiCallers,
    auth: 'session',
    scope: 'org',
  }),
  'specs.apiCallers.look': defineRoute({
    id: 'specs.apiCallers.look',
    method: 'POST',
    path: `${PATH}/callers/look`,
    params: DocumentParams,
    body: LookForCallersBody,
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'org',
  }),
  'specs.apiCallers.importLog': defineRoute({
    id: 'specs.apiCallers.importLog',
    method: 'POST',
    path: `${PATH}/callers/logs`,
    params: DocumentParams,
    query: ImportApiLogQuery,
    response: ApiLogImport,
    auth: 'session',
    scope: 'org',
    maxBodyBytes: L.fileBytes,
    rawBody: { contentTypes: API_LOG_CONTENT_TYPES, timeoutSeconds: 120 },
  }),
  'specs.apiCallers.deleteLog': defineRoute({
    id: 'specs.apiCallers.deleteLog',
    method: 'DELETE',
    path: `${PATH}/callers/logs/:logId`,
    params: DocumentParams.extend({ logId: Id }),
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'org',
  }),
  'specs.apiCallers.add': defineRoute({
    id: 'specs.apiCallers.add',
    method: 'POST',
    path: `${PATH}/callers/by-hand`,
    params: DocumentParams,
    body: SetApiCallerBody,
    response: ApiCallerByHand,
    status: 201,
    idempotency: 'supported',
    auth: 'session',
    scope: 'org',
  }),
  'specs.apiCallers.change': defineRoute({
    id: 'specs.apiCallers.change',
    method: 'PUT',
    path: `${PATH}/callers/by-hand/:callerId`,
    params: DocumentParams.extend({ callerId: Id }),
    body: ChangeApiCallerBody,
    response: ApiCallerByHand,
    auth: 'session',
    scope: 'org',
  }),
  'specs.apiCallers.remove': defineRoute({
    id: 'specs.apiCallers.remove',
    method: 'DELETE',
    path: `${PATH}/callers/by-hand/:callerId`,
    params: DocumentParams.extend({ callerId: Id }),
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'org',
  }),
  'specs.apiCallers.setPlan': defineRoute({
    id: 'specs.apiCallers.setPlan',
    method: 'PUT',
    path: `${PATH}/plan`,
    params: DocumentParams,
    body: SetApiChangePlanBody,
    response: ApiChangePlan,
    auth: 'session',
    scope: 'org',
  }),
  'specs.apiCallers.deletePlan': defineRoute({
    id: 'specs.apiCallers.deletePlan',
    method: 'DELETE',
    path: `${PATH}/plan`,
    params: DocumentParams,
    response: z.undefined(),
    status: 204,
    auth: 'session',
    scope: 'org',
  }),
} as const
