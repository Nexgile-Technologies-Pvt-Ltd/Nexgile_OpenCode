/**
 * DBR-2 (#1009): configuration tables of a customer's database as evidence for rules (docs/specs/config-tables.md): the
 * code says "read the limit from T_LIMITS", and the limit itself is a row.
 *
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/config-tables                     specs.configTables.list        specs.project.view
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/config-tables/check               specs.configTables.check       specs.document.edit (stores nothing)
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/config-tables                     specs.configTables.create      specs.document.edit (201; Idempotency-Key)
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/config-tables/candidates          specs.configTables.candidates  specs.project.view
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/config-tables/:tableId            specs.configTables.get         specs.project.view
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/config-tables/:tableId/flags      specs.configTables.flags       specs.project.view
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/config-tables/:tableId/reads      specs.configTables.flagReads   specs.project.view
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/config-tables/:tableId/jobs       specs.configTables.jobs        specs.project.view
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/config-tables/:tableId/jobs/code  specs.configTables.jobsCode    specs.project.view
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/config-tables/:tableId/jobs/document      specs.configTables.jobsDocument      specs.document.edit
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/config-tables/:tableId/jobs/measurements  specs.configTables.jobsMeasurements  specs.document.edit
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
 * A table of the kind `flags` (DBR-5, docs/specs/feature-flags.md) says which feature flags are on: five columns, a row for
 * each flag and environment, from a table or JSON. `flags` answers each with its states, the path that customers go through
 * and the rules that name it; `flagReads` where the code of a repository reads each.
 *
 * A table of the kind `jobs` (DBR-6, docs/specs/batch-jobs.md) is the plan of a night batch: eleven columns, a row for each job,
 * from a table, JSON or the export of a scheduler. `jobs` answers its order, its chains and its circles; `jobsCode` compares it
 * with what the jobs read and write in the code of a repository; `jobsDocument` writes the map as a system design document, or
 * suggests in it what is different since; `jobsMeasurements` hands its durations and latest ends to the measurements. While the
 * kill switch `specs.job_plans` is off, no plan is imported and these four answer 403.
 *
 * Everybody with a role on the project reads the tables. While the kill switch `specs.config_tables` is off, every route
 * here answers 403 `feature_disabled`; sources that name a row stay, and no change of one is shown.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Timestamp } from './common.ts'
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
  /** Of a list of flags: the characters of a name and of an environment's, and its environments. */
  flagChars: 200,
  environmentChars: 100,
  environments: 50,
  /** Rules that are listed of one flag, and flags of one page. */
  rulesOfFlag: 50,
  flagsPage: 50,
  /** Places of the code that are listed of one flag, and names and places that a report lists. */
  readsOfFlag: 20,
  reportedReads: 100,
  /** Of a plan of batch jobs: the characters of a job's name and of a cell that lists what it waits for. */
  jobChars: 200,
  longCellChars: 10_000,
  /** Jobs of one page, chains and circles that are listed, and lines of each list of what the code says. */
  jobsPage: 100,
  jobChains: 200,
  jobCircles: 50,
  jobFindings: 200,
  /** Files that one person has read, a minute. */
  filesPerMinute: 20,
} as const

const L = CONFIG_TABLE_LIMITS
const count = z.number().int().min(0)

const Word = (max: number) => z.string().trim().min(1).max(max).refine((value) => !/\p{Cc}/u.test(value), 'must be one line')
/** A day, `2027-03-03`. */
export const ConfigTableDay = z.iso.date()
/** A cell of a plan of jobs may list many names. */
const Cell = z.string().max(L.longCellChars)
const Column = z.string().max(L.columnChars)
const NewColumn = Word(L.columnChars)

/** Why a file was refused (422 `config_table_refused`, `details.reason`). */
export const CONFIG_TABLE_REFUSALS = [
  /** Neither CSV nor Excel, or damaged. */
  'unreadable',
  /** An `.xls` of old Excel: save it as `.xlsx`. */
  'old_excel',
  /** The workbook has a password. */
  'locked',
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
  'reason_personal',
  /** The day of the export is before that of the last import (`takenOn`), or in the future. */
  'older',
  'future',
  /** Of a list of flags: no column or field holds their names, or none their states. */
  'flags_no_name',
  'flags_no_state',
  /** More environments than one list may have. */
  'flags_environments',
  /** The file names no environment for some flags, and neither did the person. */
  'flags_which_environment',
  /** The environment that customers use is not in the file (`column`), or was not chosen. */
  'flags_live',
  /** A flag was changed after the day of the export (`takenOn`). */
  'flags_since',
  /** Of a plan of batch jobs: no column or field holds the names of the jobs, or none anything else of them. */
  'jobs_no_name',
  'jobs_nothing_said',
  /** An XML file of another program than those that are read. */
  'jobs_unknown_xml',
  /** The file only adds to the plan (durations, owners), and the plan has none of its jobs. */
  'jobs_none_known',
  /** A plan without this column says nothing of the order (`column`). */
  'jobs_needs_column',
] as const
export type ConfigTableRefusal = (typeof CONFIG_TABLE_REFUSALS)[number]

/** The uploaded file: a CSV or `.xlsx` file as base64. */
export const ConfigTableFile = z.strictObject({
  name: Word(L.fileNameChars).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE }),
  content: z.base64().min(1).max(Math.ceil(L.fileBytes / 3) * 4),
})
export type ConfigTableFile = z.infer<typeof ConfigTableFile>

const Sheet = z.string().min(1).max(200)

/**
 * DBR-5: `settings` a table of a system; `flags` the states of feature flags, a row for each flag and environment. DBR-6:
 * `jobs` the plan of a night batch, a row for each job.
 */
export const CONFIG_TABLE_KINDS = ['settings', 'flags', 'jobs'] as const
export type ConfigTableKind = (typeof CONFIG_TABLE_KINDS)[number]
const Environment = Word(L.environmentChars)

export const CheckConfigTableBody = z.strictObject({
  file: ConfigTableFile,
  /** Of a workbook with several sheets; without it the first one that holds something. */
  sheet: Sheet.optional(),
  /** The table that is imported again: its columns and the ones left out before are chosen the same. */
  tableId: Id.optional(),
  /** The file says the state of feature flags (also JSON). `environment`: of a file that names none. */
  flags: z.strictObject({ environment: Environment.optional() }).optional(),
  /** The file is the plan of batch jobs (also JSON, XML and a crontab). */
  jobs: z.strictObject({}).optional(),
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

/** How the file says the states: a row for each flag and environment, a column for each environment, JSON, or the export of a tool. */
export const CONFIG_FLAGS_FORMATS = ['rows', 'columns', 'json', 'unleash', 'launchdarkly', 'flagd'] as const
export type ConfigFlagsFormat = (typeof CONFIG_FLAGS_FORMATS)[number]

export const CheckedFlags = z.strictObject({
  format: z.enum(CONFIG_FLAGS_FORMATS),
  flags: count,
  environments: z.array(z.string().max(L.environmentChars)).max(L.environments),
  /** Some flags have no environment in the file: the person says which one it is of. */
  needsEnvironment: z.boolean(),
  /** The environments that seem to be the ones that customers use; empty when none does. */
  live: z.array(z.string().max(L.environmentChars)).max(L.environments),
  /** How many rows have each state. */
  states: z.strictObject({ on: count, off: count, share: count, rule: count, unknown: count }),
  /** Days that are not taken over: they can be read in two ways, or are none. */
  unreadDays: count,
})
export type CheckedFlags = z.infer<typeof CheckedFlags>

/** Which program the plan is from, or whether it is a table or JSON with a row for each job. */
export const CONFIG_JOBS_FORMATS = ['table', 'json', 'control_m_xml', 'control_m_json', 'cron', 'task_scheduler'] as const
export type ConfigJobsFormat = (typeof CONFIG_JOBS_FORMATS)[number]
const JobName = z.string().max(L.longCellChars)

export const CheckedJobs = z.strictObject({
  format: z.enum(CONFIG_JOBS_FORMATS),
  jobs: count,
  /** Waits of all jobs, for jobs and for files, and how many chains they make. */
  waits: count,
  chains: count,
  withDuration: count,
  withLatestEnd: count,
  /** Jobs that wait for each other: each waits for the next one, the last for the first. The first of `circlesTotal`. */
  circles: z.array(z.array(JobName).max(20)).max(5),
  circlesTotal: count,
  /** Names that jobs wait for and the plan does not have. */
  unknownWaits: count,
  /** Of a plan that is here already: the file says nothing of the order, and only fills in what it says of the jobs. */
  fills: z.boolean(),
  /** Columns that the file has nothing for and that stay as they were. */
  kept: z.array(Column).max(L.columns),
  /** Jobs of a file that fills in, which the plan does not have: they are left out. `unknownNames`: the first of them. */
  unknownJobs: count,
  unknownNames: z.array(JobName).max(10).default([]),
  /** The first rows or lines with a time or a duration that does not read, and how many there are. */
  unread: z.array(count).max(10),
  unreadTotal: count,
  /** The first columns or fields of the file that nothing is read from, by their names, and how many there are. */
  passedOver: z.array(Column).max(10),
  passedOverTotal: count,
})
export type CheckedJobs = z.infer<typeof CheckedJobs>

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
  /** The columns with numbers of more than 15 digits whose last digits a spreadsheet has dropped: other numbers than the database has. */
  rounded: z.array(Column).max(L.columns),
  /** Of a file of feature flags; null of any other. */
  flags: CheckedFlags.nullable(),
  /** Of a plan of batch jobs; null of any other. */
  jobs: CheckedJobs.nullable(),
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
  /** Of a file of feature flags: the environment of those that the file names none for, and the environments that customers use. */
  flags: z.strictObject({ environment: Environment.optional(), live: z.array(Environment).min(1).max(L.environments) }).optional(),
  /** The file is the plan of batch jobs. */
  jobs: z.strictObject({}).optional(),
}

export const CreateConfigTableBody = z.strictObject({
  ...Choice,
  /** As the database calls it: `T_LIMITS`. */
  name: Word(L.nameChars).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE }),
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
  kind: z.enum(CONFIG_TABLE_KINDS),
  /** Of a list of feature flags: the environments that customers use. */
  live: z.array(z.string().max(L.environmentChars)).max(L.environments),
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

/** The state of a flag in one environment. */
export const FeatureFlagState = z.strictObject({
  environment: z.string().max(L.environmentChars),
  /** Whether customers use this environment. */
  live: z.boolean(),
  state: z.enum(['on', 'off', 'share', 'rule', 'unknown']),
  /** Of a `share`, when the file says it. */
  percent: z.number().min(0).max(100).nullable(),
  /** The day that the file gives; null without one. */
  since: ConfigTableDay.nullable(),
  /** The first export in a row that has this state. */
  seenSince: ConfigTableDay,
  /** What else the file says: whom a rule chooses, or the word that is no state. */
  detail: Cell,
})
export type FeatureFlagState = z.infer<typeof FeatureFlagState>

/** A rule of a feature document that names a flag. */
export const RuleOfFeatureFlag = z.strictObject({
  document: z.strictObject({ id: Id, title: z.string().max(500), name: z.string().max(200) }),
  /** Its id (`REQ-CHK-001`), when it has one. */
  ref: z.string().max(100).nullable(),
  text: z.string().max(500),
  /** False: it stands under the heading Not live. */
  live: z.boolean(),
})
export type RuleOfFeatureFlag = z.infer<typeof RuleOfFeatureFlag>

export const FLAG_LIVE_PATHS = ['on', 'off', 'both', 'unknown'] as const
export type FlagLivePath = (typeof FLAG_LIVE_PATHS)[number]

export const FeatureFlag = z.strictObject({
  name: z.string().max(L.cellChars),
  states: z.array(FeatureFlagState).max(L.environments),
  /** The path of the code that customers go through: with the flag on, with it off, each for a part of them, or not known. */
  livePath: z.enum(FLAG_LIVE_PATHS),
  /** Since when it has one state in every environment, when that is more than 90 days before the export; else null. */
  sameSince: ConfigTableDay.nullable(),
  /** The first of `rulesTotal`. */
  rules: z.array(RuleOfFeatureFlag).max(L.rulesOfFlag),
  rulesTotal: count,
  /** What the last import changed of it: null of the first import. `was` null: new; `now` null: the file does not have it any more. */
  changed: z.array(z.strictObject({ environment: z.string().max(L.cellChars), was: z.string().max(L.cellChars).nullable(), now: z.string().max(L.cellChars).nullable() })).max(2 * L.environments).nullable(),
})
export type FeatureFlag = z.infer<typeof FeatureFlag>

export const FEATURE_FLAG_VIEWS = ['all', 'changed', 'unknown', 'same'] as const
export const ListFeatureFlagsQuery = z.strictObject({
  /** `changed` by the last import, `unknown` for customers, `same` everywhere for more than 90 days. */
  view: z.enum(FEATURE_FLAG_VIEWS).default('all'),
  search: z.string().trim().max(L.searchChars).optional(),
  offset: z.coerce.number().int().min(0).max(L.rows).default(0),
})
export type ListFeatureFlagsQuery = z.input<typeof ListFeatureFlagsQuery>
export const FeatureFlags = z.strictObject({
  /** The import that they are of. */
  version: z.number().int().min(1),
  items: z.array(FeatureFlag).max(L.flagsPage),
  /** Of the view and the words. */
  total: count,
  counts: z.strictObject({ all: count, changed: count, unknown: count, same: count }),
  /** The last import changed more states than are kept of one: some that changed are not under `changed`. */
  changesCut: z.boolean(),
})
export type FeatureFlags = z.infer<typeof FeatureFlags>

// ── a plan of batch jobs ─────────────────────────────────────────────────────

const Clock = z.string().max(5)
const Minutes = z.number().min(0)

export const PlannedBatchJob = z.strictObject({
  /** Its place in the order of the whole plan, from 1. */
  place: count,
  name: JobName,
  /** Times of a day, `22:00`. */
  starts: z.array(Clock).max(1440),
  /** `known` false: the plan has no such job. */
  waitsForJobs: z.array(z.strictObject({ name: JobName, known: z.boolean() })).max(L.longCellChars),
  waitsForFiles: z.array(JobName).max(L.longCellChars),
  calendar: Cell,
  minutes: Minutes.nullable(),
  latestEnd: Clock.nullable(),
  owner: Cell,
  /** `-`: nothing; empty: the plan does not say. */
  runs: Cell,
  group: Cell,
  remarks: Cell,
  /** The number of its chain; null: it waits for no job, and none for it. */
  chain: count.nullable(),
  /** It waits for itself, by itself or through others. */
  inCircle: z.boolean(),
  /** When it ends by the usual durations, at the earliest; null when that cannot be said. */
  ends: Clock.nullable(),
  /** By how many minutes that is after its latest end; null when it is not. */
  lateBy: Minutes.nullable(),
})
export type PlannedBatchJob = z.infer<typeof PlannedBatchJob>

export const BatchJobChain = z.strictObject({
  number: count,
  jobs: count,
  first: JobName,
  last: JobName,
  begins: Clock.nullable(),
  /** The way from job to job that takes the longest: `minutes` null when none of its jobs has a duration, `unknown` how many have none. */
  longest: z.strictObject({ jobs: z.array(JobName).max(100), jobsTotal: count, minutes: Minutes.nullable(), unknown: count }),
})
export type BatchJobChain = z.infer<typeof BatchJobChain>

export const BATCH_JOB_VIEWS = ['all', 'look'] as const
export const ListBatchJobsQuery = z.strictObject({
  /** `look`: in a circle, too late, or waiting for a job that the plan does not have. */
  view: z.enum(BATCH_JOB_VIEWS).default('all'),
  /** The jobs of one chain. */
  chain: z.coerce.number().int().min(1).max(L.rows).optional(),
  search: z.string().trim().max(L.searchChars).optional(),
  offset: z.coerce.number().int().min(0).max(L.rows).default(0),
})
export type ListBatchJobsQuery = z.input<typeof ListBatchJobsQuery>

const MapDocument = z.strictObject({ id: Id, name: z.string().max(200), title: z.string().max(500) })
export const BatchJobs = z.strictObject({
  /** The import that they are of. */
  version: z.number().int().min(1),
  /** In their order. */
  items: z.array(PlannedBatchJob).max(L.jobsPage),
  /** Of the view, the chain and the words. */
  total: count,
  counts: z.strictObject({ all: count, look: count }),
  /** The largest first. */
  chains: z.array(BatchJobChain).max(L.jobChains),
  chainsTotal: count,
  circles: z.array(z.array(JobName).max(100)).max(L.jobCircles),
  circlesTotal: count,
  /** The map that was written of this plan, while it is there. */
  document: MapDocument.nullable(),
  /** The project's connection whose code that map names; null when it was written of the plan alone, or without a map. */
  documentCode: Id.nullable(),
  /** Usual durations and latest ends that can be handed to the measurements; 0 when the person may not. */
  measurable: count,
  /** What the person may do with it. */
  mayWrite: z.boolean(),
})
export type BatchJobs = z.infer<typeof BatchJobs>

const Place = z.strictObject({ name: z.string().max(CODE_USES_LIMITS.nameChars), file: z.string().max(CODE_USES_LIMITS.fileChars), line: count, url: z.string().max(2048).nullable() })
/** Where the code of a repository reads the flags of a list, from the project's agent machine. */
export const FeatureFlagReads = z.discriminatedUnion('state', [
  z.strictObject({
    state: z.literal('answered'),
    commit: z.string().max(64).nullable(),
    /** Every flag of the list, in its order. */
    flags: z.array(
      z.strictObject({
        name: z.string().max(L.cellChars),
        /** As the list says it: `unknown` for one whose state for customers nobody knows. */
        livePath: z.enum(FLAG_LIVE_PATHS),
        /** Places that read it, tests left out, and the first of them; `through` the wrapper function or constant that names it there. */
        reads: count,
        at: z.array(Place.extend({ through: z.string().max(CODE_USES_LIMITS.nameChars).nullable() })).max(L.readsOfFlag),
        tests: count,
        /** A file that is no code and has the name. */
        elsewhere: Place.nullable(),
        /** Places that build a name from parts that this one fits. */
        perhaps: count,
      }),
    ).max(L.rows),
    /** Names that the code reads in the same way and the list does not have. */
    unknown: z.array(z.strictObject({ name: z.string().max(CODE_USES_LIMITS.nameChars), reads: count, at: z.array(Place).max(3) })).max(L.reportedReads),
    unknownTotal: count,
    /** Reads whose name is built while the code runs: `pattern` its fixed parts (`pricing-…`), null without any. */
    unresolved: z.array(Place.extend({ pattern: z.string().max(CODE_USES_LIMITS.nameChars).nullable() })).max(L.reportedReads),
    unresolvedTotal: count,
    /** The functions by which the code asks for a flag. */
    readers: z.array(z.string().max(CODE_USES_LIMITS.nameChars)).max(20),
    /** Not every file was looked through. */
    cut: z.boolean(),
  }),
  ...CODE_NOT_ANSWERED,
])
export type FeatureFlagReads = z.infer<typeof FeatureFlagReads>

const FileName = z.string().max(CODE_USES_LIMITS.nameChars)
const InCode = { file: z.string().max(CODE_USES_LIMITS.fileChars), line: count, url: z.string().max(2048).nullable() }
export const BATCH_FILE_FINDINGS = ['missing', 'both', 'earlier'] as const
/** A plan beside the code of a repository, from the project's agent machine. Each list is the first of its total. */
export const BatchJobsCode = z.discriminatedUnion('state', [
  z.strictObject({
    state: z.literal('answered'),
    commit: z.string().max(64).nullable(),
    /** Jobs of the plan that were found in the code, and those of them whose files are known. */
    found: count,
    withFiles: count,
    /**
     * `missing`: `job` reads what `other` writes, and nothing makes it wait; `both`: both change it, and nothing says which one
     * goes first; `earlier`: `job` reads it and runs before `other`, which writes it.
     */
    findings: z.array(z.strictObject({ what: z.enum(BATCH_FILE_FINDINGS), job: JobName, other: JobName, files: z.array(FileName).max(20), filesTotal: count })).max(L.jobFindings),
    findingsTotal: count,
    /** Jobs of the plan that the code has nothing of; `runs` what was looked for. */
    notInCode: z.array(z.strictObject({ job: JobName, runs: JobName })).max(L.jobFindings),
    notInCodeTotal: count,
    /** Programs that a job of the plan runs, and that the code does not have. */
    noProgram: z.array(z.strictObject({ job: JobName, program: FileName, ...InCode })).max(L.jobFindings),
    noProgramTotal: count,
    /** Jobs of the code that the plan does not have. */
    notInPlan: z.array(z.strictObject({ job: FileName, programs: z.array(FileName).max(20), ...InCode })).max(L.jobFindings),
    notInPlanTotal: count,
    /** Files that a job waits for and no job of the code writes. */
    unknownFiles: z.array(z.strictObject({ job: JobName, files: z.array(JobName).max(20) })).max(L.jobFindings),
    unknownFilesTotal: count,
    /** The code has more jobs or files than are looked at. */
    cut: z.boolean(),
  }),
  ...CODE_NOT_ANSWERED,
])
export type BatchJobsCode = z.infer<typeof BatchJobsCode>

export const WriteJobMapBody = z.strictObject({
  /** The version that the person saw (409 `changed_meanwhile`). */
  version: z.number().int().min(1),
  /** One of the project's connections: the map says what its code says too. Without it the plan alone. */
  repository: Id.optional(),
})
export type WriteJobMapBody = z.infer<typeof WriteJobMapBody>
export const WrittenJobMap = z.strictObject({
  document: MapDocument,
  /** False: it was there already, and has `suggestions` now. */
  created: z.boolean(),
  suggestions: count,
})
export type WrittenJobMap = z.infer<typeof WrittenJobMap>

export const JobMeasurementsImported = z.strictObject({
  /** Names that were handed over; `left`: more than one import may have. */
  names: count,
  left: count,
  /** The same values were there already. */
  already: z.boolean(),
  /** Requirements that need a look because of it. */
  marked: count,
})
export type JobMeasurementsImported = z.infer<typeof JobMeasurementsImported>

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
  /** Of a table of the kind `flags`; 409 `not_flags` for any other. */
  'specs.configTables.flags': defineRoute({ ...own, id: 'specs.configTables.flags', method: 'GET', path: `${base}/:tableId/flags`, params: TableParams, query: ListFeatureFlagsQuery, response: FeatureFlags }),
  /** `repository`: one of the project's connections. */
  'specs.configTables.flagReads': defineRoute({ ...own, id: 'specs.configTables.flagReads', method: 'GET', path: `${base}/:tableId/reads`, params: TableParams, query: z.strictObject({ repository: Id }), response: FeatureFlagReads }),
  /** Of a table of the kind `jobs`; 409 `not_jobs` for any other. */
  'specs.configTables.jobs': defineRoute({ ...own, id: 'specs.configTables.jobs', method: 'GET', path: `${base}/:tableId/jobs`, params: TableParams, query: ListBatchJobsQuery, response: BatchJobs }),
  /** `repository`: one of the project's connections. */
  'specs.configTables.jobsCode': defineRoute({ ...own, id: 'specs.configTables.jobsCode', method: 'GET', path: `${base}/:tableId/jobs/code`, params: TableParams, query: z.strictObject({ repository: Id }), response: BatchJobsCode }),
  /** 409 `code_not_answered` when the code of `repository` does not answer, `nothing_new` when the map says it all already. */
  'specs.configTables.jobsDocument': defineRoute({ ...own, id: 'specs.configTables.jobsDocument', method: 'POST', path: `${base}/:tableId/jobs/document`, params: TableParams, body: WriteJobMapBody, response: WrittenJobMap }),
  'specs.configTables.jobsMeasurements': defineRoute({ ...own, id: 'specs.configTables.jobsMeasurements', method: 'POST', path: `${base}/:tableId/jobs/measurements`, params: TableParams, body: z.strictObject({ version: z.number().int().min(1) }), response: JobMeasurementsImported }),
  'specs.configTables.import': defineRoute({ ...own, id: 'specs.configTables.import', method: 'POST', path: `${base}/:tableId/imports`, params: TableParams, body: ImportConfigTableBody, response: ConfigTableImported, status: 201, idempotency: 'supported', maxBodyBytes: BODY_BYTES }),
  /** Sources that name a row of it stay, with what was read last. */
  'specs.configTables.remove': defineRoute({ ...own, id: 'specs.configTables.remove', method: 'DELETE', path: `${base}/:tableId`, params: TableParams, response: z.undefined(), status: 204 }),
} as const
