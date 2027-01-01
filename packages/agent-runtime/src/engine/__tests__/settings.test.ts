import { describe, expect, test } from 'bun:test'
import { FolderObjects, StoreError } from '../../store/index.ts'
import { asStoreError, awayCode, awayCodeIn, fromOwnLine } from '../outage.ts'
import { completeSettings } from '../settings.ts'
import { notUsual } from '../postgres-engine.ts'

const objects = new FolderObjects('/tmp/unused')
const databaseUrl = 'postgres://127.0.0.1/x'

describe('the settings of the engine', () => {
  test('names all mistakes at once', () => {
    expect(() => completeSettings({ databaseUrl, objects, poolSize: 1, lookEveryMs: 0, beatEveryMs: 1000, deadAfterMs: 1500, role: 'x"; drop' })).toThrow(
      /role: .*lookEveryMs: .*poolSize: .*deadAfterMs: /,
    )
  })

  test('gives each process a name of its own', () => {
    const names = new Set(Array.from({ length: 100 }, () => completeSettings({ databaseUrl, objects }).workerId))
    expect(names.size).toBe(100)
  })
})

describe('a database that is away', () => {
  test.each([
    ['could not extend file "base/16385/16664": No space left on device', '53100'],
    ['could not write to file "pg_wal/xlogtemp.1": No space left on device', '53100'],
    ['sorry, too many clients already', '53300'],
    ['remaining connection slots are reserved for roles with the SUPERUSER attribute', '53300'],
    ['too many connections for role "engine"', '53300'],
    ['cannot execute UPDATE in a read-only transaction', '25006'],
    ['could not read block 3 in file "base/16385/16664": Input/output error', '58030'],
    ['deadlock detected', '40P01'],
    ['canceling statement due to lock timeout', '55P03'],
    ['role "engine" is not permitted to log in', '28000'],
    ['the database system is in recovery mode', '57P03'],
    ['terminating connection due to administrator command', '57P03'],
    ['database "runtime" is not currently accepting connections', '57P03'],
    ['connect ECONNREFUSED 127.0.0.1:5432', 'ECONNREFUSED'],
    ['getaddrinfo ENOTFOUND db.example.test', 'ENOTFOUND'],
    ['Connection terminated unexpectedly', 'connection_lost'],
    ['auf dem Gerät ist kein Speicherplatz mehr verfügbar', 'not_known'],
  ])('the library quotes "%s"', (text, code) => {
    expect(awayCodeIn(`Database connection failed: ${text}. Retrying in 1.00s (attempt 1)`)).toBe(code)
  })

  test('is told from a mistake in a statement', () => {
    expect(awayCode(Object.assign(new Error('x'), { code: '57P01' }))).toBe('57P01')
    expect(awayCode(Object.assign(new Error('x'), { code: '08006' }))).toBe('08006')
    expect(awayCode(Object.assign(new Error('x'), { code: '53300' }))).toBe('53300')
    expect(awayCode(Object.assign(new Error('x'), { code: 'ECONNREFUSED' }))).toBe('ECONNREFUSED')
    expect(awayCode(new Error('Connection terminated unexpectedly'))).toBe('connection_lost')
    // at the door of the database, and as the answer to a statement
    expect(awayCode(Object.assign(new Error('x'), { code: '55000', severity: 'FATAL' }))).toBe('55000')
    expect(awayCode(Object.assign(new Error('x'), { code: '55000', severity: 'ERROR' }))).toBeNull()
    expect(awayCode(new AggregateError([Object.assign(new Error('x'), { code: 'ECONNREFUSED' })]))).toBe('ECONNREFUSED')
    expect(awayCode(new Error('x', { cause: Object.assign(new Error('y'), { code: 'ECONNRESET' }) }))).toBe('ECONNRESET')
    for (const code of ['25006', '28P01', '3D000', '53100', '53200', '58030', '40P01', '40001', '55P03']) expect(awayCode(Object.assign(new Error('x'), { code }))).toBe(code)
    for (const code of ['23505', '42P01', '57014', '54000', 'XX000']) expect(awayCode(Object.assign(new Error('x'), { code }))).toBeNull()
    expect(awayCode(new StoreError('unreachable', 'x'))).toBe('unreachable')
    expect(awayCode(new StoreError('value_lost', 'x'))).toBeNull()
    expect(awayCode('text')).toBeNull()
    expect(awayCode(null)).toBeNull()
  })
})

describe('whoever has asked the engine hears that the database is away', () => {
  const network = (): Error => Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:5432'), { code: 'ECONNREFUSED' })

  test('when a connection ends in the middle of a question, where the driver gives no code', () => {
    expect(asStoreError(new Error('Connection terminated unexpectedly'))).toMatchObject({ name: 'StoreError', code: 'unreachable' })
  })

  test('when the network says so, for a connection of the engine. Another system that is away is not the database', () => {
    const ours = network()
    fromOwnLine(ours)
    expect(asStoreError(ours)).toMatchObject({ name: 'StoreError', code: 'unreachable', cause: ours })
    const other = network()
    expect(asStoreError(other)).toBe(other)
  })

  test('a full disk is said as one, and a mistake stays what it is', () => {
    expect(asStoreError(Object.assign(new Error('x'), { code: '53100', severity: 'ERROR' }))).toMatchObject({ name: 'StoreError', code: 'full' })
    const mistake = new Error('x')
    expect(asStoreError(mistake)).toBe(mistake)
  })
})

test('what the library says of a run that failed never leaves the engine: it can quote a value', () => {
  expect(notUsual('The run failed. Step "book" failed: no account DE02 1203 0000 0000 2020 51')).toBeNull()
  expect(notUsual('Workflow run-1 is no longer owned by this execution. Waiting for the owner\'s recorded outcome')).toBeNull()
  expect(notUsual('Error in notifications client: Error: Connection terminated unexpectedly')).toBe('Error in notifications client')
  expect(notUsual('Something about account DE02 1203')).not.toContain('DE02')
  expect(notUsual('Database connection failed: connect ECONNREFUSED 10.0.0.1:5432. Retrying in 1.00s (attempt 1)')).toBe('Database connection failed')
})
