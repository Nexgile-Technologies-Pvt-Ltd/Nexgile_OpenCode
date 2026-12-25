import { describe, expect, test } from 'bun:test'
import { FolderObjects, StoreError } from '../../store/index.ts'
import { awayCode } from '../outage.ts'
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
  test('is told from a mistake in a statement', () => {
    expect(awayCode(Object.assign(new Error('x'), { code: '57P01' }))).toBe('57P01')
    expect(awayCode(Object.assign(new Error('x'), { code: '08006' }))).toBe('08006')
    expect(awayCode(Object.assign(new Error('x'), { code: '53300' }))).toBe('53300')
    expect(awayCode(Object.assign(new Error('x'), { code: 'ECONNREFUSED' }))).toBe('ECONNREFUSED')
    expect(awayCode(new Error('Connection terminated unexpectedly'))).toBe('connection_lost')
    expect(awayCode(new AggregateError([Object.assign(new Error('x'), { code: 'ECONNREFUSED' })]))).toBe('ECONNREFUSED')
    expect(awayCode(new Error('x', { cause: Object.assign(new Error('y'), { code: 'ECONNRESET' }) }))).toBe('ECONNRESET')
    for (const code of ['25006', '28P01', '3D000', '53100']) expect(awayCode(Object.assign(new Error('x'), { code }))).toBe(code)
    for (const code of ['23505', '42P01', '57014', '40001']) expect(awayCode(Object.assign(new Error('x'), { code }))).toBeNull()
    expect(awayCode(new StoreError('unreachable', 'x'))).toBe('unreachable')
    expect(awayCode(new StoreError('value_lost', 'x'))).toBeNull()
    expect(awayCode('text')).toBeNull()
    expect(awayCode(null)).toBeNull()
  })
})

test('what the library says of a run that failed never leaves the engine: it can quote a value', () => {
  expect(notUsual('The run failed. Step "book" failed: no account DE02 1203 0000 0000 2020 51')).toBeNull()
  expect(notUsual('Workflow run-1 is no longer owned by this execution. Waiting for the owner\'s recorded outcome')).toBeNull()
  expect(notUsual('Error in notifications client: Error: Connection terminated unexpectedly')).toBe('Error in notifications client')
  expect(notUsual('Something about account DE02 1203')).not.toContain('DE02')
  expect(notUsual('Database connection failed: connect ECONNREFUSED 10.0.0.1:5432. Retrying in 1.00s (attempt 1)')).toBe('Database connection failed')
})
