/**
 * DBR-2 (#1009) against PostgreSQL, through the routes:
 *
 * - A column with addresses is found and left out before anything is stored; one that stays needs a reason, and the
 *   organisation's rule may forbid it.
 * - A table with 5,001 rows is refused with the reason.
 * - A changed limit marks exactly the rules that rest on it; one that is changed back is as it was; a row or a column that
 *   is gone, and one that comes back.
 * - "Still right" takes over the value of now; two people at once; imported again meanwhile.
 * - Two people import at once: one of them is told. Names, days and the limits of a project.
 * - Who may do what, in the project, outside of it, in another organisation, and with a document that was shared.
 * - A table taken off the project and imported again; the kill switch; no value in a log, an audit entry or a notice.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { CONFIG_TABLE_LIMITS, type ConfigTableImported } from '@nexgile/platform-client'
import { bytesOf, csv, fileOf, LIMITS, limitsWith, xlsx } from './made-up-tables.ts'
import { oneAfterTheOther } from '../../../../test/helpers/at-once.ts'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { loadSourcesFiles, parseSourcesFile } from '../../repo-sync/sources-file.ts'
import * as world from './tables-world.ts'
import { A, again, audits, call, cellsOf, check, clear, closeWorld, create, createBody, day, detail, detailsOf, errorOf, good, imported, list, name, newDoc, ofProject, openWorld, orgPath, P, rest, sources, sourcesPath, states, stillRight, toCheck, underPolicy } from './tables-world.ts'

setDefaultTimeout(60_000)
const ADDRESS = 'anna.kowalski@contoso-mail.com'
const AMOUNT = '73311'
beforeAll(() => openWorld('tables'), 120_000)
afterAll(async () => {
  // a value of a table, its name or a column is never in a log line, an audit entry, the activity or a notification
  const { w, capture } = world
  const places = {
    logs: JSON.stringify([capture.lines, world.app.logs(), w.logs()]),
    audits: JSON.stringify(await w.t.admin`select details from audit_events where org_id = ${A}`),
    activity: JSON.stringify(await w.t.admin`select data from spec_activity where org_id = ${A}`),
    notices: JSON.stringify(await w.t.admin`select payload from notifications`),
  }
  for (const text of [ADDRESS, AMOUNT, 'T_LIMITS', 'MAX_AMOUNT', 'first order']) for (const [place, all] of Object.entries(places)) expect([place, text, world.says(all, text)]).toEqual([place, text, false])
  await closeWorld()
}, 60_000)
beforeEach(clear)

const PEOPLE = [['CUSTOMER_TYPE', 'MAX_AMOUNT', 'Email'], ['NEW', '5000', ADDRESS], ['GOLD', '20000', 'jan.novak@contoso-mail.com'], ['VIP', '90000', 'eva.lang@contoso-mail.com']]
/** Everything the database has of the tables, as text. */
const stored = async () => JSON.stringify([await world.w.t.admin`select * from config_tables`, await world.w.t.admin`select * from config_table_versions`, await world.w.t.admin`select * from config_table_rows`, await world.w.t.admin`select * from requirement_source_config_rows`])
/** A table and a place on each of its cells: 1.1 NEW DE, 1.2 GOLD DE, 1.3 the note of NEW DE, 1.4 NEW DE as well. */
async function rested() {
  const { table } = await create()
  const doc = await newDoc()
  const [first, second, note, twice] = [await rest(doc, table.id, ['NEW', 'DE']), await rest(doc, table.id, ['GOLD', 'DE'], 'MAX_AMOUNT', '1.2'), await rest(doc, table.id, ['NEW', 'DE'], 'NOTE', '1.3'), await rest(doc, table.id, ['NEW', 'DE'], 'MAX_AMOUNT', '1.4')]
  return { table, doc, first, second, note, twice }
}

describe('an export is imported', () => {
  test('looked at first, which stores nothing; then with its name, its system and its day', async () => {
    const seen = await check(LIMITS)
    expect(seen).toEqual({
      sheets: [], sheet: null, rows: 4, key: ['CUSTOMER_TYPE', 'COUNTRY'], hidden: 0, rounded: [], flags: null, jobs: null,
      columns: [
        { name: 'CUSTOMER_TYPE', filled: 4, found: null, mayKeep: true, leave: false, sample: ['NEW', 'NEW', 'GOLD', 'GOLD'] },
        { name: 'COUNTRY', filled: 4, found: null, mayKeep: true, leave: false, sample: ['DE', 'FR', 'DE', 'FR'] },
        { name: 'MAX_AMOUNT', filled: 4, found: null, mayKeep: true, leave: false, sample: ['5000', '4000', '20000', '15000'] },
        { name: 'NOTE', filled: 2, found: null, mayKeep: true, leave: false, sample: ['first order', 'first order', '', ''] },
      ],
    })
    expect(await stored()).toBe('[[],[],[],[]]')

    const made = await create(LIMITS, { name: 'T_LIMITS', system: 'ERP, production' })
    expect(made).toMatchObject({
      table: { name: 'T_LIMITS', system: 'ERP, production', version: 1, takenOn: day(-1), key: ['CUSTOMER_TYPE', 'COUNTRY'], leftOut: [], rows: 4, sources: 0, toCheck: 0, importedBy: { id: P.owner.userId } },
      import: { version: 1, rows: 4, added: null, changed: null, gone: null, changes: [], keepReason: null },
      sourcesChanged: 0,
    })
    const shown = await detail(made.table.id)
    expect([shown.table, shown.total, shown.allowed]).toEqual([made.table, 4, []])
    expect(cellsOf(shown.rows)).toEqual(['NEW DE 5000 first order', 'NEW FR 4000 first order', 'GOLD DE 20000 ', 'GOLD FR 15000 '])
    expect((await list(P.editor)).items).toEqual([made.table])
    expect((await audits('specs.config_table.imported')).at(-1)).toEqual({ project_id: world.project, table_id: made.table.id, version: 1, rows: 4, columns_left_out: 0, columns_kept_with_reason: 0, sources_changed: 0 })
  })

  test('from a workbook, one of its sheets', async () => {
    const book = xlsx({ Limits: [...LIMITS], Rates: [['ZONE', 'FEE'], ['EU', 4.9], ['US', 12]] })
    expect(await check(book)).toMatchObject({ sheets: ['Limits', 'Rates'], sheet: 'Limits', rows: 4 })
    const { table } = await create([], { file: fileOf(book, 'settings.xlsx'), sheet: 'Rates', key: ['ZONE'] })
    expect(cellsOf((await detail(table.id)).rows)).toEqual(['EU 4.9', 'US 12'])
  })

  test('a column "Email" is found and left out before anything is stored', async () => {
    const seen = await check(PEOPLE)
    expect(seen.columns[2]).toEqual({ name: 'Email', filled: 3, found: { kind: 'email', rows: 3 }, leave: true, mayKeep: true, sample: [] })
    // who does not leave it out is asked why
    const body = createBody(PEOPLE, { key: ['CUSTOMER_TYPE'] })
    const kept = await call(P.editor, 'POST', ofProject(), body)
    expect([errorOf(kept), detailsOf(kept).columns, kept.text.includes(ADDRESS)]).toEqual([[422, 'config_table_refused', 'reason_missing'], ['Email'], false])
    // everybody in the project reads the reason, so it cannot name a person's address or number itself
    for (const keepReason of [`Ask ${ADDRESS}`, '需要联系王小明，手机13800138000']) {
      expect(errorOf(await call(P.editor, 'POST', ofProject(), { ...body, keepReason }))).toEqual([422, 'config_table_refused', 'reason_personal'])
    }
    expect(await stored()).toBe('[[],[],[],[]]')
    const made = good(await call(P.editor, 'POST', ofProject(), { ...body, leaveOut: ['Email'] }), 201).body as ConfigTableImported
    expect([made.table.columns, made.table.leftOut]).toEqual([['CUSTOMER_TYPE', 'MAX_AMOUNT'], ['Email']])
    expect(await stored()).not.toContain('contoso-mail')
    // the next export has it again, and it is left out again unless somebody says otherwise
    expect((await check(PEOPLE, { tableId: made.table.id })).columns[2]).toMatchObject({ leave: true })
  })

  test('it stays with a reason, which later imports go on with; the organisation\'s rule may forbid it', async () => {
    const { table } = await create(PEOPLE, { key: ['CUSTOMER_TYPE'], keepReason: 'The rule names who is asked' })
    expect(await stored()).toContain(ADDRESS)
    expect((await detail(table.id)).imports[0]!.keepReason).toBe('The rule names who is asked')
    expect((await check(PEOPLE, { tableId: table.id })).columns[2]).toMatchObject({ leave: false, found: { kind: 'email' } })
    expect((await imported(table.id, PEOPLE, 1)).import.keepReason).toBe('The rule names who is asked')
    await underPolicy({ email: 'mask' }, async () => {
      expect((await check(PEOPLE)).columns[2]).toMatchObject({ leave: true, mayKeep: false })
      const refused = await call(P.owner, 'POST', ofProject(), createBody(PEOPLE, { key: ['CUSTOMER_TYPE'], keepReason: 'All the same' }))
      expect([errorOf(refused), detailsOf(refused).columns]).toEqual([[422, 'config_table_refused', 'must_leave_out'], ['Email']])
    })
    await underPolicy({ email: 'allow' }, async () => {
      expect((await check(PEOPLE)).columns[2]).toMatchObject({ leave: false, found: null })
    })
  })

  test('a password is never stored, and a single address in a note is hidden', async () => {
    const secret = 'Tr0ub4dor-and-3' // gitleaks:allow: a test value, not a secret (OPS-05)
    const rows = [['SETTING', 'VALUE', 'NOTE'], ['SMTP_PASSWORD', secret, ''], ['MAX_ORDERS', '7', `ask ${ADDRESS} first`]]
    expect(await check(rows)).toMatchObject({ hidden: 2, columns: [{ found: null }, { found: null }, { found: null }] })
    await create(rows, { key: ['SETTING'] })
    for (const text of [secret, ADDRESS]) expect(await stored()).not.toContain(text)
    const column = [['SYSTEM', 'API_KEY'], ['ERP', 'zk93-ppqa-1188'], ['CRM', 'zk93-ppqa-1189']]
    expect(errorOf(await call(P.owner, 'POST', ofProject(), createBody([['SYSTEM', 'API_KEY', 'X'], ...column.slice(1).map((r) => [...r, '1'])], { key: ['SYSTEM'], keepReason: 'I want it' })))).toEqual([422, 'config_table_refused', 'must_leave_out'])
  })

  test('a table with 5,001 rows is refused with the reason, when it is looked at and when it is imported', async () => {
    const rows = [['CODE', 'MAX'], ...Array.from({ length: 5001 }, (_, i) => [`C${i}`, i])]
    for (const answer of [await call(P.editor, 'POST', ofProject('/check'), { file: fileOf(csv(rows)) }), await call(P.editor, 'POST', ofProject(), createBody(rows, { key: ['CODE'] }))]) {
      expect([errorOf(answer), detailsOf(answer)]).toEqual([[422, 'config_table_refused', 'too_many_rows'], { reason: 'too_many_rows', count: 5001, max: 5000 }])
    }
    expect(await stored()).toBe('[[],[],[],[]]')
    const { table } = await create(rows.slice(0, 5001), { key: ['CODE'] })
    expect(table.rows).toBe(5000)
    // pages, and rows by their words
    const page = await detail(table.id, '?offset=4900')
    expect([page.rows.length, page.rows[0]!.cells, page.total]).toEqual([100, ['C4900', '4900'], 5000])
    expect(await detail(table.id, '?offset=5000')).toMatchObject({ rows: [], total: 5000 })
    expect(cellsOf((await detail(table.id, '?search=c4999')).rows)).toEqual(['C4999 4999'])
    expect((await detail(table.id, `?search=${encodeURIComponent('%')}`)).total).toBe(0)
  })

  test('what a person chooses wrongly has its reason', async () => {
    const refused = async (over: Record<string, unknown>, rows: world.Rows = LIMITS) => errorOf(await call(P.owner, 'POST', ofProject(), createBody(rows, over)))[2]
    expect(await refused({ key: ['CUSTOMER_TYPE'] })).toBe('key_not_unique')
    expect(await refused({ key: ['NOTE', 'COUNTRY'] })).toBe('key_empty')
    expect(await refused({ key: ['NOTE'] }, [['MAX', 'NOTE'], ['1', 'a'], ['2', '']])).toBe('key_empty')
    expect(await refused({ key: ['CUSTOMER'] })).toBe('key_missing')
    expect(await refused({ leaveOut: ['COUNTRY'] })).toBe('key_missing')
    expect(await refused({ key: ['COUNTRY', 'country', 'CUSTOMER_TYPE'] })).toBe('column_twice')
    expect(await refused({ leaveOut: ['PRICE'] })).toBe('column_unknown')
    expect(await refused({ leaveOut: ['MAX_AMOUNT', 'NOTE'] })).toBe('nothing_left')
    expect(await refused({ takenOn: day(3) })).toBe('future')
    expect(detailsOf(await call(P.owner, 'POST', ofProject(), createBody(LIMITS, { key: ['CUSTOMER_TYPE'] }))).rows).toEqual([2, 3, 4, 5])
    for (const over of [{ takenOn: '03.03.2027' }, { name: ' ' }, { name: 'a\nb' }, { name: 'x'.repeat(201) }, { key: [] }, { file: { name: 'a.csv', content: 'no base64!' } }, { system: '' }]) {
      expect([over, (await call(P.owner, 'POST', ofProject(), createBody(LIMITS, over))).status]).toEqual([over, 400])
    }
    expect(await stored()).toBe('[[],[],[],[]]')
  })

  test('scripts, emoji and other alphabets are kept as they are', async () => {
    const rows = [['Код', '<b>MAX</b>'], ['<script>alert(1)</script>', '5'], ['🎉 größe', "'; drop table x --"], ['back\\slash "q"', '{a,b}']]
    const { table } = await create(rows, { name: '<img src=x onerror=1> 🎉', key: ['Код'] })
    const shown = await detail(table.id)
    expect([shown.table.name, shown.table.columns, shown.rows.map((r) => r.cells)]).toEqual(['<img src=x onerror=1> 🎉', rows[0]!, rows.slice(1)] as never)
    const doc = await newDoc()
    expect((await rest(doc, table.id, ['back\\slash "q"'], '<b>MAX</b>')).configRow!.seen.value).toBe('{a,b}')
  })
})

describe('a rule rests on a cell', () => {
  test('the source names the value, the table, the row and the day', async () => {
    const { table } = await create(LIMITS, { name: 'T_LIMITS', takenOn: '2026-03-03' })
    const doc = await newDoc()
    const source = await rest(doc, table.id, ['NEW', 'DE'], 'max_amount')
    expect(source).toMatchObject({ kind: 'config_row', readable: true, name: 'T_LIMITS, CUSTOMER_TYPE = NEW, COUNTRY = DE: MAX_AMOUNT', quote: '5000', refId: table.id, change: null, frame: null })
    expect(source.configRow).toEqual({
      tableId: table.id, table: 'T_LIMITS', system: 'ERP', removed: false, key: [{ column: 'CUSTOMER_TYPE', value: 'NEW' }, { column: 'COUNTRY', value: 'DE' }], column: 'MAX_AMOUNT',
      seen: { value: '5000', takenOn: '2026-03-03', version: 1 }, state: 'same', now: null, lastTakenOn: '2026-03-03', changedAt: null,
    })
    expect((await list()).items[0]).toMatchObject({ sources: 1, toCheck: 0 })
    expect((await detail(table.id)).rows.map((r) => r.sources)).toEqual([1, 0, 0, 0])
    // an empty cell says something too
    expect((await rest(doc, table.id, ['GOLD', 'DE'], 'NOTE', '1.2'))).toMatchObject({ quote: null, configRow: { seen: { value: '' } } })
  })

  test('an export to a repository leaves the source out, with its value, and stays readable', async () => {
    const { table } = await create()
    const doc = await newDoc()
    await rest(doc, table.id, ['GOLD', 'DE'], 'MAX_AMOUNT', '1.2')
    good(await call(P.editor, 'POST', sourcesPath(doc), { anchor: '1.1', target: { kind: 'statement', statement: 'Decided by the head of sales on 3 March 2026' } }), 201)
    const file = (await world.w.t.db.withOrg(A, (tx) => loadSourcesFiles(tx, world.project, [doc.specId]))).get(doc.specId)!
    expect(file).toContain('head of sales')
    for (const word of ['config_row', table.name, 'MAX_AMOUNT', '20000']) expect(file).not.toContain(word)
    expect(parseSourcesFile(file)!.documents.requirements!.map((e) => e.kind)).toEqual(['statement'])
  })
  test('each refusal has its word, and nothing is stored', async () => {
    const { table } = await create()
    const [doc, elsewhere] = [await newDoc(), await newDoc(1, world.other)]
    const refused = async (tableId: string, key: string[], column: string, of = doc) => errorOf(await name(P.owner, of, tableId, key, column))
    expect(await refused(Bun.randomUUIDv7(), ['NEW', 'DE'], 'MAX_AMOUNT')).toEqual([422, 'source_refused', 'config_table_not_found'])
    // a table of another project is none
    expect(await refused(table.id, ['NEW', 'DE'], 'MAX_AMOUNT', elsewhere)).toEqual([422, 'source_refused', 'config_table_not_found'])
    expect(await refused(table.id, ['NEW', 'IT'], 'MAX_AMOUNT')).toEqual([422, 'source_refused', 'config_row_not_found'])
    expect(await refused(table.id, ['NEW'], 'MAX_AMOUNT')).toEqual([422, 'source_refused', 'config_row_not_found'])
    expect(await refused(table.id, ['NEW', 'DE'], 'PRICE')).toEqual([422, 'source_refused', 'config_column_not_found'])
    expect(await sources(doc)).toEqual([])
    await rest(doc, table.id, ['NEW', 'DE'])
    expect(await refused(table.id, ['NEW', 'DE'], 'MAX_AMOUNT')).toEqual([422, 'source_refused', 'already_there'])
    // another cell of the row at the same place is another source
    expect((await name(P.owner, doc, table.id, ['NEW', 'DE'], 'NOTE')).status).toBe(201)
  })
})

describe('another export', () => {
  test('a changed limit marks exactly the rules that rest on it, with both values and one notice', async () => {
    const { table, doc } = await rested()
    expect((await toCheck()).items).toEqual([])
    const made = await imported(table.id, limitsWith({ 'NEW DE': AMOUNT }), 1)
    expect(made).toMatchObject({ sourcesChanged: 2, table: { version: 2, takenOn: day(), sources: 4, toCheck: 2 }, import: { added: 0, changed: 1, gone: 0, changes: [{ what: 'changed', key: ['NEW', 'DE'], cells: [{ column: 'MAX_AMOUNT', was: '5000', now: AMOUNT }] }] } })
    expect(await states(doc)).toEqual({ '1.1': 'changed', '1.2': 'same', '1.3': 'same', '1.4': 'changed' })
    const open = await toCheck(P.editor)
    expect([open.counts.all, open.items.map((i) => i.source.anchor).sort(), open.items[0]!.allowed]).toEqual([2, ['1.1', '1.4'], ['confirm', 'suggest', 'remove']])
    expect(open.items[0]!.source.configRow).toMatchObject({ state: 'changed', seen: { value: '5000', takenOn: day(-1), version: 1 }, now: { value: AMOUNT, takenOn: day(), version: 2 }, lastTakenOn: day() })
    // the quote stays what the rule rests on until somebody looked
    expect(open.items[0]!.source.quote).toBe('5000')
    expect((await audits('specs.source.changed')).at(-1)).toMatchObject({ document_id: doc.id, count: 2 })
    const notices = (await world.w.t.admin`select user_id as who, payload from notifications where org_id = ${A} and type = 'specs.source.changed'`) as Array<{ who: string; payload: Record<string, unknown> }>
    expect(notices.filter((x) => x.who === P.owner.userId).map((x) => x.payload)).toEqual([{ projectId: world.project, projectKey: 'SHO', count: 2 }])
  })

  test('the same export again, another order of rows and columns, or 5000.00 for 5000: nothing', async () => {
    const { table, doc } = await rested()
    expect(await imported(table.id, LIMITS, 1)).toMatchObject({ sourcesChanged: 0, import: { version: 2, added: 0, changed: 0, gone: 0 } })
    const turned = [LIMITS[0]!, ...LIMITS.slice(1).reverse()].map(([type, country, max, note]) => [note, max === '5000' ? '5000.00' : max, String(country).replace('COUNTRY', 'Country'), type])
    expect(await imported(table.id, turned, 2)).toMatchObject({ sourcesChanged: 0, import: { changed: 0 }, table: { key: ['CUSTOMER_TYPE', 'COUNTRY'] } })
    expect((await toCheck()).counts.all).toBe(0)
    expect((await states(doc))['1.1']).toBe('same')
    // columns keep the names they have
    expect((await detail(table.id)).table.columns).toEqual(['NOTE', 'MAX_AMOUNT', 'COUNTRY', 'CUSTOMER_TYPE'])
  })

  test('a requirement that rests on two cells of the table is one requirement to check', async () => {
    const { table, doc } = await rested()
    await rest(doc, table.id, ['NEW', 'DE'], 'NOTE')
    const both = limitsWith({ 'NEW DE': AMOUNT }).map((row) => (row[0] === 'NEW' && row[1] === 'DE' ? [...row.slice(0, 3), 'another note'] : row))
    // 1.1 and 1.4 rest on the amount, 1.3 on the note, and 1.1 on that too
    expect(await imported(table.id, both, 1)).toMatchObject({ sourcesChanged: 3, table: { sources: 4, toCheck: 3 } })
    expect((await toCheck()).counts.all).toBe(4)
  })

  test('changed back it is as it was; two steps are compared with what the rule rests on', async () => {
    const { table, doc } = await rested()
    await imported(table.id, limitsWith({ 'NEW DE': '6000' }), 1)
    expect(await imported(table.id, limitsWith({ 'NEW DE': '7000' }), 2)).toMatchObject({ sourcesChanged: 2 })
    expect((await sources(doc))[0]!.configRow).toMatchObject({ seen: { value: '5000' }, now: { value: '7000', version: 3 } })
    expect(await imported(table.id, limitsWith({ 'NEW DE': '7000' }), 3)).toMatchObject({ sourcesChanged: 0 })
    expect(await imported(table.id, LIMITS, 4)).toMatchObject({ sourcesChanged: 0, table: { toCheck: 0 } })
    expect((await toCheck()).counts.all).toBe(0)
  })

  test('a row that is gone, and a column that is; both are there again once they are back', async () => {
    const { table, doc, first } = await rested()
    expect(await imported(table.id, limitsWith({}, ['NEW DE']), 1)).toMatchObject({ sourcesChanged: 3, import: { gone: 1 } })
    expect(await states(doc)).toEqual({ '1.1': 'gone', '1.2': 'same', '1.3': 'gone', '1.4': 'gone' })
    const [item] = (await toCheck()).items.filter((i) => i.source.id === first.id)
    expect([item!.source.configRow!.now, item!.source.configRow!.seen.value, item!.allowed]).toEqual([null, '5000', ['suggest', 'remove']])
    expect(errorOf(await stillRight(P.owner, doc, item!.source))).toEqual([409, 'conflict', 'no_row'])
    await imported(table.id, LIMITS, 2)
    expect(Object.values(await states(doc))).toEqual(['same', 'same', 'same', 'same'])
    // the person leaves a column out that a rule rests on
    expect(await imported(table.id, LIMITS, 3, { leaveOut: ['NOTE'] })).toMatchObject({ sourcesChanged: 1, table: { leftOut: ['NOTE'] } })
    expect(await states(doc)).toEqual({ '1.1': 'same', '1.2': 'same', '1.3': 'gone', '1.4': 'same' })
  })

  test('"still right" takes over the value of now, for that place alone; twice is once, and meanwhile is said', async () => {
    const { table, doc } = await rested()
    await imported(table.id, limitsWith({ 'NEW DE': '6000' }), 1)
    const [stale] = await sources(doc)
    world.w.clock.now += 1000
    await imported(table.id, limitsWith({ 'NEW DE': '7000' }), 2)
    expect(errorOf(await stillRight(P.owner, doc, stale!))).toEqual([409, 'conflict', 'changed_again'])
    const [source] = await sources(doc)
    expect(errorOf(await stillRight(P.viewer, doc, source!))).toEqual([403, 'forbidden', undefined])
    const [a, b] = await Promise.all([stillRight(P.owner, doc, source!), stillRight(P.editor, doc, source!, { note: 'Agreed with sales' })])
    expect([a.status, b.status]).toEqual([200, 200])
    const [now] = await sources(doc)
    expect(now).toMatchObject({ quote: '7000', configRow: { state: 'same', seen: { value: '7000', takenOn: day(), version: 3 }, now: null }, confirmed: { by: expect.any(String) } })
    expect((await audits('specs.source.confirmed')).filter((d) => d.document_id === doc.id)).toHaveLength(1)
    expect((await toCheck()).items.map((i) => i.source.anchor)).toEqual(['1.4'])
    // and it is followed from there
    expect(await imported(table.id, LIMITS, 3)).toMatchObject({ sourcesChanged: 1 })
    expect(await states(doc)).toMatchObject({ '1.1': 'changed', '1.4': 'same' })
  })

  test('"still right" is said while a file is imported: it waits for the table, and has nothing that the import asks for next', async () => {
    const { table, doc } = await rested()
    await imported(table.id, limitsWith({ 'NEW DE': '6000' }), 1)
    const [source] = await sources(doc)
    const said = await oneAfterTheOther(
      world.w,
      (tx) => tx`select 1 from config_tables where id = ${table.id} for no key update`,
      () => stillRight(P.editor, doc, source!),
      async (tx) => {
        await tx`select 1 from requirement_sources where id = ${source!.id} for no key update`
        await tx`select 1 from requirement_source_config_rows where source_id = ${source!.id} for update`
      },
    )
    expect([said.status, (await states(doc))['1.1']]).toEqual([200, 'same'])
  })

  test('two people import at once: one of them is told; so is who looked at an older one', async () => {
    const { table } = await create()
    const answers = await Promise.all([again(P.owner, table.id, limitsWith({ 'NEW DE': '6000' })), again(P.editor, table.id, limitsWith({ 'NEW DE': '7000' }))])
    expect(answers.map((a) => a.status).sort()).toEqual([201, 409])
    expect(errorOf(answers.find((a) => a.status === 409)!)).toEqual([409, 'conflict', 'changed_meanwhile'])
    expect((await detail(table.id)).imports).toHaveLength(2)
    expect(errorOf(await again(P.owner, table.id, LIMITS, { version: 2, takenOn: day(-2) }))).toEqual([422, 'config_table_refused', 'older'])
    // the key goes on: a file without it is refused
    expect(errorOf(await again(P.owner, table.id, [['CUSTOMER_TYPE', 'MAX_AMOUNT'], ['NEW', '1']], { version: 2 }))).toEqual([422, 'config_table_refused', 'key_missing'])
  })

  test('a source that is named while an import runs is compared with it', async () => {
    const { table } = await create()
    const doc = await newDoc()
    await Promise.all([again(P.owner, table.id, limitsWith({ 'NEW DE': '6000' })), rest(doc, table.id, ['NEW', 'DE'])])
    const [source] = await sources(doc)
    const { seen, now } = source!.configRow!
    expect([seen.value === '6000' ? now : now?.value]).toEqual([seen.value === '6000' ? null : '6000'])
  })
})

describe('the tables of a project', () => {
  test('one name of one system is one table; another system has its own', async () => {
    await create(LIMITS, { name: 'T_LIMITS', system: 'ERP' })
    const taken = await call(P.owner, 'POST', ofProject(), createBody(LIMITS, { name: 't_limits', system: 'erp' }))
    expect(errorOf(taken)).toEqual([409, 'conflict', 'name_taken'])
    await create(LIMITS, { name: 'T_LIMITS', system: 'CRM' })
    await create(LIMITS, { name: 'T_LIMITS', system: undefined })
    expect((await list()).items.map((t) => [t.name, t.system])).toEqual([['T_LIMITS', null], ['T_LIMITS', 'CRM'], ['T_LIMITS', 'ERP']])
    const twice = createBody(LIMITS, { name: 'T_RATES' })
    const answers = await Promise.all([call(P.owner, 'POST', ofProject(), twice), call(P.editor, 'POST', ofProject(), twice)])
    expect(answers.map((a) => a.status).sort()).toEqual([201, 409])
  })

  test('the same request sent twice is one import', async () => {
    const [body, headers] = [createBody(), { 'idempotency-key': crypto.randomUUID() }]
    const [first, second] = [await call(P.owner, 'POST', ofProject(), body, headers), await call(P.owner, 'POST', ofProject(), body, headers)]
    expect([first.status, second.status, second.body.table.id]).toEqual([201, 201, first.body.table.id])
    expect((await detail(first.body.table.id)).imports).toHaveLength(1)
  })

  test('at most 200, and 20 files a minute', async () => {
    const { w } = world
    const { table } = await create()
    await w.t.admin`insert into config_tables (id, org_id, project_id, name, key_columns, version, created_at, updated_at) select gen_random_uuid(), ${A}, ${world.project}, 'Made up ' || i, '{A}', 1, now(), now() from generate_series(1, 199) i`
    await w.t.admin`insert into config_table_versions (table_id, version, org_id, taken_on, columns, row_count, imported_at) select id, 1, org_id, current_date, '{A,B}', 0, now() from config_tables where name like 'Made up %'`
    expect(errorOf(await call(P.owner, 'POST', ofProject(), createBody()))).toEqual([422, 'limit_reached', 'config_tables_per_project'])
    expect((await list()).items).toHaveLength(200)
    // what is there goes on
    expect((await imported(table.id, LIMITS, 1)).table.version).toBe(2)
    for (let i = 0; i < CONFIG_TABLE_LIMITS.filesPerMinute; i++) expect((await call(P.editor, 'POST', ofProject('/check'), { file: fileOf('A;B\n1;2') })).status).toBe(200)
    expect(errorOf(await call(P.editor, 'POST', ofProject('/check'), { file: fileOf('A;B\n1;2') }))[1]).toBe('rate_limited')
    // looking at them is not limited by it
    expect((await list(P.editor)).items).toHaveLength(200)
  })

  test('taken off: its rows go, a rule keeps the value it rests on, and the table goes on when it is imported again', async () => {
    const { table, doc } = await rested()
    const unused = await create()
    for (const id of [table.id, unused.table.id]) expect((await call(P.editor, 'DELETE', ofProject(`/${id}`))).status).toBe(204)
    expect([(await list()).items, (await call(P.owner, 'GET', ofProject(`/${table.id}`))).status, (await call(P.owner, 'DELETE', ofProject(`/${table.id}`))).status]).toEqual([[], 404, 404])
    expect([...(await world.w.t.admin`select id from config_tables`), ...(await world.w.t.admin`select cells from config_table_rows`)]).toEqual([{ id: table.id }] as never)
    expect((await sources(doc))[0]).toMatchObject({ quote: '5000', configRow: { removed: true, state: 'same', seen: { value: '5000' } } })
    expect(errorOf(await name(P.owner, doc, table.id, ['NEW', 'FR'], 'MAX_AMOUNT'))[2]).toBe('config_table_not_found')
    expect((await audits('specs.config_table.removed')).slice(-2)).toEqual([{ project_id: world.project, table_id: table.id, sources: 4 }, { project_id: world.project, table_id: unused.table.id, sources: 0 }])
    // the same table once more: the rules are compared with it
    const back = await create(limitsWith({ 'NEW DE': '6000' }), { name: table.name, takenOn: day() })
    expect([back.table.id, back.sourcesChanged, back.import.version]).toEqual([table.id, 2, 2])
    expect(await states(doc)).toEqual({ '1.1': 'changed', '1.2': 'same', '1.3': 'same', '1.4': 'changed' })
    expect((await sources(doc))[0]!.configRow!.removed).toBe(false)
  })
})

describe('who may', () => {
  test('everybody of the project reads; who edits its documents imports and removes; nobody else knows of it', async () => {
    const { table } = await create()
    const file = fileOf(csv(LIMITS))
    const requests: Record<string, (who: Person | null, orgId?: string) => Promise<number>> = {
      list: async (who, orgId) => (await call(who, 'GET', ofProject('', world.project, orgId))).status,
      get: async (who, orgId) => (await call(who, 'GET', ofProject(`/${table.id}`, world.project, orgId))).status,
      check: async (who, orgId) => (await call(who, 'POST', ofProject('/check', world.project, orgId), { file })).status,
      create: async (who, orgId) => (await call(who, 'POST', ofProject('', world.project, orgId), createBody())).status,
      import: async (who, orgId) => (await call(who, 'POST', ofProject(`/${table.id}/imports`, world.project, orgId), { file, takenOn: day(), version: (await list(P.owner)).items.find((t) => t.id === table.id)?.version ?? 1 })).status,
      remove: async (who, orgId) => (await call(who, 'DELETE', ofProject(`/${table.id}`, world.project, orgId))).status,
    }
    const run = async (who: Person | null, orgId?: string) => {
      const out: Record<string, number> = {}
      for (const [id, ask] of Object.entries(requests)) out[id] = await ask(who, orgId)
      return out
    }
    expect(await run(P.viewer)).toEqual({ list: 200, get: 200, check: 403, create: 403, import: 403, remove: 403 })
    const none = { list: 404, get: 404, check: 404, create: 404, import: 404, remove: 404 }
    expect(await run(P.stranger)).toEqual(none)
    expect(await run(P.outsider)).toEqual(none)
    expect(await run(P.outsider, world.c.orgB.id)).toEqual(none)
    expect(await run(null)).toEqual({ list: 401, get: 401, check: 401, create: 401, import: 401, remove: 401 })
    expect([(await list(P.viewer)).allowed, (await list(P.editor)).allowed]).toEqual([[], ['import', 'remove']])
    expect(await run(P.editor)).toEqual({ list: 200, get: 200, check: 200, create: 201, import: 201, remove: 204 })
    // the table of one project is none of another
    const mine = await create()
    for (const [method, path, body] of [['GET', '', undefined], ['DELETE', '', undefined], ['POST', '/imports', { file, takenOn: day(), version: 1 }]] as const) expect((await call(P.owner, method, ofProject(`/${mine.table.id}${path}`, world.other), body)).status).toBe(404)
    expect((await call(P.owner, 'POST', ofProject('/check', world.other), { file, tableId: mine.table.id })).status).toBe(404)
  })

  test('a person the document alone is shared with sees no value of it, and names none', async () => {
    const { table, doc } = await rested()
    await imported(table.id, limitsWith({ 'NEW DE': '6000' }), 1)
    good(await call(P.owner, 'PUT', orgPath(`/documents/${doc.id}/shares/${P.stranger.userId}`), { role: 'commenter' }))
    const seen = await sources(doc, P.stranger)
    expect(seen.map((s) => [s.readable, s.name, s.quote, s.configRow])).toEqual(seen.map(() => [false, null, null, null]))
    expect(errorOf(await name(P.stranger, doc, table.id, ['NEW', 'FR'], 'MAX_AMOUNT', '1.5'))[0]).toBe(403)
    expect((await call(P.stranger, 'POST', `${sourcesPath(doc)}/${seen[0]!.id}/confirm`, { changedAt: new Date(world.w.clock.now).toISOString() })).status).toBe(403)
  })
})

test('the kill switch: no route answers, nothing can be named and nothing is marked; what is stored stays', async () => {
  const { table, doc } = await rested()
  await imported(table.id, limitsWith({ 'NEW DE': '6000' }), 1)
  await world.switchedOff('specs.config_tables', async () => {
    for (const answer of [
      await call(P.owner, 'GET', ofProject()), await call(P.owner, 'GET', ofProject(`/${table.id}`)), await call(P.owner, 'POST', ofProject('/check'), { file: fileOf('A;B\n1;2') }), await call(P.owner, 'POST', ofProject(), createBody()),
      await again(P.owner, table.id, LIMITS, { version: 2 }), await call(P.owner, 'DELETE', ofProject(`/${table.id}`)), await call(P.owner, 'GET', ofProject(`/candidates?repository=${Bun.randomUUIDv7()}`)), await name(P.owner, doc, table.id, ['NEW', 'FR'], 'MAX_AMOUNT', '1.5'),
    ]) expect(errorOf(answer)).toEqual([403, 'feature_disabled', 'specs.config_tables'])
    const [source] = await sources(doc)
    expect(source).toMatchObject({ quote: '5000', configRow: { state: 'same', seen: { value: '5000' }, now: null, changedAt: null } })
    expect((await toCheck()).counts.all).toBe(0)
    // nobody says of a change they are not shown that the rule still holds
    expect(await stillRight(P.owner, doc, source!, { changedAt: new Date(world.w.clock.now).toISOString() })).toMatchObject({ status: 200, body: { quote: '5000' } })
  })
  expect((await toCheck()).counts.all).toBe(2)
})

test('a file that is no table, sent as one', async () => {
  for (const [bytes, reason] of [[bytesOf('PK\u0003\u0004 not a workbook'), 'unreadable'], [new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 9]), 'old_excel'], [bytesOf('A\nB\n'), 'one_column']] as const) {
    expect(errorOf(await call(P.editor, 'POST', ofProject('/check'), { file: fileOf(bytes) }))).toEqual([422, 'config_table_refused', reason])
  }
  expect((await call(P.editor, 'POST', ofProject('/check'), { file: { name: 'a.csv', content: 'A'.repeat(4 * Math.ceil(CONFIG_TABLE_LIMITS.fileBytes / 3) + 400_000) } })).status).toBe(413)
})
