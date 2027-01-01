/** MCH-6: what somebody typed about a database, and what its state says about it. */
import { describe, expect, test } from 'bun:test'
import { usualChoice, type SideServiceKind, type SideServiceState } from '@nexgile/shared/protocol'
import { addressNames, choiceOf, inOrder, keepTyped, keptTyped, NOTHING_TYPED, showsDatabases, typedChoice, variablesText, waitsForEmptying } from '../workspace-databases'

const service = (kind: SideServiceKind, over: Partial<SideServiceState> = {}): SideServiceState => ({ ...usualChoice(kind), kind, isOn: true, status: 'ready', bytes: 0, threads: 0, names: [], ...over })

test('shown only where the workspace says that it has them', () => {
  expect(showsDatabases(null)).toBe(false)
  expect(showsDatabases({ isOffered: false, services: [service('redis')] })).toBe(false)
  expect(showsDatabases({ isOffered: true, services: [] })).toBe(false)
  expect(showsDatabases({ isOffered: true, services: [service('redis')] })).toBe(true)
  expect(inOrder([service('redis'), service('postgres'), service('mysql')]).map(one => one.kind)).toEqual(['postgres', 'mysql', 'redis'])
})

describe('what is typed', () => {
  const postgres = service('postgres', { fill: 'db/seed.sql', variables: ['SHOP_DATABASE_URL'] })
  const typed = (over: Partial<typeof NOTHING_TYPED>, all = [postgres]) => typedChoice(postgres, { ...NOTHING_TYPED, ...over }, all)

  test('nothing: the state, and nothing to save', () => {
    expect(typed({})).toEqual({ choice: choiceOf(postgres), isChanged: false, problem: null })
    // The same in other words
    expect(typed({ fill: ' ./db/seed.sql ', port: ' 5432 ', variables: 'SHOP_DATABASE_URL, ' }).isChanged).toBe(false)
  })
  test('only the own choice is sent, never the state around it', () => {
    expect(Object.keys(typed({ port: '5433' }).choice).sort()).toEqual(['fill', 'isOn', 'port', 'variables', 'version'])
  })
  test('names with commas, spaces and lines between them', () => {
    expect(typed({ variables: 'A_URL,B_URL  C_URL\nD_URL;E_URL' }).choice.variables).toEqual(['A_URL', 'B_URL', 'C_URL', 'D_URL', 'E_URL'])
    expect(variablesText(['A', 'B'])).toBe('A, B')
  })
  test('each thing that cannot be, and the port of another one', () => {
    for (const port of ['', 'x', '80', '70000', '5432.5', '-1', '5e3', '0x1538']) expect([port, typed({ port }).problem]).toEqual([port, 'port'])
    for (const fill of ['/etc/passwd', '../other.sql', 'a//b.sql', 'a\\b.sql']) expect([fill, typed({ fill }).problem]).toEqual([fill, 'fill'])
    for (const variables of ['PATH', 'LD_PRELOAD', '1ST', 'Ü']) expect([variables, typed({ variables }).problem]).toEqual([variables, 'variable'])
    expect(typed({ variables: 'A, A' }).problem).toBe('variableTwice')
    expect(typed({ variables: Array.from({ length: 11 }, (_, i) => `V${i}`).join(' ') }).problem).toBe('variables')
    expect(typed({ port: '3306' }, [postgres, service('mysql')]).problem).toBe('portTaken')
    expect(typed({ port: '3306' }, [postgres, service('mysql', { isOn: false })]).problem).toBeNull()
  })
  test('nothing in the file\'s field: it is no longer filled', () => {
    expect(typed({ fill: '  ' })).toMatchObject({ choice: { fill: '' }, isChanged: true, problem: null })
  })
})

test('the names that stand on the card are those of whole addresses, and those that somebody chose', () => {
  expect(addressNames(service('postgres', { names: ['SHOP', 'DATABASE_URL', 'PGHOST', 'PGPASSWORD'], variables: ['SHOP'] }))).toEqual(['SHOP', 'DATABASE_URL'])
})

test('a file named later waits for the emptying', () => {
  const at = '2026-12-31T00:00:00.000Z'
  expect(waitsForEmptying(service('mysql', { fill: 'b.sql', filled: { path: 'a.sql', at, ms: 1 } }))).toBe(true)
  expect(waitsForEmptying(service('mysql', { fill: 'b.sql' }))).toBe(true)
  expect(waitsForEmptying(service('mysql', { fill: 'b.sql', status: 'filling' }))).toBe(false)
  expect(waitsForEmptying(service('mysql', { fill: 'b.sql', filled: { path: 'b.sql', at, ms: 1, error: 'line 3' } }))).toBe(false)
  expect(waitsForEmptying(service('mysql'))).toBe(false)
})

test('what is typed waits in the tab, for each workspace and database, until it is saved or taken back', () => {
  const kept = new Map<string, string>()
  const storage = () => ({ getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) })
  const typed = { ...NOTHING_TYPED, fill: 'db/ü.sql' }
  keepTyped('w-1', 'postgres', typed, storage)
  expect(keptTyped('w-1', 'postgres', storage)).toEqual(typed)
  expect(keptTyped('w-1', 'mysql', storage)).toEqual(NOTHING_TYPED)
  expect(keptTyped('w-2', 'postgres', storage)).toEqual(NOTHING_TYPED)
  keepTyped('w-1', 'postgres', NOTHING_TYPED, storage)
  expect(kept.size).toBe(0)
  kept.set('nexgile:databases-typed:w-1:postgres', '{"fill":7}')
  expect(keptTyped('w-1', 'postgres', storage)).toEqual(NOTHING_TYPED)
  kept.set('nexgile:databases-typed:w-1:postgres', 'x')
  expect(keptTyped('w-1', 'postgres', storage)).toEqual(NOTHING_TYPED)
  const refuses = () => { throw new Error('no storage') }
  keepTyped('w-1', 'postgres', typed, refuses)
  expect(keptTyped('w-1', 'postgres', refuses)).toEqual(NOTHING_TYPED)
})
