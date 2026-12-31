/**
 * The test files that failed in a saved output of the unit tests (FND-02, docs/ci.md).
 *
 *   bun scripts/ci/unit-part.ts 1/6 2>&1 | tee unit-output.txt
 *   bun scripts/ci/failing-test-files.ts unit-output.txt
 *
 * The unit job of .github/workflows/test.yml uses it to list each OS's failing
 * files in the job summary (the lists DSK-06, DSK-11 and DSK-12 work from).
 * `bun test` prints a `<file>:` header before the output of a file that failed
 * or printed something (on GitHub `::group::<file>:`), and `(fail) <test>` for each failed test.
 */

import { readFileSync } from 'fs'

const HEADER = /^(?:::group::)?(\S.*?\.(?:test|spec|isolated)\.[cm]?[jt]sx?|\S.*?_(?:test|spec)\.[cm]?[jt]sx?):$/
/** With `--parallel` a file whose process ended in the middle is `✗ <file> (worker crashed: SIGKILL)`. */
const FAILURE = /^\(fail\) |^✗ .*\(worker crashed|^# Unhandled error between tests|^error: Cannot find module/
/** The end of one `bun test` run: its totals, or a recap of the failed tests that names no file. */
const RUN_END = /^\s*\d+ (?:pass|fail)$|^\d+ tests? failed:$|^Ran \d+ tests? across/

/** Failing test files, in the order they first failed, with `/` separators. */
export function failingTestFiles(output: string): string[] {
  const files: string[] = []
  let current: string | undefined
  for (const raw of output.split(/\r?\n/)) {
    const line = raw.replace(/\x1b\[[0-9;]*m/g, '')
    const header = line.match(HEADER)
    if (header) {
      current = header[1]!.split('\\').join('/').replace(/^\.\//, '')
      continue
    }
    if (RUN_END.test(line)) {
      current = undefined
      continue
    }
    if (current && FAILURE.test(line) && !files.includes(current)) files.push(current)
  }
  return files
}

if (import.meta.main) {
  const path = process.argv[2]
  if (!path) {
    console.error('Usage: bun scripts/ci/failing-test-files.ts <saved bun test output>')
    process.exit(2)
  }
  const files = failingTestFiles(readFileSync(path, 'utf-8'))
  console.log(files.length > 0 ? files.join('\n') : '(no failing test file found in the output)')
}
