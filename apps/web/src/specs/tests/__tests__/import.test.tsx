/**
 * DBR-7 (#1018): the import of test cases with the English strings: the form that the platform's proposal becomes and what it
 * sends, what stands in the way, every refusal and every left out row in words, the preview, the outcome, and where a case says
 * that it came from. The dialog needs a page: `e2e/specs/specs-test-imports.e2e.ts` walks through it in Chromium.
 */
import { describe, expect, test } from 'bun:test'
import { ImportTestCasesQuery, PlatformApiError, TEST_IMPORT_COLUMNS, TEST_IMPORT_FAULTS, TEST_IMPORT_LIMITS, TEST_IMPORT_PROBLEMS, type TestCaseImport } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { bodyOf, canCheck, COLUMN_KEYS, countLines, FileGone, formFaults, formOf, importProblem, isTooMany, problemWords, proposalQuery, queryOf, toolOf, toolsOf, withColumn, writes, type ImportForm } from '../import-model'
import { ImportFields, ImportOutcome, ImportPreview, LeftOutRows } from '../ImportCasesDialog'
import { OriginKey } from '../parts'

const noop = () => undefined
/** The words of a piece of the page; `textOf` puts a space after each element, also before a colon. */
const wordsOf = (html: string) => textOf(html).replace(/ ([:,)])/g, '$1').replace(/\( /g, '(')
const TOOLS = toolsOf(['TestLodge', 'qTest'])
const ID = '00000000-0000-4000-8000-000000000301'

const NO_COUNTS: TestCaseImport['counts'] = { cases: 0, created: 0, updated: 0, unchanged: 0, keptHere: 0, deletedHere: 0, leftOut: 0, hidden: 0, personal: 0 }
function answer({ counts, ...over }: Partial<Omit<TestCaseImport, 'counts'>> & { counts?: Partial<TestCaseImport['counts']> } = {}): TestCaseImport {
  return {
    isStored: false,
    tool: 'qTest',
    isKnown: false,
    mapping: { columns: { key: 'Id', title: 'Name', folder: 'Module', action: 'Test Step Description', expected: 'Test Step Expected Result' }, steps: 'row', keys: 'file', linkPattern: null },
    missing: [],
    file: {
      sheets: [],
      rows: 5,
      columns: [
        { name: 'Id', filled: 2, samples: ['TC-1', 'TC-2'] },
        { name: 'Name', filled: 2, samples: ['Pay by card', '<img src=x>'] },
        { name: 'Module', filled: 2, samples: ['Shop / Pay'] },
        { name: 'Test Step Description', filled: 5, samples: ['Open the shop'] },
        { name: 'Test Step Expected Result', filled: 5, samples: [] },
        { name: 'Type', filled: 0, samples: [] },
      ],
    },
    room: 4000,
    problems: [],
    problemCount: 0,
    kept: [],
    first: [{ key: 'TC-1', title: 'Pay by card', folder: 'Shop / Pay', link: null, refs: null, steps: 3, action: 'Open the shop', expected: 'It is open' }],
    ...over,
    counts: { ...NO_COUNTS, cases: 2, created: 2, ...counts },
  }
}
const form = (over: Partial<ImportForm> = {}, from = answer()): ImportForm => ({ ...formOf(from, TOOLS, null), ...over })

describe('the form', () => {
  test('begins with what the platform proposes; the tools of the project stand after the known ones', () => {
    expect(TOOLS).toEqual(['qTest', 'ALM', 'Zephyr', 'TestLodge'])
    expect(form()).toMatchObject({ tool: 'qTest', sheet: null, allSheets: false, columns: { key: 'Id', title: 'Name' }, steps: 'row', keys: 'file', linkPattern: '', overwrite: false, again: false })
    // a file of no tool that is known asks for its name; what the person chose before stays
    expect(form({}, answer({ tool: '' }))).toMatchObject({ tool: '', otherTool: '' })
    expect(formOf(answer(), TOOLS, { tool: '', otherTool: 'Ours' })).toMatchObject({ tool: '', otherTool: 'Ours' })
    expect(form({}, answer({ file: { ...answer().file, sheets: [{ name: 'Read me', rows: 2, isRead: false }, { name: 'Cases', rows: 5, isRead: true }] } })).sheet).toBe('Cases')
  })
  test('sends what is chosen, in the shape that the platform takes', () => {
    expect(ImportTestCasesQuery.parse(queryOf(form(), true))).toEqual({ check: 'true', tool: 'qTest', allSheets: 'false', key: 'Id', title: 'Name', folder: 'Module', action: 'Test Step Description', expected: 'Test Step Expected Result', steps: 'row', keys: 'file', overwrite: 'false', again: 'false' })
    const other = form({ tool: '', otherTool: '  Our tool ', sheet: 'Cases', allSheets: true, steps: 'cell', keys: 'folder', linkPattern: ' https://t.example.test/{key} ', overwrite: true, again: true })
    expect(ImportTestCasesQuery.parse(queryOf(other, false))).toMatchObject({ check: 'false', tool: 'Our tool', sheet: 'Cases', allSheets: 'true', steps: 'cell', keys: 'folder', linkPattern: 'https://t.example.test/{key}', overwrite: 'true', again: 'true' })
    expect(queryOf(form({ tool: '', otherTool: ' ' }), true)).not.toHaveProperty('tool')
  })
  test('asks for a proposal without a column: of a new file, for another tool and for another sheet', () => {
    expect(ImportTestCasesQuery.parse(proposalQuery(null))).toEqual({ check: 'true', allSheets: 'false', overwrite: 'false', again: 'false' })
    expect(proposalQuery(form({ tool: 'ALM', sheet: 'Second' }))).toEqual({ check: 'true', tool: 'ALM', sheet: 'Second', allSheets: 'false', overwrite: 'false', again: 'false' })
  })
  test('a column can be two parts of a case, and a part can be in no column', () => {
    const next = withColumn(withColumn(form(), 'key', 'Name'), 'folder', '')
    expect(next.columns).toEqual({ key: 'Name', title: 'Name', action: 'Test Step Description', expected: 'Test Step Expected Result' })
    expect(queryOf(next, true)).not.toHaveProperty('folder')
  })
  test('what stands in the way: no name, no key, no title, an address without the key', () => {
    const said = (f: ImportForm) => Object.fromEntries(Object.entries(formFaults(f)).map(([field, words]) => [field, en(words.key, words.values)]))
    expect(said(form())).toEqual({})
    expect(said({ ...form({ tool: '', otherTool: ' -- ' }), columns: {}, linkPattern: 'www.example.test/{key}' })).toEqual({
      tool: 'Enter the name of the tool.',
      key: 'Choose the column with the key of a test case.',
      title: 'Choose the column with the title.',
      linkPattern: 'Enter an address that begins with https:// or http:// and has {key} in it.',
    })
    // the platform is asked while the name is still missing, never without a key
    expect([canCheck(form({ tool: '', otherTool: '' })), canCheck({ ...form(), columns: { title: 'Name' } }), canCheck(form({ linkPattern: 'x' }))]).toEqual([true, false, false])
    for (const pattern of ['https://t.example.test', 'javascript:{key}', 'https://t.example.test/{key} {key}']) expect(formFaults(form({ linkPattern: pattern })).linkPattern).toBeDefined()
    expect(toolOf(form({ tool: '', otherTool: ' a b ' }))).toBe('a b')
  })
  test('the file is sent as what its name says; a file that went away has words of its own', async () => {
    expect((await bodyOf(new File(['a,b'], 'Cases.XLSX'))).contentType).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    expect(await bodyOf(new File(['a,b'], 'cases.csv'))).toEqual({ contentType: 'text/csv', bytes: new TextEncoder().encode('a,b') })
    const gone = { name: 'cases.csv', arrayBuffer: () => Promise.reject(new DOMException('gone', 'NotFoundError')) } as unknown as File
    const error = await bodyOf(gone).catch((err: unknown) => err)
    expect(error).toBeInstanceOf(FileGone)
    expect(en(importProblem(error).key)).toBe('The file is gone or was changed since you chose it. Choose it again.')
  })
})

describe('words', () => {
  const refused = (code: string, details: Record<string, unknown> = {}, status = 400) => {
    const { key, values } = importProblem(new PlatformApiError({ status, code, message: 'for the log', details, requestId: 'r' } as never))
    return en(key, values)
  }
  test('every reason why a file is refused has a sentence', () => {
    const all = TEST_IMPORT_FAULTS.map((reason) => refused('validation_failed', { reason, count: 60_000, max: 50_000, column: 'Nr', sheet: 'Cases' }))
    expect(new Set(all).size).toBe(TEST_IMPORT_FAULTS.length)
    for (const words of all) expect(words).not.toMatch(/\{\{|specs\.tests|for the log/)
    expect(refused('validation_failed', { reason: 'too_many_rows', count: 60_000, max: 50_000 })).toBe('The file has 60,000 rows, and 50,000 is the most. Export the test cases in parts, folder by folder.')
    expect(refused('payload_too_large', {}, 413)).toBe('This file holds too much. It can have at most 10 MB.')
  })
  test('no room, the import turned off, and everything else as the other pages say it', () => {
    expect(refused('limit_reached', { limit: 'cases_per_project', max: 5000, room: 1, created: 1200 }, 422)).toBe('This project has room for 1 more test case, and the file has 1,200 new ones. Nothing can be imported before there is room.')
    expect(refused('feature_disabled', { flag: 'specs.test_case_import' }, 403)).toBe('The import of test cases is turned off for now.')
    expect(refused('feature_disabled', { flag: 'specs.tests' }, 403)).toBe('Tests are turned off for now in this organisation.')
    expect(refused('validation_failed', { reason: 'something_new' })).not.toBe('')
  })
  test('every reason why a row is left out has a sentence', () => {
    const all = TEST_IMPORT_PROBLEMS.map((problem) => en(problemWords({ problem, max: 4000 }).key, problemWords({ problem, max: 4000 }).values))
    expect(new Set(all).size).toBe(TEST_IMPORT_PROBLEMS.length)
    for (const words of all) expect(words).not.toMatch(/\{\{|specs\.tests/)
    expect(all[TEST_IMPORT_PROBLEMS.indexOf('step_too_long')]).toBe('A step has more than 4,000 characters.')
    // many steps that are each short enough
    expect(en(problemWords({ problem: 'step_too_long' }).key)).toBe('The steps hold too much text together.')
  })
  test('every column has a name', () => {
    for (const column of TEST_IMPORT_COLUMNS) expect(en(COLUMN_KEYS[column].name)).not.toContain('specs.')
  })
})

describe('the pieces of the dialog', () => {
  const fields = (f: ImportForm, file = answer().file, faults = {}) => render(<ImportFields id="x" form={f} file={file} tools={TOOLS} disabled={false} faults={faults} onChange={noop} onPropose={noop} />)
  test('each part of a case has the columns of the file and what the chosen one holds, as text', () => {
    const html = fields(form())
    for (const part of TEST_IMPORT_COLUMNS) {
      expect(html).toContain(`<label for="x-${part}"`)
      expect(html).toContain(`data-cases-column="${part}"`)
    }
    expect(html.match(/<option value="Type">/g)).toHaveLength(TEST_IMPORT_COLUMNS.length)
    expect(html).toContain('TC-1 · TC-2')
    expect(html).toContain('&lt;img src=x&gt;')
    expect(html).not.toContain('<img')
    expect(html).not.toContain('data-cases-sheet=')
    expect(html).not.toContain('data-cases-tool-name=')
  })
  test('a workbook of several sheets asks which; another tool asks for its name; a missing key is marked and explained', () => {
    const sheets = { ...answer().file, sheets: [{ name: 'Cases', rows: 1, isRead: true }, { name: 'More', rows: 1200, isRead: false }] }
    const html = fields(form({ tool: '', sheet: 'Cases' }), sheets, { key: { key: 'specs.tests.import.keyMissing' }, tool: { key: 'specs.tests.import.toolMissing' } })
    expect(textOf(html)).toContain('Cases (1 row)')
    expect(textOf(html)).toContain('More (1,200 rows)')
    expect(html).toContain('data-cases-all-sheets=""')
    expect(html).toContain('data-cases-tool-name=""')
    expect(textOf(html)).toContain('Enter the name of the tool.')
    expect(html).toMatch(/<select id="x-key"[^>]*aria-describedby="x-key-hint x-key-sample x-key-fault"[^>]*aria-invalid="true"/)
    expect(fields(form({ sheet: 'Cases' }), { ...sheets, sheets: sheets.sheets.slice(0, 1) })).not.toContain('data-cases-sheet=')
  })
  test('the preview says what would happen, and offers what the file asks a decision on', () => {
    const f = form()
    const said = answer({
      counts: { cases: 1234, created: 1000, updated: 3, unchanged: 200, keptHere: 2, deletedHere: 1, leftOut: 30, hidden: 1, personal: 4 },
      kept: [{ caseId: ID, key: 'TC-9', toolKey: 'TC-77', fields: ['title', 'steps'] }],
      problems: [{ sheet: null, row: 14, key: 'TC-5', problem: 'title_missing' }, { sheet: 'More', row: 3, key: null, problem: 'key_missing' }],
      problemCount: 30,
    })
    const html = render(<ImportPreview answer={said} form={f} seen={f} disabled={false} onChange={noop} />)
    const words = wordsOf(html)
    for (const line of ['1,234 test cases in the file', '1,000 new', '3 updated', '200 without a change', '1 was deleted here and stays deleted', '30 left out']) expect(words).toContain(line)
    expect(words).toContain('2 test cases were changed both here and in the file. These parts stay as they are here:')
    expect(words).toContain('TC-9 (TC-77): Title and Steps')
    expect(words).toContain('1 more test case is not listed.')
    expect(words).toContain('Row 14 TC-5: The test case has no title.')
    expect(words).toContain('Row 3 of More: A test case begins in this row, but its key is missing.')
    expect(words).toContain('28 more rows are not listed.')
    expect(words).toContain('1 test case holds a secret or personal data that may not be stored.')
    expect(words).toContain('4 test cases hold personal data, and it will be stored.')
    expect(words).toContain('TC-1 Pay by card Shop / Pay · 3 steps Open the shop → It is open')
    expect(html).toContain('data-cases-again=""')
    expect(html).toContain('data-cases-overwrite=""')
    expect(html).toContain('data-cases-preview="current"')
    // not the case that is left out for each row: only what says something
    expect(countLines(answer()).map((l) => l.name)).toEqual(['created'])
  })
  test('a box keeps its place while the platform looks again', () => {
    const seen = form({ again: true, overwrite: true })
    const html = render(<ImportPreview answer={answer()} form={{ ...seen, again: false, overwrite: false }} seen={seen} disabled={false} onChange={noop} />)
    expect(html).toContain('aria-busy="true"')
    expect(html).toContain('data-cases-again=""')
    expect(html).toContain('data-cases-overwrite=""')
  })
  test('nothing to do, and too many', () => {
    const same = answer({ counts: { created: 0, unchanged: 2 } })
    const f = form()
    expect(wordsOf(render(<ImportPreview answer={same} form={f} seen={f} disabled={false} onChange={noop} />))).toContain('Everything in this file is already here as it is in qTest. There is nothing to import.')
    // what somebody changed or deleted here differs from the file, so the page does not say that all is as in the tool
    for (const other of [{ keptHere: 1 }, { deletedHere: 1 }]) {
      const words = wordsOf(render(<ImportPreview answer={{ ...same, counts: { ...same.counts, ...other } }} form={f} seen={f} disabled={false} onChange={noop} />))
      expect(words).toContain('There is nothing to import: what somebody changed or deleted here stays as it is.')
      expect(words).not.toContain('Everything in this file is already here')
    }
    expect(writes(same)).toBe(false)
    const many = answer({ room: 1 })
    expect(isTooMany(many)).toBe(true)
    expect(render(<ImportPreview answer={many} form={f} seen={f} disabled={false} onChange={noop} />)).toContain('role="alert"')
    // every case is left out: that is said by the rows, not as if all were here
    expect(wordsOf(render(<ImportPreview answer={answer({ counts: { created: 0, leftOut: 2 } })} form={f} seen={f} disabled={false} onChange={noop} />))).not.toContain('nothing to import')
  })
  test('the outcome says that new cases are drafts, and which rows were left out', () => {
    const words = wordsOf(render(<ImportOutcome answer={answer({ isStored: true, counts: { leftOut: 1, keptHere: 1 }, problems: [{ sheet: null, row: 4, key: 'A', problem: 'key_twice' }], problemCount: 1, kept: [{ caseId: ID, key: 'TC-9', toolKey: 'TC-77', fields: ['title'] }] })} />))
    expect(words).toContain('The new test cases are drafts.')
    expect(words).toContain('Row 4 A: The file has another test case with this key above it.')
    expect(words).toContain('These parts stayed as they are here:')
    expect(wordsOf(render(<ImportOutcome answer={answer({ counts: { created: 0, updated: 1 } })} />))).not.toContain('drafts')
    expect(render(<LeftOutRows answer={{ problems: [], problemCount: 0 }} />)).toBe('')
  })
  test('a key of another tool is a link only when the address is known, and never HTML', () => {
    const linked = render(<OriginKey origin={{ tool: 'qTest', key: '<b>TC-1</b>', url: 'https://qtest.example.test/?id=1' }} />)
    expect(linked).toContain('href="https://qtest.example.test/?id=1" target="_blank" rel="noopener noreferrer nofollow"')
    expect(linked).toContain('&lt;b&gt;TC-1')
    expect(render(<OriginKey origin={{ tool: 'qTest', key: 'TC-1', url: null }} />)).not.toContain('<a')
  })
  test('the limits that the dialog names are those of the platform', () => {
    expect(en('specs.tests.import.fileHint', { max: '50,000', megabytes: TEST_IMPORT_LIMITS.fileBytes / 1024 / 1024 })).toContain('50,000 rows and 10 MB')
  })
})
