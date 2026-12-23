/**
 * Test cases of another tool (DBR-7, #1018): a file that qTest, ALM, Zephyr or another program exported becomes cases of the
 * project, and the same file again updates them by the key they have there (docs/specs/tests.md, "Cases from another tool").
 *
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/test-cases/imports   specs.testCases.importTools  tests.read
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/test-cases/imports   specs.testCases.import       tests.write
 *
 * The body of the import is the file itself, CSV or `.xlsx`; what its columns mean is in the query. With `check=true` nothing is
 * stored: the answer is what the import would do. Without columns in the query, those of the last import from this tool are
 * used, or else those its exports usually have. A row that cannot be read leaves its case out, named with the row's number.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'

export const TEST_IMPORT_LIMITS = {
  fileBytes: 10 * 1024 * 1024,
  /** Rows under the heading, of all sheets that are read. */
  rows: 50_000,
  /** Filled cells of a workbook, and columns of a sheet. */
  cells: 1_000_000,
  columns: 200,
  sheets: 100,
  columnChars: 100,
  /** The case's key in the other tool; where a key counts within its folder, the folder too. */
  keyChars: 400,
  folderChars: 500,
  refsChars: 1000,
  linkChars: 2000,
  toolChars: 40,
  /** Tools of a project whose columns are kept. */
  toolsPerProject: 20,
  problemsListed: 200,
  keptListed: 100,
  shownCases: 5,
  sampleCells: 3,
  sampleChars: 80,
  /** A person who tries out columns sends the file each time. */
  filesPerMinute: 30,
} as const
const L = TEST_IMPORT_LIMITS

/** The tools whose columns are known. */
export const TEST_IMPORT_TOOLS = ['qTest', 'ALM', 'Zephyr'] as const
export type TestImportTool = (typeof TEST_IMPORT_TOOLS)[number]

/** What a column of the file can be. */
export const TEST_IMPORT_COLUMNS = ['key', 'title', 'folder', 'description', 'preconditions', 'action', 'data', 'expected', 'refs', 'link'] as const
export type TestImportColumn = (typeof TEST_IMPORT_COLUMNS)[number]

/** `row`: each step has a row of its own. `cell`: one cell holds all of them, numbered or a line each. */
export const TEST_IMPORT_STEPS = ['row', 'cell'] as const
/** `folder`: the tool gives a name once per folder only (ALM without its ids). */
export const TEST_IMPORT_KEYS = ['file', 'folder'] as const

const line = (max: number) => z.string().trim().min(1).max(max).regex(/^[^\p{Cc}]*$/u, { message: 'must be one line' })
const Column = line(L.columnChars)
/** An address with `{key}` where the case's key goes: `https://qtest.example.test/p/4/#id={key}`. */
export const TEST_LINK_PATTERN = /^https?:\/\/[^\s{}]*\{key\}[^\s{}]*$/i
export const TestImportMapping = z.strictObject({
  columns: z.strictObject(Object.fromEntries(TEST_IMPORT_COLUMNS.map((c) => [c, Column.optional()])) as Record<TestImportColumn, z.ZodOptional<typeof Column>>),
  steps: z.enum(TEST_IMPORT_STEPS),
  keys: z.enum(TEST_IMPORT_KEYS),
  linkPattern: z.string().max(L.linkChars).nullable(),
})
export type TestImportMapping = z.infer<typeof TestImportMapping>

/** Why a file cannot be read at all: `details.reason` of 400 `validation_failed`. */
export const TEST_IMPORT_FAULTS = ['unreadable', 'empty', 'one_column', 'old_excel', 'too_large', 'too_many_rows', 'too_many_columns', 'no_rows', 'sheet_unknown', 'column_unknown', 'column_missing', 'tool_missing'] as const
export type TestImportFault = (typeof TEST_IMPORT_FAULTS)[number]

/** Why the case that a row begins, or that it belongs to, is left out. */
export const TEST_IMPORT_PROBLEMS = ['key_missing', 'key_twice', 'key_too_long', 'title_missing', 'title_too_long', 'description_too_long', 'preconditions_too_long', 'step_too_long', 'too_many_steps', 'personal_data'] as const
export type TestImportProblemKind = (typeof TEST_IMPORT_PROBLEMS)[number]
export const TestImportProblem = z.strictObject({
  sheet: z.string().max(200).nullable(),
  /** As the file counts them; 1 is the first. */
  row: z.number().int().min(1),
  key: z.string().max(L.keyChars * 2).nullable(),
  problem: z.enum(TEST_IMPORT_PROBLEMS),
  max: z.number().int().optional(),
})
export type TestImportProblem = z.infer<typeof TestImportProblem>

/** The parts of a case that an import writes. */
export const TEST_IMPORT_FIELDS = ['title', 'description', 'preconditions', 'steps'] as const
export type TestImportField = (typeof TEST_IMPORT_FIELDS)[number]

const Count = z.number().int().min(0)
export const TestImportCounts = z.strictObject({
  /** Cases the file holds, with those that are left out. */
  cases: Count,
  created: Count,
  updated: Count,
  unchanged: Count,
  /** Cases with a part that was changed here and in the file: that part stays as it is here, unless `overwrite`. */
  keptHere: Count,
  /** Cases that were imported before and deleted here: they stay deleted, unless `again`. */
  deletedHere: Count,
  leftOut: Count,
  /** Cases whose text had something hidden: a secret, or personal data that the organisation always hides. */
  hidden: Count,
  /** Cases with personal data that the organisation asks about: it is stored, and the person can still say no. */
  personal: Count,
})
export type TestImportCounts = z.infer<typeof TestImportCounts>

export const TestImportFile = z.strictObject({
  /** The sheets that hold something, with their rows under the heading; none for a CSV file. */
  sheets: z.array(z.strictObject({ name: z.string().max(200), rows: Count, isRead: z.boolean() })).max(L.sheets),
  rows: Count,
  columns: z.array(z.strictObject({ name: z.string().max(L.columnChars * 2), filled: Count, samples: z.array(z.string().max(L.sampleChars * 2)).max(L.sampleCells) })).max(L.columns),
})
export type TestImportFile = z.infer<typeof TestImportFile>

export const TestCaseImport = z.strictObject({
  /** False after `check=true`. */
  isStored: z.boolean(),
  tool: z.string().max(L.toolChars),
  /** Whether the project has an import from this tool; then its columns are kept. */
  isKnown: z.boolean(),
  mapping: TestImportMapping,
  /** The columns that an import needs and that are not chosen: `check=true` answers without counts then. */
  missing: z.array(z.enum(TEST_IMPORT_COLUMNS)).max(2),
  file: TestImportFile,
  counts: TestImportCounts,
  /** How many cases the project can still take: fewer than `counts.created` refuses the import (422 `limit_reached`). */
  room: Count,
  /** By sheet and row, the first `problemsListed`. */
  problems: z.array(TestImportProblem).max(L.problemsListed),
  problemCount: Count,
  /** Cases with a part that stays as it is here, the first `keptListed`. */
  kept: z.array(z.strictObject({ caseId: Id, key: z.string().max(20), toolKey: z.string().max(L.keyChars * 2), fields: z.array(z.enum(TEST_IMPORT_FIELDS)).max(TEST_IMPORT_FIELDS.length) })).max(L.keptListed),
  /** The first cases of the file, as they would be written. */
  first: z
    .array(
      z.strictObject({
        key: z.string().max(L.keyChars * 2),
        title: z.string().max(1200),
        folder: z.string().max(L.folderChars * 2).nullable(),
        link: z.string().max(L.linkChars).nullable(),
        refs: z.string().max(L.refsChars * 2).nullable(),
        steps: Count,
        action: z.string().max(400),
        expected: z.string().max(400),
      }),
    )
    .max(L.shownCases),
})
export type TestCaseImport = z.infer<typeof TestCaseImport>

export const TestImportTools = z.strictObject({
  items: z
    .array(
      z.strictObject({
        tool: z.string().max(L.toolChars),
        mapping: TestImportMapping,
        /** Cases of the project that came from it and are not deleted. */
        cases: Count,
        importedAt: Timestamp,
        importedBy: z.strictObject({ id: Id, name: z.string().max(200).nullable() }).nullable(),
      }),
    )
    .max(L.toolsPerProject),
})
export type TestImportTools = z.infer<typeof TestImportTools>

/** Where a case came from; `url` opens it there. */
export const TestCaseOrigin = z.strictObject({
  tool: z.string().max(L.toolChars),
  key: z.string().max(L.keyChars * 2),
  folder: z.string().max(L.folderChars * 2).nullable(),
  url: z.string().max(L.linkChars).nullable(),
  /** What the tool had it linked to, as the file says it: ids of requirements, mostly. */
  refs: z.string().max(L.refsChars * 2).nullable(),
  importedAt: Timestamp,
})
export type TestCaseOrigin = z.infer<typeof TestCaseOrigin>

const Switch = z.enum(['true', 'false']).default('false')
const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const PATH = '/api/v1/orgs/:orgId/spec-projects/:projectId/test-cases/imports'
/** A CSV file and an Excel workbook. */
export const TEST_IMPORT_CONTENT_TYPES = ['text/csv', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'] as const

export const ImportTestCasesQuery = z.strictObject({
  /** The tool's name: one of `TEST_IMPORT_TOOLS` or another. `check=true` guesses it when neither it nor a column is given. */
  tool: line(L.toolChars).regex(/[\p{L}\p{N}]/u, { message: 'must hold a letter or a digit' }).optional(),
  check: Switch,
  /** The sheet to read; the first one with a heading when it is missing. */
  sheet: z.string().min(1).max(200).optional(),
  /** `true`: every sheet that has the columns; the name of a sheet is the folder of its cases when no column is. */
  allSheets: Switch,
  // the columns, by their headings: `key` and `title` at least, or none of them
  ...(Object.fromEntries(TEST_IMPORT_COLUMNS.map((c) => [c, Column.optional()])) as Record<TestImportColumn, z.ZodOptional<typeof Column>>),
  steps: z.enum(TEST_IMPORT_STEPS).optional(),
  keys: z.enum(TEST_IMPORT_KEYS).optional(),
  linkPattern: z.string().max(L.linkChars).regex(TEST_LINK_PATTERN, { message: 'must be an address with {key} in it' }).optional(),
  /** What was changed here and in the file: `true` takes the file's. */
  overwrite: Switch,
  /** Cases that were deleted here: `true` makes them again, as new cases. */
  again: Switch,
})
export type ImportTestCasesQuery = z.infer<typeof ImportTestCasesQuery>

export const SPECS_TEST_IMPORT_ROUTES = {
  'specs.testCases.importTools': defineRoute({
    id: 'specs.testCases.importTools',
    method: 'GET',
    path: PATH,
    params: ProjectParams,
    response: TestImportTools,
    auth: 'session_or_token',
    scopes: ['specs:read'],
    scope: 'org',
  }),
  'specs.testCases.import': defineRoute({
    id: 'specs.testCases.import',
    method: 'POST',
    path: PATH,
    params: ProjectParams,
    query: ImportTestCasesQuery,
    response: TestCaseImport,
    auth: 'session_or_token',
    scopes: ['specs:write'],
    scope: 'org',
    maxBodyBytes: L.fileBytes,
    rawBody: { contentTypes: TEST_IMPORT_CONTENT_TYPES, timeoutSeconds: 120 },
  }),
} as const
