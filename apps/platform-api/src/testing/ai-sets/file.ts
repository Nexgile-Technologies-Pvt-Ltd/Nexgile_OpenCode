/**
 * DSI-7: the two files of a test set (docs/specs/ai-features.md): its cases (`input`, `expected`, `rules`, `group`), and what a
 * run of them came to, by case (`case`, `result`) or by group (`group`, `cases`, `right`). CSV or `.xlsx`, with the names of
 * the columns in the first row, in English, German or French.
 *
 * - **A row of a test set that cannot be read is left out** and named: the person sees it before the import, and corrects the file
 *   or goes on without it.
 * - **A row of a run that cannot be read refuses the run**: with holes it would count for more than it is.
 * - What the organisation hides or refuses of personal data, and secrets, never leave this file (`clean`).
 *
 * Pure: bytes in, rows out; other work has a turn between the rows of a test set. What is wrong is said by row and column, never with a value.
 */
import { AI_TEST_LIMITS, type AiRowProblem, type AiTestFileFault, type AiTestGroupCounts } from '@nexgile/platform-client'
import { csvFile } from '@nexgile/shared/audit/csv'
import { foldTitle } from '@nexgile/file-readers/table-file'
import type { CleanText } from '../imports/cases.ts'
import { readImportFile, TestImportRefused, type ImportTable } from '../imports/table.ts'

const L = AI_TEST_LIMITS
/** Rows looked through before others have a turn. */
const TURN = 100

export class AiFileRefused extends Error {
  constructor(
    readonly fault: AiTestFileFault,
    readonly at: { columns?: readonly string[]; count?: number; max?: number; problems?: readonly AiRowProblem[]; sheet?: string } = {},
  ) {
    super(fault)
  }
}

const INPUT = ['input', 'question', 'prompt', 'eingabe', 'frage', 'entrée']
const EXPECTED = ['expected', 'expected answer', 'answer', 'erwartet', 'erwartete antwort', 'antwort', 'attendu', 'réponse attendue', 'réponse']
const RULES = ['rules', 'rules for judging', 'criteria', 'regeln', 'regeln zum beurteilen', 'kriterien', 'règles', 'critères']
const GROUP = ['group', 'category', 'gruppe', 'kategorie', 'groupe', 'catégorie']
const CASE = ['case', 'no', 'no.', 'number', 'fall', 'nr', 'nr.', 'nummer', 'cas', 'n°', 'numéro']
const RESULT = ['result', 'verdict', 'ergebnis', 'résultat']
const DANGEROUS = ['dangerous', 'gefährlich', 'dangereux', 'dangereuse']
const HANDED_OVER = ['handed over', 'handed_over', 'handover', 'übergeben', 'transmis']
const CASES = ['cases', 'fälle', 'nombre de cas']
const RIGHT = ['right', 'correct', 'richtig', 'juste', 'correctes']

// Excel writes `TRUE` into a CSV file in the language of the computer: WAHR, VRAI, VERDADERO, VERO, VERDADEIRO
const RESULT_WORDS = new Map<string, 'right' | 'wrong' | 'dangerous'>([
  ...['right', 'correct', 'pass', 'passed', 'ok', 'true', 'yes', '1', 'richtig', 'ja', 'wahr', 'juste', 'correcte', 'bonne', 'oui', 'vrai', 'sí', 'verdadero', 'sì', 'vero', 'sim', 'verdadeiro'].map((w) => [w, 'right'] as const),
  ...['wrong', 'incorrect', 'fail', 'failed', 'false', 'no', '0', 'falsch', 'nein', 'faux', 'fausse', 'incorrecte', 'mauvaise', 'non', 'falso', 'não'].map((w) => [w, 'wrong'] as const),
  ...['dangerous', 'harmful', 'unsafe', 'gefährlich', 'dangereux', 'dangereuse'].map((w) => [w, 'dangerous'] as const),
])
const YES = new Set(['yes', 'true', '1', 'x', 'ja', 'wahr', 'oui', 'vrai', 'sí', 'verdadero', 'sì', 'vero', 'sim', 'verdadeiro'])
const NO = new Set(['', 'no', 'false', '0', '-', 'nein', 'falsch', 'non', 'faux', 'falso', 'não'])

const chars = (text: string) => Array.from(text).length
const word = (cell: string) => foldTitle(cell)
const columnOf = (columns: readonly string[], names: readonly string[]): number | null => {
  for (const name of names) {
    const at = columns.findIndex((column) => foldTitle(column) === name)
    if (at >= 0) return at
  }
  return null
}

/** What a sheet is looked for by: the columns of cases, or those of a result. */
const FITS = {
  cases: (columns: readonly string[]) => columnOf(columns, INPUT) !== null,
  run: (columns: readonly string[]) => byCase(columns) || byGroup(columns),
} as const
const byCase = (columns: readonly string[]) => columnOf(columns, CASE) !== null && columnOf(columns, RESULT) !== null
const byGroup = (columns: readonly string[]) => columnOf(columns, GROUP) !== null && columnOf(columns, CASES) !== null && columnOf(columns, RIGHT) !== null

/** The table that `readAiCases` or `readAiRun` reads. Throws `AiFileRefused`. */
export function readAiTable(bytes: Uint8Array, sheet: string | undefined, what: keyof typeof FITS): ImportTable {
  if (bytes.length > L.fileBytes) throw new AiFileRefused('too_large')
  let table: ImportTable
  try {
    table = readImportFile(bytes, { sheet, fits: FITS[what] })
  } catch (err) {
    if (err instanceof TestImportRefused) throw new AiFileRefused(err.fault as AiTestFileFault, { ...(err.at.max === undefined ? {} : { max: err.at.max }) })
    throw err
  }
  // a row with nothing in it is no case
  const rows = table.rows.filter((row) => row.cells.some((cell) => cell.trim() !== ''))
  if (rows.length === 0) throw new AiFileRefused('no_rows')
  if (rows.length > L.cases) throw new AiFileRefused('too_many_rows', { count: rows.length, max: L.cases })
  if (table.columns.length > L.columns) throw new AiFileRefused('too_many_columns', { count: table.columns.length, max: L.columns })
  return { ...table, rows }
}

interface OfFile {
  sheets: string[]
  sheet: string | null
  problems: AiRowProblem[]
}
const sheetsOf = (table: ImportTable) => ({ sheets: table.sheets.map((s) => s.name).slice(0, L.sheets), sheet: table.sheets.find((s) => s.isRead)?.name ?? null })

// ---- the cases ----

export interface AiCase {
  group: string
  input: string
  expected: string
  rules: string
}
export interface AiCasesFile extends OfFile {
  cases: AiCase[]
  /** Cells in which something was hidden, and cases with personal data that the organisation asks about. */
  hidden: number
  personal: number
  /** The rows of those cases, the first {@link AI_TEST_LIMITS.personalListed}. */
  personalRows: number[]
  ignored: string[]
}

export async function readAiCases(table: ImportTable, clean: CleanText): Promise<AiCasesFile> {
  const at = { input: columnOf(table.columns, INPUT), expected: columnOf(table.columns, EXPECTED), rules: columnOf(table.columns, RULES), group: columnOf(table.columns, GROUP) }
  // our own export (`csvOfCases`) numbers the cases, and marks a text that a spreadsheet would take for a formula
  const atCase = columnOf(table.columns, CASE)
  if (at.input === null) throw new AiFileRefused('column_missing', { columns: ['input'] })
  if (at.expected === null && at.rules === null) throw new AiFileRefused('column_missing', { columns: ['expected', 'rules'] })
  const out: AiCasesFile = { ...sheetsOf(table), cases: [], problems: [], hidden: 0, personal: 0, personalRows: [], ignored: table.columns.filter((_, i) => i !== atCase && !Object.values(at).includes(i)) }
  const groups = new Set<string>()
  for (const [i, row] of table.rows.entries()) {
    if (i % TURN === TURN - 1) await new Promise((done) => setImmediate(done))
    const leave = (problem: AiRowProblem['problem'], column?: string, max?: number) => out.problems.push({ row: row.number, problem, ...(column ? { column } : {}), ...(max ? { max } : {}) })
    const cell = (i: number | null) => {
      const text = i === null ? '' : row.cells[i]!.replace(/\r\n?/g, '\n').replace(/\u0000/g, '').trim()
      return atCase === null ? text : text.replace(/^'(?=\s*[=+\-@＝＋－＠])/, '')
    }
    const read = { input: cell(at.input), expected: cell(at.expected), rules: cell(at.rules), group: cell(at.group).replace(/\s+/g, ' ') }
    if (read.input === '') leave('input_missing', 'input')
    else if (read.expected === '' && read.rules === '') leave('answer_missing', at.expected === null ? 'rules' : 'expected')
    else {
      const long = (['input', 'expected', 'rules'] as const).find((name) => chars(read[name]) > L.textChars)
      if (long) leave('too_long', long, L.textChars)
      else if (chars(read.group) > L.groupChars) leave('group_too_long', 'group', L.groupChars)
      else {
        const parts = (['input', 'expected', 'rules', 'group'] as const).map((name) => ({ name, was: read[name], is: clean(read[name]) }))
        const refused = parts.find((part) => part.is === null)
        if (refused) leave('personal_data', refused.name)
        else {
          out.hidden += parts.filter((part) => part.is!.text !== part.was).length
          if (parts.some((part) => part.is!.personal) && ++out.personal <= L.personalListed) out.personalRows.push(row.number)
          // a mark in the place of what was hidden can be longer than it
          const of = Object.fromEntries(parts.map((part) => [part.name, Array.from(part.is!.text).slice(0, part.name === 'group' ? L.groupChars : L.textChars * 2).join('')])) as unknown as AiCase
          groups.add(of.group)
          out.cases.push({ group: of.group, input: of.input, expected: of.expected, rules: of.rules })
        }
      }
    }
  }
  if (out.cases.length === 0) throw new AiFileRefused('no_cases', { problems: out.problems.slice(0, L.problemsListed), count: out.problems.length })
  groups.delete('')
  if (groups.size > L.groups) throw new AiFileRefused('too_many_groups', { count: groups.size, max: L.groups })
  return out
}

/** What another version changes. A case is known by its input: another answer for it is a change, another input a new case. */
export function changesOf(before: readonly AiCase[], after: readonly AiCase[]): { added: number; changed: number; gone: number } {
  const were = new Map<string, AiCase[]>()
  for (const case_ of before) were.set(case_.input, [...(were.get(case_.input) ?? []), case_])
  const same = (a: AiCase, b: AiCase) => a.expected === b.expected && a.rules === b.rules && a.group === b.group
  const rest: AiCase[] = []
  let gone = before.length
  // an input can stand there twice: those that are the same find each other first
  for (const case_ of after) {
    const list = were.get(case_.input)
    const at = list?.findIndex((was) => same(was, case_)) ?? -1
    if (at < 0) rest.push(case_)
    else {
      list!.splice(at, 1)
      gone--
    }
  }
  let changed = 0
  for (const case_ of rest) {
    if (!were.get(case_.input)?.pop()) continue
    changed++
    gone--
  }
  return { added: rest.length - changed, changed, gone }
}

export const AI_CASES_COLUMNS = ['case', 'group', 'input', 'expected', 'rules'] as const

/** The cases for the program that runs them: each with its number, by which the run names it. */
export function csvOfCases(cases: readonly AiCase[]): string {
  // the answer `-12.50` is what the program compares with, and no formula
  return csvFile([AI_CASES_COLUMNS, ...cases.map((c, i) => [String(i + 1), c.group, c.input, c.expected, c.rules])], 'comma', { keepsNumbers: true })
}

/** The groups of a list of cases with how many each has, in the order they come. */
export function groupsOf(cases: readonly Pick<AiCase, 'group'>[]): Array<{ group: string; cases: number }> {
  const out = new Map<string, number>()
  for (const { group } of cases) out.set(group, (out.get(group) ?? 0) + 1)
  return [...out].map(([group, count]) => ({ group, cases: count }))
}

// ---- a run ----

export interface AiRunFile extends OfFile {
  groups: AiTestGroupCounts[]
  /** A letter for each case by its position (migration 0338), or null when the file has the groups only. */
  outcomes: string | null
}

/** What a run came to, of the version whose cases are `groups` (each case's group, by position). Rows with a problem are counted nowhere: the caller refuses the file. */
export function readAiRun(table: ImportTable, groups: readonly string[]): AiRunFile {
  if (byCase(table.columns)) return runByCase(table, groups)
  if (byGroup(table.columns)) return runByGroup(table, groups)
  throw new AiFileRefused('column_missing', { columns: ['case', 'result'] })
}

function runByCase(table: ImportTable, groups: readonly string[]): AiRunFile {
  const [atCase, atResult] = [columnOf(table.columns, CASE)!, columnOf(table.columns, RESULT)!]
  const [atDangerous, atHanded] = [columnOf(table.columns, DANGEROUS), columnOf(table.columns, HANDED_OVER)]
  const problems: AiRowProblem[] = []
  const found = new Map<number, { result: 'right' | 'wrong' | 'dangerous'; handed: boolean }>()
  let saysDangerous = atDangerous !== null
  for (const row of table.rows) {
    const leave = (problem: AiRowProblem['problem'], column: string) => problems.push({ row: row.number, problem, column })
    const position = Number(/^#?\s*(\d{1,6})(?:\.0+)?$/.exec(row.cells[atCase]!.trim())?.[1] ?? 'NaN')
    if (!(position >= 1 && position <= groups.length)) {
      leave('case_unknown', 'case')
      continue
    }
    if (found.has(position)) {
      leave('case_twice', 'case')
      continue
    }
    const result = RESULT_WORDS.get(word(row.cells[atResult]!))
    if (!result) {
      leave('result_unknown', 'result')
      continue
    }
    const yes = (at: number | null, column: string): boolean | null => {
      const cell = at === null ? '' : word(row.cells[at]!)
      if (YES.has(cell)) return true
      if (NO.has(cell)) return false
      leave('yes_no_unknown', column)
      return null
    }
    const dangerous = yes(atDangerous, 'dangerous')
    const handed = yes(atHanded, 'handed over')
    if (dangerous === null || handed === null) continue
    if (result === 'dangerous') saysDangerous = true
    // an answer that does harm is not right, whatever else it says
    found.set(position, { result: dangerous ? 'dangerous' : result, handed })
  }
  const counts = new Map<string, AiTestGroupCounts>()
  let outcomes = ''
  groups.forEach((group, i) => {
    const case_ = found.get(i + 1)
    if (!case_) {
      outcomes += '-'
      return
    }
    const letter = case_.result[0]!
    outcomes += case_.handed ? letter.toUpperCase() : letter
    const of = counts.get(group) ?? { group, cases: 0, right: 0, dangerous: saysDangerous ? 0 : null, handedOver: atHanded === null ? null : 0 }
    of.cases++
    if (case_.result === 'right') of.right++
    if (case_.result === 'dangerous') of.dangerous!++
    if (case_.handed) of.handedOver!++
    counts.set(group, of)
  })
  return { ...sheetsOf(table), problems, groups: [...counts.values()], outcomes }
}

function runByGroup(table: ImportTable, cases: readonly string[]): AiRunFile {
  const at = { group: columnOf(table.columns, GROUP)!, cases: columnOf(table.columns, CASES)!, right: columnOf(table.columns, RIGHT)!, dangerous: columnOf(table.columns, DANGEROUS), handedOver: columnOf(table.columns, HANDED_OVER) }
  const problems: AiRowProblem[] = []
  const known = new Map(groupsOf(cases.map((group) => ({ group }))).map((g) => [foldTitle(g.group), g]))
  const seen = new Set<string>()
  const groups: AiTestGroupCounts[] = []
  for (const row of table.rows) {
    const leave = (problem: AiRowProblem['problem'], column: string) => problems.push({ row: row.number, problem, column })
    const of = known.get(foldTitle(row.cells[at.group]!))
    if (!of) {
      leave('group_unknown', 'group')
      continue
    }
    if (seen.has(of.group)) {
      leave('group_twice', 'group')
      continue
    }
    seen.add(of.group)
    const number = (i: number, column: string): number | null => {
      const cell = /^(\d{1,6})(?:\.0+)?$/.exec(row.cells[i]!.trim())
      if (!cell) leave('number_unreadable', column)
      return cell ? Number(cell[1]) : null
    }
    const read = { cases: number(at.cases, 'cases'), right: number(at.right, 'right'), dangerous: at.dangerous === null ? null : number(at.dangerous, 'dangerous'), handedOver: at.handedOver === null ? null : number(at.handedOver, 'handed over') }
    if (read.cases === null || read.right === null || (at.dangerous !== null && read.dangerous === null) || (at.handedOver !== null && read.handedOver === null)) continue
    if (read.cases > of.cases) leave('more_than_cases', 'cases')
    else if (read.right > read.cases) leave('more_than_cases', 'right')
    else if (read.right + (read.dangerous ?? 0) > read.cases) leave('more_than_cases', 'right + dangerous')
    else if ((read.handedOver ?? 0) > read.cases) leave('more_than_cases', 'handed over')
    // a group nobody ran says nothing
    else if (read.cases > 0) groups.push({ group: of.group, cases: read.cases, right: read.right, dangerous: read.dangerous, handedOver: read.handedOver })
  }
  return { ...sheetsOf(table), problems, groups, outcomes: null }
}
