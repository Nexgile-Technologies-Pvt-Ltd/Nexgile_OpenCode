import { expect, test } from 'bun:test'
import { lookEvery } from '../last-use'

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
