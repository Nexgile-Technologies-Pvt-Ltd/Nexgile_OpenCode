/** What holds each piece of work at a database, without one: it is ended, taken back, and its connection thrown away when nobody knows how it stands. */
import { describe, expect, test } from 'bun:test'
import { MAX_ANSWER_BYTES } from '../driver.ts'
import { SqlFailure } from '../failure.ts'
import { guarded, openedInTime, Rows, type Guard } from '../guard.ts'

function rig(more: Partial<Guard> = {}) {
  const seen: string[] = []
  let usable = true
  const guard: Guard = {
    signal: new AbortController().signal,
    isUsable: () => usable,
    stop: () => { seen.push('stop'); usable = false },
    undo: async () => { seen.push('undo') },
    drop: () => { seen.push('drop') },
    failure: (error) => new SqlFailure('refused', 'failed', `told: ${(error as Error).message}`),
    ...more,
  }
  return { seen, guard }
}
const never = () => new Promise<never>(() => {})
const outcome = (work: Promise<unknown>) => work.then((value) => value, (error: Error) => (error instanceof SqlFailure ? error.code : error.message))

test('work that is done is taken back, and its connection is used again', async () => {
  const { seen, guard } = rig()
  expect(await guarded(guard, async () => 'rows')).toBe('rows')
  expect(seen).toEqual(['undo'])
})

test('work that fails is told in our words and taken back too', async () => {
  const { seen, guard } = rig()
  expect(await outcome(guarded(guard, async () => { throw new Error('no table') }))).toBe('failed')
  expect(seen).toEqual(['undo'])
})

test('a connection that cannot take its work back is thrown away', async () => {
  const { seen, guard } = rig({ undo: async () => { throw new Error('gone') } })
  expect(await guarded(guard, async () => 1)).toBe(1)
  expect(seen).toEqual(['drop'])
})

test('work that takes too long, or that nobody waits for any more, is stopped at the server and its connection is thrown away', async () => {
  const slow = rig({ timeoutMs: 20 })
  expect(await outcome(guarded(slow.guard, never))).toBe('failed')
  expect(slow.seen).toEqual(['stop', 'drop'])
  const controller = new AbortController()
  const left = rig({ signal: controller.signal })
  const running = outcome(guarded(left.guard, never))
  controller.abort(new Error('nobody waits'))
  expect(await running).toBe('nobody waits')
  expect(left.seen).toEqual(['stop', 'drop'])
  // nothing begins for somebody who has left before
  const late = rig({ signal: controller.signal })
  let hasBegun = false
  expect(await outcome(guarded(late.guard, async () => { hasBegun = true }))).toBe('nobody waits')
  expect([hasBegun, late.seen]).toEqual([false, []])
})

test('a server that does not answer the end of the work either holds nobody', async () => {
  const { seen, guard } = rig({ undo: never })
  const start = performance.now()
  expect(await guarded(guard, async () => 'rows')).toBe('rows')
  expect(performance.now() - start).toBeLessThan(3_000)
  expect(seen).toContain('drop')
})

test('a connection that opens too late is closed again', async () => {
  const closed: string[] = []
  const controller = new AbortController()
  const opening = outcome(openedInTime(controller.signal, never, () => closed.push('closed'), (error) => error))
  controller.abort(new Error('too late'))
  expect(await opening).toBe('too late')
  expect(closed).toContain('closed')
  expect(await outcome(openedInTime(new AbortController().signal, async () => { throw new Error('no') }, () => closed.push('again'), () => new SqlFailure('not_sent', 'not_reachable', 'x')))).toBe('not_reachable')
  expect(closed).toContain('again')
})

test('rows up to the limit, the one behind them when there are more, and no answer that is too large', () => {
  const rows = new Rows(2)
  expect([rows.add(['1']), rows.add(['2']), rows.add(['3'])]).toEqual([true, true, false])
  expect(rows.answer).toEqual({ rows: [['1'], ['2']], more: true, next: ['3'] })
  const exactly = new Rows(2)
  exactly.add(['1']); exactly.add([null])
  expect(exactly.answer).toEqual({ rows: [['1'], [null]], more: false })
  const large = new Rows(10)
  large.add(['x'.repeat(MAX_ANSWER_BYTES)])
  expect(() => large.add(['x'])).toThrow(SqlFailure)
})

describe('rows that go on in pieces, and none of them stays', () => {
  const onInto = (limit: number, { mostBytes = 1_000_000_000, room }: { mostBytes?: number; room?: () => Promise<void> } = {}) => {
    const pieces: number[] = []
    const rows = new Rows(limit, { mostBytes, take: (piece) => { pieces.push(piece.length); return room?.() } })
    return { rows, pieces }
  }

  test('2,000 at a time, the rest at the end, and the answer itself has none', () => {
    const { rows, pieces } = onInto(10_000)
    for (let n = 0; n < 4_500; n++) expect(rows.add([String(n)])).toBe(true)
    expect([pieces, rows.count]).toEqual([[2_000, 2_000], 4_500])
    expect([rows.answer, pieces]).toEqual([{ rows: [], more: false }, [2_000, 2_000, 500]])
  })

  test('sooner when they are long', () => {
    const { rows, pieces } = onInto(10_000)
    for (let n = 0; n < 10; n++) rows.add(['x'.repeat(100_000)])
    expect(pieces).toEqual([3, 3, 3])
  })

  test('the one over the limit is a word and goes nowhere', () => {
    for (const limit of [1, 1_999, 2_000, 2_001, 4_000]) {
      const { rows, pieces } = onInto(limit)
      const added = Array.from({ length: limit + 1 }, () => rows.add(['x']))
      const { more } = rows.answer
      expect([limit, added.lastIndexOf(true), more, pieces.reduce((sum, one) => sum + one, 0)]).toEqual([limit, limit - 1, true, limit])
      const exactly = onInto(limit)
      for (let n = 0; n < limit; n++) exactly.rows.add(['x'])
      expect([exactly.rows.answer.more, exactly.pieces.reduce((sum, one) => sum + one, 0)]).toEqual([false, limit])
    }
  })

  test('none is no piece', () => {
    const { rows, pieces } = onInto(10)
    expect([rows.answer, pieces]).toEqual([{ rows: [], more: false }, []])
  })

  test('the limit of bytes is the one of whoever takes them, and counts all pieces', () => {
    const { rows } = onInto(100_000, { mostBytes: 1_000_000 })
    let added = 0
    const fill = () => { for (; added < 50; added++) rows.add(['x'.repeat(100_000)]) }
    expect(fill).toThrow(SqlFailure)
    expect(added).toBeGreaterThan(8)
    expect(added).toBeLessThanOrEqual(10)
  })

  test('there is no room until whoever takes them says so, and the last word counts', async () => {
    const rooms: Array<() => void> = []
    const { rows } = onInto(100_000, { room: () => new Promise((resolve) => rooms.push(resolve)) })
    for (let n = 0; n < 4_000; n++) rows.add(['x'])
    expect([rooms.length, rows.room]).toEqual([2, expect.any(Promise)])
    rooms[0]!()
    await Bun.sleep(1)
    expect(rows.room).not.toBeNull()
    rooms[1]!()
    await Bun.sleep(1)
    expect(rows.room).toBeNull()
  })
})
