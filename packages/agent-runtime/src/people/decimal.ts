/** Decimal text: comparing without floating point numbers. */

const DECIMAL = /^-?(0|[1-9]\d*)(\.\d+)?$/
export const LONGEST_DECIMAL = 60

export function isDecimal(text: string): boolean {
  return text.length <= LONGEST_DECIMAL && DECIMAL.test(text)
}

/** Below 0, 0 or above 0, as `Array.sort` wants it. Both have to be decimal text. */
export function compareDecimal(a: string, b: string): number {
  const split = (text: string) => {
    if (!isDecimal(text)) throw new TypeError(`${JSON.stringify(text)} is not a decimal number`)
    const [whole, fraction = ''] = text.split('.')
    return { whole: whole!, fraction }
  }
  const [x, y] = [split(a), split(b)]
  const places = Math.max(x.fraction.length, y.fraction.length)
  const scaled = (n: { whole: string; fraction: string }) => BigInt(n.whole + n.fraction.padEnd(places, '0'))
  const [p, q] = [scaled(x), scaled(y)]
  return p < q ? -1 : p > q ? 1 : 0
}
