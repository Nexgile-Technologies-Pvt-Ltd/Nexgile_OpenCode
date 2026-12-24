import { describe, expect, test } from 'bun:test'
import { DbClosedError, DbPoolTimeoutError, DbStatementTimeoutError, DbUnavailableError } from '../errors.ts'
import { throughOutage } from '../outage.ts'

/** Refuses with each of `errors`, then answers. */
const answersAfter = (...errors: unknown[]) => {
  let calls = 0
  return { run: async () => {
    const err = errors[calls++]
    if (err) throw err
    return 'answer'
  }, calls: () => calls }
}

describe('throughOutage', () => {
  test('asks again until the database answers, whatever kept it away', async () => {
    const away: string[] = []
    const { run, calls } = answersAfter(new DbStatementTimeoutError('a.b'), new DbPoolTimeoutError('a.b', 5), new DbUnavailableError('connection', 'gone', 'a.b'))
    expect(await throughOutage(run, { onAway: (err) => away.push(err.reason) })).toBe('answer')
    expect([calls(), away]).toEqual([4, ['statement_timeout', 'pool_timeout', 'connection']])
  })

  test('another failure is thrown at once', async () => {
    const { run, calls } = answersAfter(new TypeError('a mistake'))
    await expect(throughOutage(run)).rejects.toThrow('a mistake')
    expect(calls()).toBe(1)
  })

  test('a client this process closed is not asked again', async () => {
    const { run, calls } = answersAfter(new DbClosedError('a.b'))
    await expect(throughOutage(run)).rejects.toBeInstanceOf(DbUnavailableError)
    expect(calls()).toBe(1)
  })

  test('it gives up once its time is over, with the last error', async () => {
    let calls = 0
    const started = Date.now()
    await expect(throughOutage(() => Promise.reject(new DbStatementTimeoutError(`try.n${++calls}`)), { forMs: 600 })).rejects.toMatchObject({ name: 'DbStatementTimeoutError', queryName: 'try.n2' })
    expect(Date.now() - started).toBeLessThan(600)
  })
})
