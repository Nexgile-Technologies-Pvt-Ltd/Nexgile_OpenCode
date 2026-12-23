/** The parts of SGN-3.3 that need no database: the turn a file waits for, and a long text in pieces. */
import { expect, test } from 'bun:test'
import { pieces } from '../placed-changes.ts'
import { inTurn } from '../returned.ts'

test('files are read one after the other, also after one that failed; one that waits too long is told to come back', async () => {
  const log: string[] = []
  const first = Promise.withResolvers<void>()
  const read = (name: string, use: () => Promise<unknown>, waitMs?: number) =>
    inTurn(async () => {
      log.push(`${name} begins`)
      await use()
      log.push(`${name} ends`)
      return name
    }, waitMs)
  const a = read('a', () => first.promise)
  const b = read('b', () => Promise.reject(new Error('broken')))
  const late = read('late', () => Promise.resolve(), 20)
  const c = read('c', () => Promise.resolve())
  const failed = b.catch((e: Error) => e.message)
  await expect(late).rejects.toMatchObject({ code: 'unavailable' })
  expect(log).toEqual(['a begins'])
  first.resolve()
  expect([await a, await failed, await c]).toEqual(['a', 'broken', 'c'])
  expect(log).toEqual(['a begins', 'a ends', 'b begins', 'c begins', 'c ends'])
  expect(await read('d', () => Promise.resolve(), 20)).toBe('d')
})

test('a long text is cut between two words, and nothing of it is lost', () => {
  expect(pieces('short', 10)).toEqual(['short'])
  expect(pieces('one two three', 8)).toEqual(['one two', 'three'])
  const text = Array.from({ length: 400 }, (_, i) => `word${i}${i % 40 === 39 ? '\n\n' : i % 9 === 8 ? '\n' : ' '}`).join('').trim()
  const parts = pieces(text, 500)
  expect(parts.every((part) => part.length <= 500 && part.length > 0)).toBe(true)
  expect(parts.join(' ').split(/\s+/)).toEqual(text.split(/\s+/))
  // no space at all, and a sign of two halves is not cut in two
  const signs = pieces('🚀'.repeat(300), 101)
  expect(signs.join('')).toBe('🚀'.repeat(300))
  expect(signs.every((part) => part.length <= 101 && part.isWellFormed())).toBe(true)
})
