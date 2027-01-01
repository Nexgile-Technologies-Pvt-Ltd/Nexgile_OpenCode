/**
 * scripts/check-imports.ts (RUN-02): the runner image's build check that every import in the code the runner
 * loads resolves from the production install, and its `declared` twin that runs here on the repository.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { checkImports, isBuiltin, OPTIONAL_IMPORTS, packageName, runnerEntries } from '../../scripts/check-imports.ts'

const repoRoot = resolve(import.meta.dir, '../../../..')
const script = resolve(import.meta.dir, '../../scripts/check-imports.ts')

let dir: string

function put(path: string, content: string | object) {
  const full = join(dir, path)
  mkdirSync(dirname(full), { recursive: true })
  writeFileSync(full, typeof content === 'string' ? content : JSON.stringify(content))
}

/** A repository: a root with one production and one dev dependency, an app and a library linked as a workspace. */
beforeAll(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'check-imports-')))
  put('package.json', { name: 'root', private: true, workspaces: ['pkgs/*'], dependencies: { 'root-dep': '1.0.0' }, devDependencies: { 'dev-only': '1.0.0' } })
  put('node_modules/root-dep/package.json', { name: 'root-dep', main: 'index.js' })
  // Inside node_modules: never followed, so its missing dependency is not reported.
  put('node_modules/root-dep/index.js', "require('not-installed-transitive'); module.exports = 1\n")
  put('node_modules/dev-only/package.json', { name: 'dev-only', main: 'index.js' })
  put('node_modules/dev-only/index.js', 'module.exports = 2\n')
  put('node_modules/app-dep/package.json', { name: 'app-dep', main: 'index.js' })
  put('node_modules/app-dep/index.js', 'module.exports = 3\n')
  put('pkgs/app/package.json', { name: '@ws/app', dependencies: { '@ws/lib': 'workspace:*', 'app-dep': '1.0.0' } })
  put('pkgs/app/src/entry.ts', [
    '#!/usr/bin/env bun',
    "import { readFileSync } from 'node:fs'",
    "import { readFile } from 'fs/promises'",
    "import { Database } from 'bun:sqlite'",
    "import { file } from 'bun'",
    "import type { T } from 'type-only-missing'",
    "export type { U } from 'type-export-missing'",
    "import { a } from './local'",
    "import rootDep from 'root-dep'",
    "import appDep from 'app-dep'",
    "import lib from '@ws/lib'",
    'export const all = [readFileSync, readFile, Database, file, a, rootDep, appDep, lib]',
    '',
  ].join('\n'))
  put('pkgs/app/src/local.ts', [
    "import { all } from './entry'",
    "import './broken'",
    'export const a = 1',
    "export async function later() { return import('dev-only') }",
    "export function desktop() { try { return require('electron') } catch { return undefined } }",
    'export const again = () => all',
    '',
  ].join('\n'))
  put('pkgs/app/src/broken.ts', 'import {\n')
  put('pkgs/lib/package.json', { name: '@ws/lib', main: 'index.ts' })
  put('pkgs/lib/index.ts', "import 'missing-everywhere'\nconst rootDep = require('root-dep')\nexport default rootDep\n")
  mkdirSync(join(dir, 'node_modules/@ws'), { recursive: true })
  symlinkSync('../../pkgs/lib', join(dir, 'node_modules/@ws/lib'))
})

afterAll(() => {
  rmSync(dir, { recursive: true, force: true })
})

const entry = () => join(dir, 'pkgs/app/src/entry.ts')
// From the folder's `pkgs/`: on Windows a file reached through the workspace link has the temporary folder's long
// name (C:\Users\runneradmin\...) where `dir` has its short one (C:\Users\RUNNER~1\...)
const summary = (problems: Array<{ file: string; specifier: string }>) =>
  problems.map(p => { const file = p.file.replaceAll('\\', '/'); return `${file.slice(file.lastIndexOf('/pkgs/') + 1)} ${p.specifier}` }).sort()

describe('packageName and isBuiltin', () => {
  test('package names', () => {
    expect(packageName('tar')).toBe('tar')
    expect(packageName('electron-log/main')).toBe('electron-log')
    expect(packageName('@nexgile/shared/config')).toBe('@nexgile/shared')
    expect(packageName('@scope')).toBeUndefined()
    expect(packageName('./local')).toBeUndefined()
    expect(packageName('/abs/file.ts')).toBeUndefined()
  })

  test('builtins', () => {
    for (const name of ['node:fs', 'fs', 'fs/promises', 'path', 'bun', 'bun:sqlite', 'bun:test']) expect(isBuiltin(name)).toBe(true)
    for (const name of ['tar', 'electron', '@nexgile/shared', 'fsevents']) expect(isBuiltin(name)).toBe(false)
  })
})

describe('resolve mode', () => {
  test('reports an import that does not resolve and a file that cannot be parsed, nothing else', () => {
    const { problems, filesChecked } = checkImports([entry()])
    expect(summary(problems)).toEqual(['pkgs/app/src/broken.ts ', 'pkgs/lib/index.ts missing-everywhere'])
    expect(problems.find(p => p.specifier === 'missing-everywhere')?.reason).toStartWith('does not resolve')
    expect(problems.find(p => p.file.endsWith('broken.ts'))?.reason).toStartWith('cannot be read or parsed')
    // entry, local (reached twice through the cycle), broken, and the library through its workspace link.
    expect(filesChecked).toBe(4)
  })

  test('the dev dependency resolves here, so only `declared` reports it', () => {
    expect(summary(checkImports([entry()]).problems).some(line => line.includes('dev-only'))).toBe(false)
  })

  test('an ignored package is not reported', () => {
    const { problems } = checkImports([entry()], { ignore: ['missing-everywhere'] })
    expect(summary(problems)).toEqual(['pkgs/app/src/broken.ts '])
  })

  test('the guarded desktop imports are listed with a reason', () => {
    expect(Object.keys(OPTIONAL_IMPORTS).sort()).toEqual(['electron', 'kerberos'])
    for (const reason of Object.values(OPTIONAL_IMPORTS)) expect(reason.length).toBeGreaterThan(20)
  })
})

describe('declared mode', () => {
  test('reports a package that only a devDependency provides and one declared nowhere', () => {
    const { problems } = checkImports([entry()], { mode: 'declared' })
    expect(summary(problems)).toEqual([
      'pkgs/app/src/broken.ts ',
      'pkgs/app/src/local.ts dev-only',
      'pkgs/lib/index.ts missing-everywhere',
    ])
    expect(problems.find(p => p.specifier === 'dev-only')?.reason).toContain(`${join('pkgs', 'app', 'package.json')} or the root package.json`)
  })

  test('the root package.json counts for every package; the own package.json for its files', () => {
    const { problems } = checkImports([entry()], { mode: 'declared' })
    for (const ok of ['root-dep', 'app-dep', '@ws/lib']) expect(problems.some(p => p.specifier === ok)).toBe(false)
  })

  test('every import the runner loads is a production dependency (a devDependency-only import fails here, not in the image)', () => {
    // In a process of its own: after a worker of an earlier test file has ended (the app compiler's), parsing this
    // many files with Bun.Transpiler makes Bun 1.3.10 crash the next worker the run starts (DSK-13)
    const result = Bun.spawnSync([process.execPath, script, '--mode', 'declared'], { cwd: tmpdir(), stdout: 'pipe', stderr: 'pipe' })
    const problems = result.stderr.toString().split('\n').filter(Boolean).map(line => line.replace(`${repoRoot}/`, ''))
    expect(problems).toEqual([])
    expect(result.exitCode).toBe(0)
    const filesChecked = Number(/^check-imports \(declared\): (\d+) files, every import resolves and is declared$/m.exec(result.stdout.toString())?.[1])
    expect(filesChecked).toBeGreaterThan(500)
  })
})

describe('what the runner loads', () => {
  test('is there, and the image sees also what is started by the address of its file', () => {
    const [declared, resolved] = [runnerEntries(repoRoot, 'declared'), runnerEntries(repoRoot, 'resolve')]
    expect(declared.filter(file => !existsSync(file))).toEqual([])
    // the bundle of the Pi agent server is there after a build
    expect(resolved.filter(file => !file.includes(join('pi-agent-server', 'dist')) && !existsSync(file))).toEqual([])
    expect(resolved.map(file => file.slice(repoRoot.length + 1).replaceAll('\\', '/'))).toEqual(expect.arrayContaining(['apps/cloud-runner/src/message-rules/worker.ts', 'packages/agent-runtime/src/content-checks/meaning/worker.ts']))
  })
})

describe('the command', () => {
  const run = (...args: string[]) => {
    const result = Bun.spawnSync(['bun', script, ...args], { cwd: dir, stdout: 'pipe', stderr: 'pipe' })
    return { code: result.exitCode, out: result.stdout.toString(), err: result.stderr.toString() }
  }

  test('exits 1 with one line per problem', () => {
    const { code, out, err } = run(entry())
    expect(code).toBe(1)
    expect(out).toContain('check-imports (resolve): 2 problems in 4 files')
    expect(err).toContain(`${join('pkgs', 'lib', 'index.ts')}: "missing-everywhere" does not resolve`)
  })

  test('exits 0 when every import resolves', () => {
    const { code, out } = run('--ignore', 'missing-everywhere', join(dir, 'pkgs/lib/index.ts'))
    expect(code).toBe(0)
    expect(out).toContain('check-imports (resolve): 1 files, every import resolves')
  })

  test('declared mode', () => {
    const { code, err } = run('--mode', 'declared', entry())
    expect(code).toBe(1)
    expect(err).toContain(`${join('pkgs', 'app', 'src', 'local.ts')}: "dev-only" is in no production dependency list`)
  })

  test('bad arguments exit 2', () => {
    expect(run('--mode', 'bogus', entry()).code).toBe(2)
    expect(run('--ignore').code).toBe(2)
    expect(run('--unknown', entry()).code).toBe(2)
  })
})
