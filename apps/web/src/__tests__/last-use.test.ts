import { expect, test } from 'bun:test'
import { lookEvery, restWhenLeft } from '../last-use'

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms))

test('what a page asks by itself: as often as it likes while somebody is there, every 30 seconds on a screen that was left, and at once when they are back', async () => {
  let now = 0
  let isLeft = false
  let looks = 0
  let back = (): void => undefined
  const stop = lookEvery(2, () => looks++, { isLeft: () => isLeft, onReturn: (listener) => { back = listener; return () => { back = () => undefined } } }, () => now)
  await sleep(40)
  expect(looks).toBeGreaterThan(5)

  isLeft = true
  await sleep(10)
  const left = looks
  await sleep(30)
  expect(looks).toBe(left)
  now += 29_990
  await sleep(30)
  expect(looks).toBe(left + 1)

  isLeft = false
  now += 10
  back()
  expect(looks).toBe(left + 2)
  await sleep(40)
  expect(looks).toBeGreaterThan(left + 7)

  stop()
  const end = looks
  back()
  await sleep(20)
  expect(looks).toBe(end)
})

test('a page rests after ten minutes without anybody, when it may, and goes on with the first sign of somebody, which a computer that wakes up by itself is not', async () => {
  let now = 10_000_000
  let isLeft = false
  let may = true
  const log: string[] = []
  const heard = { sign: () => undefined as void, front: () => undefined as void }
  const on = (key: keyof typeof heard) => (listener: () => void) => { heard[key] = listener; return () => { heard[key] = () => undefined } }
  const stop = restWhenLeft(
    () => { log.push('rests'); return () => log.push('goes on') },
    () => may,
    { isLeft: () => isLeft, onReturn: on('sign'), onFront: on('front'), now: () => now, everyMs: 2 },
  )
  await sleep(20)
  expect(log).toEqual([])

  isLeft = true
  may = false
  await sleep(20)
  expect(log).toEqual([])
  may = true
  await sleep(20)
  expect(log).toEqual(['rests'])

  // the computer woke up, and nobody has touched anything
  heard.sign()
  expect(log).toEqual(['rests'])
  isLeft = false
  heard.sign()
  expect(log).toEqual(['rests', 'goes on'])

  isLeft = true
  await sleep(20)
  expect(log).toHaveLength(3)
  // somebody takes the page to the front and only reads it: ten minutes more
  heard.front()
  await sleep(20)
  expect(log).toEqual(['rests', 'goes on', 'rests', 'goes on'])
  now += 599_000
  await sleep(20)
  expect(log).toHaveLength(4)
  now += 1_000
  await sleep(20)
  expect(log).toHaveLength(5)

  stop()
  expect(log.at(-1)).toBe('goes on')
  await sleep(20)
  expect(log).toHaveLength(6)
})
