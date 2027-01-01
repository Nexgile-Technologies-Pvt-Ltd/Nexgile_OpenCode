/**
 * WI-6: the CSV of a view (`workItemsCsv`): the byte order mark, the header in the table's words, CRLF lines, every
 * column's value as the table shows it, and the escaping that keeps a spreadsheet from running a cell as a formula
 * (`=`, `+`, `-`, `@`, tab, carriage return) while quotes, commas, line breaks, other scripts and emoji stay intact.
 */
import { describe, expect, test } from 'bun:test'
import { WORK_ITEM_DEFAULT_COLUMNS, WORK_ITEM_TABLE_COLUMNS, type WorkItemListItem } from '@nexgile/platform-client'
import { englishWords, EXPORT_HEADER_KEYS, exportColumns, exportFields, exportFileName, exportValue, workItemsCsv, type ExportNames } from '../export-csv.ts'

const PHASE = '01a2273d-97a2-7000-9e62-0000000000c1'
const SPEC = '01a2273d-97a2-7000-9e62-0000000000d1'
const NAMES: ExportNames = { phases: new Map([[PHASE, 'Sprint 1']]), specs: new Map([[SPEC, 'Sign in with SSO']]) }

function item(n: number, more: Partial<WorkItemListItem> = {}): WorkItemListItem {
  return { id: `01a2273d-97a2-7000-9e62-0000000000${n.toString().padStart(2, '0')}`, key: `NEX-${n}`, number: n, projectId: 'p', version: 1, updatedAt: '2027-03-14T09:30:00.000Z', title: `Item ${n}`, status: 'ready', priority: 'medium', ...more }
}

/** The file's lines without the byte order mark and the last line break, each split into cells by a CSV reader. */
function parse(csv: string): string[][] {
  expect(csv.startsWith('\uFEFF')).toBe(true)
  expect(csv.endsWith('\r\n')).toBe(true)
  const text = csv.slice(1)
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"'
        i++
      } else if (ch === '"') quoted = false
      else cell += ch
    } else if (ch === '"') quoted = true
    else if (ch === ',') {
      row.push(cell)
      cell = ''
    } else if (ch === '\r' && text[i + 1] === '\n') {
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
      i++
    } else cell += ch
  }
  return rows
}

describe('workItemsCsv', () => {
  test('a byte order mark, the header in the table\'s words, one CRLF line per item in the given order', () => {
    const csv = workItemsCsv(['key', 'title', 'status'], [item(2), item(1)], NAMES)
    expect(csv).toBe('\uFEFFKey,Title,Status\r\nNEX-2,Item 2,Ready\r\nNEX-1,Item 1,Ready\r\n')
    // no items: the header alone
    expect(workItemsCsv(['key', 'title'], [], NAMES)).toBe('\uFEFFKey,Title\r\n')
  })

  test('every column as the table shows it; an empty cell where the item has no value', () => {
    const full = item(7, {
      title: 'Ship it',
      status: 'in_progress',
      priority: 'none',
      type: 'bug',
      assigneeId: 'u1',
      assigneeName: 'Ola Owner',
      assigneeFormer: false,
      phaseId: PHASE,
      labels: [
        { id: 'l1', name: 'ui', colour: '#6b7280' },
        { id: 'l2', name: 'needs, review', colour: '#6b7280' },
      ],
      startDate: '2027-03-01',
      dueDate: '2027-03-20',
      specId: SPEC,
      pullRequests: [
        { repo: 'acme/web', number: 12, url: 'https://github.com/acme/web/pull/12', title: null, state: 'open', checks: null, review: null },
        { repo: 'acme/api', number: 3, url: 'https://github.com/acme/api/pull/3', title: null, state: 'merged', checks: null, review: null },
      ],
    })
    const rows = parse(workItemsCsv(WORK_ITEM_TABLE_COLUMNS, [full, item(8, { status: 'done', priority: 'urgent' })], NAMES))
    expect(rows[0]).toEqual(['Key', 'Title', 'Status', 'Priority', 'Type', 'Assignee', 'Phase', 'Labels', 'Start', 'Due', 'Spec', 'Pull requests', 'Updated'])
    expect(rows[1]).toEqual(['NEX-7', 'Ship it', 'In progress', 'No priority', 'Bug', 'Ola Owner', 'Sprint 1', 'ui, needs, review', '2027-03-01', '2027-03-20', 'Sign in with SSO', 'acme/web#12, acme/api#3', '2027-03-14T09:30:00.000Z'])
    expect(rows[2]).toEqual(['NEX-8', 'Item 8', 'Done', 'Urgent', '', '', '', '', '', '', '', '', '2027-03-14T09:30:00.000Z'])
  })

  test('for a person the time is by their clock, as a spreadsheet takes it for a time, and the head says whose clock it is', () => {
    expect(parse(workItemsCsv(['key', 'title', 'due', 'updated'], [item(8, { dueDate: '2027-03-20' })], NAMES, undefined, { timeZone: 'America/Los_Angeles' }))).toEqual([['Key', 'Title', 'Due', 'Updated (America/Los_Angeles)'], ['NEX-8', 'Item 8', '2027-03-20', '2027-03-14 01:30:00']])
  })

  test('a key, a phase and a label that a spreadsheet takes for a day or a number stay as they are written', () => {
    const march = item(1, { key: 'MAR-1', phaseId: PHASE, labels: [{ id: 'l', name: '1.10', colour: '#6b7280' }] })
    const rows = parse(workItemsCsv(['key', 'phase', 'labels'], [march, item(2)], { phases: new Map([[PHASE, '2.0']]), specs: new Map() }))
    expect(rows.slice(1)).toEqual([["'MAR-1", "'2.0", "'1.10"], ['NEX-2', '', '']])
  })

  test('each status, priority and type has its words', () => {
    const statuses = ['backlog', 'ready', 'blocked', 'in_progress', 'in_review', 'done', 'canceled'] as const
    expect(statuses.map((s) => exportValue('status', item(1, { status: s }), NAMES, englishWords))).toEqual(['Backlog', 'Ready', 'Blocked', 'In progress', 'In review', 'Done', 'Canceled'])
    expect((['urgent', 'high', 'medium', 'low', 'none'] as const).map((p) => exportValue('priority', item(1, { priority: p }), NAMES, englishWords))).toEqual(['Urgent', 'High', 'Medium', 'Low', 'No priority'])
    expect((['feature', 'bug', 'chore', 'test', 'docs'] as const).map((t) => exportValue('type', item(1, { type: t }), NAMES, englishWords))).toEqual(['Feature', 'Bug', 'Chore', 'Test', 'Docs'])
  })

  test("WI-4: a status of the project's own is written by its name, formula-safe; without one, the category's words", () => {
    expect(exportValue('status', item(1, { status: 'in_review', statusId: '00000000-0000-4000-8000-000000000b01', statusName: 'QA' }), NAMES, englishWords)).toBe('QA')
    expect(exportValue('status', item(1, { status: 'in_review', statusName: null }), NAMES, englishWords)).toBe('In review')
    const csv = workItemsCsv(['key', 'status'], [item(1, { status: 'ready', statusName: '=HYPERLINK("x")' })], NAMES)
    expect(csv).toContain(`'=HYPERLINK(""x"")`)
  })

  test('a former member, a member without a name, a phase or spec not known (deleted) and an unassigned item', () => {
    expect(exportValue('assignee', item(1, { assigneeId: 'u1', assigneeName: 'Gone', assigneeFormer: true }), NAMES, englishWords)).toBe('Former member')
    expect(exportValue('assignee', item(1, { assigneeId: 'u1', assigneeName: null }), NAMES, englishWords)).toBe('Unnamed member')
    expect(exportValue('assignee', item(1, { assigneeId: null }), NAMES, englishWords)).toBeNull()
    expect(exportValue('phase', item(1, { phaseId: '01a2273d-97a2-7000-9e62-0000000000ff' }), NAMES, englishWords)).toBeNull()
    expect(exportValue('spec', item(1, { specId: '01a2273d-97a2-7000-9e62-0000000000ee' }), NAMES, englishWords)).toBeNull()
  })

  test('AC: a value starting with =, +, -, @, a tab or a carriage return is written as text, never as a formula', () => {
    const titles = ['=HYPERLINK("http://evil.test","click")', '+1+2', '-2+3', '@SUM(A1:A2)', '\t=1+1', '\r=1+1', '=1+1']
    const rows = parse(workItemsCsv(['key', 'title'], titles.map((title, i) => item(i + 1, { title })), NAMES))
    expect(rows.slice(1).map((r) => r[1])).toEqual(titles.map((t) => `'${t}`))
    // in the file itself: the quote comes first, inside the cell's own quotes where it needs them
    const csv = workItemsCsv(['title'], [item(1, { title: '=HYPERLINK("http://evil.test","click")' })], NAMES)
    expect(csv).toContain('"\'=HYPERLINK(""http://evil.test"",""click"")"')
    // a phase, an assignee, a spec or a label named like a formula too
    const named = item(1, { assigneeId: 'u', assigneeName: '=cmd|"/c calc"!A0', phaseId: PHASE, specId: SPEC, labels: [{ id: 'l', name: '@risk', colour: '#6b7280' }] })
    const cells = parse(workItemsCsv(['assignee', 'phase', 'labels', 'spec'], [named], { phases: new Map([[PHASE, '+Sprint']]), specs: new Map([[SPEC, '-Spec']]) }))[1]
    expect(cells).toEqual(['\'=cmd|"/c calc"!A0', "'+Sprint", "'@risk", "'-Spec"])
  })

  test('quotes, commas, line breaks, other scripts and emoji stay as they are', () => {
    const titles = ['Say "hello"', 'One, two', 'Line one\nline two', 'Привет 世界 مرحبا', 'Ship it 🚀👩🏽‍💻', 'Trailing space ', "It's fine"]
    const rows = parse(workItemsCsv(['key', 'title'], titles.map((title, i) => item(i + 1, { title })), NAMES))
    expect(rows.slice(1).map((r) => r[1])).toEqual(titles)
    expect(rows).toHaveLength(titles.length + 1)
  })

  test('the longest title (300 characters) is written whole', () => {
    const title = 'x'.repeat(299) + '😀'
    expect(parse(workItemsCsv(['title'], [item(1, { title })], NAMES))[1]).toEqual([title])
  })
})

describe('columns, fields and the file name', () => {
  test('the columns asked for in their order, key and title first when left out; the defaults when none', () => {
    expect(exportColumns(undefined)).toEqual([...WORK_ITEM_DEFAULT_COLUMNS])
    expect(exportColumns([])).toEqual([...WORK_ITEM_DEFAULT_COLUMNS])
    expect(exportColumns(['due', 'status'])).toEqual(['key', 'title', 'due', 'status'])
    expect(exportColumns(['title', 'key', 'spec'])).toEqual(['title', 'key', 'spec'])
    expect(exportColumns(['key', 'title', 'key'] as never)).toEqual(['key', 'title'])
  })

  test('the fields the list must return for the columns', () => {
    expect(exportFields(['key', 'title', 'updated'])).toEqual(['title'])
    expect(exportFields(['assignee', 'phase', 'pullRequests'])).toEqual(['assigneeFormer', 'assigneeId', 'assigneeName', 'phaseId', 'pullRequests'])
  })

  test('every column has a header in en.json', () => {
    for (const c of WORK_ITEM_TABLE_COLUMNS) expect(englishWords(EXPORT_HEADER_KEYS[c])).not.toBe(EXPORT_HEADER_KEYS[c])
  })

  test('the file name', () => {
    expect(exportFileName('NEX', '2027-03-14')).toBe('NEX-work-items-2027-03-14.csv')
  })
})
