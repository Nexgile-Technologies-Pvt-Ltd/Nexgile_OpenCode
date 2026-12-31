/**
 * FND-02: the unit job lists each OS's failing test files from the saved
 * `bun run test` output (scripts/ci/failing-test-files.ts).
 */
import { describe, expect, it } from 'bun:test'
import { failingTestFiles } from '../ci/failing-test-files'

describe('failingTestFiles', () => {
  it('names the files whose tests failed, not the ones that only printed output', () => {
    const output = [
      'bun test v1.3.10 (30e609e0)',
      '',
      'packages/shared/src/a.test.ts:',
      'some log line',
      '(pass) a > works [0.1ms]',
      '',
      'packages/shared/src/b.test.ts:',
      'error: expect(received).toBe(expected)',
      '(fail) b > breaks [0.2ms]',
      '(fail) b > breaks again [0.2ms]',
      '',
      'apps/electron/src/c.spec.tsx:',
      '# Unhandled error between tests',
      '-------------------------------',
      '',
      ' 10 pass',
      ' 3 fail',
      'Ran 13 tests across 3 files. [1.00s]',
    ].join('\n')
    expect(failingTestFiles(output)).toEqual(['packages/shared/src/b.test.ts', 'apps/electron/src/c.spec.tsx'])
  })

  it('reads Windows paths, CRLF line ends and colour codes', () => {
    const output = '\x1b[1mpackages\\shared\\src\\win.test.ts:\x1b[0m\r\n\x1b[31m(fail)\x1b[0m path > uses C:\\x\r\n'
    expect(failingTestFiles(output)).toEqual(['packages/shared/src/win.test.ts'])
  })

  it('reads the header of a file as Bun prints it on GitHub', () => {
    const output = ['::group::packages/shared/src/a.test.ts:', '(pass) a > works [0.1ms]', '::endgroup::', '', '::group::packages/shared/src/b.test.ts:', '(fail) b > breaks [0.2ms]', '::endgroup::'].join('\n')
    expect(failingTestFiles(output)).toEqual(['packages/shared/src/b.test.ts'])
  })

  it('names a file whose process ended in the middle, beside others', () => {
    const output = ['a.test.ts:', '(pass) a [0.04ms]', '', 'c.test.ts:', '✗ c.test.ts (worker crashed: SIGKILL)', '', 'd.test.ts:', '✗ a sentence of a test'].join('\n')
    expect(failingTestFiles(output)).toEqual(['c.test.ts'])
  })

  it('reads the isolated runs that follow the main run, each with its own header', () => {
    const output = [
      'packages/a/x.test.ts:',
      '(fail) x',
      ' 1 fail',
      'Ran 1 tests across 1 files.',
      'Running 2 isolated test file(s), one process each.',
      'bun test v1.3.10',
      './apps/electron/src/main/__tests__/zoom.isolated.ts:',
      '(fail) zoom > keeps the level',
      ' 1 fail',
    ].join('\n')
    expect(failingTestFiles(output)).toEqual(['packages/a/x.test.ts', 'apps/electron/src/main/__tests__/zoom.isolated.ts'])
  })

  it('does not blame the last file for a recap of failed tests after the totals', () => {
    const output = ['packages/a/last.test.ts:', '(pass) ok', ' 1 pass', ' 1 fail', '1 tests failed:', '(fail) other > broke'].join('\n')
    expect(failingTestFiles(output)).toEqual([])
  })

  it('a file that cannot load counts as failing; empty output has none', () => {
    expect(failingTestFiles('packages/a/broken.test.ts:\nerror: Cannot find module "x" from "y"\n')).toEqual(['packages/a/broken.test.ts'])
    expect(failingTestFiles('')).toEqual([])
  })
})
