import { describe, expect, test } from 'bun:test'
import { rowsOf } from '@nexgile/agent-spec/values'
import { countSystems, fieldsOfColumns, type InSystems, isNowhere, type OfSystem, valueOfRow, whyNothing } from '../in-systems.ts'

const column = (name: string, rest: Partial<OfSystem['columns'][number]> = {}): OfSystem['columns'][number] => ({ name, title: `The ${name}`, reads: 'text', currency: null, currencyField: null, ...rest })
const source = (rest: Partial<OfSystem>): OfSystem => ({ title: 'Accounts', connection: 'crm', state: 'there', columns: [], rows: [], hasMore: false, ...rest })
const thing = (...sources: OfSystem[]): InSystems['found'][number] => ({ kind: '01950000-0000-7000-8000-000000000001', title: 'Customer', connection: 'crm', records: [{ key: 'C-1', name: null, town: null }], hasMore: false, sources, lists: [] })

describe('a row of a system', () => {
  const columns = [column('no'), column('blocked', { reads: 'flag' }), column('limit', { reads: 'amount', currency: 'EUR' }), column('net', { reads: 'amount', currencyField: 'money' }), column('money'), column('seen', { reads: 'moment' }), column('note')]
  test('has each value under the name of its field, with what it means', () => {
    const { rows } = rowsOf(valueOfRow(columns, ['007', 'false', '12500.5', '3', 'USD', '2026-12-04T10:02:00Z', null]), fieldsOfColumns(columns))
    expect(rows).toEqual([
      { name: 'The no', value: '007' }, { name: 'The blocked', value: false }, { name: 'The limit', value: '12500.5', as: { format: 'decimal', currency: 'EUR' } }, { name: 'The net', value: '3', as: { format: 'decimal', currency: 'USD' } },
      { name: 'The money', value: 'USD' }, { name: 'The seen', value: '2026-12-04T10:02:00Z', as: { format: 'date-time', currency: null } }, { name: 'The note', value: null },
    ])
  })
  test('that says something else than true or false, or has too few values, keeps what it says', () => {
    expect(valueOfRow([column('blocked', { reads: 'flag' }), column('no')], ['perhaps'])).toEqual({ blocked: 'perhaps', no: null })
  })
})

test('a system without an entry says why, and one with an entry says nothing', () => {
  const states = ['there', 'none', 'away', 'stopped', 'not_connected'] as const
  const said = states.map(whyNothing)
  expect(said[0]).toBeNull()
  expect(new Set(said).size).toBe(states.length)
})

test('a system counts once, however many lists of it know the record, and not when it has nothing', () => {
  const found = [thing(source({}), source({ title: 'Addresses' }), source({ connection: 'erp' }), source({ connection: 'shop', state: 'away' }))]
  expect(countSystems({ found, closed: [] })).toBe(2)
  expect([isNowhere({ found, closed: [] }), isNowhere({ found: [], closed: [] }), isNowhere({ found: [], closed: [{ title: 'Customer', connection: 'crm', state: 'away' }] })]).toEqual([false, true, false])
})
