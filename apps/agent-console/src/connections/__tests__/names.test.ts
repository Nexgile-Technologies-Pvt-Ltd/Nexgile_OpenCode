/** Names for a new connection, and the addresses of the pages. */
import { expect, test } from 'bun:test'
import { databasePath } from '../../databases/address.ts'
import { NAME } from '../../http-services/form.ts'
import { addPath, cameFrom, connectionsPath, goOnPath, onePath } from '../address.ts'
import { newPath } from '../new-path.ts'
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
test('a release says what a missing connection is, and the way to its form keeps its name (#2211)', () => {
  const paths = (['http', 'app', 'servicenow', 'sql', 'mcp', 'a2a'] as const).map((kind) => newPath('service', { kind, name: 'shop', ...(kind === 'app' && { app: 'microsoft-365' }) }))
  expect(paths).toEqual([
    'areas/service/connections/new-connection?kind=http&name=shop', 'areas/service/connections/new-connection?kind=app&app=microsoft-365&name=shop', 'areas/service/connections/new-connection?kind=servicenow&name=shop',
    'areas/service/connections/new-database?name=shop', 'areas/service/connections/new-mcp', 'areas/service/connections/new-a2a',
  ])
  expect([newPath('service', { kind: 'app' }), newPath('service', { kind: 'sql' }), databasePath('service', null, 'snowflake', { name: 'books' }), databasePath('service', 'books')]).toEqual([
    'areas/service/connections?list=ready', 'areas/service/connections/new-database', 'areas/service/connections/new-database?system=snowflake&name=books', 'areas/service/connections/all/books',
  ])
  expect(newPath('service', { kind: 'app', app: 'google-workspace', name: 'docs', access: 'person', actions: ['insert-text', 'put-text-back'], starts: [] })).toBe(
    'areas/service/connections/new-connection?kind=app&app=google-workspace&name=docs&access=person&actions=insert-text%2Cput-text-back')
})

test('whoever comes from a page that wants a connection goes on there, and an address leads nowhere else (#2211)', () => {
  const from = (address: string) => cameFrom('service', new URLSearchParams(address.split('?')[1]))
  const back = 'knowledge-bases/handbook/sources/new'
  for (const path of [addPath('service', { kind: 'document_system', system: 'confluence', back }), newPath('service', { kind: 'sql', name: 'books', back }), onePath('service', 'confluence', '', back)]) {
    expect(from(path)).toEqual({ what: 'knowledge-bases', back, path: `areas/service/${back}` })
  }
  expect(from('?back=releases/01a2cd57-6ca9')?.path).toBe('areas/service/releases/01a2cd57-6ca9')
  for (const bad of ['', '?back=', '?back=releases', '?back=releases/', '?back=people/1', '?back=//evil.example/releases', '?back=releases/../people', '?back=releases/%2E%2E/x', '?back=releases/1%3Fa=b', '?back=https://evil.example/']) expect([bad, from(bad)]).toEqual([bad, null])
  // the form of a new source begins with the account that was just connected
  expect(goOnPath(from(`?back=${back}`)!, 'confluence')).toBe(`areas/service/${back}?with=confluence`)
  expect(goOnPath(from('?back=releases/01a2cd57-6ca9')!, 'shop')).toBe('areas/service/releases/01a2cd57-6ca9')
})
