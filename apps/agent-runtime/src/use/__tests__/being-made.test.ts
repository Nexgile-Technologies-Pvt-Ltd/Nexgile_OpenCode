import { expect, test } from 'bun:test'
import { systemClock } from '@nexgile/agent-runtime/clock'
import { BeingMade } from '../being-made.ts'

const making = (options: { waitMs?: number; keepMs?: number; most?: number } = {}) => new BeingMade<string>({ clock: systemClock, waitMs: 20, ...options })
/** Something that is made when a test says so. */
function work() {
  const { promise, resolve, reject } = Promise.withResolvers<string>()
  const made = { count: 0, resolve, reject, make: () => (made.count++, promise) }
  return made
}

test('what is there soon is the answer, and the next one who asks gets a new one', async () => {
  const being = making()
  let count = 0
  const make = async () => `number ${++count}`
  expect(await being.ask('a', make)).toEqual({ isReady: true, value: 'number 1' })
  expect(await being.ask('a', make)).toEqual({ isReady: true, value: 'number 2' })
})

test('what takes longer is made once for all who ask for the same, and stays for whoever comes back', async () => {
  const being = making({ keepMs: 60 })
  const [one, other] = [work(), work()]
  const [first, second, else_] = await Promise.all([being.ask('a', one.make), being.ask('a', one.make), being.ask('b', other.make)])
  expect([first, second]).toEqual([{ isReady: false, since: expect.any(Date) }, { isReady: false, since: (first as { since: Date }).since }])
  expect(else_).toMatchObject({ isReady: false })
  expect([one.count, other.count]).toEqual([1, 1])
  one.resolve('done')
  expect(await being.ask('a', one.make)).toEqual({ isReady: true, value: 'done' })
  expect(await being.ask('a', one.make)).toEqual({ isReady: true, value: 'done' })
  expect(one.count).toBe(1)
  await Bun.sleep(90)
  expect(await being.ask('a', async () => 'a new one')).toEqual({ isReady: true, value: 'a new one' })
})

test('while as many as allowed take long, nothing else is begun, and those can still be asked for', async () => {
  const being = making({ most: 2 })
  const [one, two, three] = [work(), work(), work()]
  await Promise.all([being.ask('1', one.make), being.ask('2', two.make)])
  expect(await being.ask('3', three.make)).toBeNull()
  expect(three.count).toBe(0)
  expect(await being.ask('2', two.make)).toMatchObject({ isReady: false })
  one.resolve('one')
  await Bun.sleep(1)
  expect(await being.ask('3', async () => 'three')).toEqual({ isReady: true, value: 'three' })
})

test('what goes wrong is told to whoever waits, and is tried again later', async () => {
  const being = making({ keepMs: 30 })
  await expect(being.ask('a', () => Promise.reject(new Error('away')))).rejects.toThrow('away')
  expect(await being.ask('a', async () => 'here again')).toEqual({ isReady: true, value: 'here again' })
  const late = work()
  expect(await being.ask('b', late.make)).toMatchObject({ isReady: false })
  late.reject(new Error('too slow'))
  await expect(being.ask('b', late.make)).rejects.toThrow('too slow')
  await Bun.sleep(60)
  expect(await being.ask('b', async () => 'later')).toEqual({ isReady: true, value: 'later' })
})
