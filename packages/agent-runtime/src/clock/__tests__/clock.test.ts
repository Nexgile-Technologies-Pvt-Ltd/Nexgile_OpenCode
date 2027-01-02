import { expect, test } from 'bun:test'
import { systemClock } from '../index.ts'
import { waitBy } from '../wait.ts'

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
  await expect(wait).rejects.toThrow('not needed')
  await expect(systemClock.waitUntil(new Date(Date.now() + 1000), controller.signal)).rejects.toThrow('not needed')
})

test('it does not look all the time meanwhile: a timer of the machine takes no more than 24.8 days', async () => {
  const cancel = new AbortController()
  let looks = 0
  const waiting = waitBy(() => (looks++, 0), new Date(30 * 86_400_000), cancel.signal)
  await Bun.sleep(30)
  cancel.abort(new Error('over'))
  await expect(waiting).rejects.toThrow('over')
  expect(looks).toBe(1)
})
