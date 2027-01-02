/** A part of a thing that keeps a row for each time (#2481): the address of a partner, each from a day until another one. The row of today counts, and a day that the question names chooses another one. */
import { expect, test } from 'bun:test'
import { type AskableTable, askableOf, type CheckedQuestion, checkQuestion, type MapEntries, objectsOf, tablesOfSums } from '@nexgile/agent-spec/asked'
import { parseExpression } from '@nexgile/agent-spec/expr'
import { isWay, type MapForNumbers, Reach } from '@nexgile/agent-spec/meanings'
import { THREE_ACROSS, THREE_MAP, THREE_OBJECTS, THREE_TODAY } from '../../../bench/index.ts'
import type { Row } from '../../join/index.ts'
import { questionOf } from '../../numbers/index.ts'
import { planQuestion } from '../../plan/index.ts'
import { type RunResult, runPlan } from '../index.ts'
import { MadeUpSources } from './made-up-sources.ts'

const text = { type: 'string', agents_may: ['show', 'group', 'join'] }
const day = { ...text, format: 'date' }
/** The CRM leads, and the billing keeps the towns. */
const MAP = ((): MapEntries => {
  const own = structuredClone(THREE_MAP) as unknown as { objects: Record<string, Record<string, unknown>>; things: Record<string, unknown>; links: Record<string, unknown> }
  const { customer } = own.things as { customer: { in: { crm: object } } }
  const debtor = own.objects.debtor!
  own.objects.partner = { ...debtor, id: 'partner', title: 'Partner', table: 'partner', key: ['kunnr', 'valid_from'], fields: { kunnr: text, valid_from: day, valid_to: day, town: text } }
  own.things.customer = { ...customer, leading: 'crm', leads: {}, in: { crm: customer.in.crm, erp: { object: 'partner', key: 'kunnr', zeros: 'none' } } }
  const link = own.links['ticket-customer'] as object
  own.links = { 'invoice-customer': { ...link, id: 'invoice-customer', from: { object: 'invoice', fields: ['kunnr'], key_rule: { zeros: 'none' } } } }
  return own as unknown as MapEntries
})()
const OBJECTS = [...THREE_OBJECTS, 'partner']
const ASKABLE = askableOf(MAP, OBJECTS, () => true, ['boss'], THREE_ACROSS)
const partner = (kunnr: string, town: string, from: string, to: string | null): Record<string, string | null> => ({ kunnr: kunnr.padStart(10, '0'), town, valid_from: from, valid_to: to })
const PARTNERS = [
  partner('1', 'Aachen', '2020-01-01', '2026-06-30'), partner('1', 'Zwickau', '2026-07-01', '9999-12-31'),
  // without an end, and with a row that holds only from next month on
  partner('2', 'Bonn', '2021-01-01', null), partner('2', 'Celle', '2027-02-01', null),
  // left: nothing holds today, and the newest one says where they lived
  partner('3', 'Essen', '2019-01-01', '2020-12-31'), partner('3', 'Dortmund', '2021-01-01', '2026-09-30'),
]
const invoice = (no: string, kunnr: string, booked: string, amount: string) => ({ company: '10', no, kunnr: kunnr.padStart(10, '0'), booked, amount })
const ROWS: Record<string, Array<Record<string, string | null>>> = {
  account: ['1', '2', '3'].map((n) => ({ id: `A${n}`, number: `C-${n}`, region: n === '2' ? 'South' : 'North' })),
  invoice: [invoice('1', '1', '2026-03-01', '100'), invoice('2', '1', '2026-12-01', '10'), invoice('3', '2', '2026-12-02', '1'), invoice('4', '3', '2026-03-03', '1000')],
}
const fieldsOf = (id: string): AskableTable['fields'] => ASKABLE.tables.find((table) => table.id === id)!.fields
async function ask(sql: string, partners = PARTNERS): Promise<{ rows: Array<Array<string | null>>; notes: string[] } | { no: string }> {
  const found = checkQuestion(sql, ASKABLE, { today: THREE_TODAY, limit: 100 })
  if (!found.ok) throw new Error(found.problems[0]!.message)
  return run(found.question, ASKABLE.tables, partners)
}
async function run(question: CheckedQuestion, tables: readonly AskableTable[], partners = PARTNERS): ReturnType<typeof ask> {
  const made = planQuestion({ question, tables, rowsOf: () => 100 })
  if (!made.ok) return { no: made.message }
  const sources = await MadeUpSources.with(OBJECTS.map((id) => ({ id, fields: fieldsOf(id), rows: (id === 'partner' ? partners : (ROWS[id] ?? [])).map((one): Row => Object.keys(fieldsOf(id)).map((name) => one[name] ?? null)) })))
  const result: RunResult = await runPlan(made.plan, sources.source(), { asker: { id: 'u-1', email: 'mia@acme.test' } })
  if (!result.ok) throw new Error(result.message)
  return { rows: result.answer.rows as Array<Array<string | null>>, notes: result.notes }
}
const NOTE = '"Partner" has a row for each time in which something held, and of each one the row of today counts here. Say so.'
const BY_TOWN = 'select c.town, sum(i.amount) from invoice i join customer c on c.number = i.kunnr'

test('each customer counts in the town of today, in whatever order the source gives its rows, and the answer says so', async () => {
  const today = [['Bonn', '1'], ['Dortmund', '1000'], ['Zwickau', '110']]
  for (const partners of [PARTNERS, [...PARTNERS].reverse()]) expect(await ask(`${BY_TOWN} group by 1 order by 1`, partners)).toEqual({ rows: today, notes: [NOTE] })
  // a condition is about that row as well
  expect(await ask("select c.number from customer c where c.town = 'Aachen'")).toEqual({ rows: [], notes: [NOTE] })
  expect(await ask("select c.number from customer c where c.town = 'Zwickau'")).toEqual({ rows: [['C-1']], notes: [NOTE] })
  // nobody has moved, and nobody has to be told
  expect(await ask(`${BY_TOWN} group by 1 order by 1`, PARTNERS.filter(({ town }) => ['Zwickau', 'Bonn', 'Dortmund'].includes(town!)))).toEqual({ rows: today, notes: [] })
})
test('a day that the question names chooses the row of that day', async () => {
  const on = (at: string): string => `${BY_TOWN} where c.valid_from <= '${at}' and (c.valid_to is null or c.valid_to >= '${at}') group by 1 order by 1`
  expect(await ask(on('2026-05-31'))).toEqual({ rows: [['Aachen', '110'], ['Bonn', '1'], ['Dortmund', '1000']], notes: [] })
  expect(await ask(on('2020-06-30'))).toEqual({ rows: [['Aachen', '110'], ['Essen', '1000']], notes: [] })
})
test('a number of the company that is split by the town counts in the same way', async () => {
  const sum = parseExpression('sum(invoice.amount)', { inRows: true, ofTables: true })
  const way = new Reach(MAP as unknown as MapForNumbers).to('invoice', 'partner')
  if (!sum.ok || sum.expr.kind !== 'call' || !isWay(way)) throw new Error('no way from an invoice to the partner')
  const question = questionOf({ object: 'invoice', ways: new Map([['partner', way]]), calls: [{ name: 'sum', args: sum.expr.args }], where: null, days: null, keys: [{ by: 'field', field: { object: 'partner', field: 'town' } }] }, { map: MAP as unknown as MapForNumbers, tables: objectsOf(ASKABLE.tables), today: THREE_TODAY, limit: 100 })
  const found = await run(question, tablesOfSums(ASKABLE.tables))
  expect('rows' in found && found.rows.map(([town, sum]) => [town, Number(sum)]).sort()).toEqual([['Bonn', 1], ['Dortmund', 1000], ['Zwickau', 110]])
})
test('the day of each bill cannot choose, and the question hears how to ask instead of losing whoever has moved', async () => {
  const asOfBill = `${BY_TOWN} where c.valid_from <= i.booked and (c.valid_to is null or c.valid_to >= i.booked) group by 1`
  expect(await ask(asOfBill)).toEqual({ no: expect.stringMatching(/^"Partner" has a row for each time, and one row of each counts here\. .* Leave the condition with valid_from and valid_to out: then the row of today counts\. Or choose one day for all of them, such as valid_from <= '2027-01-15'/) })
})
