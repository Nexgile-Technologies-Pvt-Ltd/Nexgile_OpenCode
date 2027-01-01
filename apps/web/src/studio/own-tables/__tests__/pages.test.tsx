/** The dialog "Add CSV, Excel or JSON" and its card (DAT-6) as HTML, part by part. In the browser: apps/web/e2e/studio/own-tables.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import type { ComponentProps, ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { readPackage, type PackageFiles } from '@nexgile/agent-spec/files'
import type { TableNote, TableProblem } from '@nexgile/agent-spec/own-tables'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { errorAnswer, fakeFetch, IDS } from '../../../shell/__tests__/fake-fetch'
import { createWebPlatformClient } from '../../../shell/platform'
import { TestsCard } from '../../try/chat/TestsCard'
import { SheetCard } from '../SheetCard'
import { answerTableFile, THE_FILE, type SeenSheet } from '../table-file'
import { filesOfTables, proposedUse } from '../take-in'
import { TablesCard } from '../TablesCard'
import { noteWords, problemWords, readWith, whyWords } from '../words'
import { whyNoTableFile, type WhyNoTableFile } from '../use-table-file'

setupI18n()
const { t } = i18n
const html = (node: ReactNode) => renderToStaticMarkup(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>)
/** Every text of the page is a text, and none is the name of one. */
const whole = (page: string) => {
  expect(page.replaceAll(/<[^>]+>/g, ' ')).not.toMatch(/\{\{|studio\.(?:ownTables|try)|undefined|\[object|NaN/)
  return page
}
const nothing = () => {}
const params = { orgId: IDS.acme, projectId: IDS.created }
const client = createWebPlatformClient({ onUnauthorized: () => {}, fetch: fakeFetch(() => errorAnswer(500, 'internal')).fetch })
const TARGETS: PackageFiles = (() => {
  const folder = join(import.meta.dir, '../../../../../../packages/agent-spec/fixtures/v1/targets')
  const all = (inside: string): string[] => readdirSync(inside).flatMap((one) => (statSync(join(inside, one)).isDirectory() ? all(join(inside, one)) : [join(inside, one)]))
  return new Map(all(folder).map((path) => [relative(folder, path).replaceAll('\\', '/'), new Uint8Array(readFileSync(path))]))
})()
const read = readPackage(TARGETS)
const seen = (text: string): SeenSheet => {
  const answer = answerTableFile(new Map([[THE_FILE, new TextEncoder().encode(text)]]), { do: 'look', name: 'a.csv', zone: 'UTC', how: {} })
  if (answer.do !== 'look') throw new Error('no table')
  return answer.sheets[0]!
}

describe('a sheet of a file', () => {
  const show = (sheet: SeenSheet, more: Partial<ComponentProps<typeof SheetCard>> = {}) =>
    whole(html(<SheetCard sheet={sheet} isOnly isTaken before={null} asNew={false} fields={new Map()} blocked={null} how={{}} chosenUse={proposedUse} disabled={false} onTake={nothing} onAsNew={nothing} onHow={nothing} onUse={nothing} {...more} />))
  test('names its columns, a few of their values, their kinds, and what agents may use of them', () => {
    const page = show(seen('Country,Contact person,Pieces\nDE,Mia,1\nAT,,2\n'))
    for (const part of ['2 rows, 3 columns', 'data-column="contact_person" data-column-type="text" data-column-use="person"', 'data-column="pieces" data-column-type="whole" data-column-use="asked"', 'Mia · empty', 'Its rows differ by &quot;Country&quot;.', 'aria-label="Kind of Pieces"', 'aria-label="What agents may do with Country"']) expect(page).toContain(part)
    expect(page).not.toMatch(/data-becomes|data-take-sheet|data-sheet-note/)
  })
  test('that a table of the project came from keeps what was said about it', () => {
    const before = read.package.model.objects.office!
    const page = show(seen('country,city,people,head,since\nDE,Kiel,4,Mia,2026-01-01\n'), { before, fields: new Map([['A', 'country'], ['B', 'city'], ['C', 'people'], ['D', 'head']]) })
    expect(page.match(/data-column-use="known"/g)).toHaveLength(4)
    expect(page).toContain('New rows for &quot;Offices&quot;')
    expect(page.match(/<select/g)).toHaveLength(3)
    expect(show(seen('a\n1\n'), { before, blocked: 'It has no column for City.' })).toContain('data-sheet-blocked="">It has no column for City.')
  })
  test('keeps a question that a person has answered, so that they can change their mind', () => {
    const page = show(seen('Day,Amount\n2026-04-03,1234\n'), { how: { order: 'day_first', point: '.' } })
    expect(page).toMatch(/<select[^>]*data-day-order[^>]*>.*<option value="day_first" selected="">/)
    expect(page).toMatch(/<select[^>]*data-number-point[^>]*>.*<option value="\." selected="">1\.234<\/option><option value=",">1234<\/option>/)
    expect(page).not.toContain('The file does not say')
  })
  test('that belongs to another one names it, also when that one is left out', () => {
    const sheet = seen('no,sku\n1,a\n')
    const page = show(sheet, { isOnly: false, name: 'returns, lines', belongs: { to: 'returns', by: 'no', isTaken: true } })
    expect(page).toContain('returns, lines</span>')
    expect(page).toContain('data-sheet-belongs="true">Each row belongs to one of &quot;returns&quot;, by &quot;no&quot;. So a question can go over both.')
    expect(show(sheet, { belongs: { to: 'returns', by: 'no', isTaken: false } })).toContain('Add that table too')
    expect(show(sheet)).not.toContain('data-sheet-belongs')
  })
  test('without a table says why, and one of several can be left out', () => {
    const page = show(seen('a,b\n1,2\n2,2\n1,2,3\n'), { isOnly: false })
    expect(page).toContain('data-sheet-is="broken_line"')
    expect(page).toMatch(/<input[^>]*disabled/)
    expect(show(seen('a\n1\n'), { isOnly: false, isTaken: false })).not.toContain('data-show-columns')
  })
})

test('each reason and each note is a whole sentence', () => {
  const cells = [{ line: 1200, letter: 'B', heading: 'Pieces', shown: 'soon', others: 'whole' as const }, { line: 3, letter: 'C', heading: null, shown: 'x', others: 'whole' as const }]
  const problems: TableProblem[] = [
    { code: 'empty' }, { code: 'too_many_rows', most: 200_000 }, { code: 'too_many_columns', most: 200 }, { code: 'broken_line', line: 88_021, cells: 4, columns: 3 }, { code: 'long_text', line: 5, letter: 'A', most: 4000 },
    { code: 'not_calculated', line: 2, letter: 'B' }, { code: 'odd', cells, count: 7 },
    { code: 'broken_json', line: 1200, column: 8 }, { code: 'too_deep', line: 3, most: 60 }, { code: 'no_list' }, { code: 'odd', cells: [{ line: 4, letter: null, heading: 'customer.no', shown: 'x', others: 'whole' }], count: 1 },
  ]
  const notes: TableNote[] = [
    { code: 'odd', cells, count: 2 }, { code: 'guessed_point', heading: 'Amount', written: '1,234', read: '1234' }, { code: 'guessed_order', heading: 'Day', written: '03/04/2026', read: '2026-04-03' }, { code: 'errors', count: 1, line: 4, letter: 'D', error: '#DIV/0!' },
    { code: 'errors', count: 12, line: 4, letter: 'D', error: '#N/A' }, { code: 'mixed_units', heading: 'Price', units: ['EUR', 'USD'] }, { code: 'no_headings' }, { code: 'total_left_out', line: 9, text: 'Total' }, { code: 'words_left_out', from: 4, to: 4 }, { code: 'words_left_out', from: 4, to: 9 },
    { code: 'long_left_out', headings: ['page'], most: 4000 }, { code: 'long_left_out', headings: ['page', 'body', 'html'], most: 4000 },
  ]
  const reasons: WhyNoTableFile[] = ['kind', 'too_large', 'empty', 'gone', 'password', 'too_much', 'damaged']
  const said = [...problems.map((one) => problemWords(t, one)), ...notes.map((one) => noteWords(t, one)), ...reasons.map((why) => whyWords(t, { name: 'a.csv', why }))]
  for (const one of said) expect(one).toMatch(/^[A-Z"a\d].*[.?]$/)
  for (const one of said) expect(one).not.toMatch(/\{\{|studio\./)
  expect(new Set(said).size).toBe(said.length)
  expect(said[3]).toContain('Line 88,021 has 4 values')
  expect(said[6]).toBe('The other values of the column are whole numbers, and this is not one: "soon" in line 1,200, column B (Pieces), "x" in line 3, column C, and 5 others.')
  expect(said[7]).toBe('Line 1,200 is no complete JSON: character 8 of it does not fit. Repair it, and add the file again.')
  expect(said[10]).toBe('The other values of the column are whole numbers, and this is not one: "x" in line 4, "customer.no".')
  expect(said).toContain('"page", "body", and "html" hold texts of more than 4,000 characters, and were left out.')
})

test('a number is shown with each of the two signs before its decimals', () => {
  expect(['1,234', '1.234', '1.234.567'].map((one) => [readWith(one, '.'), readWith(one, ',')])).toEqual([['1234', '1.234'], ['1.234', '1234'], ['1.234.567', '1234567']])
})

test('only a file with tables is read, and none that is empty or too large', () => {
  expect([['a.XLSX', 5], ['a.csv', 5], ['a.xls', 5], ['a.pdf', 5], ['a.csv', 0], ['a.csv', 21 * 1024 * 1024], ['a.JSON', 5], ['a.jsonl', 5], ['a.ndjson', 5], ['a.json', 100_000_000]].map(([name, size]) => whyNoTableFile({ name: name as string, size: size as number }))).toEqual([null, null, 'kind', 'kind', 'empty', 'too_large', null, null, null, 'too_large'])
})

describe('beside a conversation', () => {
  const card = (more: Partial<ComponentProps<typeof TablesCard>> = {}) => whole(html(<TablesCard client={client} params={params} read={read} version={3} mayAdd agent={null} role={null} hrefOf={({ id }) => `/map/${id}`} allHref="/map" onReload={async () => {}} {...more} />))
  test('stand the files, with how much is in them, and the way to add one', () => {
    expect(filesOfTables(read.package.model).map(({ name, sheets, objects }) => [name, sheets, objects])).toEqual([['offices.csv', 0, ['office']], ['Targets 2026.xlsx', 1, ['target']]])
    const page = card()
    expect(page).toContain('data-file-of-tables="Targets 2026.xlsx"')
    expect(page).toMatch(/1 sheet, \d+ rows, columns read/)
    expect(page).toContain('Add CSV, Excel or JSON')
    expect(card({ mayAdd: false })).not.toContain('data-open-add-tables')
  })
  test('a project without one says what it is good for', () => {
    expect(card({ read: readPackage(new Map([['agent-package.yaml', TARGETS.get('agent-package.yaml')!]])) })).toContain('data-no-tables')
  })
  test('counts the tests that say which rows have to come back', () => {
    const show = (model = read.package.model) => whole(html(<TestsCard client={client} params={params} model={model} version={3} hasReports href="/tests" />))
    expect(show()).toContain('data-row-tests="1">1 test: a question, and the rows that have to come back.')
    expect(show({ ...read.package.model, tests: {} })).toContain('data-row-tests="0"')
  })
})
