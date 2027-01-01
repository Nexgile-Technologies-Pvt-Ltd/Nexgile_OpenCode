import { describe, expect, test } from 'bun:test'
import type { ColumnDescription, TableDescription } from '../../from-sql/describe.ts'
import type { KeyPlace } from '../keys.ts'
import { type DrawnEnd, type DrawnPlace, linkBetween, shareOf } from '../link-between.ts'
import type { Source } from '../profile.ts'
import { keyBy, type SideRule } from '../rule.ts'

type Rows = Readonly<Record<string, readonly (string | null)[]>>
/** A source that holds the columns of its tables in memory. `asked` says which of them were looked at. */
function source(name: string, tables: Readonly<Record<string, Rows>>, more: { links?: Readonly<Record<string, TableDescription['foreignKeys']>>; fails?: 'no_right' } = {}): Source & { asked: string[] } {
  const asked: string[] = []
  const valuesOf = ({ table, columns }: KeyPlace) => { const rows = tables[table.name]!; return rows[columns[0]!]!.map((_, at) => columns.map((column) => rows[column]![at] ?? null)) }
  const answer = <T>(value: T) => Promise.resolve(more.fails ? { ok: false as const, why: more.fails } : { ok: true as const, value })
  const groups = (place: KeyPlace) => [...Map.groupBy(valuesOf(place).filter((key) => key.every((one) => one !== null && one !== '')), (key) => key.join('\0')).values()].map((same) => ({ key: same[0]!, rows: same.length }))
  return {
    name, asked,
    tables: Object.entries(tables).map(([table, rows]): TableDescription => ({
      schema: 'sales', name: table, kind: 'table', columns: Object.keys(rows).map((column): ColumnDescription => ({ name: column, type: 'text', kind: 'text', nullable: true })), primaryKey: null, uniqueKeys: [], foreignKeys: more.links?.[table] ?? [],
      rows: { count: Object.values(rows)[0]!.length, how: 'statistics' }, readable: true,
    })),
    ask: {
      count: (place) => { asked.push(`${place.table.name}.${place.columns.join()}`); const [all, keys] = [valuesOf(place), groups(place)]; return answer({ rows: all.length, empty: all.length - keys.reduce((sum, { rows }) => sum + rows, 0), long: 0, keys: keys.length, isKey: keys.every(({ rows }) => rows === 1) }) },
      keys: (place, most) => answer({ keys: groups(place).slice(0, most), all: groups(place).length <= most }),
      look: (place, most) => answer(groups(place).slice(0, most).map(({ key }) => key)),
      joined: (place, rule: SideRule) => { const all = groups(place).flatMap(({ key }) => keyBy(rule, key) ?? []); return answer({ rows: all.length, same: all.length - new Set(all).size }) },
      rows: () => answer([]), newest: () => answer([]),
    },
  }
}
const place = (from: Source, table: string, key: string[], rule?: SideRule): DrawnPlace => { const found = from.tables.find(({ name }) => name === table)!; return { source: from, table: found, columns: found.columns.map(({ name }) => name), key, ...(rule && { rule }) } }
const end = (title: string, isThing: boolean, ...places: DrawnPlace[]): DrawnEnd => ({ title, isThing, places })

// numbers with gaps, as real ones have
const ORDERS = Array.from({ length: 400 }, (_, at) => 20_000 + at * 7)
/** 300 claims about 260 orders, 20 about one that is not there, and 10 about none. */
const REFS = [...Array.from({ length: 300 }, (_, at) => `A-${ORDERS[at % 260]}`), ...Array.from({ length: 20 }, (_, at) => `A-${90_001 + at * 7}`), ...Array.from({ length: 10 }, () => null)]
const support = (fails?: 'no_right') => source('Support', { claims: { id: REFS.map((_, at) => String(at + 1)), customer_ref: REFS.map((_, at) => `K${at * 13}`), reason: REFS.map(() => 'broken'), order_ref: REFS } }, fails ? { fails } : {})
const erp = () => source('ERP', {
  orders: { number: ORDERS.map((one) => String(one).padStart(10, '0')), customer: ORDERS.map((_, at) => `C${at % 50}`) },
  customers: { no: Array.from({ length: 50 }, (_, at) => `C${at}`), name: Array.from({ length: 50 }, (_, at) => `Customer ${at}`) },
  staff: { id: ['1', '2', '3', '4', '5', '6', '7'], manager_id: [null, '1', '1', '2', '2', '2', '1'] },
}, { links: { orders: [{ name: 'fk', columns: ['customer'], to: { schema: 'sales', name: 'customers' }, toColumns: ['no'] }] } })
const ZEROS: SideRule = { zeros: 'none' }

describe('a link that somebody draws', () => {
  test('from a claim to an order of another source: the column, the rule, and how many find a partner', async () => {
    const [left, right] = [support(), erp()]
    const drawn = await linkBetween({ from: end('Claim', false, place(left, 'claims', ['id'])), to: end('Order', true, place(right, 'orders', ['number'], ZEROS)) })
    if (!drawn.ok) throw new Error(drawn.why)
    expect(drawn.link).toMatchObject({ holds: 'from', place: 0, columns: ['order_ref'], many: 'from', all: true, count: { keys: 280, looked: 280, one: 260, none: 20, several: 0, empty: 10 } })
    expect(keyBy(drawn.link.rule, ['A-20007'])).toBe('20007')
    // what the name says is tried first, and was enough
    expect(left.asked).not.toContain('claims.customer_ref')
    expect(JSON.stringify(drawn)).not.toMatch(/A-2\d{4}|90001/)
  })

  test('drawn the other way round it is found on the other side', async () => {
    const [left, right] = [support(), erp()]
    const drawn = await linkBetween({ from: end('Order', true, place(right, 'orders', ['number'], ZEROS)), to: end('Claim', true, place(left, 'claims', ['id'])) })
    expect(drawn).toMatchObject({ ok: true, link: { holds: 'to', columns: ['order_ref'], many: 'to' } })
  })

  test('of a thing whose rows are several with one key only the first counts, so each key finds one', async () => {
    const desk = source('Desk', { letters: { claim_no: Array.from({ length: 300 }, (_, at) => `K${1000 + Math.floor(at / 3)}`), written_at: Array.from({ length: 300 }, (_, at) => String(at)) } })
    const shop = source('Shop', { refunds: { id: Array.from({ length: 100 }, (_, at) => String(at + 1)), claim: Array.from({ length: 100 }, (_, at) => `K${1000 + at}`) } })
    const sides = (isFirst: boolean) => ({ from: end('Refund', true, place(shop, 'refunds', ['id'])), to: end('Claim', true, { ...place(desk, 'letters', ['claim_no']), ...(isFirst && { isFirst }) }) })
    expect(await linkBetween(sides(true))).toMatchObject({ ok: true, link: { columns: ['claim'], many: 'none', count: { one: 100, none: 0, several: 0 } } })
    expect(await linkBetween(sides(false))).toMatchObject({ ok: true, link: { columns: ['claim'], many: 'to', count: { one: 0, none: 0, several: 100 } } })
  })

  test('an object that becomes a thing with the link gets a rule for its own key, which one that is a thing already does not', async () => {
    const desk = source('Help desk', { clients: { client_no: ORDERS.map((one) => `C-${String(one).padStart(8, '0')}`), name: ORDERS.map((one) => `Somebody ${one}`) } })
    const shop = source('Shop', { orders: { id: REFS.map((_, at) => String(at + 1)), client: REFS.map((_, at) => String(ORDERS[at % 260])) } })
    const sides = (isNew: boolean) => ({ from: end('Order', true, place(shop, 'orders', ['id'])), to: { ...end('Client', true, place(desk, 'clients', ['client_no'])), ...(isNew && { isNew }) } })
    const drawn = await linkBetween(sides(true))
    if (!drawn.ok) throw new Error(drawn.why)
    expect(drawn.link).toMatchObject({ holds: 'from', columns: ['client'], count: { one: 260, none: 0 } })
    expect([keyBy(drawn.link.keyRule, ['C-00020007']), keyBy(drawn.link.rule, ['20007'])]).toEqual([keyBy(drawn.link.rule, ['20007']), keyBy(drawn.link.keyRule, ['C-00020007'])])
    // both rules are kept, and give the same again
    const { holds, place: at, columns, rule, keyRule } = drawn.link
    const fixed = sides(true)
    expect(await linkBetween({ ...fixed, to: { ...fixed.to, places: [{ ...fixed.to.places[0]!, rule: keyRule }] } }, { chosen: { holds, place: at, columns, rule } })).toMatchObject({ ok: true, link: { rule, keyRule, count: { one: 260, none: 0 } } })
    expect(await linkBetween(sides(false))).toMatchObject({ ok: false })
  })

  test('inside of one source what the database declares is taken, and two objects are compared as they are', async () => {
    const right = erp()
    const drawn = await linkBetween({ from: end('Order', false, place(right, 'orders', ['number'])), to: end('Customer', false, place(right, 'customers', ['no'])) })
    expect(drawn).toMatchObject({ ok: true, link: { holds: 'from', columns: ['customer'], rule: {}, many: 'from', count: { one: 50, none: 0 } } })
    expect(right.asked.filter((one) => one.startsWith('orders'))).toEqual(['orders.customer'])
  })

  test('two objects of two sources need a thing between them', async () => {
    const [left, right] = [support(), erp()]
    expect(await linkBetween({ from: end('Claim', false, place(left, 'claims', ['id'])), to: end('Order', false, place(right, 'orders', ['number'])) })).toEqual({ ok: false, why: 'two_sources' })
    expect([...left.asked, ...right.asked]).toEqual([])
  })

  test('a thing with itself: another column than its own key', async () => {
    const right = erp()
    const staff = end('Person', true, place(right, 'staff', ['id']))
    expect(await linkBetween({ from: staff, to: staff })).toMatchObject({ ok: true, link: { columns: ['manager_id'], many: 'from', count: { keys: 2, one: 2 } } })
  })

  test('what somebody chose is counted, also when none finds a partner', async () => {
    const [left, right] = [support(), erp()]
    const ends = { from: end('Claim', false, place(left, 'claims', ['id'])), to: end('Order', true, place(right, 'orders', ['number'], ZEROS)) }
    const none = await linkBetween(ends, { chosen: { holds: 'from', place: 0, columns: ['customer_ref'], rule: {} } })
    expect(none).toMatchObject({ ok: true, link: { columns: ['customer_ref'], rule: {}, count: { one: 0, none: 330, several: 0 } } })
    const wrong = await linkBetween(ends, { chosen: { holds: 'from', place: 0, columns: ['order_ref'], rule: {} } })
    expect(wrong.ok && shareOf(wrong.link)).toBe(0)
    const right_ = await linkBetween(ends, { chosen: { holds: 'from', place: 0, columns: ['order_ref'], rule: { strip: 'A-' } } })
    expect(right_).toMatchObject({ ok: true, link: { count: { one: 260, none: 20 } } })
    expect(await linkBetween(ends, { chosen: { holds: 'from', place: 0, columns: ['nothing'] } })).toEqual({ ok: false, why: 'no_column' })
    expect(await linkBetween(ends, { chosen: { holds: 'from', place: 3, columns: ['order_ref'] } })).toEqual({ ok: false, why: 'no_key' })
  })

  test('a source without an answer says so, and nothing that fits says that', async () => {
    const ends = (left: Source) => ({ from: end('Claim', false, place(left, 'claims', ['id'])), to: end('Order', true, place(erp(), 'orders', ['number'], ZEROS)) })
    expect(await linkBetween(ends(support('no_right')))).toEqual({ ok: false, why: 'not_asked', source: 'Support', because: 'no_right' })
    const strange = source('Notes', { claims: { id: REFS.map((_, at) => `n${at}`), order_ref: REFS.map((_, at) => `zz${at * 3}x`) } })
    expect(await linkBetween(ends(strange))).toEqual({ ok: false, why: 'no_rule' })
    const empty = source('Empty', { claims: { id: ['1'], order_ref: [null] } })
    expect(await linkBetween(ends(empty))).toEqual({ ok: false, why: 'no_keys' })
    expect(await linkBetween({ ...ends(support()), to: end('Order', true, place(erp(), 'orders', [])) })).toMatchObject({ ok: false, why: 'no_key' })
  })

  test('after the last moment nothing is asked any more', async () => {
    const left = support()
    expect(await linkBetween({ from: end('Claim', false, place(left, 'claims', ['id'])), to: end('Order', true, place(erp(), 'orders', ['number'], ZEROS)) }, { until: () => true })).toEqual({ ok: false, why: 'no_rule' })
    expect(left.asked).toEqual([])
  })
})
