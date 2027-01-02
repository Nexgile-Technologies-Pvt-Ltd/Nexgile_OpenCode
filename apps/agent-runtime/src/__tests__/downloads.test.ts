import { describe, expect, test } from 'bun:test'
import { downloadAhead, hearsBreaks } from '../http/downloads.ts'

const PIECE = 64 * 1024
/** Pieces of which each begins with its number, and `breaksAt` cannot be read. */
function source(count: number, breaksAt = Infinity) {
  const seen = { made: 0, isLeft: false }
  const pieces = (async function* () {
    try {
      for (let at = 0; at < count; at++) {
        if (at === breaksAt) throw new Error('The object store is away.')
        seen.made++
        yield new Uint8Array(PIECE).fill(at)
      }
    } finally {
      seen.isLeft = true
    }
  })()
  return { seen, pieces }
}

describe('a download that is read ahead', () => {
  test('has every piece once and in its order, whether it is whole at the beginning or not', async () => {
    for (const count of [0, 1, 4, 5, 20]) {
      const bytes = new Uint8Array(await new Response(await downloadAhead(source(count).pieces)).arrayBuffer())
      expect(bytes.byteLength).toBe(count * PIECE)
      expect(Array.from({ length: count }, (_, at) => bytes[at * PIECE])).toEqual(Array.from({ length: count }, (_, at) => at))
    }
  })

  test('says what goes wrong before it begins, and breaks off when it goes wrong later', async () => {
    const heard: unknown[] = []
    await hearsBreaks((err) => heard.push(err), async () => {
      const early = source(20, 3)
      await expect(downloadAhead(early.pieces)).rejects.toThrow('The object store is away.')
      expect(heard).toEqual([])
      const late = await downloadAhead(source(20, 9).pieces)
      await expect(new Response(late).arrayBuffer()).rejects.toThrow('The object store is away.')
    })
    await Bun.sleep(1)
    expect(heard).toHaveLength(1)
  })

  test('reads no further than somebody takes it, and lets go when they leave', async () => {
    const { seen, pieces } = source(1000)
    const reader = (await downloadAhead(pieces)).getReader()
    for (let at = 0; at < 10; at++) expect((await reader.read()).value![0]).toBe(at)
    await Bun.sleep(5)
    expect(seen.made).toBeLessThan(13)
    await reader.cancel()
    expect(seen).toMatchObject({ isLeft: true })

    const other = source(1000)
    await (await downloadAhead(other.pieces)).cancel()
    expect(other.seen.isLeft).toBe(true)
  })
})
