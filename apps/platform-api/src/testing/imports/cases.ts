/**
 * DBR-7: the rows of a file as test cases (docs/specs/tests.md, "Cases from another tool").
 *
 * - A row with a key begins a case. The rows after it with the same key, or without one, are further steps of it, because the tools
 *   write the case once, or on each of its steps' rows. A row without a key that has a title of its own is a case without a key.
 * - A row that cannot be read leaves out its case, and that case alone: a case without half of its steps would look complete. A key
 *   that comes again further down is a second case with the same key; the first one counts.
 * - `clean` takes out of a text what may not be stored; null for a text that is refused.
 *
 * Pure; it lets other work have a turn between the rows.
 */
import { checkTestCaseFields, TEST_IMPORT_LIMITS, TEST_LIMITS, type TestImportColumn, type TestImportMapping, type TestImportProblem, type TestImportProblemKind, type TestStepView, withoutBidiControls } from '@nexgile/platform-client'
import { cellText, stepsOfCell } from './cell-text.ts'
import type { ImportRow, ImportTable } from './table.ts'

const L = TEST_IMPORT_LIMITS
/** Rows read before others have a turn. */
const TURN = 250

export interface ImportedCase {
  /** Where it begins in the file. */
  sheet: string | null
  row: number
  key: string
  title: string
  folder: string | null
  description: string
  preconditions: string
  /** At least one; a part that the file does not have is empty. */
  steps: TestStepView[]
  refs: string | null
  link: string | null
  /** Something in its text was hidden. */
  hidden: boolean
  /** Its text holds personal data that the organisation asks about. */
  personal: boolean
}
export interface ImportedCases {
  /** With those that are left out. */
  found: number
  cases: ImportedCase[]
  problems: TestImportProblem[]
}
export type CleanText = (text: string) => { text: string; personal: boolean } | null

interface Block {
  key: string
  folder: string
  title: string
  rows: ImportRow[]
}

const cut = (text: string, max: number) => (Array.from(text).length > max ? `${Array.from(text).slice(0, max - 1).join('')}…` : text)
const oneLine = (text: string) => withoutBidiControls(text).replace(/\s+/g, ' ').trim()
/** A step has no place of its own for its test data: they stand below what is done. */
const withData = (action: string, data: string) => [action, data === '' ? '' : `Test data: ${data}`].filter((part) => part !== '').join('\n\n')
/** What the column of `test_cases` takes, with room for how PostgreSQL writes it. */
const STEPS_BYTES = 900_000

export async function casesOf(table: ImportTable, mapping: TestImportMapping, clean: CleanText): Promise<ImportedCases> {
  const at = new Map((Object.entries(mapping.columns) as Array<[TestImportColumn, string]>).map(([column, name]) => [column, table.columns.indexOf(name)]))
  const cell = (row: ImportRow, column: TestImportColumn): string => row.cells[at.get(column) ?? -1] ?? ''
  const folderOf = (row: ImportRow) => oneLine(at.has('folder') ? cell(row, 'folder') : (row.sheet !== null && table.sheets.filter((s) => s.isRead).length > 1 ? row.sheet : ''))

  // ---- which rows belong together ----
  const blocks: Block[] = []
  let current: Block | null = null
  for (const row of table.rows) {
    if (row.cells.every((c) => c.trim() === '')) continue
    const [key, title, folder] = [oneLine(cell(row, 'key')), oneLine(cell(row, 'title')), folderOf(row)]
    const isMore: boolean =
      current !== null &&
      current.rows[0]!.sheet === row.sheet &&
      (key === '' ? title === '' || title === current.title : key === current.key && (title === '' || title === current.title) && (mapping.keys === 'file' || folder === '' || folder === current.folder))
    if (isMore) current!.rows.push(row)
    else blocks.push((current = { key, folder, title, rows: [row] }))
  }

  // ---- what each says ----
  const out: ImportedCases = { found: blocks.length, cases: [], problems: [] }
  const seen = new Set<string>()
  let turn = 0
  for (const block of blocks) {
    const [first] = block.rows as [ImportRow]
    const key = mapping.keys === 'folder' && block.folder !== '' ? `${block.folder}/${block.key}` : block.key
    const leaveOut = (problem: TestImportProblemKind, max?: number, row = first) =>
      out.problems.push({ sheet: row.sheet, row: row.number, key: block.key === '' ? null : cut(key, L.keyChars), problem, ...(max === undefined ? {} : { max }) })
    if ((turn += block.rows.length) >= TURN) {
      turn = 0
      await Bun.sleep(0)
    }
    if (block.key === '') {
      leaveOut('key_missing')
      continue
    }
    if (Array.from(key).length > L.keyChars) {
      leaveOut('key_too_long', L.keyChars)
      continue
    }
    if (seen.has(key)) {
      leaveOut('key_twice')
      continue
    }
    seen.add(key)

    /** The first of its rows that says something. */
    const said = (column: TestImportColumn): string => (at.has(column) ? cellText(block.rows.map((row) => cell(row, column)).find((c) => c.trim() !== '') ?? '', column === 'title' || column === 'refs') : '')
    const title = oneLine(said('title'))
    if (title === '') {
      leaveOut('title_missing')
      continue
    }
    let steps: Array<TestStepView & { row: ImportRow }>
    if (mapping.steps === 'cell') {
      const data = stepsOfCell(said('action'), said('data'), 'first')
      steps = stepsOfCell(said('action'), said('expected')).map((step, i) => ({ action: withData(step.action, data[i]?.expected ?? ''), expected: step.expected, row: first }))
      if (steps.length === 0 && data.length > 0) steps = [{ action: withData('', data[0]!.expected), expected: '', row: first }]
    } else {
      steps = block.rows.flatMap((row) => {
        const [action, data, expected] = [cellText(cell(row, 'action')).trim(), cellText(cell(row, 'data')).trim(), cellText(cell(row, 'expected')).trim()]
        if (action === '' && data === '' && expected === '') return []
        return [{ action: withData(action, data), expected, row }]
      })
    }
    // a case has a step; one of nothing is for a person to fill in
    if (steps.length === 0) steps = [{ action: '', expected: '', row: first }]

    const texts = [title, said('description').trim(), said('preconditions').trim(), oneLine(said('refs')), ...steps.flatMap((s) => [s.action, s.expected])]
    const cleaned = texts.map(clean)
    if (cleaned.some((text) => text === null)) {
      leaveOut('personal_data')
      continue
    }
    const shown = cleaned.map((text) => text!.text)
    const [shownTitle, description, preconditions, refs, ...parts] = shown as [string, string, string, string, ...string[]]
    const shownSteps = steps.map((_, i) => ({ action: parts[i * 2]!, expected: parts[i * 2 + 1]! }))
    // a blank part passes the check as a sign: its length is still checked
    const wrong = checkTestCaseFields({ title: shownTitle, description, preconditions, steps: shownSteps.map((s) => ({ action: s.action || '-', expected: s.expected || '-' })) }, '')[0]
    if (wrong) {
      const [, field, step] = /^\.(\w+)(?:\.(\d+))?/.exec(wrong.field) as unknown as [string, string, string | undefined]
      if (field === 'title') leaveOut('title_too_long', wrong.max)
      else if (field === 'description') leaveOut('description_too_long', wrong.max)
      else if (field === 'preconditions') leaveOut('preconditions_too_long', wrong.max)
      else if (step === undefined) leaveOut('too_many_steps', TEST_LIMITS.stepsPerCase)
      else leaveOut('step_too_long', wrong.max, steps[Number(step)]!.row)
      continue
    }
    if (Buffer.byteLength(JSON.stringify(shownSteps)) > STEPS_BYTES) {
      leaveOut('step_too_long')
      continue
    }
    out.cases.push({
      sheet: first.sheet,
      row: first.number,
      key,
      title: shownTitle,
      folder: block.folder === '' ? null : cut(block.folder, L.folderChars),
      description,
      preconditions,
      steps: shownSteps,
      refs: refs === '' ? null : cut(refs, L.refsChars),
      link: linkOf(block.key, oneLine(at.has('link') ? cell(first, 'link') : ''), mapping.linkPattern),
      hidden: shown.some((text, i) => text !== texts[i]),
      personal: cleaned.some((text) => text!.personal),
    })
  }
  return out
}

/** Where the case opens in the tool: the address of its cell, or the pattern with its key. Only an address of the web. */
export function linkOf(key: string, cell: string, pattern: string | null): string | null {
  const address = /^https?:\/\//i.test(cell) ? cell : pattern?.replaceAll('{key}', encodeURIComponent(key))
  if (!address || address.length > L.linkChars || /\s/.test(address) || !URL.canParse(address)) return null
  return address
}
