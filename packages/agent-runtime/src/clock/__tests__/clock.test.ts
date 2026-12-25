import { expect, test } from 'bun:test'
import { systemClock } from '../index.ts'

test('a wait ends when the time is there, never before it', async () => {
  const until = new Date(Date.now() + 20)
  await systemClock.waitUntil(until)
  expect(systemClock.now().getTime()).toBeGreaterThanOrEqual(until.getTime())
})

test('a time in the past ends at once', async () => {
  await systemClock.waitUntil(new Date(0))
})

test('a wait of 30 days does not end at once, and a cancel ends it with its reason', async () => {
  const controller = new AbortController()
  const wait = systemClock.waitUntil(new Date(Date.now() + 30 * 24 * 3600 * 1000), controller.signal)
  const first = await Promise.race([wait.then(() => 'over'), systemClock.waitUntil(new Date(Date.now() + 10)).then(() => 'still waiting')])
  expect(first).toBe('still waiting')
  controller.abort(new Error('not needed'))
  expect(wait).rejects.toThrow('not needed')
  expect(systemClock.waitUntil(new Date(Date.now() + 1000), controller.signal)).rejects.toThrow('not needed')
})
