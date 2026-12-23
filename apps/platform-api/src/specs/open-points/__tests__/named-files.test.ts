import { describe, expect, test } from 'bun:test'
import { pathsNamedIn } from '../named-files.ts'

const PATHS = ['src/export/orders.ts', 'src/import/orders.ts', 'src/billing/rounding.ts', 'src/billing/index.ts', 'lib/Rate Table.csv', 'ORDEXP.cbl', 'etc/Makefile']
const named = (text: string) => [...pathsNamedIn(text, PATHS)]

describe('pathsNamedIn', () => {
  test.each<[string, string[]]>([
    ['Change src/export/orders.ts so that it is faster.', ['src/export/orders.ts']],
    ['See `./src/export/orders.ts:12-14`.', ['src/export/orders.ts']],
    ['[orders](/src/export/orders.ts)', ['src/export/orders.ts']],
    ['Tidy up export/orders.ts, then rest.', ['src/export/orders.ts']],
    ['The rounding is in rounding.ts.', ['src/billing/rounding.ts']],
    ['Upper case: SRC/BILLING/ROUNDING.TS', ['src/billing/rounding.ts']],
    ['The program ordexp.cbl', ['ORDEXP.cbl']],
    ['the file lib/Rate Table.csv has it', ['lib/Rate Table.csv']],
    ['billing/index.ts and etc/Makefile', ['src/billing/index.ts', 'etc/Makefile']],
    // two files have the name, and one that every folder has
    ['orders.ts', []],
    ['index.ts', []],
    ['Makefile', []],
    // other files
    ['app/src/export/orders.ts', []],
    ['myrounding.ts, rounding.tsx, rounding.ts.bak, rounding.test.ts', []],
    ['pre-rounding.ts', []],
    ['ORDEXP.cbl/x', []],
    ['', []],
  ])('%s', (text, expected) => {
    expect(named(text)).toEqual(expected)
  })

  test('signs of a pattern in a path are signs', () => {
    expect([...pathsNamedIn('app/[id]/(shop)/page+x.ts', ['app/[id]/(shop)/page+x.ts'])]).toEqual(['app/[id]/(shop)/page+x.ts'])
    expect([...pathsNamedIn('src/axb.ts', ['src/a.b.ts'])]).toEqual([])
  })

  test('a long text and many paths take no time', () => {
    const paths = Array.from({ length: 5000 }, (_, i) => `src/part-${i}/file-${i}.ts`)
    const text = `${'word '.repeat(12_000)} src/part-4999/file-4999.ts`
    const from = performance.now()
    expect([...pathsNamedIn(text, paths)]).toEqual(['src/part-4999/file-4999.ts'])
    expect(performance.now() - from).toBeLessThan(2000)
  })
})
