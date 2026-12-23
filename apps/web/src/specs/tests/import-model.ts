/**
 * The import of test cases from another tool (DBR-7, docs/specs/tests.md) without React: the form of the dialog, what is missing in
 * it and what it sends, and the words for a file that was refused, for a row that is left out and for what an import did. The
 * platform reads the file again with every request; nothing here looks into it.
 */
import {
  TEST_IMPORT_COLUMNS,
  TEST_IMPORT_LIMITS,
  TEST_IMPORT_TOOLS,
  TEST_LINK_PATTERN,
  type ImportTestCasesQuery,
  type TestCaseImport,
  type TestImportColumn,
  type TestImportFault,
  type TestImportField,
  type TestImportMapping,
  type TestImportProblem,
  type TestImportProblemKind,
} from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { codeOf, detailNumber, detailString, reasonOf } from '../../shell/errors'
import { testsProblem, type TestsProblem } from './errors'

const L = TEST_IMPORT_LIMITS

export interface Words {
  key: string
  values?: Record<string, string | number>
}

/** What a file chooser offers; what a file really is, the platform finds out. */
export const CASES_ACCEPT = '.csv,.tsv,.txt,.xlsx,text/csv,text/tab-separated-values,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

/** The file went away or was changed since it was chosen. */
export class FileGone extends Error {}

/** The body of an import: the file as it is now. */
export async function bodyOf(file: File): Promise<{ contentType: string; bytes: Uint8Array }> {
  const bytes = await file.arrayBuffer().then(
    (buffer) => new Uint8Array(buffer),
    () => {
      throw new FileGone()
    },
  )
  return { contentType: /\.xlsx$/i.test(file.name) ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'text/csv', bytes }
}

// ── the form ────────────────────────────────────────────────────────────────

/** The choice of a tool that has no name in the list. */
export const OTHER_TOOL = ''

export interface ImportForm {
  /** A name of the list, or `OTHER_TOOL` with what the person wrote in `otherTool`. */
  tool: string
  otherTool: string
  /** Null for a CSV file. */
  sheet: string | null
  allSheets: boolean
  columns: TestImportMapping['columns']
  steps: TestImportMapping['steps']
  keys: TestImportMapping['keys']
  linkPattern: string
  overwrite: boolean
  again: boolean
}

/** The tools of the list: the known ones, then those that this project imported from. */
export const toolsOf = (imported: readonly string[]): string[] => [...TEST_IMPORT_TOOLS, ...imported.filter((tool) => !(TEST_IMPORT_TOOLS as readonly string[]).includes(tool))]
export const toolOf = (form: Pick<ImportForm, 'tool' | 'otherTool'>): string => (form.tool === OTHER_TOOL ? form.otherTool.trim() : form.tool)

/** The form for what the platform proposes. The tool that the person chose stays, also one that they are still to name. */
export function formOf(answer: Pick<TestCaseImport, 'tool' | 'mapping' | 'file'>, tools: readonly string[], chosen: Pick<ImportForm, 'tool' | 'otherTool'> | null): ImportForm {
  const { columns, steps, keys, linkPattern } = answer.mapping
  return {
    ...(chosen ?? (tools.includes(answer.tool) ? { tool: answer.tool, otherTool: '' } : { tool: OTHER_TOOL, otherTool: answer.tool })),
    sheet: answer.file.sheets.find((s) => s.isRead)?.name ?? null,
    allSheets: false,
    columns,
    steps,
    keys,
    linkPattern: linkPattern ?? '',
    overwrite: false,
    again: false,
  }
}

export type ImportFormField = 'tool' | 'key' | 'title' | 'linkPattern'
/** What stands in the way of an import, in the order of the form. */
export function formFaults(form: ImportForm): Partial<Record<ImportFormField, Words>> {
  const faults: Partial<Record<ImportFormField, Words>> = {}
  if (!/[\p{L}\p{N}]/u.test(toolOf(form))) faults.tool = { key: 'specs.tests.import.toolMissing' }
  if (form.columns.key === undefined) faults.key = { key: 'specs.tests.import.keyMissing' }
  if (form.columns.title === undefined) faults.title = { key: 'specs.tests.import.titleMissing' }
  const pattern = form.linkPattern.trim()
  if (pattern !== '' && !TEST_LINK_PATTERN.test(pattern)) faults.linkPattern = { key: 'specs.tests.import.linkPatternWrong' }
  return faults
}

/** What the platform needs to say what the import would do; the tool can still be without a name. */
export const canCheck = (form: ImportForm): boolean => {
  const { key, title, linkPattern } = formFaults(form)
  return !key && !title && !linkPattern
}

export function queryOf(form: ImportForm, isCheck: boolean): ImportTestCasesQuery {
  const tool = toolOf(form)
  const pattern = form.linkPattern.trim()
  return {
    check: isCheck ? 'true' : 'false',
    ...(tool === '' ? {} : { tool }),
    ...sheetsOf(form),
    ...form.columns,
    steps: form.steps,
    keys: form.keys,
    ...(pattern === '' ? {} : { linkPattern: pattern }),
    overwrite: form.overwrite ? 'true' : 'false',
    again: form.again ? 'true' : 'false',
  }
}
const sheetsOf = ({ sheet, allSheets }: Pick<ImportForm, 'sheet' | 'allSheets'>) => ({ ...(sheet === null ? {} : { sheet }), allSheets: allSheets ? ('true' as const) : ('false' as const) })

/** Asks what the columns are: of a file that was just chosen, of another sheet, or for another tool. */
export function proposalQuery(from: Pick<ImportForm, 'tool' | 'otherTool' | 'sheet'> | null): ImportTestCasesQuery {
  const tool = from ? toolOf(from) : ''
  return { check: 'true', ...(tool === '' ? {} : { tool }), ...(from?.sheet ? { sheet: from.sheet } : {}), allSheets: 'false', overwrite: 'false', again: 'false' }
}

/** Another column for a part of the case, or none. One column can be two parts: a tool can know its tests by their names. */
export function withColumn(form: ImportForm, part: TestImportColumn, column: string): ImportForm {
  const { [part]: _, ...others } = form.columns
  const columns = column === '' ? others : { ...others, [part]: column }
  return { ...form, columns }
}

/** Whether the import would write anything. */
export const writes = ({ counts }: Pick<TestCaseImport, 'counts'>): boolean => counts.created + counts.updated > 0
/** Whether the project has no room for the new cases. */
export const isTooMany = ({ counts, room }: Pick<TestCaseImport, 'counts' | 'room'>): boolean => counts.created > room

// ── words ───────────────────────────────────────────────────────────────────

export const COLUMN_KEYS: Readonly<Record<TestImportColumn, { name: string; hint?: string }>> = {
  key: { name: 'specs.tests.import.column.key', hint: 'specs.tests.import.column.keyHint' },
  title: { name: 'specs.tests.field.title' },
  folder: { name: 'specs.tests.import.column.folder' },
  description: { name: 'specs.tests.field.description' },
  preconditions: { name: 'specs.tests.field.preconditions' },
  action: { name: 'specs.tests.import.column.action' },
  data: { name: 'specs.tests.import.column.data', hint: 'specs.tests.import.column.dataHint' },
  expected: { name: 'specs.tests.import.column.expected' },
  refs: { name: 'specs.tests.import.column.refs', hint: 'specs.tests.import.column.refsHint' },
  link: { name: 'specs.tests.import.column.link' },
}
/** The parts in the order in which the dialog asks for them. */
export const COLUMN_ORDER: readonly TestImportColumn[] = TEST_IMPORT_COLUMNS

const FAULTS: Readonly<Record<TestImportFault, string>> = {
  unreadable: 'specs.tests.import.refused.unreadable',
  empty: 'specs.tests.import.refused.empty',
  one_column: 'specs.tests.import.refused.oneColumn',
  old_excel: 'specs.tests.import.refused.oldExcel',
  too_large: 'specs.tests.import.refused.tooLarge',
  too_many_rows: 'specs.tests.import.refused.tooManyRows',
  too_many_columns: 'specs.tests.import.refused.tooManyColumns',
  no_rows: 'specs.tests.import.refused.noRows',
  sheet_unknown: 'specs.tests.import.refused.sheetUnknown',
  column_unknown: 'specs.tests.import.refused.columnUnknown',
  column_missing: 'specs.tests.import.refused.columnMissing',
  tool_missing: 'specs.tests.import.toolMissing',
}

const megabytes = (): string => formatNumber(L.fileBytes / 1024 / 1024)

/** A file that is too large for a request: no need to send it. */
export const tooLarge = (): TestsProblem => ({ key: FAULTS.too_large, values: { megabytes: megabytes() } })

/** The words for a file or an import that was refused, and for everything else that can stand in the way. */
export function importProblem(error: unknown): TestsProblem {
  if (error instanceof FileGone) return { key: 'specs.tests.import.refused.fileGone' }
  const code = codeOf(error)
  const reason = code === 'validation_failed' ? reasonOf(error) : undefined
  if (reason && Object.hasOwn(FAULTS, reason)) {
    return {
      key: FAULTS[reason as TestImportFault],
      values: { megabytes: megabytes(), count: detailNumber(error, 'count') ?? 0, found: formatNumber(detailNumber(error, 'count') ?? 0), max: formatNumber(detailNumber(error, 'max') ?? 0), column: detailString(error, 'column') ?? '', sheet: detailString(error, 'sheet') ?? '' },
    }
  }
  if (code === 'payload_too_large') return tooLarge()
  if (code === 'feature_disabled' && detailString(error, 'flag') === 'specs.test_case_import') return { key: 'specs.tests.import.off' }
  const room = detailNumber(error, 'room')
  if (code === 'limit_reached' && room !== undefined) return { key: 'specs.tests.import.noRoom', values: { count: room, room: formatNumber(room), created: formatNumber(detailNumber(error, 'created') ?? 0) } }
  return testsProblem(error)
}

const PROBLEMS: Readonly<Record<TestImportProblemKind, string>> = {
  key_missing: 'specs.tests.import.problem.keyMissing',
  key_twice: 'specs.tests.import.problem.keyTwice',
  key_too_long: 'specs.tests.import.problem.keyTooLong',
  title_missing: 'specs.tests.import.problem.titleMissing',
  title_too_long: 'specs.tests.import.problem.titleTooLong',
  description_too_long: 'specs.tests.import.problem.descriptionTooLong',
  preconditions_too_long: 'specs.tests.import.problem.preconditionsTooLong',
  step_too_long: 'specs.tests.import.problem.stepTooLong',
  too_many_steps: 'specs.tests.import.problem.tooManySteps',
  personal_data: 'specs.tests.import.problem.personalData',
}
export const problemWords = ({ problem, max }: Pick<TestImportProblem, 'problem' | 'max'>): Words =>
  // each step can be short enough and all of them together too much
  problem === 'step_too_long' && max === undefined ? { key: 'specs.tests.import.problem.stepsTooLong' } : { key: PROBLEMS[problem], values: { max: formatNumber(max ?? 0) } }

export const FIELD_KEYS: Readonly<Record<TestImportField, string>> = {
  title: 'specs.tests.field.title',
  description: 'specs.tests.field.description',
  preconditions: 'specs.tests.field.preconditions',
  steps: 'specs.tests.field.steps',
}

/** What the import does, or did, with the cases of the file: the lines that say something. */
export function countLines({ counts }: Pick<TestCaseImport, 'counts'>): { name: 'created' | 'updated' | 'unchanged' | 'leftOut' | 'deletedHere'; count: number; key: string }[] {
  const lines = [
    { name: 'created' as const, count: counts.created, key: 'specs.tests.import.count.created' },
    { name: 'updated' as const, count: counts.updated, key: 'specs.tests.import.count.updated' },
    { name: 'unchanged' as const, count: counts.unchanged, key: 'specs.tests.import.count.unchanged' },
    { name: 'deletedHere' as const, count: counts.deletedHere, key: 'specs.tests.import.count.deletedHere' },
    { name: 'leftOut' as const, count: counts.leftOut, key: 'specs.tests.import.count.leftOut' },
  ]
  return lines.filter((line) => line.count > 0)
}
