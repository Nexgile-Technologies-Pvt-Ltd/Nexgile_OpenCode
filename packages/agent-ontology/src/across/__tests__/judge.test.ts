/** Each sign by itself: it is said, and it makes a pair surer or less sure than the same pair without it. */
import { describe, expect, test } from 'bun:test'
import type { TableDescription } from '../../from-sql/describe.ts'
import { judge, type Against, type Evidence, type MetKeys, WITH_A_WARNING } from '../judge.ts'
import type { Profile } from '../profile.ts'
import type { FieldPair, SameRows } from '../same-rows.ts'
import { aboutOf } from '../words.ts'
import { table } from './tables.ts'

const described = (name: string, key: string, more: Partial<TableDescription> = {}): TableDescription => table(name, [{ [key]: '1', city: 'Kiel' }], more).table
const profile = (name: string, key: string, more: Partial<TableDescription> = {}, belongsTo: string | null = null): Profile =>
  ({ source: { name: 'S', tables: [], ask: null! }, table: described(name, key, more), about: aboutOf(name), keys: [], namedBy: 0, belongsTo })
const side = (found: number, more: object = {}) => ({ rows: 1_000, keys: 1_000, looked: 1_000, one: found, several: 0, none: 1_000 - found, ...more })
const met = ({ found = 900, byChance = 0, lead = {}, other = {} }: { found?: number; byChance?: number; lead?: object; other?: object } = {}): MetKeys =>
  ({ ok: true, byChance, proof: { lead: side(found, lead), other: side(found, other) } }) as unknown as MetKeys
const field = (lead: string, other: string, same = 90): FieldPair => ({ lead, other, rows: 100, same, nearly: 0, byChance: 0.2, how: 'same' })
const rows = (more: Partial<SameRows> = {}): SameRows => ({ rows: 100, fields: [field('city', 'ORT01')], differ: [], compared: 'same_names', ...more })
const nothing = { row: null, change: null }

/** Two tables whose names say a little, nine of ten keys with a partner, and one column that says the same. */
const base = (more: Partial<Evidence> & { left?: Profile; right?: Profile; names?: number; columns?: number } = {}): Evidence => {
  const { left = profile('accounts', 'nr'), right = profile('bluebird', 'nr'), names = 0.4, columns = 0.5, ...rest } = more
  return { pair: { left, right, names, columns }, meeting: met(), rows: rows(), newest: { left: nothing, right: nothing }, keys: { left: left.table.primaryKey!, right: right.table.primaryKey! }, ...rest }
}
const plain = judge(base())
const signsOf = (evidence: Evidence) => { const { reasons, against } = judge(evidence); return [...reasons, ...against].map(({ sign }) => sign) }

test('the pair without any other sign is a proposal in the middle, so that each sign can move it', () => {
  expect(plain.sure).toBeGreaterThan(0.6)
  expect(plain.sure).toBeLessThan(0.9)
  expect(plain).toMatchObject({ reasons: [{ sign: 'keys', share: 0.9 }, { sign: 'rows', fields: 1 }], against: [] })
})

describe('what speaks for it', () => {
  test.each([
    ['tables that are called the same thing', 'names', base({ names: 1 })],
    ['tables that are nearly called the same thing', 'names', base({ names: 0.6 })],
    ['several columns with one meaning', 'columns', base({ columns: 0.8 })],
    ['keys that are numbers of one thing, whatever the tables are called', 'key_names', base({ left: profile('ZRUECK', 'RUECKNR'), right: profile('bluebird', 'return_no') })],
  ] as const)('%s', (_, sign, evidence) => {
    expect(signsOf(evidence)).toContain(sign)
    expect(judge(evidence).sure).toBeGreaterThan(plain.sure)
  })

  test('the more keys have a partner and the more columns say the same, the surer', () => {
    const byKeys = [300, 600, 900].map((found) => judge(base({ meeting: met({ found }) })).sure)
    const byRows = [1, 2, 3].map((many) => judge(base({ rows: rows({ fields: Array.from({ length: many }, (_, at) => field(`c${at}`, `d${at}`)) }) })).sure)
    for (const line of [byKeys, byRows]) expect(line).toEqual([...new Set(line)].sort((a, b) => a - b))
  })

  test('a column that says the same by accident as often is none', () => {
    expect(judge(base({ rows: rows({ fields: [{ ...field('active', 'aktiv', 95), byChance: 0.95 }] }) })).sure).toBeLessThan(plain.sure)
  })
})

describe('what speaks against it', () => {
  const views = { kind: 'view' as const }
  test.each<[string, Against, Evidence]>([
    ['keys that would meet by accident', { sign: 'by_chance', share: 0.9 }, base({ meeting: met({ byChance: 0.9 }) })],
    ['few keys that met', { sign: 'few_keys', keys: 9 }, base({ meeting: met({ lead: { looked: 10, one: 9, none: 1 }, other: { looked: 10, one: 9, none: 1 } }) })],
    ['many keys without a partner', { sign: 'many_alone', share: 0.5 }, base({ meeting: met({ found: 500 }) })],
    ['rows that say something else', { sign: 'other_rows' }, base({ rows: rows({ fields: [] }) })],
    ['rows that nobody could compare', { sign: 'not_compared' }, base({ rows: null })],
    ['a column that says something else', { sign: 'fields_differ', fields: [{ left: 'name', right: 'NAME1' }] }, base({ rows: rows({ differ: [field('name', 'NAME1', 20)] }) })],
    ['names that say different things', { sign: 'other_names' }, base({ names: 0.1 })],
    ['a name that warns', { sign: 'name_warns', side: 'left', word: 'old' }, base({ left: profile('accounts_old', 'nr') })],
    ['a table that nobody looks after', { sign: 'not_looked_after', side: 'right', since: '2025-01-01' }, base({ newest: { left: { row: '2026-12-01', change: null }, right: { row: '2025-01-01', change: null } } })],
    ['a view that says the same in each row', { sign: 'maybe_a_view_of_it', side: 'right' }, base({ right: profile('bluebird', 'nr', views), meeting: met({ found: 1_000 }), rows: rows({ fields: [field('city', 'ORT01', 100)] }) })],
    ['a table that holds more about another one', { sign: 'belongs_to', side: 'left', table: 'people' }, base({ left: profile('accounts', 'nr', {}, 'people') })],
    ['a key that is the number of another thing', { sign: 'names_another', side: 'right', column: 'order_no' }, base({ right: profile('shipments', 'id'), keys: { left: ['nr'], right: ['order_no'] } })],
  ])('%s', (_, sign, evidence) => {
    const judged = judge(evidence)
    expect(judged.against).toContainEqual(sign)
    expect(judged.sure).toBeLessThan(plain.sure)
  })

  test('a copy, a view, a test or a part of another table is never surer than a warning, however well all the rest fits', () => {
    const best = { names: 1, columns: 1, meeting: met({ found: 1_000 }), rows: rows({ fields: ['a', 'b', 'c', 'd'].map((name) => field(name, name, 100)) }) }
    expect(judge(base(best)).sure).toBeGreaterThan(0.95)
    for (const more of [
      { left: profile('accounts_test', 'nr') }, { right: profile('bluebird', 'nr', views) }, { right: profile('bluebird', 'nr', {}, 'people') },
      { newest: { left: { row: null, change: '2025-01-01' }, right: { row: null, change: '2026-12-01' } } },
    ]) expect(judge(base({ ...best, ...more })).sure).toBe(WITH_A_WARNING)
  })

  test('a part of a very large table is said, and is no doubt', () => {
    const judged = judge(base({ meeting: met({ other: { partOf: 200_000_000 } }) }))
    expect(judged).toMatchObject({ sure: plain.sure, against: [{ sign: 'only_a_part', side: 'right' }] })
  })
})
