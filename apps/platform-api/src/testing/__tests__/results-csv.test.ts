/** RUL-8: the file of cases for a script, and the file of results that comes back: what is read of it and what is refused. */
import { describe, expect, test } from 'bun:test'
import { RULE_TEST_LIMITS, TEST_RUN_LIMITS } from '@nexgile/platform-client'
import { NO_TABLES, PICTURE, savedTables } from '@nexgile/file-readers/testing/saved-tables'
import { runCasesCsv } from '../results-csv.ts'
import { readResults, ResultsFault } from '../results-file.ts'

const read = (text: string) => readResults(new TextEncoder().encode(text))
const rows = (text: string) => read(text).rows.map((r) => [r.row, r.number, r.result, r.comment])
const refused = (text: string) => read(text).refused.map((r) => [r.row, r.case, r.reason])
function fault(run: () => unknown): [string, string | undefined] | null {
  try {
    run()
    return null
  } catch (err) {
    if (err instanceof ResultsFault) return [err.fault, err.column]
    throw err
  }
}

describe('a file of results', () => {
  test('is read as programs and Excel write it', () => {
    const want = [[2, 1, 'pass', null], [3, 2, 'fail', 'Shows 4,90 EUR']]
    expect(rows('case,result,comment\nTC-1,pass,\nTC-2,fail,"Shows 4,90 EUR"\n')).toEqual(want)
    expect(rows('\uFEFFCase;Result;Comment\r\ntc-01;Passed;\r\n2;FAILED;Shows 4,90 EUR\r\n')).toEqual(want)
    expect(rows('case\tresult\tcomment\nTC-1\tok\t\nTC-2\tfail\tShows 4,90 EUR')).toEqual(want)
    // columns in another order, with others beside them, and empty lines
    expect(rows('run at,result,case\n2026-12-22,pass,TC-1\n\n,,\n2026-12-22,blocked,TC-7\n')).toEqual([[2, 1, 'pass', null], [5, 7, 'blocked', null]])
  })

  test('has the same results, however Excel, a Mac or an old system saved them', () => {
    const table = [['case', 'result', 'comment'], ['TC-1', 'pass', ''], ['2', 'fail', 'Größe fehlt; dann\nnochmal „alt“'], ['TC-3', 'blocked', '4.5']]
    for (const [form, file] of Object.entries(savedTables(table))) {
      const read = readResults(file)
      expect([form, read.refused, read.rows.map((r) => [r.number, r.result, r.comment])]).toEqual([form, [], [[1, 'pass', null], [2, 'fail', 'Größe fehlt; dann\nnochmal „alt“'], [3, 'blocked', '4.5']]])
    }
  })

  test('rows whose last cells are empty end earlier where Excel saved them, and later where there are more separators than headings', () => {
    // Excel leaves the last columns out of a block of 16 rows in which they are empty
    const block = Array.from({ length: 16 }, (_, i) => `${i + 1};pass`).join('\r\n')
    expect(readResults(new TextEncoder().encode(`case;result;comment\r\n${block}\r\n17;fail;Too late\r\n`))).toMatchObject({ refused: [], rows: { length: 17, 15: { number: 16, comment: null }, 16: { number: 17, comment: 'Too late' } } })
    expect(rows('case,result,comment\nTC-1,pass,,,\n')).toEqual([[2, 1, 'pass', null]])
    // what ends before its result says none
    expect(refused('case,comment,result\nTC-1,Fine\n')).toEqual([[2, 'TC-1', 'cells']])
  })

  describe('the table of the cases, filled in by hand', () => {
    const filled = (...lines: string[]) => ['case,step,title,result,comment', ...lines.map((l) => l.replace(/^(\S+?),(\d),/, '$1,$2,A case,'))].join('\n')

    test('the results of the steps are one result: a case does not pass with a step that fails', () => {
      expect(rows(filled('TC-1,1,pass,', 'TC-1,2,pass,Slow', 'TC-1,3,fail,4.90 instead of 0.00', 'TC-2,1,pass,', 'TC-2,2,ok,', 'TC-3,1,skipped,No data', 'TC-3,2,blocked,Host is down'))).toEqual([
        [4, 1, 'fail', 'Slow\n4.90 instead of 0.00'], [5, 2, 'pass', null], [8, 3, 'blocked', 'No data\nHost is down'],
      ])
      // after a step that failed nobody goes on, and in Excel the rows stand in any order
      const stopped = filled('TC-1,2,fail,Wrong sum', 'TC-2,1,pass,', 'TC-1,1,pass,', 'TC-1,3,,')
      expect([rows(stopped), refused(stopped)]).toEqual([[[2, 1, 'fail', 'Wrong sum'], [3, 2, 'pass', null]], []])
    })

    test('a result in the first row alone is that of the case, and a case without any was not run', () => {
      const file = filled('TC-1,1,pass,', 'TC-1,2,,', 'TC-2,1,,', 'TC-2,2,,', 'TC-3,1,fail,No answer', 'TC-3,2,,')
      expect([rows(file), refused(file)]).toEqual([[[2, 1, 'pass', null], [4, 2, 'untested', null], [6, 3, 'fail', 'No answer']], []])
    })

    test('a case with a step that says nothing, or nothing that can be read, has not passed, and its row is named', () => {
      const file = filled('TC-1,1,pass,', 'TC-1,2,pass,', 'TC-1,3,,', 'TC-2,1,pass,', 'TC-2,2,green,', 'TC-3,1,,Who knows', 'TC-4,1,pass,', 'TC-4,1,fail,Again', 'TC-5,1,fail,a', 'TC-5,2,nope,')
      expect(rows(file)).toEqual([[8, 4, 'pass', null], [10, 5, 'fail', 'a']])
      expect(refused(file)).toEqual([[4, 'TC-1', 'result_unknown'], [6, 'TC-2', 'result_unknown'], [7, 'TC-3', 'result_unknown'], [9, 'TC-4', 'case_twice'], [11, 'TC-5', 'result_unknown']])
    })

    test('comments that are too long together are not cut', () => {
      const half = 'x'.repeat(TEST_RUN_LIMITS.commentChars / 2)
      const file = filled(`TC-1,1,fail,${half}a`, `TC-1,2,fail,${half}b`)
      expect([rows(file), refused(file)]).toEqual([[], [[2, 'TC-1', 'comment_too_long']]])
    })
  })

  test('a file that is no table has its reason', () => {
    for (const [reason, files] of Object.entries(NO_TABLES)) for (const file of files) expect(fault(() => readResults(file))).toEqual([reason, undefined])
  })

  test('refuses single rows, each with its number in the file and why, and keeps the others', () => {
    const file = ['case,result,comment', 'TC-1,pass,', ',pass,', 'BUG-1,pass,', 'TC-0,pass,', 'TC-1,fail,again', 'TC-2,maybe,', 'TC-3,pass,one,two', `TC-4,fail,${'x'.repeat(TEST_RUN_LIMITS.commentChars + 1)}`, 'TC-5,fail,a\u0000b', 'TC-6,skipped,later'].join('\n')
    expect(rows(file)).toEqual([[2, 1, 'pass', null], [6, 1, 'fail', 'again'], [11, 6, 'skipped', 'later']])
    expect(refused(file)).toEqual([
      [3, '', 'case_missing'], [4, 'BUG-1', 'case_unknown'], [5, 'TC-0', 'case_unknown'], [7, 'TC-2', 'result_unknown'], [8, 'TC-3', 'cells'], [9, 'TC-4', 'comment_too_long'], [10, 'TC-5', 'characters'],
    ])
  })

  test('what a refused row is called holds no control characters and is cut', () => {
    expect(refused(`case,result\nTC\u0001\u0002-${'9'.repeat(60)},pass\n`)).toEqual([[2, `TC-${'9'.repeat(37)}`, 'case_unknown']])
  })

  test('a file that is no table of results is refused whole, naming the column and never a cell', () => {
    expect(fault(() => readResults(new Uint8Array([0x63, 0xff, 0xfe])))).toEqual(['not_a_table', undefined])
    expect(fault(() => readResults(PICTURE))).toEqual(['unreadable', undefined])
    expect(fault(() => read(''))).toEqual(['not_a_table', undefined])
    expect(fault(() => read('case,comment\nTC-1,x\n'))).toEqual(['column_missing', 'result'])
    expect(fault(() => read('case,result,result\nTC-1,pass,fail\n'))).toEqual(['column_twice', 'result'])
    const many = (n: number) => `case,result\n${Array.from({ length: n }, (_, i) => `TC-${i + 1},pass`).join('\n')}\n`
    expect(read(many(RULE_TEST_LIMITS.importRows)).rows).toHaveLength(RULE_TEST_LIMITS.importRows)
    expect(fault(() => read(many(RULE_TEST_LIMITS.importRows + 1)))).toEqual(['too_many_rows', undefined])
  })
})

describe('the file of cases', () => {
  const execution = (caseNumber: number, caseTitle: string, steps: Array<[string, string]>) => ({ caseId: `c${caseNumber}`, caseNumber, caseTitle, casePreconditions: '', caseSteps: steps.map(([action, expected]) => ({ action, expected })) })
  test('has a line for each step with what goes in and what comes out; no cell is a formula', () => {
    const csv = runCasesCsv([execution(3, 'At 50 EUR, "free"', [['Order for 50.00 EUR', 'Shipping is 0.00 EUR'], ['=HYPERLINK("x")', '-1']])], new Map([['c3', ['REQ-OLD-001 (at 50 EUR)', 'REQ-OLD-002']]]))
    const lines = csv.replace(/^\uFEFF/, '').split('\r\n')
    expect(csv.startsWith('\uFEFF')).toBe(true)
    expect(lines[0]).toBe('case,step,title,preconditions,input,expected,rules')
    expect(lines[1]).toBe('TC-3,1,"At 50 EUR, ""free""",,Order for 50.00 EUR,Shipping is 0.00 EUR,REQ-OLD-001 (at 50 EUR); REQ-OLD-002')
    expect(lines[2]).toMatch(/^TC-3,2,/)
    expect(lines[2]).toContain("'=HYPERLINK")
    // an amount is one: a script that compares with `'-1` finds every right answer wrong
    expect(lines[2]).toMatch(/,-1,$|,-1,REQ/)
  })
})
