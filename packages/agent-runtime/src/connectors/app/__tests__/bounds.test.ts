/** What an area allows of the fields of an action (`only`), field by field. The common list of tests shows that nothing is asked of a system then. */
import { describe, expect, test } from 'bun:test'
import type { Json } from '../../../contracts/index.ts'
import { boundProblem, mayLieWithin } from '../bounds.ts'

const says = (of: 'values' | 'mail_domains' | 'paths', allowed: string[], value?: Json) => boundProblem({ bounds: { it: { of } } }, { it: allowed }, value === undefined ? {} : { it: value }, 'desk')

describe('only some folders and files', () => {
  const ONLY = ['Invoices/2026', '/Budget.xlsx/', '01ABCDEFGHIJKLMNOP']
  test.each<[Json]>(['Invoices/2026/List.xlsx', '/invoices/2026/May/List.xlsx', 'INVOICES//2026/x', 'Invoices/2026', 'budget.xlsx', '01ABCDEFGHIJKLMNOP', ['Budget.xlsx', 'Invoices/2026/a']].map((value) => [value]))('%p lies there', (value) => expect(says('paths', ONLY, value)).toBeNull())
  test.each<[Json | undefined]>([
    'Invoices/List.xlsx', 'Invoices/2026b/List.xlsx', 'Invoices', 'My Budget.xlsx', '01abcdefghijklmnop2', '01ZZZ', '', null, undefined, ['Budget.xlsx', 'Salaries.xlsx'],
    // out of the folder again
    'Invoices/2026/../../Salaries.xlsx', 'Invoices/2026/.. /../Salaries.xlsx', '../Invoices/2026/x', 'Invoices/2026/./x', 'Invoices/2026/.../x',
    'Invoices/2026/..\\..\\Salaries.xlsx', 'Invoices\\2026\\..\\x', 'Invoices/2026/.\u{200B}./../Salaries.xlsx',
  ].map((value) => [value]))('%p does not', (value) => expect(says('paths', ONLY, value)).toContain('only for some folders and files, and this is none of them'))
  test('"/" is everything, an umlaut can be written in two ways, and a list with a way out allows nothing', () => {
    for (const value of ['Salaries.xlsx', '01ZZZ', '']) expect(says('paths', ['/'], value)).toBeNull()
    expect(says('paths', ['Geh\u00e4lter'], 'Geha\u0308lter/x.xlsx')).toBeNull()
    expect(says('paths', ['Invoices/..'], 'Salaries.xlsx')).not.toBeNull()
    expect(says('paths', [], 'Salaries.xlsx')).not.toBeNull()
  })
  test('what the settings do not name is free', () => expect(boundProblem({ bounds: { it: { of: 'paths' } } }, {}, { it: 'Salaries.xlsx' }, 'desk')).toBeNull())
})

test('only some values, and only addresses of some domains', () => {
  expect(says('values', ['one'], 'one')).toBeNull()
  for (const value of ['two', 'One', '', undefined, ['one', 'two']]) expect(says('values', ['one'], value)).not.toBeNull()
  for (const value of ['mara@example.com', [{ name: 'Mara @ home', mail: 'mara@EXAMPLE.com' }].map(({ mail }) => ({ mail })), '', undefined]) expect(says('mail_domains', ['@Example.com'], value)).toBeNull()
  for (const value of ['mara@example.org', 'Mara <mara@example.com>', 'mara@example.com, x@example.org', 'mara']) expect(says('mail_domains', ['example.com'], value)).not.toBeNull()
})

test('a value that is not on the list may lie in something that is, and only one text can', () => {
  const action = { bounds: { channel: { of: 'values', needed: true, within: 'above' }, server: { of: 'values', needed: true } } } as const
  const only = { channel: ['general'], server: ['ours'] }
  expect(mayLieWithin(action, only, { channel: 'thread', server: 'theirs' })).toEqual([{ field: 'channel', name: 'above', value: 'thread', allowed: ['general'] }])
  for (const channel of ['general', '', null, 4, ['thread'], { id: 'thread' }] as Json[]) expect([channel, mayLieWithin(action, only, { channel, server: 'ours' })]).toEqual([channel, []])
  // without a list, or with an empty one, there is nothing in which it could lie
  expect([mayLieWithin(action, {}, { channel: 'thread' }), mayLieWithin(action, { channel: [] }, { channel: 'thread' })]).toEqual([[], []])
  expect(boundProblem(action, only, { channel: 'thread', server: 'ours' }, 'desk')).toContain('channel')
  expect(boundProblem(action, only, { channel: 'thread', server: 'ours' }, 'desk', new Set(['channel']))).toBeNull()
  // it counts for this field only
  expect(boundProblem(action, only, { channel: 'thread', server: 'theirs' }, 'desk', new Set(['channel']))).toContain('server')
  expect(boundProblem(action, {}, { channel: 'thread', server: 'ours' }, 'desk')).not.toBeNull()
})
