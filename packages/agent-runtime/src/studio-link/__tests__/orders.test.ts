/** STU-10: what a person says to an order at work arrives once and in its order, however often Studio's news bring it. */
import { expect, test } from 'bun:test'
import { HeardTalk } from '../orders.ts'

test('news that come again change nothing, and what is taken does not come a second time', () => {
  const talk = new HeardTalk()
  talk.hear(1, 'a')
  talk.hear(2, 'b')
  talk.hear(1, 'a')
  talk.hear(2, 'b')
  expect(talk.take()).toEqual([{ number: 1, what: 'a' }, { number: 2, what: 'b' }])
  talk.hear(2, 'b')
  expect([talk.take(), talk.heard]).toEqual([[], 2])
})

test('whoever waits is told at once, also when it came before the waiting began', async () => {
  const talk = new HeardTalk()
  const told: string[] = []
  const waiting = talk.come().then(() => told.push('first'))
  await Promise.resolve()
  expect(told).toEqual([])
  talk.hear(1, 'a')
  await waiting
  talk.take()
  talk.hear(2, 'b')
  await talk.come()
  expect(talk.take()).toEqual([{ number: 2, what: 'b' }])
  // nothing new: it waits
  expect(await Promise.race([talk.come().then(() => 'came'), Bun.sleep(20).then(() => 'waits')])).toBe('waits')
})
