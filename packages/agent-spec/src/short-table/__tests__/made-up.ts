import type { Json } from '../../expr/values.ts'

/** The same values in every run, so that a failing one can be looked at again. */
export function chance(seed: number): (below: number) => number {
  let at = seed >>> 0
  return (below) => {
    at = (at + 0x6d2b79f5) >>> 0
    let mixed = Math.imul(at ^ (at >>> 15), at | 1)
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61)
    return ((mixed ^ (mixed >>> 14)) >>> 0) % below
  }
}

const TEXTS = [
  '', ' ', 'open', 'Miller, Ann', 'say "no"', 'one\ntwo', 'a\r\nb', 'tab\there', '\\', '\\n', 'true', 'false', 'null', '007', '12', '1.50', '-3', '1e5', '.5', '+1', '-', '- item', '#1', '# x', 'a: b', ':', '[3]', '[2]{a}:', '{x}',
  'x|y', ' lead', 'trail ', 'שלום', 'مرحبا, عالم', 'Grüße', '日本語', '👩‍💻', '\u200f', '\ufeff', '\u0000', '\u0085', '\u2028', '2026-08-03', '14:30', 'https://example.test/a?b=1,2', '1,234.56', "it's", 'NaN', 'Infinity', '0x1F', '1_000', '--', '...',
]
const NAMES = ['id', 'day', 'total', 'a b', 'x.y', 'x:y', 'x,y', '1st', '', '-', '#', 'naïve', 'constructor', 'toString', '"q"', 'line\nbreak', '[0]', '{}', 'true', 'null']

/** So many values, most of them with a list of similar objects in them. */
export function madeUpValues(count: number, seed = 2172): Json[] {
  const of = chance(seed)
  const one = <Value>(values: readonly Value[]): Value => values[of(values.length)]!
  const number = (): number => {
    const kind = of(6)
    if (kind === 0) return of(1000)
    if (kind === 1) return -of(1_000_000)
    if (kind === 2) return of(1_000_000) / 100
    if (kind === 3) return of(2 ** 30) * 2 ** 22
    if (kind === 4) return of(1000) / 7e9
    return of(1000) * 10 ** (of(40) - 20)
  }
  const plain = (): Json => {
    const kind = of(9)
    if (kind < 5) return one(TEXTS)
    if (kind < 7) return number() + 0
    return kind === 7 ? of(2) === 0 : null
  }
  const names = (): string[] => [...new Set(Array.from({ length: 1 + of(5) }, () => one(NAMES)))]
  const similar = (depth: number): Json[] => {
    const columns = names().map((name) => ({ name, inner: depth > 0 && of(5) === 0 ? names() : null }))
    return Array.from({ length: of(14) }, () =>
      Object.fromEntries(columns.map(({ name, inner }) => [name, inner ? Object.fromEntries(inner.map((field) => [field, plain()])) : plain()])),
    )
  }
  const any = (depth: number): Json => {
    const kind = depth === 0 ? 0 : of(7)
    if (kind < 2) return plain()
    if (kind < 4) return similar(depth - 1)
    if (kind === 4) return Array.from({ length: of(5) }, () => any(depth - 1))
    if (kind === 5) return Object.fromEntries(names().map((name) => [name, any(depth - 1)]))
    return Object.fromEntries(similar(depth - 1).map((row, at) => [`${one(NAMES)}${at}`, row]))
  }
  return Array.from({ length: count }, (_, at) => (at % 2 === 0 ? { [one(NAMES)]: similar(1), more: plain() } : any(4)))
}
