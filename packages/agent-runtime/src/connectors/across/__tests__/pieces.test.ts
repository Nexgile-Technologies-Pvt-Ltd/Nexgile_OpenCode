import { expect, test } from 'bun:test'
import { Pieces } from '../pieces.ts'

const rows = (count: number, text = 'x'): string[][] => Array.from({ length: count }, () => [text])
const all = async (pieces: Pieces): Promise<number> => {
  let count = 0
  for await (const piece of pieces) count += piece.length
  return count
}
/** Whether something is over now, without waiting for it. */
const isOver = async (work: Promise<unknown>): Promise<boolean> => (await Promise.race([work.then(() => true), Bun.sleep(5).then(() => false)]))

test('rows come out in the order in which they went in, also the ones that come while somebody waits', async () => {
  const pieces = new Pieces(1_000)
  const seen: string[] = []
  const reading = (async () => { for await (const piece of pieces) seen.push(...piece.map(([cell]) => cell!)) })()
  await Bun.sleep(1)
  for (const text of ['a', 'b', 'c']) { void pieces.take([[text]]); await Bun.sleep(0) }
  void pieces.take([['d'], ['e']])
  void pieces.take([['f']])
  pieces.close()
  await reading
  expect([seen.join(''), pieces.bytes]).toEqual(['abcdef', 6])
})

test('a source waits while 20,000 rows lie here, and goes on when half of them are gone', async () => {
  const pieces = new Pieces(1_000_000)
  for (let n = 0; n < 10; n++) expect(pieces.take(rows(2_000))).toBeUndefined()
  const room = pieces.take(rows(2_000)) as Promise<void>
  expect(room).toBeInstanceOf(Promise)
  const reader = pieces[Symbol.asyncIterator]()
  for (let n = 0; n < 5; n++) await reader.next()
  expect(await isOver(room)).toBe(false)
  await reader.next()
  expect(await isOver(room)).toBe(true)
  pieces.close()
  let left = 0
  for (let next = await reader.next(); !next.done; next = await reader.next()) left += next.value.length
  expect(left).toBe(10_000)
})

test('whoever takes them no more lets the source go on to its end, and nothing is kept', async () => {
  const pieces = new Pieces(1_000_000)
  for (let n = 0; n < 10; n++) void pieces.take(rows(2_000))
  const room = pieces.take(rows(2_000)) as Promise<void>
  for await (const _ of pieces) break
  expect(await isOver(room)).toBe(true)
  const { bytes } = pieces
  expect([pieces.take(rows(50_000)), pieces.bytes]).toEqual([undefined, bytes])
  expect(await all(pieces)).toBe(0)
})

test('an error comes after the rows that were there, and the first end counts', async () => {
  const pieces = new Pieces(1_000)
  void pieces.take(rows(3))
  pieces.close({ error: new Error('away') })
  pieces.close()
  const seen: number[] = []
  await expect((async () => { for await (const piece of pieces) seen.push(piece.length) })()).rejects.toThrow('away')
  expect(seen).toEqual([3])
  // an error that is no value is one too
  const odd = new Pieces(1_000)
  odd.close({ error: undefined })
  expect(await all(odd).then(() => 'rows', () => 'an error')).toBe('an error')
  const none = new Pieces(1_000)
  none.close()
  expect(await all(none)).toBe(0)
})

test('the signs of a row are counted, and nothing for a cell without a value', () => {
  const pieces = new Pieces(1_000)
  void pieces.take([['ab', null, ''], ['äöü']])
  expect(pieces.bytes).toBe(5)
})
