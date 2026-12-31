import { describe, expect, test } from 'bun:test'
import { DbClosedError, DbPoolTimeoutError, DbStatementTimeoutError, DbUnavailableError } from '../errors.ts'
import { inTransaction } from '../open.ts'
import { asPatientAsAsked, patiently, throughOutage } from '../outage.ts'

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

describe('patiently', () => {
  const refusal = () => new DbStatementTimeoutError('a.b')

  test('each transaction of the work is asked again by itself, however deep in it; what was done before is not done again', async () => {
    const done: string[] = []
    const away: string[] = []
    const slow = answersAfter(refusal(), refusal())
    const step = async (name: string, run: () => Promise<unknown>) => {
      await Bun.sleep(1)
      await asPatientAsAsked(run)
      done.push(name)
    }
    await patiently(async () => {
      await step('one', async () => {})
      await step('two', slow.run)
      await step('three', async () => {})
    }, { onAway: (err) => away.push(err.reason) })
    expect([done, slow.calls(), away]).toEqual([['one', 'two', 'three'], 3, ['statement_timeout', 'statement_timeout']])
  })

  test('without it, after it, and inside another transaction, a refusal is thrown at once', async () => {
    const [plain, late, inner] = [answersAfter(refusal()), answersAfter(refusal()), answersAfter(refusal())]
    await expect(asPatientAsAsked(plain.run)).rejects.toBeInstanceOf(DbStatementTimeoutError)
    const over = Promise.withResolvers<void>()
    let left: Promise<unknown> = Promise.resolve()
    await patiently(async () => {
      left = over.promise.then(() => asPatientAsAsked(late.run))
      left.catch(() => {})
      await expect(inTransaction('outer', () => asPatientAsAsked(inner.run))).rejects.toBeInstanceOf(DbStatementTimeoutError)
    })
    over.resolve()
    await expect(left).rejects.toBeInstanceOf(DbStatementTimeoutError)
    expect([plain.calls(), late.calls(), inner.calls()]).toEqual([1, 1, 1])
  })

  test('a change that may be stored is not made again: the error comes as it is', async () => {
    const unsure = Object.assign(new DbUnavailableError('connection', 'gone', 'a.b'), { maybeDone: true })
    const { run, calls } = answersAfter(unsure)
    expect(await patiently(() => asPatientAsAsked(run)).catch((e: unknown) => e)).toBe(unsure)
    expect(calls()).toBe(1)
  })

  test('an outage that a service made an error of its own of is one; when the time is over, that error comes', async () => {
    const own = () => new Error('try again', { cause: refusal() })
    const { run, calls } = answersAfter(own(), own())
    expect(await patiently(() => asPatientAsAsked(run))).toBe('answer')
    expect(calls()).toBe(3)
    const always = answersAfter(...Array.from({ length: 20 }, own))
    await expect(patiently(() => asPatientAsAsked(always.run), { forMs: 300 })).rejects.toThrow('try again')
    const mistake = answersAfter(new Error('no', { cause: new TypeError('a mistake') }))
    await expect(patiently(() => asPatientAsAsked(mistake.run))).rejects.toThrow('no')
    expect(mistake.calls()).toBe(1)
  })
})
