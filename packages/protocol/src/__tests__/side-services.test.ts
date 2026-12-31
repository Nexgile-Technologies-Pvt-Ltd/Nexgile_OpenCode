import { describe, expect, test } from 'bun:test'
import { choiceProblem, DATABASE_PLACE, isFillPath, isVariableName, sideDatabaseName, sideServiceVariables, SIDE_SERVICE_KINDS, usualChoice, type SideServiceChoice, type SideServiceKind } from '../side-services'

const on = (kind: SideServiceKind, over: Partial<SideServiceChoice> = {}) => ({ ...usualChoice(kind), isOn: true, ...over, kind })
const valuesOf = (services: Array<ReturnType<typeof on>>) => Object.fromEntries(sideServiceVariables(services, 'pw').map((one) => [one.name, one.value]))

describe('the variables that every command gets', () => {
  test('of each of the three, as its programs look for them', () => {
    expect(valuesOf([on('postgres')])).toEqual({ DATABASE_URL: `postgresql://app:pw@127.0.0.1:5432/${DATABASE_PLACE}`, PGHOST: '127.0.0.1', PGPORT: '5432', PGUSER: 'app', PGPASSWORD: 'pw', PGDATABASE: DATABASE_PLACE })
    expect(valuesOf([on('mysql', { port: 3307 })])).toMatchObject({ DATABASE_URL: `mysql://app:pw@127.0.0.1:3307/${DATABASE_PLACE}`, MYSQL_URL: `mysql://app:pw@127.0.0.1:3307/${DATABASE_PLACE}`, MYSQL_TCP_PORT: '3307', MYSQL_PWD: 'pw', MYSQL_DATABASE: DATABASE_PLACE })
    expect(valuesOf([on('redis')])).toEqual({ REDIS_URL: 'redis://default:pw@127.0.0.1:6379/0', REDIS_HOST: '127.0.0.1', REDIS_PORT: '6379', REDIS_PASSWORD: 'pw', REDISCLI_AUTH: 'pw' })
  })
  test('nothing of one that is off', () => {
    expect(sideServiceVariables(SIDE_SERVICE_KINDS.map((kind) => ({ ...usualChoice(kind), kind })), 'pw')).toEqual([])
  })
  test('PostgreSQL has DATABASE_URL when both are on, in whichever order they stand; a name that somebody chose wins', () => {
    for (const both of [[on('postgres'), on('mysql')], [on('mysql'), on('postgres')]]) expect(valuesOf(both).DATABASE_URL).toStartWith('postgresql:')
    const mine = valuesOf([on('postgres'), on('mysql', { variables: ['DATABASE_URL', 'SHOP_DB'] })])
    expect(mine.DATABASE_URL).toStartWith('mysql:')
    expect(mine.SHOP_DB).toBe(mine.DATABASE_URL!)
    expect(mine.PGPORT).toBe('5432')
  })
  test('each name once', () => {
    const names = sideServiceVariables([on('postgres', { variables: ['A'] }), on('mysql'), on('redis')], 'pw').map((one) => one.name)
    expect(new Set(names).size).toBe(names.length)
  })
})

describe('what can be chosen', () => {
  const problem = (over: Partial<SideServiceChoice>, others = {}) => choiceProblem('postgres', { ...usualChoice('postgres'), isOn: true, ...over }, others)
  test('versions and ports that there are', () => {
    expect(problem({})).toBeNull()
    for (const version of ['15', '', '16.1', 'latest', 'constructor']) expect(problem({ version })).toBe('version')
    for (const port of [0, 80, 1023, 65_536, 5432.5, Number.NaN, -1]) expect(problem({ port })).toBe('port')
  })
  test('two that are on have ports and names of their own; one that is off holds nothing', () => {
    const redis = { ...usualChoice('redis'), isOn: true, port: 5432 }
    expect(problem({}, { redis })).toBe('portTaken')
    expect(problem({}, { redis: { ...redis, isOn: false } })).toBeNull()
    expect(problem({ isOn: false }, { redis })).toBeNull()
    expect(problem({ port: 5433, variables: ['A', 'B'] }, { redis: { ...redis, variables: ['B'] } })).toBe('variableTwice')
    expect(problem({ variables: ['A', 'A'] })).toBe('variableTwice')
    expect(problem({ variables: Array.from({ length: 11 }, (_, i) => `A${i}`) })).toBe('variables')
  })
  test('a file below the folder of the workspace, whatever letters it has', () => {
    for (const path of ['db/seed.sql', 'a/b/c.sh', 'Büro/Übung ✓.sql', '$(id).sql', 'a b.sql']) expect([path, isFillPath(path)]).toEqual([path, true])
    for (const path of ['', '/etc/passwd', '../x.sql', 'a/../../x', './x', 'a//b', 'a\\b', 'a\nb', 'x'.repeat(501)]) expect([path, isFillPath(path)]).toEqual([path, false])
  })
  test('names that change how programs run are none', () => {
    for (const name of ['SHOP_DATABASE_URL', 'db', '_x', 'A1']) expect([name, isVariableName(name)]).toEqual([name, true])
    for (const name of ['', '1A', 'A-B', 'A B', 'A=B', 'PATH', 'path', 'LD_PRELOAD', 'NODE_OPTIONS', 'HTTPS_PROXY', 'https_proxy', 'GIT_SSH_COMMAND', 'NEXGILE_X', 'BASH_ENV', 'ENV', 'HOME', 'Ä']) expect([name, isVariableName(name)]).toEqual([name, false])
  })
})

describe('the database of a thread', () => {
  test('is one that every server takes without quotes, never the main one, and never that of another thread', () => {
    const folders = ['th_4mz2', 'th-4mz2', 'TH_4mz2', 'fix the total', 'Übung ✓', '日本語', '__proto__', 'x'.repeat(300), `${'x'.repeat(300)}y`, 'app', '1', '-']
    const names = folders.map(sideDatabaseName)
    for (const name of names) {
      expect(name).toMatch(/^app_[a-z0-9_]+$/)
      expect(name.length).toBeLessThanOrEqual(63)
    }
    expect(new Set(names).size).toBe(folders.length)
    expect(sideDatabaseName(null)).toBe('app')
    expect(sideDatabaseName('th_4mz2')).toBe(names[0]!)
  })
})
