/**
 * Run each `*.isolated.ts` test file in its own `bun test` process (FND-02).
 *
 *   bun scripts/run-isolated-tests.ts
 *
 * These files mock modules process-wide, so they cannot share a process with the
 * rest of `bun test`. This replaces a POSIX `for … $(find …)` loop in the root
 * `test` script, which Bun Shell does not run on Windows. Each file is passed as
 * `./<path>`: without the `./`, `bun test` treats the path as a name filter.
 * It stops at the first failing file and exits with its code.
 */

import { readdirSync } from 'fs'
import { join, relative, resolve } from 'path'

const SKIP_DIRS = new Set(['node_modules'])

/** `./`-prefixed paths (with `/`) of every `*.isolated.ts` under `root`, outside node_modules and dot-folders. */
export function findIsolatedTests(root: string): string[] {
  const matcher = new Bun.Glob('*.isolated.ts')
  const found: string[] = []
  const stack = [root]
  while (stack.length > 0) {
    const dir = stack.pop()!
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name) && !entry.name.startsWith('.')) stack.push(join(dir, entry.name))
      } else if (entry.isFile() && matcher.match(entry.name)) {
        found.push(`./${relative(root, join(dir, entry.name)).split('\\').join('/')}`)
      }
    }
  }
  return found.sort()
}

export type TestRunner = (file: string) => number | Promise<number>

export interface IsolatedRunResult {
  exitCode: number
  ran: string[]
  failed?: string
}

/** Run `files` one at a time with `run`; stop at the first non-zero exit. */
export async function runIsolatedTests(files: string[], run: TestRunner): Promise<IsolatedRunResult> {
  const ran: string[] = []
  for (const file of files) {
    ran.push(file)
    const exitCode = await run(file)
    if (exitCode !== 0) return { exitCode, ran, failed: file }
  }
  return { exitCode: 0, ran }
}

/** `bun test ./<file>` in `root`, with the output shown. */
export function bunTestRunner(root: string): TestRunner {
  return file => Bun.spawnSync([process.execPath, 'test', file], { cwd: root, stdout: 'inherit', stderr: 'inherit', stdin: 'ignore' }).exitCode ?? 1
}

if (import.meta.main) {
  const root = resolve(import.meta.dir, '..')
  const files = findIsolatedTests(root)
  console.log(`Running ${files.length} isolated test file(s), one process each.`)
  const result = await runIsolatedTests(files, bunTestRunner(root))
  if (result.failed) {
    console.error(`\n${result.failed} failed (exit ${result.exitCode}); stopped after ${result.ran.length} of ${files.length} file(s).`)
    process.exit(result.exitCode)
  }
  console.log(`\nAll ${files.length} isolated test file(s) passed.`)
}
