/**
 * DBR-2 (#1009): the pages of configuration tables with the English strings: what an import asks for and sends, every
 * refusal in words, the list, a table with its rows and its imports, and the tables that the code reads like settings. The
 * dialogs need a page: `e2e/specs/specs-config-tables.e2e.ts` walks through them in Chromium.
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { CODE_USES_NO_GRAPH, CONFIG_CANDIDATE_REASONS, CONFIG_COLUMN_FINDS, CONFIG_TABLE_LIMITS, CONFIG_TABLE_REFUSALS, CreateConfigTableBody, ImportConfigTableBody, PlatformApiError, type ConfigTableCandidates } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { CandidatesResult } from '../Candidates'
import { CandidatesStore } from '../candidates-store'
import { About, ImportedNotice, Imports, RowTable } from '../ConfigTablePage'
import { TableList } from '../ConfigTablesPage'
import { configTablesPath, matchSpecsRoute } from '../../paths'
import { Columns } from '../ImportTableDialog'
import { againBodyOf, createBodyOf, FileGone, fileOf, formOf, foundWords, importFaults, importWords, keptColumns, nameOfFile, tablesProblem, todayOf, withKey, withStored, type ImportForm } from '../model'
import { at, candidate, candidates, checked, detail, oneImport, SECOND, TABLE, table } from './fixtures'

const noop = () => undefined
/** The words of a piece of the page; `textOf` puts a space after each element, also before a colon or a comma. */
const wordsOf = (html: string) => textOf(html).replace(/ ([:,])/g, '$1')
const refused = (status: number, code: string, details: Record<string, unknown> = {}) => new PlatformApiError({ status, code, message: 'for the log', details, requestId: 'r' } as never)
const said = (error: unknown) => {
  const { key, values } = tablesProblem(error)
  return en(key, values)
}
const TODAY = '2027-03-10'
const written = { name: 'T_LIMITS', system: '', takenOn: '2027-03-03', reason: '', environment: '' }
const form = (over: Partial<ImportForm> = {}): ImportForm => ({ ...formOf(checked(), written), ...over })
const faults = (over: Partial<ImportForm> = {}, before: Parameters<typeof importFaults>[2] = null) => Object.fromEntries(Object.entries(importFaults(form(over), checked(), before, TODAY)).map(([field, words]) => [field, en(words!.key, words!.values)]))
const FILE = { name: 'limits.csv', content: 'QTtCCjE7Mgo=' }

test('the addresses of the list and of a table', () => {
  expect([configTablesPath('acme', 'SHO'), configTablesPath('acme', 'SHO', TABLE)]).toEqual(['/o/acme/specs/SHO/config-tables', `/o/acme/specs/SHO/config-tables/${TABLE}`])
  expect(matchSpecsRoute('SHO/config-tables')).toEqual({ page: 'configTables', key: 'SHO' })
  expect(matchSpecsRoute(`SHO/config-tables/${TABLE.toUpperCase()}`)).toEqual({ page: 'configTable', key: 'SHO', tableId: TABLE })
  for (const other of ['SHO/config-tables/x', `SHO/config-tables/${TABLE}/rows`]) expect(matchSpecsRoute(other)).toEqual({ page: 'notFound' } as never)
})

describe('an import', () => {
  test('begins with what the platform would do: columns with personal data and secrets are left out, the key is chosen', () => {
    expect(form()).toEqual({ ...written, stored: ['CUSTOMER_TYPE', 'COUNTRY', 'LIMIT_VALUE'], key: ['CUSTOMER_TYPE', 'COUNTRY'], live: [] })
    expect(importFaults(form(), checked(), null, TODAY)).toEqual({})
    expect(CreateConfigTableBody.parse(createBodyOf(FILE, form({ system: ' ERP ' }), checked()))).toMatchObject({ name: 'T_LIMITS', system: 'ERP', key: ['CUSTOMER_TYPE', 'COUNTRY'], leaveOut: ['EMAIL', 'API_KEY'], takenOn: '2027-03-03' })
    expect(createBodyOf(FILE, form(), checked())).not.toHaveProperty('sheet')
    expect(createBodyOf(FILE, form(), checked())).not.toHaveProperty('keepReason')
    expect(createBodyOf(FILE, form(), checked())).not.toHaveProperty('system')
    expect(createBodyOf(FILE, form(), checked())).not.toHaveProperty('flags')
  })

  test('again sends the version that the person saw and the sheet, and neither a name nor a key', () => {
    const body = againBodyOf(FILE, form(), checked({ sheets: ['Limits', 'Notes'], sheet: 'Limits' }), 4)
    expect(ImportConfigTableBody.parse(body)).toMatchObject({ version: 4, sheet: 'Limits', leaveOut: ['EMAIL', 'API_KEY'] })
    expect(Object.keys(body).sort()).toEqual(['file', 'leaveOut', 'sheet', 'takenOn', 'version'])
  })

  test('a column that is not stored tells no rows apart, and the key keeps the order of the file', () => {
    const without = withStored(form(), 'COUNTRY', false)
    expect([without.stored, without.key]).toEqual([['CUSTOMER_TYPE', 'LIMIT_VALUE'], ['CUSTOMER_TYPE']])
    const again = withKey(withKey(withStored(without, 'COUNTRY', true), 'CUSTOMER_TYPE', false, checked()), 'COUNTRY', true, checked())
    expect(withKey(again, 'CUSTOMER_TYPE', true, checked()).key).toEqual(['CUSTOMER_TYPE', 'COUNTRY'])
  })

  test('a column with personal data that is kept needs the reason, and only then it is sent', () => {
    const kept = withStored(form(), 'EMAIL', true)
    expect(keptColumns(kept, checked()).map((c) => c.name)).toEqual(['EMAIL'])
    expect(faults({ stored: kept.stored })).toEqual({ reason: 'Say why the personal data is needed, in at least 5 characters.' })
    expect(faults({ stored: kept.stored, reason: '  abc ' })).toHaveProperty('reason')
    expect(faults({ stored: kept.stored, reason: 'The rule names the inbox' })).toEqual({})
    expect(createBodyOf(FILE, { ...kept, reason: ' The rule names the inbox ' }, checked())).toMatchObject({ keepReason: 'The rule names the inbox', leaveOut: ['API_KEY'] })
    // one that was kept with a reason before is not asked about again
    const known = checked({ columns: checked().columns.map((c) => (c.name === 'EMAIL' ? { ...c, leave: false } : c)) })
    expect(keptColumns(formOf(known, written), known)).toEqual([])
  })

  test('what is missing or wrong, field by field', () => {
    expect(faults({ name: '  ' })).toEqual({ name: 'Enter the name of the table.' })
    expect(faults({ takenOn: '' })).toEqual({ takenOn: 'Enter the day on which the table was exported.' })
    expect(faults({ takenOn: '2027-03-11' })).toEqual({ takenOn: 'This day has not come yet.' })
    expect(faults({ takenOn: TODAY })).toEqual({})
    expect(faults({ key: [] })).toEqual({ key: 'Choose at least one column that tells one row from another.' })
    expect(faults({ stored: ['CUSTOMER_TYPE', 'COUNTRY'] })).toEqual({ columns: 'Nothing is left to store beside the columns that tell the rows apart. Store at least one more column.' })
    expect(faults({ stored: ['a', 'b', 'c', 'd', 'e', 'f', 'g'], key: ['a', 'b', 'c', 'd', 'e', 'f'] })).toEqual({ key: 'Choose at most 5 columns that tell the rows apart.' })
  })

  test('again: not a day before the last import, and with the columns that tell the rows apart, whatever their capitals', () => {
    const before = table()
    expect(faults({ takenOn: '2027-03-02' }, before)).toEqual({ takenOn: 'The last import is of Mar 3, 2027. Choose an export of that day or a later one.' })
    expect(faults({ takenOn: '2027-03-03', name: '' }, before)).toEqual({})
    expect(faults({ stored: ['customer_type', 'LIMIT_VALUE', 'x'], key: ['customer_type'] }, before)).toEqual({ key: 'The column COUNTRY tells the rows of this table apart, but it is not in this file or is left out.' })
    expect(faults({ stored: ['customer_type', 'Country', 'LIMIT_VALUE'], key: ['customer_type', 'Country'] }, before)).toEqual({})
  })

  test('a file is sent as it is, under a name of one line, and one that went away says so', async () => {
    const bytes = new Uint8Array(100_000).map((_, i) => i % 256)
    const sent = await fileOf(new File([bytes], 'a\nb\t.csv'))
    expect(sent.name).toBe('a b .csv')
    expect(Buffer.from(sent.content, 'base64').equals(Buffer.from(bytes))).toBe(true)
    expect((await fileOf(new File(['x'], `${'n'.repeat(400)}.csv`))).name).toHaveLength(CONFIG_TABLE_LIMITS.fileNameChars)
    const gone = await fileOf({ name: 'x.csv', arrayBuffer: () => Promise.reject(new DOMException('gone', 'NotReadableError')) } as unknown as File).catch((e: unknown) => e)
    expect(gone).toBeInstanceOf(FileGone)
    expect(said(gone)).toBe('The file is gone or was changed since you chose it. Choose it again.')
  })

  test('the name that a file gives the table: without its ending and its day', () => {
    expect(['T_LIMITS.csv', 'T_LIMITS_2027-03-03.xlsx', 't_limits-20270303_1405.csv', 'PARAM.2026.csv', '2027-03-03.csv', 'noending'].map(nameOfFile)).toEqual(['T_LIMITS', 'T_LIMITS', 't_limits', 'PARAM.2026', '2027-03-03', 'noending'])
    expect(nameOfFile(`${'n'.repeat(400)}.csv`)).toHaveLength(CONFIG_TABLE_LIMITS.nameChars)
  })

  test('today is the day where the person is', () => {
    expect(todayOf(new Date(2027, 0, 5, 23, 59))).toBe('2027-01-05')
  })
})

describe('the columns of a file', () => {
  const columns = (over: Partial<Parameters<typeof Columns>[0]> = {}) => render(createElement(Columns, { id: 'c', checked: checked(), form: form(), again: false, disabled: false, faults: { columns: null, key: null }, onChange: noop, ...over }))
  const boxes = (html: string, name: 'store' | 'key') => [...html.matchAll(/<input([^>]*)>/g)].flatMap(([, attrs]) => (attrs!.match(new RegExp(`data-config-${name}="([^"]+)"`)) ? [`${attrs!.match(/data-config-\w+="([^"]+)"/)![1]}${attrs!.includes('checked=""') ? '+' : '-'}${attrs!.includes('disabled=""') ? '!' : ''}`] : []))

  test('say what they hold and what becomes of them; a secret can never be stored', () => {
    const html = columns()
    const text = textOf(html)
    for (const part of ['LIMIT_VALUE', '2 rows have a value', '5000 · – · 20000', 'Email addresses in 3 rows.', 'Secrets in 1 row. This is always left out.']) expect(text).toContain(part)
    expect(boxes(html, 'store')).toEqual(['CUSTOMER_TYPE+', 'COUNTRY+', 'LIMIT_VALUE+', 'EMAIL-', 'API_KEY-!'])
    expect(boxes(html, 'key')).toEqual(['CUSTOMER_TYPE+', 'COUNTRY+', 'LIMIT_VALUE-', 'EMAIL-!', 'API_KEY-!'])
    for (const label of ['Store EMAIL', 'LIMIT_VALUE tells rows apart']) expect(html).toContain(`aria-label="${label}"`)
  })

  test('again: the key is said, not asked, and a column that was left out before can be stored now', () => {
    const before = checked({ columns: checked().columns.map((c) => (c.name === 'LIMIT_VALUE' ? { ...c, leave: true, sample: [] } : c)), key: ['CUSTOMER_TYPE', 'COUNTRY'] })
    const html = columns({ again: true, checked: before, form: formOf(before, written) })
    expect(boxes(html, 'key')).toEqual([])
    expect(boxes(html, 'store')).toEqual(['CUSTOMER_TYPE+', 'COUNTRY+', 'LIMIT_VALUE-', 'EMAIL-', 'API_KEY-!'])
    expect(textOf(html).match(/Tells rows apart/g)).toHaveLength(2)
  })

  test('a name or a value that tries to be markup is text', () => {
    const html = columns({ checked: checked({ columns: [{ name: '<img src=x onerror=alert(1)>', filled: 1, found: null, leave: false, mayKeep: true, sample: ['<script>alert(2)</script>'] }] }) })
    expect(html).not.toMatch(/<img|<script/)
  })

  test('every kind of what can be found has words', () => {
    for (const kind of CONFIG_COLUMN_FINDS) expect([kind, foundWords({ kind, rows: 2 }, (key, values) => en(key, values))]).toEqual([kind, expect.stringMatching(/^[A-Z].* in 2 rows\.$/)])
  })
})

describe('refusals', () => {
  test('each reason of the platform has its sentence, with the row, the column and the numbers in it', () => {
    const details = { row: 1204, column: 'LIMIT_VALUE', columns: ['EMAIL', 'PHONE'], rows: [3, 9], count: 5001, max: 5000, takenOn: '2027-03-03' }
    const all = Object.fromEntries(CONFIG_TABLE_REFUSALS.map((reason) => [reason, said(refused(422, 'config_table_refused', { reason, ...details }))]))
    for (const [reason, words] of Object.entries(all)) expect([reason, words]).toEqual([reason, expect.stringMatching(/^[A-Z][^{}]*\.$/)])
    expect(new Set(Object.values(all)).size).toBe(CONFIG_TABLE_REFUSALS.length)
    expect(all).toMatchObject({
      too_many_rows: 'The table has 5,001 rows, and 5,000 is the most. A table this large holds data, not settings. Export only the rows that hold settings.',
      cell_too_long: 'Row 1,204 has more than 5,000 characters in LIMIT_VALUE. Leave this column out of the export.',
      key_not_unique: 'These rows of the file are the same in the columns that tell the rows apart: 3, 9. Choose one more column.',
      must_leave_out: 'These columns cannot be stored: EMAIL, PHONE. They hold personal data that this organisation never keeps, or secrets.',
      older: 'The last import is of Mar 3, 2027. Choose an export of that day or a later one.',
    })
  })

  test('a newer export keeps the columns that tell the rows apart, so nobody is told to choose one more', () => {
    const { key, values } = tablesProblem(refused(422, 'config_table_refused', { reason: 'key_not_unique', rows: [2, 3] }), 'settings', true)
    expect(en(key, values)).toBe('These rows of the file are the same in the columns that tell the rows of this table apart: 2, 3. Export each row once. To choose other columns, remove the table and import it anew.')
  })

  test('a newer reason than this page knows, and everything else that can stand in the way', () => {
    expect(said(refused(422, 'config_table_refused', { reason: 'something_new' }))).toBe('This file cannot be imported.')
    expect(said(refused(409, 'conflict', { reason: 'name_taken', tableId: TABLE }))).toStartWith('This project has a table of this name')
    expect(said(refused(409, 'conflict', { reason: 'changed_meanwhile', version: 3 }))).toStartWith('Somebody else imported this table again meanwhile.')
    expect(said(refused(422, 'limit_reached', { limit: 'config_tables_per_project', max: 200 }))).toBe('200 tables are the most for one project. Remove one first.')
    expect(said(refused(413, 'payload_too_large'))).toStartWith('This file holds too much. It can have at most 5 MB')
    expect(said(refused(403, 'feature_disabled', { flag: 'specs.config_tables' }))).toStartWith('Configuration tables are turned off')
    expect(tablesProblem(refused(404, 'not_found')).gone).toBe(true)
  })
})

describe('the list', () => {
  const list = (items = [table()], mayImport = true) => render(createElement(TableList, { items, mayImport, pathOf: at }))
  test('a table with its system, its rows, the day of its export and what rests on it', () => {
    const html = list([table({ sources: 2, toCheck: 1 })])
    for (const part of ['T_LIMITS', 'ERP, production', '3 rows', 'Export of Mar 3, 2027', '2 requirements rest on it', '1 to check']) expect(textOf(html)).toContain(part)
    expect(html).toContain(`href="${at(TABLE)}"`)
    const plain = textOf(list([table({ system: null, rows: 1 })]))
    expect(plain).toContain('1 row')
    expect(plain).not.toMatch(/rest|check/)
  })
  test('without a table: how to begin, or who can', () => {
    expect(textOf(list([]))).toContain('Export one from the database as a CSV or Excel file')
    expect(textOf(list([], false))).toContain('Somebody who edits the documents of this project can import one.')
  })
})

describe('a table', () => {
  const about = (over: Partial<ReturnType<typeof detail>> = {}) => render(createElement(About, { detail: detail(over), checkPath: '/check', onImport: noop, onRemove: noop }))
  test('where it is from, what tells its rows apart, what was left out, and who may change it', () => {
    const html = about()
    for (const part of ['ERP, production', 'Mar 3, 2027', 'by Olivia Owner', 'CUSTOMER_TYPE, COUNTRY', 'Columns left out', 'EMAIL', 'Import again', 'Remove']) expect(textOf(html)).toContain(part)
    expect(html).not.toContain('data-config-check')
    const reader = about({ allowed: [] })
    expect(reader).not.toMatch(/data-config-again|data-config-remove/)
    expect(textOf(about({ table: table({ leftOut: [], importedBy: null }) }))).toContain('None')
  })
  test('what has to be looked at leads to Sources to check', () => {
    const html = about({ table: table({ sources: 3, toCheck: 2 }) })
    // two cells of one requirement can have changed: what is counted here are the values
    expect(textOf(about({ table: table({ sources: 1, toCheck: 2 }) }))).toContain('2 requirements rest on values that changed or are gone.')
    expect(textOf(html)).toContain('2 requirements rest on values that changed or are gone. Check them')
    expect(html).toContain('href="/check"')
  })
  test('its rows in the order of the file, the key columns marked, and how many requirements rest on a row', () => {
    const rows = detail().rows
    const html = render(createElement(RowTable, { table: table(), rows }))
    expect([...html.matchAll(/data-config-row="([^"]+)"/g)].map((m) => m[1])).toEqual(['NEW · DE', 'NEW · FR', 'KNOWN · DE'])
    expect(html.match(/tells the rows apart/g)).toHaveLength(2)
    expect(textOf(html)).not.toContain('Requirements')
    expect(textOf(render(createElement(RowTable, { table: table(), rows: [{ ...rows[0]!, sources: 2 }] })))).toContain('Requirements')
    expect(render(createElement(RowTable, { table: table(), rows: [{ cells: ['<b>x</b>', '', '=1+1'], sources: 0 }] }))).not.toContain('<b>')
  })
  test('its imports: the rows that changed with what they were and are, and why personal data was kept', () => {
    const html = render(createElement(Imports, { imports: [{ ...SECOND, keepReason: 'The rule names the inbox' }, oneImport()] }))
    for (const part of ['Export of Apr 4, 2027', 'Rows added: 1. Changed: 1. Gone: 1.', 'Changed: NEW · DE', 'LIMIT_VALUE: was “5000”, is now “7500”', 'Added: NEW · IT', 'Gone: KNOWN · DE', 'The first import.', 'Columns with personal data were kept: The rule names the inbox']) expect(wordsOf(html)).toContain(part)
    const cells = (was: string | null, now: string | null) => wordsOf(render(createElement(Imports, { imports: [{ ...SECOND, changes: [{ what: 'changed', key: ['NEW', 'DE'], cells: [{ column: 'CURRENCY', was, now }] }] }] })))
    expect(cells(null, 'EUR')).toContain('CURRENCY: new column, “EUR”')
    expect(cells('EUR', null)).toContain('CURRENCY: was “EUR”, and the column is gone')
    expect(cells('EUR', '')).toContain('CURRENCY: was “EUR”, is now (empty)')
    expect(cells('EUR', 'USD')).toContain('Only 1 of 3 rows are listed.')
    expect(wordsOf(render(createElement(Imports, { imports: [{ ...SECOND, changes: [] }] })))).toContain('The rows are kept only for the newest imports.')
  })
  test('what an import did, in a sentence', () => {
    const words = (over: Parameters<typeof oneImport>[0]) => {
      const { key, values } = importWords(oneImport(over))
      return en(key, values)
    }
    expect([words({}), words({ added: 0, changed: 0, gone: 0 }), words({ added: 1200, changed: 0, gone: 2 })]).toEqual(['The first import.', 'Nothing changed.', 'Rows added: 1,200. Changed: 0. Gone: 2.'])
    const notice = (sourcesChanged: number, item = SECOND) => textOf(render(createElement(ImportedNotice, { result: { table: table({ takenOn: '2027-04-04', version: item.version }), import: item, sourcesChanged } })))
    expect(notice(0)).toBe('The export of Apr 4, 2027 is imported. Rows added: 1. Changed: 1. Gone: 1. No requirement rests on a value that changed.')
    expect(notice(2)).toContain('2 requirements rest on values that changed. They are under Sources to check.')
    expect(notice(0, oneImport())).toBe('The export of Apr 4, 2027 is imported. The first import.')
  })
})

describe('the tables that the code reads like settings', () => {
  const result = (answer: ConfigTableCandidates | null, over: Partial<Parameters<typeof CandidatesResult>[0]> = {}) => render(createElement(CandidatesResult, { snapshot: { answer, asking: false, starting: false, problem: null }, mayImport: true, pathOf: at, onImport: noop, onStart: noop, onAsk: noop, ...over }))
  test('each with why, where it is made and read, the query, and what the query leaves out', () => {
    const html = result(candidates())
    for (const part of ['1 of 30 tables looks like settings.', 'shop.T_LIMITS', 'The code reads it and never changes it.', 'Its name is that of settings.', 'Made in db/tables.sql:12', 'Read by 2 pieces of code:', 'CHECK_ORDER (db/orders.pkb:40)', 'FROM shop.T_LIMITS;', 'Left out of the query because of its name, it may be personal or secret: CHANGED_BY.', 'As of commit c0ffee1.']) expect(textOf(html)).toContain(part)
    expect(html).toContain('aria-label="Import this table: shop.T_LIMITS"')
    expect(html).toContain('aria-label="Copy the query for shop.T_LIMITS"')
    for (const reason of CONFIG_CANDIDATE_REASONS) expect(textOf(result(candidates({ items: [candidate({ why: [reason] })] })))).toMatch(/The code reads it|Its name|Its columns/)
  })
  test('one that is imported leads to its table; a reader cannot import', () => {
    const imported = result(candidates({ items: [candidate({ tableId: TABLE })] }))
    expect(imported).toContain(`href="${at(TABLE)}"`)
    expect(imported).not.toContain('data-config-import-candidate')
    expect(result(candidates(), { mayImport: false })).not.toContain('data-config-import-candidate')
  })
  test('none, no table at all, and more than are listed', () => {
    expect(textOf(result(candidates({ items: [], tables: 30 })))).toContain('The code names 30 tables, and none looks like settings.')
    expect(textOf(result(candidates({ items: [], tables: 0 })))).toContain('No table was found in the code of this repository.')
    expect(textOf(result(candidates({ more: 4 })))).toContain('4 more tables are not listed.')
  })
  test('without a graph it speaks of tables, not of uses', () => {
    const states: ConfigTableCandidates[] = [
      { state: 'asleep' }, { state: 'not_fetched' }, { state: 'starting' }, { state: 'building', current: 3, total: 9 }, { state: 'building', current: 0, total: 0 },
      ...CODE_USES_NO_GRAPH.map((reason) => ({ state: 'no_graph', reason }) as ConfigTableCandidates),
      ...(['start_failed', 'no_answer', 'timeout', 'old_version', 'too_many_repositories'] as const).map((reason) => ({ state: 'unavailable', reason }) as ConfigTableCandidates),
    ]
    for (const answer of states) {
      const text = textOf(result(answer))
      expect([answer, text]).toEqual([answer, expect.stringMatching(/[A-Z].*\./)])
      expect([answer, /\buses?\b|specs\./.test(text)]).toEqual([answer, false])
    }
    expect(result({ state: 'asleep' })).toContain('data-uses-start')
    const problem = { key: 'specs.codeUses.errors.notRead' }
    expect(textOf(result(null, { snapshot: { answer: null, asking: false, starting: false, problem } }))).toContain('You can see the tables only of code that you can open on the Git host.')
  })
})

test('the store asks for one repository, wakes nothing by itself, and asks again after Start', async () => {
  const asked: unknown[] = []
  const timers: Array<() => void> = []
  const replies: ConfigTableCandidates[] = [{ state: 'asleep' }, { state: 'building', current: 1, total: 2 }, candidates()]
  const client = {
    call: (async (id: string, input: unknown) => {
      asked.push([id, input])
      return id === 'specs.codeUses.start' ? { state: 'starting' } : replies.shift()!
    }) as never,
  }
  const store = new CandidatesStore(client, { orgId: 'o', projectId: 'p' }, 'r', { now: () => 0, hidden: () => false, after: (_, run) => { timers.push(run); return noop } })
  await store.ask()
  expect([store.getSnapshot().answer, timers.length, asked]).toEqual([{ state: 'asleep' }, 0, [['specs.configTables.candidates', { params: { orgId: 'o', projectId: 'p' }, query: { repository: 'r' } }]]])
  await store.start()
  for (const state of ['building', 'answered']) {
    timers.shift()!()
    await new Promise((done) => setTimeout(done, 0))
    expect(store.getSnapshot().answer?.state).toBe(state as never)
  }
  expect(timers).toEqual([])
})
