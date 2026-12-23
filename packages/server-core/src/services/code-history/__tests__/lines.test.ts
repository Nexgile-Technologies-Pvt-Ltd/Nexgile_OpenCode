/** Where lines were in the version before: by their words, not by their numbers. */
import { describe, expect, it } from 'bun:test'
import { align, fileVersion, linesBefore } from '../lines.ts'

const before = (older: string, newer: string, from: number, to = from) => linesBefore(fileVersion(newer), fileVersion(older), { from, to })
/** Numbers that come out the same each time. */
function numbers(seed: number): () => number {
  let at = seed
  return () => ((at = (at * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648)
}

describe('linesBefore', () => {
  const OLD = 'function due(invoice) {\n\tconst limit = 30\n\treturn add(invoice.date, limit)\n}\n'

  it('gives the same lines at another place', () => {
    expect(before(OLD, `// one\n// two\n${OLD}`, 4)).toEqual({ state: 'same', range: { from: 2, to: 2 } })
  })

  it('sees through white space, line breaks, quotes and signs at an end', () => {
    expect(before('\ta("x", 1)\n', '  a(\n    \'x\',\n    1,\n  );\n', 1, 4)).toEqual({ state: 'formatted', range: { from: 1, to: 1 } })
    // a part of what is one line in the older version
    expect(before('\ta("x", 1)\n', '  a(\n    "x",\n    1\n  )\n', 2)).toEqual({ state: 'changed', range: { from: 1, to: 1 } })
    expect(before('a()\r\nb()\r\n', 'a()\nb()\n', 2)).toEqual({ state: 'same', range: { from: 2, to: 2 } })
  })

  it('finds the line that a changed one was, also when a commit formatted all lines', () => {
    const now = 'function due(\n  invoice,\n) {\n  const limit = 37;\n  return add(\n    invoice.date,\n    limit,\n  );\n}\n'
    expect(before(OLD, now, 4)).toEqual({ state: 'changed', range: { from: 2, to: 2 } })
    expect(before(OLD, now, 1, 9)).toEqual({ state: 'changed', range: { from: 1, to: 4 } })
  })

  it('finds a part of a line that was broken and changed at once', () => {
    const now = 'before()\nreturn addDays(\n  invoice.date,\n  37,\n  holidays,\n);\nafter()\n'
    const old = 'before()\nreturn addDays(invoice.date, 30, holidays)\nafter()\n'
    for (const line of [2, 3, 4, 5]) expect(before(old, now, line)).toEqual({ state: 'changed', range: { from: 2, to: 2 } })
    // and not one that has little in common with what stood there
    expect(before('before()\nif (x > 3) { stop(now, later) }\nafter()\n', now, 4)).toMatchObject({ state: 'new' })
  })

  it('says that lines are new, and what stood there when it is about as much', () => {
    expect(before('a()\nb()\n', 'a()\nconst limit = 37\nb()\n', 2)).toEqual({ state: 'new', replaced: null })
    expect(before('a()\nif (x > 3) stop()\nb()\n', 'a()\nconst limit = 37\nb()\n', 2)).toEqual({ state: 'new', replaced: { from: 2, to: 2 } })
    expect(before(`a()\n${'other()\n'.repeat(60)}b()\n`, 'a()\nconst limit = 37\nb()\n', 2)).toEqual({ state: 'new', replaced: null })
    expect(before('', 'a()\n', 1)).toEqual({ state: 'new', replaced: null })
  })
})

describe('align', () => {
  it('pairs only equal lines, in one order, and covers both sides', () => {
    const next = numbers(7)
    for (let round = 0; round < 2_000; round++) {
      const letters = 'abcdefgh'.slice(0, 2 + (round % 7))
      const a = Array.from({ length: Math.floor(next() * 14) }, () => letters[Math.floor(next() * letters.length)]!)
      const b = a.flatMap(line => (next() < 0.2 ? [] : next() < 0.2 ? [line, `n${Math.floor(next() * 3)}`] : [line]))
      const { pairs, blocks } = align(b, a)
      const paired = [...pairs].filter(i => i >= 0)
      expect(paired).toEqual([...new Set(paired)].sort((x, y) => x - y))
      pairs.forEach((i, j) => { if (i >= 0) expect(a[i]).toBe(b[j]!) })
      expect(blocks.reduce((sum, block) => sum + block.bTo - block.b, 0) + paired.length).toBe(b.length)
      expect(blocks.reduce((sum, block) => sum + block.aTo - block.a, 0) + paired.length).toBe(a.length)
    }
  })

  it('ends soon on long files that have nothing to hold on to', () => {
    const started = performance.now()
    const of = (n: number) => Array.from({ length: 20_000 }, (_, i) => String(i % n))
    align(of(5), of(3))
    align(of(20_000).map(line => `${line}z`), of(20_000))
    expect(performance.now() - started).toBeLessThan(5_000)
  })
})
