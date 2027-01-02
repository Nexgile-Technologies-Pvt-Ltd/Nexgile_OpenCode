import { expect, test } from 'bun:test'
import { beginningOf, TooLong, wholeText } from '../beginning.ts'

/** An answer that never ends. `given`: how many of its parts were asked for, and whether somebody let it go. */
function endless(part = new Uint8Array(1000).fill(0x61)) {
  const given = { parts: 0, isOver: false }
  const body = new ReadableStream<Uint8Array>({
    pull(line) {
      given.parts++
      line.enqueue(part)
    },
    cancel() {
      given.isOver = true
    },
  })
  return { response: new Response(body), given }
}

test('the first bytes, and not one part more than they need; the rest is let go', async () => {
  const { response, given } = endless()
  const { bytes, isWhole } = await beginningOf(response, 2_500)
  expect([bytes.length, isWhole, given.isOver]).toEqual([2_500, false, true])
  expect(given.parts).toBeLessThan(6)
})

test('an answer that is exactly as long as it may be is whole, and one byte more is not', async () => {
  const of = (size: number) => new Response('b'.repeat(size))
  expect(await beginningOf(of(10), 10)).toEqual({ bytes: new TextEncoder().encode('b'.repeat(10)), isWhole: true })
  expect(await beginningOf(of(11), 10)).toEqual({ bytes: new TextEncoder().encode('b'.repeat(10)), isWhole: false })
  expect(await wholeText(of(10), 10)).toBe('b'.repeat(10))
  expect(await wholeText(of(11), 10).catch((error) => error)).toBeInstanceOf(TooLong)
})

test('an answer without a body, and letters that two parts share', async () => {
  expect(await beginningOf(new Response(null, { status: 204 }), 10)).toEqual({ bytes: new Uint8Array(), isWhole: true })
  const [first, second] = [new Uint8Array([0x47, 0xc3]), new Uint8Array([0xbc, 0x6e])]
  expect(await wholeText(new Response(new ReadableStream({ start: (line) => { line.enqueue(first); line.enqueue(second); line.close() } })), 10)).toBe('Gün')
})
