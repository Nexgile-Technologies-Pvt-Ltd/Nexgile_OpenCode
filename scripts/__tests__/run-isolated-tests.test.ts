/**
 * FND-02: the root `test` script runs each *.isolated.ts file in its own process
 * through scripts/run-isolated-tests.ts (Bun Shell on Windows has no `for` loop).
 */
import { afterAll, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join, resolve } from 'path'
import { findIsolatedTests, runIsolatedTests } from '../run-isolated-tests'
import { pagesWorkerDir } from '../typecheck-pages-worker'
import { findPython } from '../run-python'

const ROOT = resolve(import.meta.dir, '..', '..')

describe('findIsolatedTests', () => {
  const dir = mkdtempSync(join(tmpdir(), 'isolated-tests-'))
  afterAll(() => rmSync(dir, { recursive: true, force: true }))
  const touch = (path: string) => {
    mkdirSync(join(dir, path, '..'), { recursive: true })
    writeFileSync(join(dir, path), '')
  }

  it('finds *.isolated.ts outside node_modules and dot-folders, sorted, with a ./ prefix and / separators', () => {
    touch('packages/b/src/z.isolated.ts')
    touch('packages/a/src/__tests__/y.isolated.ts')
    touch('apps/with space/ünïcode.isolated.ts')
    touch('root.isolated.ts')
    touch('node_modules/dep/x.isolated.ts')
    touch('apps/electron/node_modules/dep/x.isolated.ts')
    touch('.git/hooks/x.isolated.ts')
    touch('packages/a/src/not-isolated.test.ts')
    touch('packages/a/src/isolated.ts')
    touch('packages/a/src/x.isolated.tsx')
    expect(findIsolatedTests(dir)).toEqual([
      './apps/with space/ünïcode.isolated.ts',
      './packages/a/src/__tests__/y.isolated.ts',
      './packages/b/src/z.isolated.ts',
      './root.isolated.ts',
    ])
  })

  it('finds an empty list in a folder with none', () => {
    const empty = mkdtempSync(join(tmpdir(), 'isolated-none-'))
    try {
      expect(findIsolatedTests(empty)).toEqual([])
    } finally {
      rmSync(empty, { recursive: true, force: true })
    }
  })

  it('finds the repository\'s isolated files, which the old find loop ran', () => {
    const files = findIsolatedTests(ROOT)
    expect(files.length).toBeGreaterThan(5)
    expect(files).toContain('./apps/electron/src/main/__tests__/update-check.isolated.ts')
    expect(files.every(f => f.startsWith('./') && !f.includes('node_modules') && !f.includes('\\'))).toBe(true)
  })
})

describe('runIsolatedTests', () => {
  it('runs every file in order and passes when all pass', async () => {
    const calls: string[] = []
    const result = await runIsolatedTests(['./a.isolated.ts', './b.isolated.ts'], file => {
      calls.push(file)
      return 0
    })
    expect(calls).toEqual(['./a.isolated.ts', './b.isolated.ts'])
    expect(result).toEqual({ exitCode: 0, ran: ['./a.isolated.ts', './b.isolated.ts'] })
  })

  it('stops at the first failure and returns its exit code', async () => {
    const calls: string[] = []
    const result = await runIsolatedTests(['./a.isolated.ts', './b.isolated.ts', './c.isolated.ts'], async file => {
      calls.push(file)
      return file === './b.isolated.ts' ? 3 : 0
    })
    expect(calls).toEqual(['./a.isolated.ts', './b.isolated.ts'])
    expect(result).toEqual({ exitCode: 3, ran: ['./a.isolated.ts', './b.isolated.ts'], failed: './b.isolated.ts' })
  })

  it('passes with no files', async () => {
    expect(await runIsolatedTests([], () => 1)).toEqual({ exitCode: 0, ran: [] })
  })

  it('a real run passes ./<path> to bun test, so a file is not read as a name filter', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'isolated-run-'))
    try {
      writeFileSync(join(dir, 'pass.isolated.ts'), "import { test, expect } from 'bun:test'\ntest('ok', () => expect(1).toBe(1))\n")
      writeFileSync(join(dir, 'fail.isolated.ts'), "import { test, expect } from 'bun:test'\ntest('no', () => expect(1).toBe(2))\n")
      const files = findIsolatedTests(dir)
      expect(files).toEqual(['./fail.isolated.ts', './pass.isolated.ts'])
      const run = (file: string) => Bun.spawnSync([process.execPath, 'test', file], { cwd: dir, stdout: 'ignore', stderr: 'ignore' }).exitCode ?? 1
      const result = await runIsolatedTests(files, run)
      expect(result.failed).toBe('./fail.isolated.ts')
      expect(result.exitCode).not.toBe(0)
      expect(await runIsolatedTests(['./pass.isolated.ts'], run)).toEqual({ exitCode: 0, ran: ['./pass.isolated.ts'] })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }, 60_000)
})

describe('typecheck-pages-worker', () => {
  it('skips without workers/pages and type-checks it when it has a package.json', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pages-worker-'))
    try {
      expect(pagesWorkerDir(dir)).toBeUndefined()
      mkdirSync(join(dir, 'workers', 'pages'), { recursive: true })
      expect(pagesWorkerDir(dir)).toBeUndefined()
      writeFileSync(join(dir, 'workers', 'pages', 'package.json'), '{}')
      expect(pagesWorkerDir(dir)).toBe(join(dir, 'workers', 'pages'))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('run-python', () => {
  const probeOf = (outputs: Record<string, string | undefined>) => (argv: string[]) => outputs[argv.join(' ')]

  it('prefers python3, then python, then uv', () => {
    expect(findPython(probeOf({ python3: 'Python 3.12.1', python: 'Python 3.11.0' }))).toEqual(['python3'])
    expect(findPython(probeOf({ python: 'Python 3.11.0' }))).toEqual(['python'])
    expect(findPython(probeOf({ 'uv run --no-project python': 'Python 3.13.0' }))).toEqual(['uv', 'run', '--no-project', 'python'])
  })

  it('skips Python 2 and a command that prints no version (the Windows Store alias)', () => {
    expect(findPython(probeOf({ python3: '', python: 'Python 2.7.18', 'uv run --no-project python': 'Python 3.12.0' }))).toEqual(['uv', 'run', '--no-project', 'python'])
  })

  it('finds nothing when no Python 3 runs', () => {
    expect(findPython(probeOf({}))).toBeUndefined()
  })
})
