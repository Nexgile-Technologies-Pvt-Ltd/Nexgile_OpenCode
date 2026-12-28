/** Names for a new connection, and the addresses of the pages. */
import { expect, test } from 'bun:test'
import { NAME } from '../../http-services/form.ts'
import { addPath, connectionsPath, onePath } from '../address.ts'
import { freeName, namesIn } from '../names.ts'

test('a name that the area does not have yet', () => {
  expect([freeName('todoist', []), freeName('todoist', ['todoist']), freeName('todoist', ['todoist', 'todoist-2'])]).toEqual(['todoist', 'todoist-2', 'todoist-3'])
  // the longest name that the settings take has room for a number
  const longest = 'a'.repeat(63)
  const nine = Array.from({ length: 8 }, (_, at) => `${'a'.repeat(61)}-${at + 2}`)
  for (const name of [freeName(longest, [longest]), freeName(longest, [longest, ...nine])]) expect([name.length, NAME.test(name)]).toEqual([63, true])
  expect(freeName(longest, [longest, ...nine])).toEndWith('-10')
})
test('the names are those of the file and of the pages, without what was taken away', () => {
  expect(namesIn([{ name: 'connections.a', value: {}, file: null }, { name: 'connections.b', value: null, file: {} }, { name: 'connections.gone', value: null, file: null }, { name: 'a2a', value: {}, file: null }] as unknown as Parameters<typeof namesIn>[0])).toEqual(['a', 'b'])
})
test('the addresses keep what somebody looks for, and any sign in it', () => {
  expect([connectionsPath('finance'), connectionsPath('finance', 'a&b #1')]).toEqual(['areas/finance/connections', 'areas/finance/connections?find=a%26b+%231'])
  expect([onePath('finance', 'orders-old'), onePath('finance', 'orders-old', 'old')]).toEqual(['areas/finance/connections/all/orders-old', 'areas/finance/connections/all/orders-old?find=old'])
  expect([addPath('finance'), addPath('finance', { kind: 'app', app: 'todoist' }), addPath('finance', { from: 'finance-tests/shop' })]).toEqual(['areas/finance/connections/new-connection', 'areas/finance/connections/new-connection?kind=app&app=todoist', 'areas/finance/connections/new-connection?from=finance-tests%2Fshop'])
})
