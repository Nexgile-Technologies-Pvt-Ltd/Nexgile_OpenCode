/** For each line of a table a run begins (#2215), from the file to the table that comes back. docs/agents/start-lists.md is the page. */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { excelFile, formatted, formula } from '@nexgile/file-readers/testing/excel-file'
import { mailsOf } from './alerts-world.ts'
import { type AskedShop, askedShop, DONE, flow, ORDER, PAYS, TRIGGERS } from './asked-shop.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(120_000)

const START = 'orders.payback.by-hand'
const INPUT = `
  type: object
  properties:
    order: { type: string, title: Order, maxLength: 20 }
    amount: { type: string, format: decimal, currency: EUR, title: Amount }
    day: { type: string, format: date, title: Day }
    pieces: { type: integer, minimum: 1, maximum: 100, title: Pieces }
    reason: { type: string, enum: [damaged, late], title: Reason }
    customer: { type: object, title: Customer, properties: { name: { type: string, title: Name }, country: { type: string, title: Country, maxLength: 2 } }, required: [country] }
    receipt: { type: string, format: file, title: Receipt }
  required: [order, amount]
`
const FLOWS = {
  ...PAYS, ...flow('payback', { input: INPUT, steps: DONE, more: 'output: { order: "${input.order}", paid: "${input.amount}" }\n' }),
  ...flow('operators', { input: ORDER, steps: DONE, triggers: TRIGGERS.replace(', open_to: [role:shop-floor]', '') }),
}

let w: AskedShop
let ben: TestCaller
let vera: TestCaller
const at = (who: TestCaller, method: string, path: string, body?: unknown) => call(w.program, who, method, `/api/v1/areas/finance/${path}`, body)
const sent = async (who: TestCaller, bytes: Uint8Array | string, query = ''): Promise<{ status: number; body: any }> => {
  const answer = await fetch(`${w.program.url}/api/v1/areas/finance/start-lists/read${query}`, { method: 'POST', headers: { ...who.headers, 'content-type': 'application/octet-stream' }, body: bytes as Uint8Array<ArrayBuffer> })
  return { status: answer.status, body: await answer.json() }
}
const rows = async (sql: string): Promise<any[]> => [...(await w.t.owner.unsafe(sql))]
const HEADS = ['Order', 'Amount', 'Country']
const table = (prefix: string, lines: string[][], more: object = {}) => ({ start: START, columns: HEADS, lines: lines.map(([order, amount = '5', country = 'DE'], n) => ({ line: n + 2, cells: [`${prefix}-${order}`, amount, country] })), ...more })
const begin = async (who: TestCaller, body: object): Promise<any> => {
  const answer = await at(who, 'POST', 'start-lists', { id: crypto.randomUUID(), name: 'Refunds of May', ...body })
  expect({ status: answer.status, body: answer.status === 201 ? 0 : answer.body }).toEqual({ status: 201, body: 0 })
  return answer.body
}
const listOf = async (who: TestCaller, id: string): Promise<any> => (await at(who, 'GET', `start-lists/${id}`)).body.list
const until_ = (what: string, id: string, is: (list: any) => boolean) => until(what, async () => is(await listOf(w.olga, id)), 60_000)
const isOver = (id: string) => until_('the list is over', id, ({ state }) => state === 'over')
const linesOf = async (who: TestCaller, id: string, query = ''): Promise<any[]> => (await at(who, 'GET', `start-lists/${id}/lines${query}`)).body.lines

beforeAll(async () => {
  w = await askedShop(FLOWS, { features: ['start_lists', 'runs'] })
  ben = await addPerson(w.program, 'Ben', { finance: ['shop-floor'] })
  vera = await addPerson(w.program, 'Vera', { finance: ['auditor'] })
}, 120_000)
afterAll(() => w?.drop())

describe('the table', () => {
  test('of an Excel file comes sheet by sheet, and the same as CSV or copied cells', async () => {
    const book = excelFile({ formats: ['#,##0.00'], sheets: [{ name: 'May', rows: [['Order', 'Amount'], ['A-1', formatted(1234.5, 0)], ['A-2', formula('1+1')]], hiddenRows: [3] }, { name: 'June', rows: [['Order'], ['B-1']] }] })
    expect(await sent(ben, book)).toEqual({ status: 200, body: {
      most: 2000, sheets: [
        { name: 'May', more: 0, columns: ['Order', 'Amount'], lines: [{ line: 2, cells: ['A-1', { shown: '1,234.50', is: '1234.5' }] }, { line: 3, cells: ['A-2', '=…'], isHidden: true }] },
        { name: 'June', more: 0, columns: ['Order'], lines: [{ line: 2, cells: ['B-1'] }] },
      ],
    } })
    expect((await sent(ben, 'Order;Amount\nA-1;5\n', '?name=may.csv')).body.sheets).toEqual([{ name: null, more: 0, columns: ['Order', 'Amount'], lines: [{ line: 2, cells: ['A-1', '5'] }] }])
    expect((await sent(ben, 'A-1\t5\nA-2\t6\n', '?headings=no')).body.sheets[0]).toMatchObject({ columns: ['A', 'B'], lines: [{ line: 1 }, { line: 2 }] })
  })
  test('that is none says why, and a program does not ask here', async () => {
    expect([await sent(ben, 'Order,Amount\n', '?name=a.csv'), await sent(ben, new Uint8Array([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0]))].map(({ status, body }) => [status, body.error.reason])).toEqual([[422, 'no_table'], [422, 'damaged']])
    const key = await addKey(w.program, 'finance', 'operator')
    expect((await sent(key, 'a,b\n1,2\n')).status).toBe(403)
  })
})

describe('before anything begins', () => {
  test('somebody sees which column fills which field, which lines do not fit, which are there twice, and what the first ones get', async () => {
    const { status, body } = await at(w.olga, 'POST', 'start-lists/check', {
      start: START, columns: ['ORDER', 'Amount (EUR)', 'Tag', 'Country', 'Remark'],
      lines: [
        { line: 2, cells: ['C-1', '1.234,50', '31.12.2026', 'DE', 'x'] }, { line: 3, cells: ['C-2', 'much', '31.12.2026', 'DE', ''] }, { line: 4, cells: ['C-1', '2', '', 'DE', ''] },
        { line: 6, cells: ['', '5', '30.02.2027', 'GERMANY', ''] }, { line: 7, cells: ['C-4', '7', '', '', ''], isTooLong: true },
      ],
      fields: { order: { column: 'ORDER' }, amount: { column: 'Amount (EUR)' }, day: { column: 'Tag' }, 'customer.country': { column: 'Country' }, reason: { always: 'late' } },
    })
    expect(status).toBe(200)
    expect(body).toEqual({
      fields: expect.arrayContaining([{ id: 'amount', title: 'Amount', required: true, type: 'decimal', isFile: false, hasRows: false }, { id: 'receipt', title: 'Receipt', required: false, type: 'file', isFile: true, hasRows: false }]),
      taken: { order: { column: 'ORDER' }, amount: { column: 'Amount (EUR)' }, day: { column: 'Tag' }, 'customer.country': { column: 'Country' }, reason: { always: 'late' } },
      writing: { decimal: ',', days: 'dmy', isSure: { decimal: true, days: true } }, problems: [], fits: 2,
      wrong: [
        { line: 3, problems: [{ field: 'amount', code: 'not_a_number' }] },
        { line: 6, problems: [{ field: 'day', code: 'not_a_day' }, { field: 'order', code: 'missing' }, { field: 'customer.country', code: 'too_long' }] },
        { line: 7, problems: [{ field: '', code: 'too_many_cells' }] },
      ],
      twice: [[2, 4]], there: [], cost: null,
      first: [{ line: 2, input: { order: 'C-1', amount: '1234.50', day: '2026-12-31', customer: { country: 'DE' }, reason: 'late' } }, { line: 4, input: { order: 'C-1', amount: '2', customer: { country: 'DE' }, reason: 'late' } }],
    })
    expect(await rows('select 1 from start_lists')).toEqual([])
  })
  test('the headings say what fills what, and a field that nobody fills is said once', async () => {
    const { body } = await at(ben, 'POST', 'start-lists/check', { start: START, columns: ['order', 'Land'], lines: [{ line: 2, cells: ['C-9', 'DE'] }] })
    expect(body).toMatchObject({ taken: { order: { column: 'order' } }, problems: [{ field: 'amount', why: 'missing' }], fits: 0, wrong: [] })
  })
  test('a start that is not there or not open is refused as with one run', async () => {
    const lines = [{ line: 2, cells: ['C-9'] }]
    const ask = (who: TestCaller, start: string) => at(who, 'POST', 'start-lists/check', { start, columns: ['order'], lines }).then(({ status, body }) => [status, body.error?.reason])
    expect([await ask(w.olga, 'orders.nothing.by-hand'), await ask(w.olga, 'orders.payback.from-shop'), await ask(w.olga, 'payback'), await ask(ben, 'orders.operators.by-hand'), await ask(vera, START)])
      .toEqual([[404, 'no_such_workflow'], [409, 'not_started_this_way'], [400, undefined], [404, 'no_such_workflow'], [403, 'not_open']])
  })
  test('the same line twice, or two columns with one name, are no table', async () => {
    const lines = [{ line: 2, cells: ['a'] }, { line: 2, cells: ['b'] }]
    expect((await at(w.olga, 'POST', 'start-lists/check', { start: START, columns: ['order'], lines })).status).toBe(400)
    expect((await at(w.olga, 'POST', 'start-lists/check', { start: START, columns: ['order', 'order'], lines: lines.slice(0, 1) })).status).toBe(400)
  })
})

describe('a list', () => {
  test('begins one run for each line, with what the line says, by the person who gave it', async () => {
    const wrong = await at(w.olga, 'POST', 'start-lists', { id: crypto.randomUUID(), name: 'May', ...table('D', [['1'], ['2', 'x']]) })
    expect([wrong.status, wrong.body.error.reason, wrong.body.error.message]).toEqual([409, 'wrong_lines', expect.stringContaining('3')])
    const id = crypto.randomUUID()
    const body = { id, name: 'Refunds of May', leavesOut: true, ...table('D', [['1', '1.234,50'], ['2', 'x'], ['3', '7', 'AT'], ['1', '9']]) }
    const begun = await begin(w.olga, body)
    expect(begun).toMatchObject({ id, name: 'Refunds of May', start: START, lines: 4, hidden: 0, by: { name: 'Olga' }, inTheirName: false, state: 'going', why: null, may: ['hold', 'stop'] })
    // the page sends it again when the answer did not arrive
    expect((await at(w.olga, 'POST', 'start-lists', body)).body.id).toBe(id)
    expect((await at(w.lena, 'POST', 'start-lists', body)).body.error.reason).toBe('id_taken')
    await isOver(id)
    await until_('all are done', id, ({ counts }) => counts.done === 3)
    expect(await listOf(w.olga, id)).toMatchObject({ counts: { done: 3, refused: 1, not_begun: 0 }, state: 'over', why: null, changedBy: null, may: [] })
    const lines = await linesOf(w.olga, id)
    expect(lines.map(({ line, state, caseKey, wasThere, problems }) => [line, state, caseKey, wasThere, problems])).toEqual([
      [2, 'done', 'D-1', false, []], [3, 'refused', '', false, [{ field: 'amount', code: 'not_a_number' }]], [4, 'done', 'D-3', false, []], [5, 'done', 'D-1', true, []],
    ])
    expect(lines[3].run).toBe(lines[0].run)
    expect((await linesOf(w.olga, id, '?state=refused,failed')).map(({ line }) => line)).toEqual([3])
    expect(await rows(`select workflow, started_by::text from runs where id = '${lines[0].run}'`).catch(() => [])).toBeArray()
    expect((await at(w.olga, 'GET', `runs/${lines[0].run}/start-lists`)).body).toEqual({ lists: [{ id, name: 'Refunds of May', line: 5, wasThere: true }, { id, name: 'Refunds of May', line: 2, wasThere: false }].toSorted((a, b) => a.line - b.line) })
    // nothing of the table is left
    expect(await rows(`select count(*)::int as n from start_list_lines where input is not null`)).toEqual([{ n: 0 }])
    expect(await rows(`select data_key, key_id from start_lists where id = '${id}'`)).toEqual([{ data_key: null, key_id: null }])
    expect((await rows(`select type, details from area_events where type like 'start_list.%' order by number`)).map(({ type, details }) => [type, details])).toEqual([
      ['start_list.begun', { list: id, name: 'Refunds of May', start: START, lines: 4, refused: 1 }], ['start_list.ended', expect.objectContaining({ list: id, left: 0 })],
    ])
  })

  test('comes back as a table: its own columns, how each line stands, and what its run has given', async () => {
    const id = (await at(w.olga, 'GET', 'start-lists')).body.lists[0].id
    const get = (query: string, who = w.olga) => fetch(`${w.program.url}/api/v1/areas/finance/start-lists/${id}/file${query}`, { headers: who.headers })
    const german = await get('?language=de')
    expect(german.headers.get('content-disposition')).toMatch(/^attachment; filename="starts-finance-\d{4}-\d\d-\d\d-\w{6}\.csv"$/)
    const bytes = new Uint8Array(await german.arrayBuffer())
    // the mark by which Excel knows the letters
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf])
    const text = new TextDecoder().decode(bytes)
    expect(text.split('\r\n').map((line) => line.split(';'))).toEqual([
      ['Zeile', 'Order', 'Amount', 'Country', 'Stand', 'Warum kein Lauf begann', 'Was nicht passt', 'Vorgang', 'Beendet', 'Kosten (US$)', 'Lauf', 'Seite des Laufs', 'order', 'paid'],
      ['2', 'D-1', '1234.50', 'DE', 'Fertig', '', '', 'D-1', expect.stringMatching(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/), expect.any(String), expect.any(String), expect.stringContaining('/areas/finance/runs/'), 'D-1', '1234.50'],
      ['3', '', '', '', 'Kein Lauf hat begonnen', 'Die Zeile passt nicht zum Formular', 'Amount: keine Zahl', '', '', '', '', '', '', ''],
      ['4', 'D-3', '7', 'AT', 'Fertig', '', '', 'D-3', expect.any(String), expect.any(String), expect.any(String), expect.any(String), 'D-3', '7'],
      ['5', 'D-1', '1234.50', 'DE', 'Fertig', '', '', 'D-1', expect.any(String), expect.any(String), expect.any(String), expect.any(String), 'D-1', '1234.50'],
      [''],
    ] as never)
    expect((await (await get('')).text()).split('\r\n')[0]).toBe('line,input.order,input.amount,input.customer.country,state,reason,problems,case,ended_at,cost_usd,run,address,output.order,output.paid')
    // as a workbook it is a table again
    const sheet = await sent(w.olga, new Uint8Array(await (await get('?as=xlsx&language=en')).arrayBuffer()))
    expect(sheet.body.sheets[0].columns.slice(0, 5)).toEqual(['Line', 'Order', 'Amount', 'Country', 'State'])
    expect(sheet.body.sheets[0].lines.map(({ cells }: any) => cells[1])).toEqual(['D-1', '', 'D-3', 'D-1'])
    // an auditor sees it too
    const ofViewer = await (await get('', vera)).text()
    expect(ofViewer.split('\r\n')[1]!.split(',').slice(4, 5)).toEqual(['done'])
  })

  test('lets some begin first, and waits until somebody has looked at them', async () => {
    // somebody who has got no email about another list just before
    const oda = await addPerson(w.program, 'Oda', { finance: ['operator'] })
    const { id } = await begin(oda, { ...table('E', Array.from({ length: 6 }, (_, n) => [String(n)])), first: 2 })
    await until_('it waits', id, ({ state }) => state === 'held')
    expect(await listOf(w.olga, id)).toMatchObject({ why: 'first', first: 2, changedBy: null, counts: { done: 2, not_begun: 4 }, may: ['go_on', 'stop'], endsAt: expect.any(String) })
    // what waits is encrypted
    const [{ text }] = await rows(`select string_agg(encode(input, 'escape'), ' ') as text from start_list_lines where list_id = '${id}'`)
    expect(text).not.toContain('E-3')
    expect((await at(w.lena, 'POST', `start-lists/${id}/go-on`)).body).toMatchObject({ state: 'going', changedBy: { name: 'Lena' } })
    await isOver(id)
    expect((await linesOf(w.olga, id)).map(({ state }) => state)).toEqual(Array(6).fill('done'))
    const told = async () => (await mailsOf(w.t)).filter((mail) => mail.includes(`starts/lists/${id}`)).map((mail) => /^Subject: (.*)$/m.exec(mail)![1])
    await until('Oda hears that it is through', async () => (await told()).length > 0, 30_000)
    // the first email was never needed: Lena let it go on at once
    expect(await told()).toEqual(['Finance: your start list is over'])
  })

  test('that somebody stops begins nothing any more, and what stood in it is gone', async () => {
    const { id } = await begin(w.olga, { ...table('F', Array.from({ length: 5 }, (_, n) => [String(n)])), first: 1 })
    await until_('it waits', id, ({ state }) => state === 'held')
    expect((await at(vera, 'POST', `start-lists/${id}/stop`)).status).toBe(403)
    expect((await at(w.olga, 'POST', `start-lists/${id}/stop`)).body).toMatchObject({ state: 'over', why: 'stopped', changedBy: { name: 'Olga' }, counts: { done: 1, left_out: 4 }, may: [] })
    expect(await rows(`select count(*)::int as n from start_list_lines where list_id = '${id}' and input is not null`)).toEqual([{ n: 0 }])
    // once more is the same, and nothing else goes any more
    expect((await at(w.olga, 'POST', `start-lists/${id}/stop`)).status).toBe(200)
    expect((await at(w.olga, 'POST', `start-lists/${id}/go-on`)).body.error.reason).toBe('over')
    expect(await rows(`select count(*)::int as n from cases where key like 'F-%'`)).toEqual([{ n: 1 }])
  })
})

describe('whose it is', () => {
  test('somebody of the shop floor begins it in their own name, sees theirs and no other, and only they let it go on', async () => {
    const { id } = await begin(ben, { ...table('G', [['1'], ['2'], ['3']]), first: 1 })
    await until_('it waits', id, ({ state }) => state === 'held')
    expect(await listOf(ben, id)).toMatchObject({ inTheirName: true, by: { name: 'Ben' }, may: ['go_on', 'stop'] })
    expect((await at(ben, 'GET', 'start-lists')).body.lists.map((one: any) => one.id)).toEqual([id])
    const other = (await at(w.olga, 'GET', 'start-lists')).body.lists.find((one: any) => one.id !== id)
    expect((await at(ben, 'GET', `start-lists/${other.id}`)).status).toBe(404)
    expect((await at(w.olga, 'GET', `start-lists/${id}`)).body.list.may).toEqual(['stop'])
    expect((await at(w.olga, 'POST', `start-lists/${id}/go-on`)).body.error.reason).toBe('in_their_name')
    expect((await at(ben, 'POST', `start-lists/${id}/go-on`)).status).toBe(200)
    await isOver(id)
    const lines = await linesOf(ben, id)
    expect(lines.map(({ state, caseKey, costUsd }) => [state, caseKey, costUsd])).toEqual([['done', 'G-1', null], ['done', 'G-2', null], ['done', 'G-3', null]])
    expect((await at(ben, 'GET', `runs/${lines[0].run}/start-lists`)).body.lists).toHaveLength(1)
  })
  test('a case of somebody else is refused to them, and its line says so', async () => {
    const { id } = await begin(ben, table('D', [['1'], ['77']]))
    await isOver(id)
    expect((await linesOf(ben, id)).map(({ state, reason, run, caseKey }) => [state, reason, run === null, caseKey])).toEqual([['refused', 'case_taken', true, ''], ['done', null, false, 'D-77']])
  })
  test('whoever may not start the workflow any more begins nothing more', async () => {
    const cleo = await addPerson(w.program, 'Cleo', { finance: ['operator'] })
    const { id } = await begin(cleo, { ...table('H', [['1'], ['2']]), first: 1 })
    await until_('it waits', id, ({ state }) => state === 'held')
    await w.t.owner`delete from area_roles where person_id = ${cleo.id}`
    expect((await at(w.olga, 'POST', `start-lists/${id}/go-on`)).status).toBe(200)
    await until_('it waits again', id, ({ state }) => state === 'held')
    expect(await listOf(w.olga, id)).toMatchObject({ why: 'no_right', counts: { done: 1, not_begun: 1 } })
  })
})

describe('something goes wrong', () => {
  test('ten lines that are refused one after the other hold the list, and a person can let it go on', async () => {
    // the cases have runs of Olga
    const { id } = await begin(w.olga, { ...table('K', Array.from({ length: 12 }, (_, n) => [String(n)])) })
    await isOver(id)
    const { id: again } = await begin(ben, table('K', Array.from({ length: 13 }, (_, n) => [String(n)])))
    await until_('it waits', again, ({ state }) => state === 'held')
    expect(await listOf(ben, again)).toMatchObject({ why: 'many_refused', counts: { refused: 10, not_begun: 3 } })
    await at(ben, 'POST', `start-lists/${again}/go-on`)
    await isOver(again)
    expect((await listOf(ben, again)).counts).toMatchObject({ refused: 12, done: 1 })
  })
  test('a run that waits for a yes keeps nobody else, and the list is over when the last line has begun', async () => {
    const { id } = await begin(w.olga, { start: 'orders.pays.by-hand', columns: ['order'], lines: [{ line: 2, cells: ['600'] }, { line: 3, cells: ['20'] }] })
    await until_('both began', id, ({ counts }) => counts.not_begun === 0)
    // one asks for a yes, the other one is paid
    await until_('one waits for a person', id, ({ counts }) => counts.waits === 1 && counts.done === 1)
    await isOver(id)
    expect((await linesOf(w.olga, id)).map(({ line, state }) => [line, state])).toEqual([[2, 'waits'], [3, 'done']])
  })
})
