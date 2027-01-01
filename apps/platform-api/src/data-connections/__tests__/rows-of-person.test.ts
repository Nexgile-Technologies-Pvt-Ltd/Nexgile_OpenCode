/** ACR-5 (#2460): which rows of a table somebody gets, by what is known of them. The statements are in statement/__tests__/rows.test.ts, and the routes in rows.integration.ts. */
import { describe, expect, test } from 'bun:test'
import type { DataRowRules, DataRowsTable } from '@nexgile/platform-client'
import { type Access, accessTo, NOTHING_KNOWN, type PersonFacts, seesAsMuch, valuesOf } from '../rows-of-person.ts'
import { costOf, inSteps, ofTheDay } from '../steps.ts'

const orders = { schema: 'shop', name: 'orders', columns: [{ name: 'id', type: 'bigint' }, { name: 'owner', type: 'text' }, { name: 'region', type: 'text' }] }
const rule = (more: Partial<DataRowsTable> = {}): DataRowsTable => ({ schema: 'shop', name: 'orders', sees: 'own', column: 'region', is: 'field', field: 'region', ...more })
const by = (kind: DataRowRules['by'], ...tables: DataRowsTable[]): DataRowRules => ({ by: kind, tables })
const mia: PersonFacts = { address: 'mia@acme.test', groups: ['Sales North', 'sales'], groupIds: ['g-17'], fields: { Region: ['North'], 'cost center': ['7', '8'] } }
const as = (facts: PersonFacts | null, manages = false) => ({ facts, manages })

describe('what somebody sees of a table', () => {
  test('without a choice everybody sees the same', () => {
    expect(accessTo(by('everyone'), orders, as(null))).toEqual({ sees: 'all' })
  })
  test('by a column: their address, their groups with the ids of the directory, or a field, whose name is the same in capitals', () => {
    expect(accessTo(by('column', rule()), orders, as(mia))).toEqual({ sees: 'own', rows: { column: { name: 'region', type: 'text', values: ['North'], anyCase: false } } })
    expect(accessTo(by('column', rule({ column: 'owner', is: 'address', field: null })), orders, as(mia))).toEqual({ sees: 'own', rows: { column: { name: 'owner', type: 'text', values: ['mia@acme.test'], anyCase: true } } })
    expect(accessTo(by('column', rule({ is: 'groups', field: null })), orders, as(mia))).toMatchObject({ rows: { column: { values: ['Sales North', 'sales', 'g-17'] } } })
    expect(valuesOf({ is: 'field', field: 'COST CENTER' }, mia)).toEqual(['7', '8'])
  })
  test('of whom nothing is known, the question is refused with what is missing, and never answered with 0', () => {
    const none = (access: Access) => (access.sees === 'none' ? [access.why, access.message] : access)
    expect(none(accessTo(by('column', rule()), orders, as(NOTHING_KNOWN)))).toEqual(['rows_no_value', 'Each person sees only their own rows of "shop.orders", by a value for "region", and you have none. So there is no answer, and not a 0. Ask whoever looks after the connection.'])
    expect(none(accessTo(by('column', rule({ is: 'address', column: 'owner', field: null })), orders, as(NOTHING_KNOWN)))).toMatchObject(['rows_no_value', expect.stringContaining('a confirmed address')])
    expect(none(accessTo(by('column', rule({ is: 'groups', field: null })), orders, as(NOTHING_KNOWN)))).toMatchObject(['rows_no_value', expect.stringContaining('a group')])
    expect(none(accessTo(by('database', rule({ column: null, is: null, field: null })), orders, as(NOTHING_KNOWN)))).toMatchObject(['rows_no_value', expect.stringContaining('a confirmed address')])
    // whoever looks after it is a person as everybody else, once there is a rule
    expect(none(accessTo(by('column', rule()), orders, as(NOTHING_KNOWN, true)))).toMatchObject(['rows_no_value', expect.anything()])
  })
  test('a table without a rule, and one whose column is gone, are closed', () => {
    expect(accessTo(by('column'), orders, as(mia))).toMatchObject({ sees: 'none', why: 'rows_not_set' })
    expect(accessTo(by('column'), orders, as(mia, true))).toEqual({ sees: 'all' })
    for (const manages of [false, true]) expect(accessTo(by('column', rule({ column: 'area' })), orders, as(mia, manages))).toMatchObject({ sees: 'none', why: 'rows_not_set' })
    expect(accessTo(by('column', rule({ is: null })), orders, as(mia))).toMatchObject({ sees: 'none' })
  })
  test('nobody in particular gets only what is the same for everybody', () => {
    for (const kind of ['column', 'database', 'own_account'] as const) expect(accessTo(by(kind, rule()), orders, as(null))).toMatchObject({ sees: 'none', why: 'rows_nobody' })
    expect(accessTo(by('column', rule({ sees: 'all' })), orders, as(null))).toEqual({ sees: 'all' })
    expect(accessTo(by('column'), orders, as(null))).toMatchObject({ sees: 'none', why: 'rows_not_set' })
  })
  test('the database, or the account of the person, decides', () => {
    expect(accessTo(by('database', rule()), orders, as(mia))).toEqual({ sees: 'own', rows: { column: null } })
    expect(accessTo(by('own_account', rule()), orders, as(NOTHING_KNOWN))).toEqual({ sees: 'own', rows: null })
  })
})

describe('what everybody who reads an answer may see of a table (USE-4)', () => {
  const facts = (more: Partial<PersonFacts>): PersonFacts => ({ ...NOTHING_KNOWN, ...more })
  const region = (...values: string[]) => as(facts({ fields: { region: values } }))
  const seen = (rules: DataRowRules, ...readers: Array<ReturnType<typeof as>>) => {
    const access = accessTo(rules, orders, { facts: null, manages: false, readers })
    return access.sees === 'own' ? access.rows!.column!.values : access.sees === 'none' ? access.why : access.sees
  }
  const byRegion = by('column', rule())
  test('the values that each of them has, and nothing when there is none', () => {
    expect(seen(byRegion, region('North'))).toEqual(['North'])
    expect(seen(byRegion, region('North', 'South'), region('South', 'North'), region('East', 'North'))).toEqual(['North'])
    for (const readers of [[region('North'), region('South')], [region('North'), region('north')], [region('North'), as(NOTHING_KNOWN)], [region('North'), as(null)], []]) expect(seen(byRegion, ...readers)).toBe('rows_others_read')
  })
  test('whoever asks counts only as one of them: what stands beside the readers is not looked at', () => {
    expect(accessTo(byRegion, orders, { ...region('South'), manages: true, readers: [region('North')] })).toMatchObject({ rows: { column: { values: ['North'] } } })
  })
  test('an address is the same in capitals, and two people have none in common', () => {
    const own = by('column', rule({ column: 'owner', is: 'address', field: null }))
    expect(seen(own, as(facts({ address: 'Mia@acme.test' })), as(facts({ address: 'mia@ACME.test' })))).toEqual(['Mia@acme.test'])
    expect(seen(own, as(facts({ address: 'mia@acme.test' })), as(facts({ address: 'ben@acme.test' })))).toBe('rows_others_read')
  })
  test('a table without a rule only when each of them looks after the connection, and one that is open for everybody always', () => {
    expect(seen(by('column'), as(mia, true), as(NOTHING_KNOWN, true))).toBe('all')
    expect(seen(by('column'), as(mia, true), as(mia))).toBe('rows_others_read')
    for (const rules of [by('everyone'), by('column', rule({ sees: 'all' }))]) expect(seen(rules, as(mia), as(NOTHING_KNOWN))).toBe('all')
  })
  test('where the database or an account of their own decides, nobody knows what they have in common', () => {
    for (const kind of ['database', 'own_account'] as const) expect(seen(by(kind, rule()), as(mia), as(mia))).toBe('rows_others_read')
  })
  test('the reason names nobody', () => {
    const access = accessTo(byRegion, orders, { facts: null, manages: false, readers: [region('North'), region('South')] })
    expect(access).toMatchObject({ message: 'Each person sees only their own rows of "shop.orders", and there is no row that everybody who reads this answer may see.' })
  })
})

describe('whether somebody else may read an answer', () => {
  const own = (...values: string[]): Access => ({ sees: 'own', rows: { column: { name: 'region', type: 'text', values, anyCase: false } } })
  const none: Access = { sees: 'none', why: 'rows_no_value', message: '' }
  const all: Access = { sees: 'all' }
  test.each([
    [all, all, true], [all, own('North'), false], [all, none, false], [own('North'), all, true], [own('North'), own('North', 'East'), true], [own('North', 'East'), own('North'), false], [own('North'), own('north'), false], [own('North'), none, false],
    [none, none, true], [{ sees: 'own', rows: null }, { sees: 'own', rows: null }, false], [{ sees: 'own', rows: { column: null } }, { sees: 'own', rows: { column: null } }, false],
  ] as Array<[Access, Access, boolean]>)('%j, %j: %p', (one, other, may) => {
    expect(seesAsMuch(one, other)).toBe(may)
  })
})

describe('numbers in steps', () => {
  test('1, 2, 5, 10 and never less than it is', () => {
    expect([0, 1, 3, 48_213, 50_000, 50_001, 99, 1e12, 7.3e9].map(inSteps)).toEqual([0, 1, 5, 50_000, 50_000, 100_000, 100, 1e12, 1e10])
    expect([0.0000012, 0.25, 0.002].map(inSteps)).toEqual([0.000002, 0.5, 0.002])
    for (let at = 0; at < 2_000; at++) {
      const value = Math.random() * 10 ** Math.floor(Math.random() * 14)
      expect(inSteps(value)).toBeGreaterThanOrEqual(value * (1 - 1e-9))
      expect(inSteps(value)).toBeLessThanOrEqual(Math.max(1, value * 2.5 + 1))
    }
  })
  test('only of a question about the rows of its person, and never for whoever looks after the connection', () => {
    const question = { ownRows: true, statedBytes: 48_213, readBytes: null, usd: 0.0003 }
    expect(costOf(question, false)).toEqual({ statedBytes: 50_000, readBytes: null, usd: 0.0005 })
    expect(costOf(question, true)).toEqual({ statedBytes: 48_213, readBytes: null, usd: 0.0003 })
    expect(costOf({ ...question, ownRows: false }, false)).toEqual({ statedBytes: 48_213, readBytes: null, usd: 0.0003 })
  })
  test('the day goes up in hundredths', () => {
    const of = { rowRules: by('column'), limits: { personDayBytes: 1_000_000 }, manages: false }
    expect([0, 1, 10_000, 10_001, 999_999].map((bytes) => ofTheDay(bytes, of))).toEqual([0, 10_000, 10_000, 20_000, 1_000_000])
    expect([ofTheDay(1, { ...of, manages: true }), ofTheDay(1, { ...of, rowRules: by('everyone') })]).toEqual([1, 1])
  })
})
