import { expect, it } from 'bun:test'
import { SentSizes } from '../sent.ts'

const M = 'deepseek-flash'

it('without a call before it everything counts as new, by its size', () => {
  expect(new SentSizes().of('chat', M, 60_000)).toEqual({ input: 60_000, cacheRead: 0, cacheWrite: 0 })
})

it('what the calls before it were counted as says how many tokens it has, and how many the provider had already', () => {
  let now = 0
  const sizes = new SentSizes(() => now)
  sizes.heard('chat', M, 60_000, { input: 40_000, output: 500, cacheRead: 0, cacheWrite: 0 })
  // nobody knows yet whether this provider keeps what it reads
  expect(sizes.of('chat', M, 66_000)).toEqual({ input: 44_000, cacheRead: 0, cacheWrite: 0 })
  sizes.heard('chat', M, 66_000, { input: 4_500, output: 100, cacheRead: 39_500, cacheWrite: 0 })
  // small ones beside the chat say nothing about it
  sizes.heard('chat', M, 300, { input: 290, output: 1, cacheRead: 0, cacheWrite: 0 })
  expect(sizes.of('chat', M, 69_000)).toEqual({ input: 2_000, cacheRead: 44_000, cacheWrite: 0 })
  // a chat of its own has only its size, and so has another model
  expect(sizes.of('another', M, 69_000)).toEqual({ input: 46_000, cacheRead: 0, cacheWrite: 0 })
  expect(sizes.of('chat', 'm', 69_000)).toEqual({ input: 69_000, cacheRead: 0, cacheWrite: 0 })
  // shorter than the one before: the chat was summed up, and what the provider had is another text
  expect(sizes.of('chat', M, 30_000)).toEqual({ input: 20_000 - 290, cacheRead: 290, cacheWrite: 0 })
  now = 5 * 60_000
  expect(sizes.of('chat', M, 69_000)).toEqual({ input: 46_000, cacheRead: 0, cacheWrite: 0 })
})

it('never says more than the size, and keeps no endless list', () => {
  const sizes = new SentSizes()
  sizes.heard('chat', M, 100, { input: 400, output: 1, cacheRead: 0, cacheWrite: 0 })
  expect(sizes.of('chat', M, 200)).toMatchObject({ input: 200 })
  sizes.heard('a', M, 0, { input: 0, output: 1, cacheRead: 0, cacheWrite: 0 })
  sizes.heard('first', M, 1_000, { input: 900, output: 1, cacheRead: 100, cacheWrite: 0 })
  expect(sizes.of('first', M, 1_000)).toMatchObject({ cacheRead: 1_000 })
  for (let n = 0; n < 500; n++) sizes.heard(`chat-${n}`, M, 1_000, { input: 900, output: 1, cacheRead: 100, cacheWrite: 0 })
  expect(sizes.of('first', M, 1_000)).toMatchObject({ cacheRead: 0 })
})
