/** TST-3: the test run CSV (run-csv.ts): columns, words, csvCell's neutralising, durations and the file's name. */
import { describe, expect, test } from 'bun:test'
import { partOfAll, RUN_EXPORT_COLUMNS, runExportFileName, runExportValue, testRunCsv, type ExportedExecution } from '../run-csv.ts'
import { resultSourceOf } from '../runs.ts'

const base: ExportedExecution = {
  caseNumber: 7,
  caseTitle: 'Checkout keeps the cart',
  caseSteps: [
    { action: 'Add two items', expected: 'The cart shows 2' },
    { action: 'Pay', expected: 'The order is placed' },
  ],
  result: 'fail',
  testerId: '01a2273d-97a2-7000-9e62-918f72541c99',
  testerName: 'Eddie Editor',
  comment: 'Step 2 shows an error',
  startedAt: new Date('2026-12-19T10:00:00.000Z'),
  finishedAt: new Date('2026-12-19T10:03:25.400Z'),
  recordedBy: '01a2273d-97a2-7000-9e62-918f72541c98',
  recordedByName: 'Mia Member',
  recordedSource: 'person',
}

/** The rows of a CSV without its byte order mark, split on CRLF outside quotes (enough for these tests). */
function rows(csv: string): string[] {
  expect(csv.startsWith('\uFEFF')).toBe(true)
  expect(csv.endsWith('\r\n')).toBe(true)
  return csv.slice(1, -2).split('\r\n')
}

describe('testRunCsv', () => {
  test('a header row of the English words, then one row per execution in the order given', () => {
    const csv = testRunCsv([base, { ...base, caseNumber: 8, result: 'pass', comment: '' }])
    const [header, first, second] = rows(csv)
    expect(header).toBe('Case,Title,Steps,Result,Tester,Comment,Started,Finished,Duration (seconds),Recorded by')
    expect(first).toBe('TC-7,Checkout keeps the cart,"1. Add two items → The cart shows 2\n2. Pay → The order is placed",Fail,Eddie Editor,Step 2 shows an error,2026-12-19T10:00:00.000Z,2026-12-19T10:03:25.400Z,205,Mia Member')
    expect(second?.startsWith('TC-8,')).toBe(true)
    expect(second).toContain(',Pass,Eddie Editor,,')
    expect(RUN_EXPORT_COLUMNS).toHaveLength(10)
  })

  test('for a person the times are by their clock, as a spreadsheet takes them for times, and the heads say whose clock it is', () => {
    const [header, first] = rows(testRunCsv([base], undefined, { timeZone: 'Asia/Kolkata' }))
    expect(header).toContain(',Started (Asia/Kolkata),Finished (Asia/Kolkata),Duration (seconds),')
    expect(first).toContain(',2026-12-19 15:30:00,2026-12-19 15:33:25,205,')
  })

  test('an Untested execution of nobody: empty tester, comment, times and duration', () => {
    const csv = testRunCsv([{ ...base, result: 'untested', testerId: null, testerName: null, comment: '', startedAt: null, finishedAt: null, recordedBy: null, recordedByName: null, recordedSource: null }])
    expect(rows(csv)[1]).toBe('TC-7,Checkout keeps the cart,"1. Add two items → The cart shows 2\n2. Pay → The order is placed",Untested,,,,,,')
  })

  test('a comment or title that starts like a formula arrives as text, quotes and commas are quoted', () => {
    for (const start of ['=', '+', '-', '@', '\t']) {
      expect(runExportValue('comment', { ...base, comment: `${start}HYPERLINK("https://evil.test","x")` })).toBe(`${start}HYPERLINK("https://evil.test","x")`)
      const line = rows(testRunCsv([{ ...base, comment: `${start}SUM(A1:A2)` }]))[1] ?? ''
      expect(line).toContain(`'${start}SUM(A1:A2)`)
    }
    const line = rows(testRunCsv([{ ...base, caseTitle: '=1+1', comment: 'He said "no", twice' }]))[1] ?? ''
    expect(line.startsWith("TC-7,'=1+1,")).toBe(true)
    expect(line).toContain('"He said ""no"", twice"')
  })

  test('other scripts and emoji stay as they are (UTF-8 with the byte order mark)', () => {
    const csv = testRunCsv([{ ...base, caseTitle: 'カートを保持する 🛒', comment: 'Échec à l’étape 2', testerName: 'Ünal Öz' }])
    expect(rows(csv)[1]).toContain('カートを保持する 🛒')
    expect(rows(csv)[1]).toContain('Échec à l’étape 2,')
    expect(Buffer.from(csv, 'utf8').subarray(0, 3)).toEqual(Buffer.from([0xef, 0xbb, 0xbf]))
  })

  test('a tester whose name is gone is a former member', () => {
    expect(runExportValue('tester', { ...base, testerName: null })).toBe('Former member')
  })

  test('who recorded a result stands in the file, also when the case has no tester (dev172, #1120)', () => {
    const nobody = { ...base, testerId: null, testerName: null }
    expect(rows(testRunCsv([nobody]))[1]?.endsWith(',Mia Member')).toBe(true)
    expect(runExportValue('recordedBy', { ...nobody, recordedSource: 'agent' })).toBe('The agent, for Mia Member')
    expect(runExportValue('recordedBy', { ...nobody, recordedByName: null })).toBe('Former member')
    expect(runExportValue('recordedBy', { ...nobody, result: 'untested' })).toBeNull()
  })

  test('the duration is whole seconds between the first and last result, never negative', () => {
    expect(runExportValue('duration', { ...base, finishedAt: new Date('2026-12-19T10:00:00.400Z') })).toBe('0')
    expect(runExportValue('duration', { ...base, finishedAt: new Date('2026-12-19T09:00:00.000Z') })).toBe('0')
    expect(runExportValue('duration', { ...base, startedAt: null })).toBeNull()
  })

  test('the file of an empty run is the header alone', () => {
    expect(rows(testRunCsv([]))).toHaveLength(1)
  })
})

describe('runExportFileName', () => {
  test("the run's name, spaces as dashes", () => {
    expect(runExportFileName('Release 2.4 smoke')).toBe('Release-2.4-smoke.csv')
    expect(runExportFileName('回归测试 ✅')).toBe('回归测试-✅.csv')
  })

  test('path separators, reserved and control characters part two words; leading dots and direction marks are removed', () => {
    expect(runExportFileName('../../etc/passwd')).toBe('etc-passwd.csv')
    expect(runExportFileName('a<b>c:d"e/f\\g|h?i*j')).toBe('a-b-c-d-e-f-g-h-i-j.csv')
    expect(runExportFileName('.hidden')).toBe('hidden.csv')
    expect(runExportFileName('tab\there\nnewline')).toBe('tab-here-newline.csv')
    expect(runExportFileName('Größe/Maß')).toBe('Größe-Maß.csv')
    expect(runExportFileName('evil\u202Egnp.exe')).toBe('evilgnp.exe.csv')
    expect(runExportFileName('../Отчёт "Q4" <draft>.csv')).toBe('Отчёт-Q4-draft.csv')
    expect(runExportFileName('report.CSV')).toBe('report.csv')
    expect([partOfAll(0, 0), partOfAll(3, 3), runExportFileName(`findings audit 2027-01-01${partOfAll(50_000, 50_001)}`)]).toEqual(['', '', 'findings-audit-2027-01-01-first-50000-of-50001.csv'])
  })

  test('nothing left gives test-run; at most 100 characters before .csv', () => {
    expect(runExportFileName('   ')).toBe('test-run.csv')
    expect(runExportFileName('///')).toBe('test-run.csv')
    expect(runExportFileName('x'.repeat(300))).toBe(`${'x'.repeat(100)}.csv`)
    expect(runExportFileName('😀'.repeat(150))).toBe(`${'😀'.repeat(100)}.csv`)
  })
})

describe('resultSourceOf', () => {
  test("an automation's result counts as the agent's; the others as they are", () => {
    expect(resultSourceOf('automation')).toBe('agent')
    for (const s of ['person', 'agent', 'mcp', 'api'] as const) expect(resultSourceOf(s)).toBe(s)
  })
})
