/**
 * DBR-2 (#1009): configuration tables of a customer's database as evidence for rules (docs/specs/config-tables.md): the
 * code says "read the limit from T_LIMITS", and the limit itself is a row.
 *
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/config-tables                     specs.configTables.list        specs.project.view
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/config-tables/check               specs.configTables.check       specs.document.edit (stores nothing)
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/config-tables                     specs.configTables.create      specs.document.edit (201; Idempotency-Key)
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/config-tables/candidates          specs.configTables.candidates  specs.project.view
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/config-tables/:tableId            specs.configTables.get         specs.project.view
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/config-tables/:tableId/imports    specs.configTables.import      specs.document.edit (201; Idempotency-Key)
 * DELETE /api/v1/orgs/:orgId/spec-projects/:projectId/config-tables/:tableId            specs.configTables.remove      specs.document.edit
 *
 * A person exports a small table (CSV or Excel) and uploads it with its name, its system and the day of the export. The
 * file goes with each request and is not kept. `check` reads it and says what would be stored: which columns hold personal
 * data or secrets (`leave`), which columns tell the rows apart, and, of a table that is here already, what is different.
 * What a person leaves out is never stored; single personal data and secrets in other cells are hidden.
 *
 * A row is found again by its key: the values of the columns that tell the rows apart. One cell is a source of a rule
 * (`specs.sources.create`, kind `config_row`). A second import that has another value in that cell, or no such row, makes
 * the source one to check (`specs.sources.toCheck`), and no other.
 *
 * `candidates`: tables that the code reads and never writes, or whose names and columns look like settings, from the code
 * graph on the project's agent machine, each with a `select` statement that a person can run.
 *
 * Everybody with a role on the project reads the tables. While the kill switch `specs.config_tables` is off, every route
 * here answers 403 `feature_disabled`; sources that name a row stay, and no change of one is shown.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { PERSONAL_DATA_KINDS, PersonalDataReason } from './personal-data.ts'
import { CODE_NOT_ANSWERED, CODE_USES_LIMITS } from './specs-code-uses.ts'

export const CONFIG_TABLE_LIMITS = {
  /** Tables of one project. */
  perProject: 200,
  /** Of one table: a larger one holds data, not settings. */
  rows: 5000,
  columns: 100,
  /** Columns that together tell the rows apart. */
  keyColumns: 5,
  nameChars: 200,
  systemChars: 100,
  columnChars: 200,
  /** Of one cell. */
  cellChars: 1000,
  /** Characters of all cells that are stored. */
  tableChars: 4_000_000,
  /** The file that is uploaded. */
  fileBytes: 5 * 1024 * 1024,
  fileNameChars: 300,
  sheets: 200,
  /** Rows that a check shows, and rows of one page. */
  sampleRows: 5,
  page: 100,
  searchChars: 200,
  /** Rows that an import names as added, changed or gone, and the characters of their values; kept of the newest imports. */
  changes: 200,
  changeChars: 100_000,
  importsWithChanges: 10,
  /** Imports that are listed; older ones are forgotten. */
  imports: 100,
  /** Tables that the code makes look like settings. */
  candidates: 50,
  /** Files that one person has read, a minute. */
  filesPerMinute: 20,
} as const

const L = CONFIG_TABLE_LIMITS
const count = z.number().int().min(0)

const Word = (max: number) => z.string().trim().min(1).max(max).refine((value) => !/\p{Cc}/u.test(value), 'must be one line')
/** A day, `2027-03-03`. */
export const ConfigTableDay = z.iso.date()
const Cell = z.string().max(L.cellChars)
const Column = z.string().max(L.columnChars)
const NewColumn = Word(L.columnChars)

/** Why a file was refused (422 `config_table_refused`, `details.reason`). */
export const CONFIG_TABLE_REFUSALS = [
  /** Neither CSV nor Excel, or damaged, or locked with a password. */
  'unreadable',
  /** An `.xls` of old Excel: save it as `.xlsx`. */
  'old_excel',
  /** The workbook has no such sheet. */
  'no_sheet',
  'empty',
  /** A heading row and no row below it. */
  'no_rows',
  'one_column',
  'too_many_rows',
  'too_many_columns',
  'too_large',
  /** A cell has more characters than one may (`row`, `column`). */
  'cell_too_long',
  /** Two columns have one name (`column`). */
  'column_twice',
  'column_unknown',
  /** No column would stay beside those that tell the rows apart. */
  'nothing_left',
  /** A column that tells the rows apart is not in the file any more, or was left out. */
  'key_missing',
  /** A row has nothing in a column that tells the rows apart (`rows`). */
  'key_empty',
  /** The columns chosen do not tell these rows apart (`rows`). */
  'key_not_unique',
  /** Personal data or secrets that may not be kept (`columns`). */
  'must_leave_out',
  /** Personal data is kept only with a reason. */
  'reason_missing',
  /** The day of the export is before that of the last import (`takenOn`), or in the future. */
  'older',
  'future',
] as const
export type ConfigTableRefusal = (typeof CONFIG_TABLE_REFUSALS)[number]

/** The uploaded file: a CSV or `.xlsx` file as base64. */
export const ConfigTableFile = z.strictObject({
  name: Word(L.fileNameChars),
  content: z.base64().min(1).max(Math.ceil(L.fileBytes / 3) * 4),
})
export type ConfigTableFile = z.infer<typeof ConfigTableFile>

const Sheet = z.string().min(1).max(200)

export const CheckConfigTableBody = z.strictObject({
  file: ConfigTableFile,
  /** Of a workbook with several sheets; without it the first one that holds something. */
  sheet: Sheet.optional(),
  /** The table that is imported again: its columns and the ones left out before are chosen the same. */
  tableId: Id.optional(),
})
export type CheckConfigTableBody = z.infer<typeof CheckConfigTableBody>

/** What was found in a column: a kind of personal data, or `secret`. */
export const CONFIG_COLUMN_FINDS = [...PERSONAL_DATA_KINDS, 'secret'] as const
export type ConfigColumnFind = (typeof CONFIG_COLUMN_FINDS)[number]

export const CheckedConfigColumn = z.strictObject({
  name: Column,
  /** Rows that have something in it. */
  filled: count,
  /** Why it seems to hold personal data or secrets, and in how many rows; null when it does not. */
  found: z.strictObject({ kind: z.enum(CONFIG_COLUMN_FINDS), rows: count }).nullable(),
  /** Whether it is left out unless a person decides otherwise. */
  leave: z.boolean(),
  /** A person may keep it, with a reason. */
  mayKeep: z.boolean(),
  /** The first values, credentials and personal data hidden; none of a column that is left out. */
  sample: z.array(Cell).max(L.sampleRows),
})
export type CheckedConfigColumn = z.infer<typeof CheckedConfigColumn>

export const CheckedConfigTable = z.strictObject({
  /** The sheets that hold something; empty for a CSV file. */
  sheets: z.array(Sheet).max(L.sheets),
  sheet: Sheet.nullable(),
  rows: count,
  columns: z.array(CheckedConfigColumn).max(L.columns),
  /** The columns that tell the rows apart: of a table that is here already its own, otherwise the fewest that do; empty when none do. */
  key: z.array(Column).max(L.keyColumns),
  /** Single values in other columns that are hidden when the table is stored: personal data and secrets. */
  hidden: count,
})
export type CheckedConfigTable = z.infer<typeof CheckedConfigTable>

const Choice = {
  file: ConfigTableFile,
  sheet: Sheet.optional(),
  /** Columns that are not stored. */
  leaveOut: z.array(Column).max(L.columns).default([]),
  /** Why columns with personal data stay, where the organisation's rule lets a person decide. */
  keepReason: PersonalDataReason.optional(),
  /** The day the table was exported on. */
  takenOn: ConfigTableDay,
}

export const CreateConfigTableBody = z.strictObject({
  ...Choice,
  /** As the database calls it: `T_LIMITS`. */
  name: Word(L.nameChars),
  /** The system it is from: `ERP, production`. */
  system: Word(L.systemChars).optional(),
  key: z.array(NewColumn).min(1).max(L.keyColumns),
})
export type CreateConfigTableBody = z.input<typeof CreateConfigTableBody>

export const ImportConfigTableBody = z.strictObject({
  ...Choice,
  /** The version that the person saw: when there is a newer one the import is refused (409 `changed_meanwhile`). */
  version: z.number().int().min(1),
})
export type ImportConfigTableBody = z.input<typeof ImportConfigTableBody>

export const ConfigTable = z.strictObject({
  id: Id,
  name: z.string().max(L.nameChars),
  system: z.string().max(L.systemChars).nullable(),
  /** Counts its imports. */
  version: z.number().int().min(1),
  /** The day of the export that counts. */
  takenOn: ConfigTableDay,
  importedAt: Timestamp,
  importedBy: z.strictObject({ id: Id, name: z.string().max(200).nullable() }).nullable(),
  columns: z.array(Column).max(L.columns),
  key: z.array(Column).max(L.keyColumns),
  /** The names of the columns that were not stored. */
  leftOut: z.array(Column).max(L.columns),
  rows: count,
  /** Requirements that rest on a cell of it, and how many of these cells have another value now or are gone. */
  sources: count,
  toCheck: count,
})
export type ConfigTable = z.infer<typeof ConfigTable>

export const CONFIG_TABLE_ACTIONS = ['import', 'remove'] as const
export const ConfigTables = z.strictObject({
  items: z.array(ConfigTable).max(L.perProject),
  allowed: z.array(z.enum(CONFIG_TABLE_ACTIONS)).max(CONFIG_TABLE_ACTIONS.length),
})
export type ConfigTables = z.infer<typeof ConfigTables>

export const ConfigTableRow = z.strictObject({
  /** By the table's columns. */
  cells: z.array(Cell).max(L.columns),
  /** Requirements that rest on a cell of this row. */
  sources: count,
})
export type ConfigTableRow = z.infer<typeof ConfigTableRow>

/** A row that an import added, changed or took away. */
export const ConfigTableChange = z.strictObject({
  what: z.enum(['added', 'changed', 'gone']),
  /** The values of the columns that tell the rows apart, in their order. */
  key: z.array(Cell).max(L.keyColumns),
  /** Of a changed one: the cells that are different; `was` null for a column that is new, `now` null for one that is gone. */
  cells: z.array(z.strictObject({ column: Column, was: Cell.nullable(), now: Cell.nullable() })).max(L.columns * 2),
})
export type ConfigTableChange = z.infer<typeof ConfigTableChange>

export const ConfigTableImport = z.strictObject({
  version: z.number().int().min(1),
  takenOn: ConfigTableDay,
  importedAt: Timestamp,
  importedBy: z.strictObject({ id: Id, name: z.string().max(200).nullable() }).nullable(),
  rows: count,
  /** Null of the first import. */
  added: count.nullable(),
  changed: count.nullable(),
  gone: count.nullable(),
  /** The first of them, of the newest imports. */
  changes: z.array(ConfigTableChange).max(L.changes),
  /** Why columns with personal data were kept. */
  keepReason: z.string().max(1000).nullable(),
})
export type ConfigTableImport = z.infer<typeof ConfigTableImport>

export const GetConfigTableQuery = z.strictObject({
  /** Rows that hold these words in one of their cells. */
  search: z.string().trim().max(L.searchChars).optional(),
  offset: z.coerce.number().int().min(0).max(L.rows).default(0),
})
export type GetConfigTableQuery = z.input<typeof GetConfigTableQuery>

export const ConfigTableDetail = z.strictObject({
  table: ConfigTable,
  /** One page of the rows, in the order of the file. */
  rows: z.array(ConfigTableRow).max(L.page),
  /** All rows that the words find. */
  total: count,
  /** The newest first. */
  imports: z.array(ConfigTableImport).max(L.imports),
  allowed: z.array(z.enum(CONFIG_TABLE_ACTIONS)).max(CONFIG_TABLE_ACTIONS.length),
})
export type ConfigTableDetail = z.infer<typeof ConfigTableDetail>

export const ConfigTableImported = z.strictObject({
  table: ConfigTable,
  import: ConfigTableImport,
  /** Requirements whose cell has another value now, or is gone. */
  sourcesChanged: count,
})
export type ConfigTableImported = z.infer<typeof ConfigTableImported>

/** Why a table looks like one of settings. */
export const CONFIG_CANDIDATE_REASONS = ['never_written', 'name', 'columns'] as const
export type ConfigCandidateReason = (typeof CONFIG_CANDIDATE_REASONS)[number]

export const ConfigTableCandidate = z.strictObject({
  name: z.string().max(CODE_USES_LIMITS.nameChars),
  why: z.array(z.enum(CONFIG_CANDIDATE_REASONS)).min(1).max(CONFIG_CANDIDATE_REASONS.length),
  /** Where a file of the repository makes it; null when none does. */
  made: z.strictObject({ file: z.string().max(CODE_USES_LIMITS.fileChars), line: count, url: z.string().max(2048).nullable() }).nullable(),
  /** Its columns, where a file says them. */
  columns: z.array(Column).max(L.columns),
  /** Pieces of code that read it, tests left out, and the first ones. */
  readers: count,
  readBy: z.array(z.strictObject({ name: z.string().max(CODE_USES_LIMITS.nameChars), file: z.string().max(CODE_USES_LIMITS.fileChars), line: count, url: z.string().max(2048).nullable() })).max(3),
  /** For a person to run. Columns that seem to hold personal data or secrets are not in it (`without`). */
  select: z.string().max(20_000),
  without: z.array(Column).max(L.columns),
  /** The table of the project that has this name. */
  tableId: Id.nullable(),
})
export type ConfigTableCandidate = z.infer<typeof ConfigTableCandidate>

export const ConfigTableCandidates = z.discriminatedUnion('state', [
  z.strictObject({
    state: z.literal('answered'),
    /** The code graph that says so is of this commit. */
    commit: z.string().max(64).nullable(),
    /** Tables that the code names or makes. */
    tables: count,
    items: z.array(ConfigTableCandidate).max(L.candidates),
    /** More than the ones listed. */
    more: count,
  }),
  ...CODE_NOT_ANSWERED,
])
export type ConfigTableCandidates = z.infer<typeof ConfigTableCandidates>

/** One value of a configuration table with the day of its export. */
const ConfigValue = z.strictObject({ value: Cell, takenOn: ConfigTableDay, version: z.number().int().min(1) })

/** The cell that a source of the kind `config_row` names. */
export const RequirementSourceConfigRow = z.strictObject({
  tableId: Id,
  table: z.string().max(L.nameChars),
  system: z.string().max(L.systemChars).nullable(),
  /** Somebody took the table off the project: what was read stays. */
  removed: z.boolean(),
  key: z.array(z.strictObject({ column: Column, value: Cell })).max(L.keyColumns),
  column: Column,
  /** What the place rests on. */
  seen: ConfigValue,
  state: z.enum(['same', 'changed', 'gone']),
  /** Of a `changed` one. */
  now: ConfigValue.nullable(),
  /** The day of the last export, which holds the value of `seen` still (`same`), the one of `now`, or no such row or column. */
  lastTakenOn: ConfigTableDay,
  changedAt: Timestamp.nullable(),
})
export type RequirementSourceConfigRow = z.infer<typeof RequirementSourceConfigRow>

const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const TableParams = ProjectParams.extend({ tableId: Id })
const base = '/api/v1/orgs/:orgId/spec-projects/:projectId/config-tables'
const own = { auth: 'session', scope: 'org' } as const
const BODY_BYTES = Math.ceil(L.fileBytes / 3) * 4 + 256 * 1024

export const SPECS_CONFIG_TABLE_ROUTES = {
  'specs.configTables.list': defineRoute({ ...own, id: 'specs.configTables.list', method: 'GET', path: base, params: ProjectParams, response: ConfigTables }),
  'specs.configTables.check': defineRoute({ ...own, id: 'specs.configTables.check', method: 'POST', path: `${base}/check`, params: ProjectParams, body: CheckConfigTableBody, response: CheckedConfigTable, maxBodyBytes: BODY_BYTES }),
  'specs.configTables.create': defineRoute({ ...own, id: 'specs.configTables.create', method: 'POST', path: base, params: ProjectParams, body: CreateConfigTableBody, response: ConfigTableImported, status: 201, idempotency: 'supported', maxBodyBytes: BODY_BYTES }),
  /** `repository`: one of the project's connections. */
  'specs.configTables.candidates': defineRoute({ ...own, id: 'specs.configTables.candidates', method: 'GET', path: `${base}/candidates`, params: ProjectParams, query: z.strictObject({ repository: Id }), response: ConfigTableCandidates }),
  'specs.configTables.get': defineRoute({ ...own, id: 'specs.configTables.get', method: 'GET', path: `${base}/:tableId`, params: TableParams, query: GetConfigTableQuery, response: ConfigTableDetail }),
  'specs.configTables.import': defineRoute({ ...own, id: 'specs.configTables.import', method: 'POST', path: `${base}/:tableId/imports`, params: TableParams, body: ImportConfigTableBody, response: ConfigTableImported, status: 201, idempotency: 'supported', maxBodyBytes: BODY_BYTES }),
  /** Sources that name a row of it stay, with what was read last. */
  'specs.configTables.remove': defineRoute({ ...own, id: 'specs.configTables.remove', method: 'DELETE', path: `${base}/:tableId`, params: TableParams, response: z.undefined(), status: 204 }),
} as const
