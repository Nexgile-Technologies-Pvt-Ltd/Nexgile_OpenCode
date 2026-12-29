/**
 * DBR-8 (#1019): code that is probably never used (docs/specs/unused-code.md): what nothing in the code uses, confirmed by lists of
 * what production called.
 *
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/unused-code                    specs.unusedCode.get         specs.project.view
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/unused-code/look               specs.unusedCode.look        specs.document.edit (asks the project's agent machine)
 * PUT    /api/v1/orgs/:orgId/spec-projects/:projectId/unused-code/kept               specs.unusedCode.keep        specs.document.edit
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/unused-code/lists/check        specs.unusedCode.checkList   specs.document.edit (stores nothing)
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/unused-code/lists              specs.unusedCode.importList  specs.document.edit (201; Idempotency-Key)
 * DELETE /api/v1/orgs/:orgId/spec-projects/:projectId/unused-code/lists/:listId      specs.unusedCode.removeList  specs.document.edit
 *
 * `look` asks the code graph on the project's agent machine for the code of one repository that nothing uses, and keeps the answer,
 * so that everything else is answered without the machine. A list of calls (from an access log, a gateway, a scheduler or a
 * mainframe's usage records) or a coverage file of production says what ran in a period. With both, a piece of code is
 *
 * - `used`: a list has seen it; - `not_seen`: a list that would have it has not seen it; - `candidate`: nothing in the code uses
 *   it, and no list says anything; - `probably_unused`: nothing in the code uses it, and no list has seen it.
 *
 * The scope of a run of reverse engineering leaves out the files in which everything is `probably_unused`, unless a person put the
 * code back (`keep`). A period of less than 13 months is `short`: what runs once a year may not be in it.
 *
 * While the kill switch `specs.unused_code` is off every route here answers 403 `feature_disabled`, and nothing is left out.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Timestamp } from './common.ts'
import { CODE_NOT_ANSWERED, CODE_USES_LIMITS } from './specs-code-uses.ts'

export const UNUSED_CODE_LIMITS = {
  /** Lists of one project: one for each month and system fits. */
  lists: 100,
  /** Names of one list. */
  entries: 50_000,
  nameChars: 500,
  listNameChars: 100,
  fileBytes: 10 * 1024 * 1024,
  fileNameChars: 300,
  sheets: 200,
  /** Names that a check shows. */
  sample: 5,
  /** Services that a list names. */
  listServices: 3,
  /** Pieces of code of one page. */
  page: 50,
  searchChars: 200,
  /** Pieces of code that one look finds, that have their name somewhere, and that a list of calls can name. */
  found: 2_000,
  named: 100,
  startable: 3_000,
  /** Pieces of code that people put back, of one repository. */
  kept: 2_000,
  /** A shorter period may not have what runs once a year. */
  wholeYearMonths: 13,
  /** Files that one person has read, a minute. */
  filesPerMinute: 20,
} as const

const L = UNUSED_CODE_LIMITS
const count = z.number().int().min(0)
const Day = z.iso.date()
const Word = (max: number) => z.string().trim().min(1).max(max).refine((value) => !/\p{Cc}/u.test(value), 'must be one line')
const CodeName = z.string().max(CODE_USES_LIMITS.nameChars)
const File = z.string().max(CODE_USES_LIMITS.fileChars)
const Url = z.string().max(2048).nullable()
const Who = z.strictObject({ id: Id, name: z.string().max(200).nullable() }).nullable()

/** What a list names: addresses of an API or of pages; programs, jobs and scripts; routines of a database; or the files and functions that production ran. */
export const USAGE_LIST_KINDS = ['routes', 'programs', 'routines', 'coverage'] as const
export type UsageListKind = (typeof USAGE_LIST_KINDS)[number]
export const USAGE_LIST_FORMATS = ['table', 'lcov', 'cobertura', 'jacoco'] as const
export type UsageListFormat = (typeof USAGE_LIST_FORMATS)[number]

/** Why a file was refused (422 `usage_list_refused`, `details.reason`). */
export const USAGE_LIST_REFUSALS = [
  /** None of the formats, or damaged. */
  'unreadable',
  /** An `.xls` of old Excel: save it as `.xlsx`. */
  'old_excel',
  /** The workbook has a password. */
  'locked',
  'no_sheet',
  'empty',
  'too_large',
  /** More names than one list may have (`count`, `max`). */
  'too_many_names',
  /** No column holds the names, or none the number of calls. */
  'no_name',
  'no_calls',
  /** Cells of the column of calls that are no number (`rows`). */
  'calls_unread',
  /** A coverage file was imported as a list of calls, or the other way round. */
  'other_kind',
  /** The last day is before the first one, or in the future. */
  'period',
  'future',
] as const
export type UsageListRefusal = (typeof USAGE_LIST_REFUSALS)[number]

/** The uploaded file as base64: CSV or `.xlsx`, LCOV, or the XML of Cobertura or JaCoCo. It is not kept. */
export const UsageListFile = z.strictObject({
  name: Word(L.fileNameChars).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE }),
  content: z.base64().min(1).max(Math.ceil(L.fileBytes / 3) * 4),
})
export type UsageListFile = z.infer<typeof UsageListFile>
const Sheet = z.string().min(1).max(200)

export const CheckUsageListBody = z.strictObject({ file: UsageListFile, sheet: Sheet.optional() })
export type CheckUsageListBody = z.infer<typeof CheckUsageListBody>

export const UsageSample = z.strictObject({ name: z.string().max(L.nameChars), file: File.nullable(), calls: count })
export const CheckedUsageList = z.strictObject({
  format: z.enum(USAGE_LIST_FORMATS),
  /** The sheets that hold something; empty for any other file. */
  sheets: z.array(Sheet).max(L.sheets),
  sheet: Sheet.nullable(),
  /** What it seems to name; null when that is not plain. */
  kind: z.enum(USAGE_LIST_KINDS).nullable(),
  /** Its names, and those that were called. */
  entries: count,
  seen: count,
  /** Names that are not taken over, since they hold personal data. */
  dropped: count,
  sample: z.array(UsageSample).max(L.sample),
  /** Days that the file itself says its period is; null when it says none. */
  from: Day.nullable(),
  to: Day.nullable(),
})
export type CheckedUsageList = z.infer<typeof CheckedUsageList>

export const ImportUsageListBody = z.strictObject({
  file: UsageListFile,
  sheet: Sheet.optional(),
  /** Where it is from: `Gateway, production`. */
  name: Word(L.listNameChars).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE }),
  kind: z.enum(USAGE_LIST_KINDS),
  /** The first and the last day that it counts. */
  from: Day,
  to: Day,
})
export type ImportUsageListBody = z.input<typeof ImportUsageListBody>

export const UsageList = z.strictObject({
  id: Id,
  name: z.string().max(L.listNameChars),
  kind: z.enum(USAGE_LIST_KINDS),
  format: z.enum(USAGE_LIST_FORMATS),
  from: Day,
  to: Day,
  /** The period is less than 13 months: what runs once a year may not be in it. */
  short: z.boolean(),
  entries: count,
  seen: count,
  /**
   * How many of its names are in the repository that was asked about; null without a look at one. A list of which no name is there
   * is of another system, and says nothing about this one.
   */
  matched: count.nullable(),
  /**
   * Of addresses, where the repository has routes of more than one service (a folder with a build file of its own): the first of the
   * services that the list knows (`''`: the root), how many they are, and of how many others it says nothing. Null otherwise.
   */
  services: z.strictObject({ known: z.array(z.string().max(1_000)).max(L.listServices), knownTotal: count, others: count }).nullable(),
  importedAt: Timestamp,
  importedBy: Who,
})
export type UsageList = z.infer<typeof UsageList>

/** Why nothing in the code seems to use it. */
export const UNUSED_CODE_REASONS = ['nothing_uses', 'open_unused', 'only_unused', 'only_tests', 'file_alone', 'never_sent', 'started_outside'] as const
export type UnusedCodeReason = (typeof UNUSED_CODE_REASONS)[number]

export const UNUSED_CODE_CLASSES = ['probably_unused', 'candidate', 'not_seen', 'used'] as const
export type UnusedCodeClass = (typeof UNUSED_CODE_CLASSES)[number]

export const UnusedCodeItem = z.strictObject({
  name: CodeName,
  what: z.string().max(40),
  /** The package or class around it. */
  in: CodeName.nullable(),
  file: File,
  line: count,
  url: Url,
  /** Null of what the code uses, or what is started from outside. */
  lines: count.nullable(),
  /** Why nothing in the code uses it, null of what something uses; `by`: of `only_unused`, what uses it. */
  why: z.enum(UNUSED_CODE_REASONS).nullable(),
  by: CodeName.nullable(),
  /** The handler of a route. */
  runs: z.strictObject({ name: CodeName, file: File, line: count, url: Url }).nullable(),
  class: z.enum(UNUSED_CODE_CLASSES),
  /** The calls that lists have seen, and the first of these lists. */
  seen: z.strictObject({ calls: count, list: z.string().max(L.listNameChars) }).nullable(),
  /** The longest time without a gap in which no list has seen it. */
  notSeen: z.strictObject({ from: Day, to: Day, short: z.boolean() }).nullable(),
  /** Its file holds nothing else than what is probably unused, so a run leaves the file out. */
  leftOut: z.boolean(),
  /** Somebody put it back. */
  kept: z.strictObject({ by: Who, at: Timestamp }).nullable(),
})
export type UnusedCodeItem = z.infer<typeof UnusedCodeItem>

export const UNUSED_CODE_VIEWS = ['probably_unused', 'candidate', 'not_seen', 'used', 'kept'] as const
export type UnusedCodeView = (typeof UNUSED_CODE_VIEWS)[number]

export const GetUnusedCodeQuery = z.strictObject({
  /** One of the project's connections; the first one without it. */
  repository: Id.optional(),
  view: z.enum(UNUSED_CODE_VIEWS).default('probably_unused'),
  /** Words that the name or the file has. */
  search: z.string().trim().max(L.searchChars).optional(),
  offset: z.coerce.number().int().min(0).max(L.found + L.startable).default(0),
})
export type GetUnusedCodeQuery = z.input<typeof GetUnusedCodeQuery>

export const UNUSED_CODE_ACTIONS = ['look', 'import', 'keep'] as const

/** What the last look at a repository found. */
export const UnusedCodeLook = z.strictObject({
  commit: z.string().max(64).nullable(),
  at: Timestamp,
  by: Who,
  files: count,
  /** Not every file was looked through, or the lists have more. */
  cut: z.boolean(),
  /**
   * What no code calls, but whose name stands somewhere, such as in a table's data: not claimed. `at` null: in a file that is not named.
   * `at.name`: the name that stands there, when it is not the thing's own, such as a routine that a listed file declares.
   */
  named: z.array(z.strictObject({ name: CodeName, what: z.string().max(40), in: CodeName.nullable(), file: File, line: count, url: Url, at: z.strictObject({ file: File, line: count, url: Url, name: CodeName.optional() }).nullable() })).max(L.named),
  namedTotal: count,
})
export type UnusedCodeLook = z.infer<typeof UnusedCodeLook>

export const UnusedCode = z.strictObject({
  /** The repository that the rest is about; null when none is connected. */
  repository: z.strictObject({ id: Id, fullName: z.string().max(500) }).nullable(),
  /** Null before the first look. */
  look: UnusedCodeLook.nullable(),
  lists: z.array(UsageList).max(L.lists),
  counts: z.strictObject({ probably_unused: count, candidate: count, not_seen: count, used: count, kept: count }),
  /** What a run leaves out: files in which everything is probably unused, and their lines. */
  leftOut: z.strictObject({ files: count, lines: count }),
  /** A run leaves something out by a period that is short. */
  short: z.boolean(),
  /** One page of the view, by folder. */
  items: z.array(UnusedCodeItem).max(L.page),
  total: count,
  allowed: z.array(z.enum(UNUSED_CODE_ACTIONS)).max(UNUSED_CODE_ACTIONS.length),
})
export type UnusedCode = z.infer<typeof UnusedCode>

/** What came of a look: how much nothing uses, that a large repository is still being looked through (ask again), or why there is no answer. */
export const UnusedCodeLooked = z.discriminatedUnion('state', [
  z.strictObject({ state: z.literal('answered'), commit: z.string().max(64).nullable(), found: count }),
  z.strictObject({ state: z.literal('looking') }),
  ...CODE_NOT_ANSWERED,
])
export type UnusedCodeLooked = z.infer<typeof UnusedCodeLooked>

export const KeepUnusedCodeBody = z.strictObject({
  repository: Id,
  file: z.string().min(1).max(CODE_USES_LIMITS.fileChars),
  name: z.string().min(1).max(CODE_USES_LIMITS.nameChars),
  in: z.string().min(1).max(CODE_USES_LIMITS.nameChars).nullable(),
  /** False: it is left out again. */
  kept: z.boolean(),
})
export type KeepUnusedCodeBody = z.infer<typeof KeepUnusedCodeBody>

const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const base = '/api/v1/orgs/:orgId/spec-projects/:projectId/unused-code'
const own = { auth: 'session', scope: 'org' } as const
const BODY_BYTES = Math.ceil(L.fileBytes / 3) * 4 + 64 * 1024

export const SPECS_UNUSED_CODE_ROUTES = {
  'specs.unusedCode.get': defineRoute({ ...own, id: 'specs.unusedCode.get', method: 'GET', path: base, params: ProjectParams, query: GetUnusedCodeQuery, response: UnusedCode }),
  'specs.unusedCode.look': defineRoute({ ...own, id: 'specs.unusedCode.look', method: 'POST', path: `${base}/look`, params: ProjectParams, body: z.strictObject({ repository: Id }), response: UnusedCodeLooked }),
  'specs.unusedCode.keep': defineRoute({ ...own, id: 'specs.unusedCode.keep', method: 'PUT', path: `${base}/kept`, params: ProjectParams, body: KeepUnusedCodeBody, response: z.undefined(), status: 204 }),
  'specs.unusedCode.checkList': defineRoute({ ...own, id: 'specs.unusedCode.checkList', method: 'POST', path: `${base}/lists/check`, params: ProjectParams, body: CheckUsageListBody, response: CheckedUsageList, maxBodyBytes: BODY_BYTES }),
  'specs.unusedCode.importList': defineRoute({ ...own, id: 'specs.unusedCode.importList', method: 'POST', path: `${base}/lists`, params: ProjectParams, body: ImportUsageListBody, response: UsageList, status: 201, idempotency: 'supported', maxBodyBytes: BODY_BYTES }),
  'specs.unusedCode.removeList': defineRoute({ ...own, id: 'specs.unusedCode.removeList', method: 'DELETE', path: `${base}/lists/:listId`, params: ProjectParams.extend({ listId: Id }), response: z.undefined(), status: 204 }),
} as const
