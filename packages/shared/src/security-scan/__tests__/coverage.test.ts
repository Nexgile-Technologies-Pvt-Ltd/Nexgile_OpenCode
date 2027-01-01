/** SCN-5: coverage files as the usual tools write them, held against the files of a repository. */
import { describe, expect, test } from 'bun:test'
import { byWeight, coverageOf, isCoverageFile, percentOf } from '../coverage.ts'

const PATHS = ['src/refund.ts', 'src/shop/refund.ts', 'src/pay.go', 'src/main/java/shop/Refund.java', 'src/Refund.php', 'src/ä b.ts']
const of = (text: string, path: string, paths = PATHS) => coverageOf([text], paths)?.files.get(path) ?? null

describe('each format', () => {
  const FORMATS: Array<[string, string, string]> = [
    ['LCOV', 'src/shop/refund.ts', 'TN:\nSF:/home/build/work/shop/src/shop/refund.ts\nDA:1,3\nDA:2,0\r\nDA:4,1\nend_of_record\nDA:9,0\n'],
    ['Cobertura', 'src/shop/refund.ts', '<?xml version="1.0"?>\n<!DOCTYPE coverage SYSTEM "http://example.test/coverage-04.dtd">\n<coverage><packages><package name="src.shop"><classes><class name="refund" filename="src/shop/refund.ts"><lines><line number="1" hits="3"/><line number="2" hits="0"/><line number=\'4\' hits=\'1\'/></lines></class></classes></package></packages></coverage>'],
    ['JaCoCo', 'src/main/java/shop/Refund.java', '<report name="shop"><package name="shop"><class name="shop/Refund" sourcefilename="Refund.java"/><sourcefile name="Refund.java"><line nr="1" mi="0" ci="3" mb="0" cb="0"/><line nr="2" mi="4" ci="0"/><line nr="4" mi="1" ci="1"/></sourcefile></package></report>'],
    ['Clover', 'src/Refund.php', '<coverage><project><file name="/app/src/Refund.php"><class name="Refund"/><line num="1" type="stmt" count="3"/><line num="2" type="stmt" count="0"/><line num="3" type="method" count="0"/><line num="4" type="stmt" count="1"/></file></project></coverage>'],
    ['Istanbul', 'src/shop/refund.ts', JSON.stringify({ '/work/src/shop/refund.ts': { path: '/work/src/shop/refund.ts', statementMap: { 0: { start: { line: 1 } }, 1: { start: { line: 2 } }, 2: { start: { line: 4 } } }, s: { 0: 3, 1: 0, 2: 1 } } })],
    ['Go', 'src/pay.go', 'mode: set\nexample.test/shop/src/pay.go:1.10,1.20 1 3\nexample.test/shop/src/pay.go:2.2,2.9 1 0\nexample.test/shop/src/pay.go:4.2,4.9 1 1\n'],
  ]
  for (const [name, path, text] of FORMATS) {
    test(name, () => {
      expect(of(text, path)).toEqual({ path, lines: 3, covered: 2, open: [2] })
      expect(coverageOf([text], PATHS)).toMatchObject({ lines: 3, covered: 2, percent: 66.7 })
    })
  }
  test('something else, half a file, nothing', () => {
    for (const text of ['', '{', 'null', '[]', '{"a":1}', '{"a":null}', '<html><body>404</body></html>', 'SF:\nDA:1,1', 'DA:1,1', 'SF:src/pay.go\nDA:x,y\nDA:-1,2\nDA:0,1']) expect(coverageOf([text], PATHS), text).toBeNull()
    expect(coverageOf([], PATHS)).toBeNull()
  })
})

describe('which file of the repository is meant', () => {
  const lines = (path: string) => `SF:${path}\nDA:1,1\nend_of_record\n`
  test('the one with the longest end in common, and none when two fit as well', () => {
    expect(of(lines('/build/src/refund.ts'), 'src/refund.ts')).not.toBeNull()
    expect(of(lines('C:\\work\\src\\shop\\refund.ts'), 'src/shop/refund.ts')).not.toBeNull()
    expect(coverageOf([lines('refund.ts')], ['a/refund.ts', 'b/refund.ts'])).toBeNull()
    expect(coverageOf([lines('/x/lib/refund.ts')], ['src/refund.ts'])).toBeNull()
    expect(of(lines('./src/ä b.ts'), 'src/ä b.ts')).not.toBeNull()
  })
  test('several files count together: a line that one of them ran is run', () => {
    const both = coverageOf(['SF:src/refund.ts\nDA:1,1\nDA:2,0\n', 'SF:src/refund.ts\nDA:1,0\nDA:2,5\nDA:3,0\n'], PATHS)!
    expect(both.files.get('src/refund.ts')).toEqual({ path: 'src/refund.ts', lines: 3, covered: 2, open: [3] })
  })
})

test('the files that hold it, by their names, the nearest to the root first', () => {
  const paths = ['src/coverage.ts', 'packages/a/coverage/lcov.info', 'node_modules/x/lcov.info', 'coverage.xml', 'coverage/lcov.info', 'cover.out', 'build/reports/jacoco/test/jacocoTestReport.xml']
  expect(paths.filter(isCoverageFile).sort(byWeight)[0]).toMatch(/^cover/)
  expect(paths.filter(isCoverageFile)).toEqual(paths.filter((path) => !['src/coverage.ts', 'node_modules/x/lcov.info'].includes(path)))
})
test('never 100 percent while a line is open', () => {
  expect([percentOf(99_999, 100_000), percentOf(10, 10), percentOf(0, 7), percentOf(1, 3)]).toEqual([99.9, 100, 0, 33.3])
})
