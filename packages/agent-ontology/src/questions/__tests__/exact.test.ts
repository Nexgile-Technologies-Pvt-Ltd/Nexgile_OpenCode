import { expect, test } from 'bun:test'
import { type Exact, exactOf, written, writtenWith } from '../exact.ts'

/** Each text that can be made of these signs, up to five of them. */
function* textsOf(signs: string, length: number): Generator<string> {
  yield ''
  if (length > 0) for (const sign of signs) for (const rest of textsOf(signs, length - 1)) yield sign + rest
}

test('a number that is written as most of them are is read as one with a power behind it, which takes the long way', () => {
  let read = 0
  for (const text of [
    ...textsOf('-0159.', 5), ...textsOf('+ 1.', 4), '999999999999999', '-999999999999999', '1000000000000000', '9007199254740993', '-9007199254740993.5', '99999999999.99', '-0.0000000000001', '0.00000000000001', '123456789012345678901234567890.12', '1234567890123.45', '-12345678901234', '٣', '1,5', '1_000', '0x10', '１', 'NaN', 'Infinity', '1\n', '--1', '1-',
  ]) {
    const exact = exactOf(text)
    expect([text, exact]).toEqual([text, exactOf(`${text.trimEnd()}e0`)])
    if (exact) read++
  }
  expect(read).toBeGreaterThan(1_500)
  expect(exactOf('-0')).toEqual({ over: 0n, under: 1n })
  expect(exactOf('-4812330.10')).toEqual({ over: -481233010n, under: 100n })
  expect(exactOf('1.2E+3')).toEqual({ over: 1200n, under: 1n })
})

test('a number over ten, a hundred or a thousand is written as the same one over anything else', () => {
  const asThirds = ({ over, under }: Exact): Exact => ({ over: over * 3n, under: under * 3n })
  for (const over of [0n, 1n, -1n, 5n, -5n, 49n, 50n, -50n, 99n, 100n, -100n, 995n, 1000n, 123450n, -123450n, 10n ** 30n, -(10n ** 30n) - 5n]) {
    for (const under of [1n, 10n, 100n, 1000n, 10n ** 12n, 10n ** 40n]) {
      const value = { over, under }
      for (const digits of [0, 1, 2, 3, 4, 10, 38]) {
        expect([over, under, digits, writtenWith(value, digits)]).toEqual([over, under, digits, writtenWith(asThirds(value), digits)])
        const short = written(value, digits)
        // of a whole number nothing is cut off
        const [said, wanted] = [exactOf(short)!, under === 1n ? value : exactOf(writtenWith(asThirds(value), digits))!]
        expect([over, under, digits, said.over * wanted.under]).toEqual([over, under, digits, wanted.over * said.under])
        expect(short).not.toMatch(/\.\d*0$|\.$/)
      }
    }
  }
  expect([written({ over: 481233010n, under: 100n }, 38), written({ over: -5n, under: 1000n }, 2), written({ over: 120n, under: 1n }, 2), written({ over: 1n, under: 3n }, 4), writtenWith({ over: -5n, under: 10n }, 0)]).toEqual(['4812330.1', '-0.01', '120', '0.3333', '-1'])
})
