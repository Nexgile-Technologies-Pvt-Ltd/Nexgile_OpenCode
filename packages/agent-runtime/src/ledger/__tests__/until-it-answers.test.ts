import { expect, test } from 'bun:test'
import { LedgerRefused, type Clock } from '../../contracts/index.ts'
import { NotRecorded } from '../../record/index.ts'
import { StoreError } from '../../store/index.ts'
import { untilItAnswers } from '../resolve.ts'

const MINUTE = 60_000
const away = () => new StoreError('unreachable', 'The database does not answer (test).')

/** Waiting moves the clock: nothing here waits for real. */
function world() {
  let at = 0
  const program = new AbortController()
  const clock: Clock = {
    now: () => new Date(at),
    async waitUntil(time, signal) {
      signal?.throwIfAborted()
      at = Math.max(at, time.getTime())
    },
  }
  let asked = 0
  return {
    program,
    get at() {
      return at
    },
    get asked() {
      return asked
    },
    ask: (answer: () => string) =>
      untilItAnswers({ clock, signal: program.signal }, async () => {
        asked++
        return answer()
      }),
  }
}

test('a database that is away for nine minutes is asked until it answers', async () => {
  const w = world()
  const answer = await w.ask(() => {
    if (w.at < 9 * MINUTE) throw away()
    return 'here'
  })
  expect(answer).toBe('here')
  expect(w.at).toBeWithin(9 * MINUTE, 9 * MINUTE + 10_001)
})

test('soon at first, so that a cut connection costs next to nothing', async () => {
  const w = world()
  await w.ask(() => {
    if (w.asked === 1) throw away()
    return 'here'
  })
  expect(w.at).toBe(100)
})

test('it gives up when the database is away for more than ten minutes', async () => {
  const w = world()
  await expect(w.ask(() => { throw away() })).rejects.toMatchObject({ code: 'unreachable' })
  expect(w.at).toBeWithin(10 * MINUTE, 11 * MINUTE)
})

test('every way of being away counts, and each other error ends it after twenty seconds', async () => {
  for (const code of ['busy', 'too_slow', 'full'] as const) {
    const w = world()
    await w.ask(() => {
      if (w.at < 5 * MINUTE) throw new StoreError(code, 'test')
      return 'here'
    })
    expect(w.at).toBeGreaterThanOrEqual(5 * MINUTE)
  }
  for (const err of [new StoreError('refused', 'test'), new TypeError('test')]) {
    const w = world()
    await expect(w.ask(() => { throw err })).rejects.toBe(err)
    expect(w.at).toBe(19_600)
  }
})

test('what the ledger refuses, it refuses at once', async () => {
  const w = world()
  await expect(w.ask(() => { throw new LedgerRefused('a-1', 'done', 'sent', 'test') })).rejects.toBeInstanceOf(LedgerRefused)
  expect([w.asked, w.at]).toEqual([1, 0])
})

test('what the record will never take, such as an event for another release than that of its run, is not asked for again', async () => {
  const w = world()
  const never = new NotRecorded('test')
  await expect(w.ask(() => { throw never })).rejects.toBe(never)
  expect([w.asked, w.at]).toEqual([1, 0])
})

test('when the program ends it is asked three more times, and the next program goes on with it', async () => {
  const w = world()
  const asking = w.ask(() => {
    if (w.asked === 5) w.program.abort()
    throw away()
  })
  await expect(asking).rejects.toMatchObject({ code: 'unreachable' })
  expect(w.asked).toBe(7)
  // an answer that comes back while the program ends is still written down
  const late = world()
  late.program.abort()
  expect(await late.ask(() => {
    if (late.asked < 3) throw away()
    return 'here'
  })).toBe('here')
})
