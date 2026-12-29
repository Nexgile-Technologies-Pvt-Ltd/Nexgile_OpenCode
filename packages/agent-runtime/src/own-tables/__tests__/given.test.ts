/** The tables in the files that somebody has added, as a question sees them (DAT-6): their names, their columns, and by what they can be joined. */
import { describe, expect, test } from 'bun:test'
import { checkQuestion } from '@nexgile/agent-spec/asked'
import type { FoundColumn } from '@nexgile/agent-spec/own-tables'
import { askableGiven, type GivenTable, withGiven } from '../index.ts'

const column = (name: string, type: FoundColumn['type'] = 'text', more: Partial<FoundColumn> = {}): FoundColumn => ({ name, heading: name, letter: 'A', type, hasGaps: false, unit: null, values: null, ...more })
const table = (fileName: string, sheet: string | null, columns: FoundColumn[], more: Partial<GivenTable> = {}): GivenTable =>
  ({ place: { caseId: 'c1', file: fileName, sheet: 1 }, fileName, sheet, ofSheets: 1, columns, unique: [], count: 3, notes: [], csv: '', ...more })
const namesOf = (given: readonly GivenTable[], taken: readonly string[] = []): string[] => askableGiven(given, taken, 'UTC').askable.tables.map(({ name }) => name)

describe('the tables in the files of a person', () => {
  test('are called by their file, and with several sheets by the sheet too', () => {
    const own = [column('a')]
    expect(namesOf([table('Umsätze 2026.xlsx', 'Tabelle1', own), table('Plan.xlsx', 'Q1', own, { ofSheets: 2 }), table('Plan.xlsx', 'Q2', own, { ofSheets: 2 }), table('plan.csv', null, own), table('plan.csv', null, own)]))
      .toEqual(['umsaetze_2026', 'plan_q1', 'plan_q2', 'plan', 'plan_2'])
  })

  test('are never called like something of the package, and one that comes later changes no name', () => {
    const [first, second] = [table('target.csv', null, [column('a')]), table('order.csv', null, [column('a')])]
    expect(namesOf([first], ['target', 'turnover'])).toEqual(['target_2'])
    expect(namesOf([first, second, first], ['target'])).toEqual(['target_2', 'order', 'target_3'])
  })

  test('a file with a name in no letters, or in 200 of them, has a name that a query can say', () => {
    for (const name of ['表.csv', '🎉.xlsx', `${'long '.repeat(40)}.csv`, 'select.csv', '2026.csv', '<b>.csv', '‮gnp.csv']) {
      const { askable } = askableGiven([table(name, null, [column('amount', 'decimal')])], [], 'UTC')
      expect([name, checkQuestion(`select sum(amount) from ${askable.tables[0]!.name}`, askable, { today: () => '2026-06-15', limit: 10 }).ok]).toEqual([name, true])
    }
  })

  test('a column has its heading, its unit and a few of its values, and only numbers are added up', () => {
    const { askable } = askableGiven([table('a.csv', null, [
      column('net', 'decimal', { heading: 'Net (€)', unit: '€' }), column('share', 'decimal', { unit: '%' }), column('weight', 'decimal', { unit: 'kg' }), column('region', 'text', { values: ['DE', 'AT', 'x'.repeat(50)] }), column('day', 'date', { hasGaps: true }),
    ])], [], 'UTC')
    expect(askable.tables[0]!.fields).toEqual({
      net: { type: 'string', format: 'decimal', currency: 'EUR', title: 'Net (€)', agents_may: ['show', 'group', 'add_up', 'join'] },
      share: { type: 'string', format: 'decimal', title: 'share', agents_may: ['show', 'group', 'add_up', 'join'], description: 'A percentage, as a part of one: 0.05 is 5 %.' },
      weight: { type: 'string', format: 'decimal', title: 'weight', agents_may: ['show', 'group', 'add_up', 'join'], description: 'In kg.' },
      region: { type: 'string', title: 'region', agents_may: ['show', 'group', 'join'], examples: ['DE', 'AT'] },
      day: { type: 'string', format: 'date', title: 'day', agents_may: ['show', 'group'], nullable: true },
    })
    const refused = checkQuestion('select sum(region) from a', askable, { today: () => '2026-06-15', limit: 10 })
    expect(refused.ok).toBe(false)
  })

  test('two of them are joined by a column with the same name whose values stand only once in one of them', () => {
    const customers = table('shop.xlsx', 'Customers', [column('customer', 'whole'), column('name')], { ofSheets: 2, unique: ['customer', 'name'] })
    const orders = table('shop.xlsx', 'Orders', [column('order_no', 'whole'), column('customer', 'whole'), column('name')], { ofSheets: 2, unique: ['order_no'] })
    const { askable } = askableGiven([customers, orders], [], 'UTC')
    expect(askable.links.map(({ from, to, many }) => [from, to, many])).toEqual([
      [{ table: 'shop-orders', fields: ['customer'] }, { table: 'shop-customers', fields: ['customer'] }, 'from'], [{ table: 'shop-orders', fields: ['name'] }, { table: 'shop-customers', fields: ['name'] }, 'from'],
    ])
    const ask = (query: string) => checkQuestion(query, askable, { today: () => '2026-06-15', limit: 10 }).ok
    expect(ask('select c.name, count(*) from shop_orders o join shop_customers c on o.customer = c.customer group by c.name')).toBe(true)
    // the same number twice on both sides would count a row more than once
    expect(askableGiven([{ ...customers, unique: [] }, orders], [], 'UTC').askable.links).toEqual([])
  })

  test('stand beside those of the package, and every row of them is that of the person', () => {
    const none = { tables: [], links: [], numbers: [], examples: [] }
    const given = askableGiven([table('a.csv', null, [column('a')])], [], 'Europe/Berlin')
    expect(withGiven(none, given).tables).toMatchObject([{ id: 'a', seen: { where: null }, zone: 'Europe/Berlin', key: [] }])
    expect(given.places.get('a')).toEqual({ caseId: 'c1', file: 'a.csv', sheet: 1 })
  })
})
