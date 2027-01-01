/** ACR-5: what a try as somebody says. */
import { expect, test } from 'bun:test'
import type { DataRowsTry } from '@nexgile/platform-client'
import en from '../../../../../../packages/shared/src/i18n/locales/en.json'
import { doesNotAnswer, inOrder, linesOf, openAndClosed, uncounted, type Tried } from '../try-rows'

const tried = (name: string, found: DataRowsTry | null): Tried => ({ connection: { id: name, name, rows: { by: 'column', tables: [] } }, found })
const found = (over: Partial<DataRowsTry>): DataRowsTry => ({ state: 'counted', message: null, tables: [], more: 0, ...over }) as DataRowsTry
const table = (name: string, over: object = {}) => ({ schema: 'erp', name, rows: 402, of: 3391, only: { column: 'region', values: ['North'] }, reason: null, message: null, ...over }) as DataRowsTry['tables'][number]

test('one line for each table with what holds there, and one for a database without', () => {
  expect(linesOf(tried('ERP', found({ tables: [table('invoices'), table('visits', { only: null }), table('plans', { rows: null, of: null, only: null, message: 'They have no value.' })] }))).map(({ source, table: of, rows, of: all, holds, message }) => [source, of, rows, all, holds, message])).toEqual([
    ['ERP', 'erp.invoices', 402, 3391, { is: 'only', column: 'region', values: ['North'] }, null], ['ERP', 'erp.visits', 402, 3391, { is: 'only_theirs' }, null],
    ['ERP', 'erp.plans', null, null, { is: 'refused' }, 'They have no value.'],
  ])
  // nobody reads a 0 as "there are none": only who may not ask at all has none
  expect((['same', 'may_not', 'not_ready', 'own_account'] as const).map((state) => linesOf(tried('CRM', found({ state })))[0]).map((one) => [one!.holds.is, one!.rows])).toEqual([['same', null], ['may_not', 0], ['not_ready', null], ['own_account', null]])
  expect(linesOf(tried('CRM', null))).toMatchObject([{ table: null, rows: null, holds: { is: 'not_tried' } }])
  expect(new Set([...linesOf(tried('A', found({ tables: [table('b.c')] }))), ...linesOf(tried('A', found({ tables: [table('c', { schema: 'erp.b' })] })))].map(({ key }) => key)).size).toBe(2)
})
test('a database that gives everybody the same rows gives this person all of them, never "none"', () => {
  const said = ({ state }: { state: DataRowsTry['state'] }) => en[uncounted(linesOf(tried('Warehouse', found({ state })))[0]!.holds)]
  expect((['same', 'not_ready', 'own_account'] as const).map((state) => said({ state }))).toEqual(['all', 'not counted', 'not counted'])
  expect(en[uncounted(linesOf(tried('Warehouse', null))[0]!.holds)]).toBe('not counted')
})
test('a question over one that is open and one that is closed is refused; what could not be tried is neither', () => {
  const all = [tried('ERP', found({ tables: [table('invoices')] })), tried('Support', found({ state: 'may_not' })), tried('Plans', found({ tables: [table('a'), table('b', { rows: null })] })), tried('Away', found({ state: 'not_ready' })), tried('Lost', null), tried('Free', found({ state: 'same' }))]
  expect(openAndClosed(all)).toEqual({ open: ['ERP', 'Free'], closed: ['Support', 'Plans'] })
})
test('the one that is open comes first', () => {
  expect(inOrder([{ id: 'a' }, { id: 'b' }, { id: 'c' }], 'b').map(({ id }) => id)).toEqual(['b', 'a', 'c'])
})
test('a database that nobody answers for is not tried, and the others are; what holds for all of them ends the try', () => {
  const error = (code: string, status: number, reason?: string) => ({ status, code, message: 'made up', ...(reason && { details: { reason } }) })
  expect([error('network', 0), error('timeout', 0), error('unavailable', 503)].map(doesNotAnswer)).toEqual([true, true, true])
  expect([error('unavailable', 503, 'no_changes'), error('unavailable', 503, 'disk_full'), error('forbidden', 403), error('internal', 500), new Error('x')].map(doesNotAnswer)).toEqual([false, false, false, false, false])
})
