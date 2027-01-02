/**
 * #2530: somebody explains that some rows of a table do not count, and a number that was approved before counts them on. It is said on the page of the number and on that of the table. Run by
 * `bun run test:platform looks-past` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { companyWorld, from, keyOf, WORDS, type CompanyWorld } from './company-world.ts'

setDefaultTimeout(60_000)
type Content = Record<string, unknown>
let m: CompanyWorld
beforeAll(async () => {
  m = await companyWorld('looks-past')
  await m.source('CRM')
  await m.source('ERP', [m.owner, m.admin])
}, 120_000)
beforeEach(async () => { for (const table of ['company_map_entries', 'company_map_texts', 'company_map_versions', 'company_map_decisions', 'company_maps', 'data_tables']) await m.w.t.admin.unsafe(`delete from ${table} where org_id = '${m.c.orgA.id}'`) })
afterAll(async () => { await m?.w.close() }, 60_000)

const asks = (connection: string): Content => ({ questions: { connection, rows: [{ who: 'role:sales', all: true }] } })
const SAYS = 'done: finished. void: entered by mistake, it does not count.'
const STATE = { type: 'string', title: 'State', agents_may: ['show', 'group'] }
const invoice = (state: Content = {}, connection = 'crm'): Content => { const { fields, ...rest } = WORDS.object('invoice'); return { ...rest, title: 'Invoices', fields: { ...(fields as Content), number: { type: 'string', title: 'Number', agents_may: ['show', 'join'] }, state: { ...STATE, ...state } }, ...asks(connection) } }
/** Writes it, or writes it again. */
async function put(key: string, content: Content): Promise<void> {
  const { kind, id } = keyOf(key)
  const text = { id, ...(kind === 'object' ? { source: from('crm', `sales.${id}`) } : {}), ...content }
  const there = await m.w.call(m.admin, 'GET', m.url(`/entries/${key}`))
  const { status, text: says } = there.status === 404 ? await m.w.call(m.admin, 'POST', m.url('/entries'), { kind, content: text }) : await m.w.call(m.admin, 'PUT', m.url(`/entries/${key}`), { content: text, revision: there.body.revision ?? there.body.entry?.revision })
  expect([key, status, status < 300 ? '' : says.slice(0, 600)]).toEqual([key, there.status === 404 ? 201 : 200, ''])
}
const points = async (key: string, who = m.owner): Promise<Array<[string | null | undefined, string]>> => (await m.entry(key, who)).open.filter(({ code }) => code === 'looks_past').map(({ field, text }) => [field, text])

const OF_NUMBER = `The map says of "State" of "Invoices": "${SAYS}" This number does not look at that, and counts every row. When some of them do not count, leave them out in its condition. When all of them are meant, say so in its description, and name "State" there.`
const ofTable = (numbers: string): string => `Every row counts in ${numbers}, whatever stands in "State", and its explanation says that some of them do not count. Leave those rows out in the condition of the number, or say in its description that all of them are meant, and name "State" there.`

test('the page of a number and that of its table say it as soon as somebody has explained the column, and until the number has an answer', async () => {
  await put('object/invoice', invoice())
  await put('number/turnover', { ...WORDS.number('turnover'), title: 'Turnover' })
  await put('number/invoices', { ...WORDS.number('invoices'), title: 'Invoices', formula: 'count()', unit: 'invoices' })
  for (const key of ['number/turnover', 'number/invoices', 'object/invoice']) expect([key, await points(key)]).toEqual([key, []])
  await put('object/invoice', invoice({ description: SAYS }))
  expect(await points('number/turnover')).toEqual([['where', OF_NUMBER]])
  expect(await points('number/invoices')).toEqual([['where', OF_NUMBER]])
  expect(await points('object/invoice')).toEqual([['fields.state', ofTable('"Invoices" and "Turnover"')]])
  // one leaves these rows out, and the other one says that it means all
  await put('number/turnover', { ...WORDS.number('turnover'), title: 'Turnover', where: 'state != "void"' })
  expect([await points('number/turnover'), await points('object/invoice')]).toEqual([[], [['fields.state', ofTable('"Invoices"')]]])
  await put('number/invoices', { ...WORDS.number('invoices'), title: 'Invoices', formula: 'count()', unit: 'invoices', description: 'Everything that was ever entered, whatever its state.' })
  for (const key of ['number/turnover', 'number/invoices', 'object/invoice']) expect([key, await points(key)]).toEqual([key, []])
})
test('a number that adds up cents and calls them EUR says so, and can be approved all the same', async () => {
  const { fields, ...rest } = invoice()
  await put('object/invoice', { ...rest, fields: { ...(fields as Content), net_ct: { type: 'integer', title: 'Net in cents', agents_may: ['show', 'add_up'] } } })
  const cents = async (more: Content): Promise<Array<string | null | undefined>> => {
    await put('number/turnover', { ...WORDS.number('turnover'), title: 'Turnover', formula: 'sum(net_ct)', unit: 'EUR', ...more })
    return (await m.entry('number/turnover', m.owner)).open.filter(({ code }) => code === 'in_cents').flatMap(({ field, text }) => [field, text])
  }
  expect(await cents({})).toEqual(['unit', '"Net in cents" of "Invoices" is kept in cents, and the unit of this number is "EUR". So it reads a hundred times too large. Say of "Net in cents" in the table that it is kept in cents: then every answer has it in full. Or divide the formula by 100, or write "cents" as the unit.'])
  const { digest, revision } = await m.entry('number/turnover', m.owner)
  expect((await m.w.call(m.owner, 'POST', m.url('/entries/number/turnover'), { decision: 'approve', seen: digest, revision })).status).toBe(200)
  expect([await cents({ formula: 'sum(net_ct) / 100' }), await cents({ unit: 'cents' })]).toEqual([[], []])
  // once the table says it, the same formula is right
  await put('object/invoice', { ...rest, fields: { ...(fields as Content), net_ct: { type: 'string', format: 'decimal', title: 'Net', kept_in: 'hundredths', agents_may: ['show', 'add_up'] } } })
  expect(await cents({})).toEqual([])
})
test('plain kinds are no reason to say anything, and neither is a table that agents may not ask', async () => {
  await put('object/invoice', invoice({ description: 'web: from the shop in the web. shop: from one of our shops.' }))
  await put('number/turnover', { ...WORDS.number('turnover'), title: 'Turnover' })
  for (const key of ['number/turnover', 'object/invoice']) expect([key, await points(key)]).toEqual([key, []])
  const { questions: _, ...closed } = invoice({ description: SAYS })
  await put('object/invoice', closed)
  for (const key of ['number/turnover', 'object/invoice']) expect([key, await points(key)]).toEqual([key, []])
})
test('a number of the lines of an invoice looks past what stands on the invoice, and a number over a thing is found too', async () => {
  await put('object/invoice', invoice({ description: SAYS }))
  await put('object/invoice-line', { ...WORDS.object('invoice-line'), title: 'Invoice lines', table: 'sales.invoice_line', key: ['number', 'line'], ...asks('crm'), fields: { number: { type: 'string', title: 'Number', agents_may: ['show', 'join'] }, line: { type: 'integer', title: 'Line' }, net: { type: 'string', format: 'decimal', currency: 'EUR', title: 'Net', agents_may: ['show', 'add_up'] } } })
  await put('link/line-of', { title: 'is a line of', from: { object: 'invoice-line', fields: ['number'] }, to: { object: 'invoice', fields: ['number'] }, many: 'from' })
  const { day: _, ...net } = WORDS.number('net')
  await put('number/net', { ...net, title: 'Net of the lines', object: 'invoice-line', formula: 'sum(net)' })
  expect([await points('number/net'), await points('object/invoice')]).toEqual([[['where', OF_NUMBER]], [['fields.state', ofTable('"Net of the lines"')]]])
  await put('thing/bill', { title: 'Bill', in: { crm: { object: 'invoice', key: 'number' } }, leading: 'crm' })
  const { object: __, ...over } = WORDS.number('bills')
  await put('number/bills', { ...over, title: 'Bills', thing: 'bill', formula: 'count_different(invoice.number)', unit: 'bills', day: 'invoice.day' })
  expect(await points('number/bills')).toEqual([['where', OF_NUMBER]])
  expect(await points('object/invoice')).toEqual([['fields.state', ofTable('"Bills" and "Net of the lines"')]])
})
test('whoever may not ask the source of a number does not hear of it, and a long list of numbers is cut', async () => {
  await put('object/invoice', invoice({ description: SAYS }))
  for (const id of ['a', 'b', 'c', 'd', 'e']) await put(`number/${id}`, { ...WORDS.number(id), title: `Number ${id}` })
  expect(await points('object/invoice')).toEqual([['fields.state', ofTable('"Number a", "Number b", "Number c" and 2 more')]])
  // this one rests on the ERP as well, which the editor may not ask
  for (const id of ['b', 'c', 'd', 'e']) await m.w.t.admin`delete from company_map_entries where org_id = ${m.c.orgA.id} and kind = 'number' and entry_id = ${id}`
  await m.w.t.admin`update company_map_entries set needs = array['source erp'] where org_id = ${m.c.orgA.id} and kind = 'number' and entry_id = 'a'`
  expect(await points('object/invoice', m.editor)).toEqual([])
  expect(await points('object/invoice', m.owner)).toEqual([['fields.state', ofTable('"Number a"')]])
})
