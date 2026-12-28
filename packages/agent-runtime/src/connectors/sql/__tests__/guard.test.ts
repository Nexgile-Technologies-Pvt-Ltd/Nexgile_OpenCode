/** What holds each piece of work at a database, without one: it is ended, taken back, and its connection thrown away when nobody knows how it stands. */
import { expect, test } from 'bun:test'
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

test('rows up to the limit, a word when there is one more, and no answer that is too large', () => {
  const rows = new Rows(2)
  expect([rows.add(['1']), rows.add(['2']), rows.add(['3'])]).toEqual([true, true, false])
  expect(rows.answer).toEqual({ rows: [['1'], ['2']], more: true })
  const exactly = new Rows(2)
  exactly.add(['1']); exactly.add([null])
  expect(exactly.answer).toEqual({ rows: [['1'], [null]], more: false })
  const large = new Rows(10)
  large.add(['x'.repeat(MAX_ANSWER_BYTES)])
  expect(() => large.add(['x'])).toThrow(SqlFailure)
})
