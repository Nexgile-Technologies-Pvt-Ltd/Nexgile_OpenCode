import { describe, expect, test } from 'bun:test'
import { add, compare, divide, multiply, parseExact, round, subtract, writeExact } from '../number.ts'

/** The same sums, done with whole numbers of millionths: another way to the same result. */
const millionths = (text: string) => {
  const [before = '', after = ''] = text.replace('-', '').split('.')
  return BigInt(before + after.padEnd(6, '0')) * (text.startsWith('-') ? -1n : 1n)
}
const plain = (scaled: bigint, digits: number) => {
  const text = (scaled < 0n ? -scaled : scaled).toString().padStart(digits + 1, '0')
  return `${scaled < 0n ? '-' : ''}${text.slice(0, -digits)}.${text.slice(-digits)}`.replace(/\.?0+$/, '')
}
const textOf = (value: Parameters<typeof writeExact>[0]) => {
  const written = writeExact(value)
  if (!('text' in written)) throw new Error(written.problem)
  return written.text.includes('.') ? written.text.replace(/\.?0+$/, '') : written.text
}

describe('exact numbers', () => {
  test('sums, products, comparisons and rounding of 5,000 pairs with 18 digits before and 6 after the point', () => {
    let seed = 3
    const random = (max: number) => (seed = (seed * 48_271) % 2_147_483_647) % max
    const digits = (count: number) => Array.from({ length: count }, () => random(10)).join('')
    const amount = () => `${random(2) ? '-' : ''}${1 + random(9)}${digits(random(18))}${random(4) ? `.${digits(1 + random(6))}` : ''}`
    for (let i = 0; i < 5_000; i++) {
      const [a, b] = [amount(), random(20) ? amount() : '0']
      const [x, y] = [parseExact(a)!, parseExact(b)!]
      const [m, n] = [millionths(a), millionths(b)]
      expect(textOf(add(x, y))).toBe(plain(m + n, 6))
      expect(textOf(subtract(x, y))).toBe(plain(m - n, 6))
      expect(textOf(multiply(x, y))).toBe(plain(m * n, 12))
      expect(compare(x, y)).toBe(m < n ? -1 : m > n ? 1 : 0)
      const places = random(6)
      const step = 10n ** BigInt(6 - places)
      const up = ((m < 0n ? -m : m) + step / 2n) / step
      expect(textOf(round(x, places))).toBe(plain((m < 0n ? -up : up) * step, 6))
      if (n !== 0n) expect(compare(multiply(divide(x, y), y), x)).toBe(0)
    }
  })

  test('the digits that were written stay', () => {
    const written = (text: string) => writeExact(parseExact(text)!)
    for (const text of ['5.00', '0.10', '-0.10', '0', '1000000', '0.000001', '999999999999999999.999999']) expect(written(text)).toEqual({ text })
    expect(written('-0')).toEqual({ text: '0' })
    expect(written('-0.00')).toEqual({ text: '0.00' })
    expect(writeExact(divide(parseExact('1')!, parseExact('3')!))).toEqual({ problem: 'endless' })
    expect(writeExact(multiply(parseExact('9'.repeat(40))!, parseExact('10')!))).toEqual({ problem: 'too_large' })
  })

  test.each(['', '-', '+5', '.5', '5.', '1e5', '1,000', ' 5', '5 ', '0x10', '٥', '５', 'NaN', 'Infinity', '1_000', '1.2.3', '--1', '1'.repeat(41), `0.${'1'.repeat(31)}`])('%p is no number', (text) => {
    expect(parseExact(text)).toBeNull()
  })
})
