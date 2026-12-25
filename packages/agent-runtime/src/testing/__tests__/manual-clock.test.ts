import { expect, test } from 'bun:test'
import { ManualClock, rejection } from '../index.ts'

test('it stands still, and each wait ends at its own time and in their order', async () => {
  const clock = new ManualClock('2027-03-01T10:00:00.000Z')
  const seen: string[] = []
  const wait = (ms: number, name: string) => clock.waitUntil(new Date(clock.now().getTime() + ms)).then(() => seen.push(`${name} ${clock.now().toISOString().slice(17, 23)}`))
  void wait(3000, 'c').then(() => wait(500, 'then'))
  void wait(1000, 'a')
  void wait(1000, 'b')
  void wait(9000, 'late')
  await clock.advance(999)
  expect(seen).toEqual([])
  await clock.advance(4001)
  expect(seen).toEqual(['a 01.000', 'b 01.000', 'c 03.000', 'then 03.500'])
  expect(clock.now().toISOString()).toBe('2027-03-01T10:00:05.000Z')
  expect(clock.open).toBe(1)
})

test('a time that is over ends at once, and a cancel ends a wait with its reason', async () => {
  const clock = new ManualClock()
  await clock.waitUntil(clock.now())
  const controller = new AbortController()
  const wait = clock.waitUntil(new Date(clock.now().getTime() + 1), controller.signal)
  controller.abort(new Error('not needed'))
  expect((await rejection(wait)).message).toBe('not needed')
  expect((await rejection(clock.waitUntil(clock.now(), controller.signal))).message).toBe('not needed')
  expect(clock.open).toBe(0)
})

test('the clock can jump back, as a machine\'s can, but advance goes forwards', async () => {
  const clock = new ManualClock('2027-03-01T10:00:00.000Z')
  let over = false
  void clock.waitUntil(new Date('2027-03-01T10:00:10.000Z')).then(() => (over = true))
  await clock.jump('2027-03-01T09:00:00.000Z')
  expect(clock.now().toISOString()).toBe('2027-03-01T09:00:00.000Z')
  expect(over).toBe(false)
  await clock.jump('2027-03-01T10:00:10.000Z')
  expect(over).toBe(true)
  expect((await rejection(clock.advance(-1))).name).toBe('RangeError')
  expect(() => new ManualClock('yesterday')).toThrow(RangeError)
})
