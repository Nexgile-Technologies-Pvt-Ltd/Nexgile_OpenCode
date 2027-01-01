/**
 * FND-02: CI type-checks every workspace package (`typecheck:all`) and lints every
 * package with a `lint` script (`lint`), and the scripts CI runs on Windows use
 * no POSIX-only shell syntax (scripts/ci/ci-coverage.ts, docs/ci.md).
 */
import { afterAll, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join, resolve } from 'path'
import {
  findCoverageGaps,
  findWindowsShellProblems,
  followScript,
  interpretCommand,
  listWorkspacePackages,
  posixOnlySyntax,
  repositoryCoverageGaps,
  type RootPackageJson,
  type WorkspacePackage,
} from '../ci/ci-coverage'

const ROOT = resolve(import.meta.dir, '..', '..')

const pkg = (dir: string, scripts: Record<string, string> = {}, hasTypeScript = true): WorkspacePackage => ({ dir, scripts, hasTypeScript })

/** A root like this repository's: typecheck:all reaches packages/a directly and packages/b through typecheck:platform. */
function fixtureRoot(extra: Record<string, string> = {}): RootPackageJson {
  return {
    workspaces: ['packages/*', 'apps/*'],
    scripts: {
      'typecheck:all': 'cd packages/a && bun run typecheck && cd ../.. && bun run typecheck:platform',
      'typecheck:platform': 'cd packages/b && bun run typecheck',
      lint: 'bun run lint:a',
      'lint:a': 'cd packages/a && npx eslint .',
      ...extra,
    },
  }
}

const basePackages = [pkg('packages/a', { typecheck: 'tsc --noEmit' }), pkg('packages/b', { typecheck: 'tsc --noEmit' })]

describe('the repository', () => {
  it('type-checks every package and lints every package with a lint script', () => {
    expect(repositoryCoverageGaps(ROOT)).toEqual([])
  })

  it('finds every workspace package, including the cloud and specs ones', () => {
    const root = JSON.parse(require('fs').readFileSync(join(ROOT, 'package.json'), 'utf-8')) as RootPackageJson
    const dirs = listWorkspacePackages(ROOT, root).map(p => p.dir)
    for (const dir of ['apps/electron', 'apps/test-client', 'apps/web', 'apps/cloud-runner', 'apps/platform-api', 'packages/shared', 'packages/db', 'packages/spec-model', 'packages/session-mcp-server', 'packages/agent-spec', 'packages/agent-ontology', 'packages/data-across', 'packages/agent-connectors', 'packages/agent-picture', 'packages/agent-runtime', 'packages/adk', 'apps/agent-runtime', 'apps/agent-console']) {
      expect(dirs).toContain(dir)
    }
  })

  it('lints the cloud, specs and agent packages through lint:platform', () => {
    const root = JSON.parse(require('fs').readFileSync(join(ROOT, 'package.json'), 'utf-8')) as RootPackageJson
    const linted = followScript(root, listWorkspacePackages(ROOT, root), 'lint').linted
    for (const dir of ['apps/web', 'apps/cloud-runner', 'apps/platform-api', 'apps/relay', 'apps/own-machine', 'apps/terminal', 'packages/browser-host', 'packages/platform-client', 'packages/db', 'packages/spec-model', 'packages/agent-spec', 'packages/agent-ontology', 'packages/data-across', 'packages/agent-connectors', 'packages/agent-picture', 'packages/agent-runtime', 'packages/adk', 'apps/agent-runtime', 'apps/agent-console']) {
      expect(linted.has(dir)).toBe(true)
    }
  })
})

describe('fixtures', () => {
  it('reports the unwired packages/example by name', () => {
    const gaps = findCoverageGaps(fixtureRoot(), [...basePackages, pkg('packages/example', { typecheck: 'tsc --noEmit' })])
    expect(gaps).toEqual(['packages/example: has a `typecheck` script that `typecheck:all` does not reach'])
  })

  it('does not report packages/example once typecheck:platform reaches it', () => {
    const root = fixtureRoot({ 'typecheck:platform': 'cd packages/b && bun run typecheck && cd ../example && bun run typecheck' })
    expect(findCoverageGaps(root, [...basePackages, pkg('packages/example', { typecheck: 'tsc --noEmit' })])).toEqual([])
  })

  it('does not report an allow-listed package with no TypeScript', () => {
    const packages = [...basePackages, pkg('packages/assets', {}, false)]
    expect(findCoverageGaps(fixtureRoot(), packages, { noTypeScript: { 'packages/assets': 'images only' } })).toEqual([])
    // Without the allow-list entry it is reported
    expect(findCoverageGaps(fixtureRoot(), packages, { noTypeScript: {} })).toEqual([
      'packages/assets: `typecheck:all` does not type-check it (add a `typecheck` script and run it from `typecheck:all`, or list it in NO_TYPESCRIPT if it has no TypeScript)',
    ])
  })

  it('reports a stale allow-list entry: gone, or now with TypeScript', () => {
    const gaps = findCoverageGaps(fixtureRoot(), [...basePackages, pkg('packages/c', {}, true)], {
      noTypeScript: { 'packages/c': 'was assets only', 'packages/gone': 'removed' },
    })
    expect(gaps).toEqual(['packages/c: listed in NO_TYPESCRIPT but has TypeScript', 'packages/gone: listed in NO_TYPESCRIPT but is not a workspace package'])
  })

  it('reports a package with a lint script that lint does not reach', () => {
    const gaps = findCoverageGaps(fixtureRoot(), [basePackages[0]!, pkg('packages/b', { typecheck: 'tsc --noEmit', lint: 'eslint src/' })])
    expect(gaps).toEqual(['packages/b: has a `lint` script that `lint` does not reach'])
  })

  it('reports a bun run of a script that does not exist', () => {
    const root = fixtureRoot({ 'typecheck:all': 'cd packages/a && bun run typecheck && cd ../.. && bun run typecheck:platform && bun run typecheck:missing' })
    expect(findCoverageGaps(root, basePackages)).toEqual(['root: typecheck:missing: `bun run` names a script that does not exist'])
  })

  it('reports a package whose typecheck script is missing although typecheck:all runs it there', () => {
    const gaps = findCoverageGaps(fixtureRoot(), [basePackages[0]!, pkg('packages/b', {})])
    expect(gaps).toEqual([
      'packages/b: typecheck: `bun run` names a script that does not exist',
      'packages/b: `typecheck:all` does not type-check it (add a `typecheck` script and run it from `typecheck:all`, or list it in NO_TYPESCRIPT if it has no TypeScript)',
    ])
  })

  it('does not loop on scripts that call each other', () => {
    const root = fixtureRoot({ 'typecheck:all': 'bun run a', a: 'bun run b && cd packages/a && bun run typecheck', b: 'bun run a && cd packages/b && tsc --noEmit' })
    expect(findCoverageGaps(root, basePackages)).toEqual([])
  })
})

describe('reading commands', () => {
  it('follows cd, env prefixes, bun x/npx and --cwd', () => {
    expect(interpretCommand('cd ../shared', 'packages/core')).toEqual({ kind: 'cd', dir: 'packages/shared' })
    expect(interpretCommand('cd ../..', 'packages/core')).toEqual({ kind: 'cd', dir: '.' })
    expect(interpretCommand('NODE_OPTIONS=--max-old-space-size=8192 tsc --noEmit', 'apps/electron')).toEqual({ kind: 'typecheck', dir: 'apps/electron' })
    expect(interpretCommand('bun run tsc --noEmit', 'packages/ui')).toEqual({ kind: 'typecheck', dir: 'packages/ui' })
    expect(interpretCommand('bunx tsc --noEmit', 'packages/ui')).toEqual({ kind: 'typecheck', dir: 'packages/ui' })
    // the file of TypeScript 7, which only the large packages use (docs/ci.md)
    expect(interpretCommand('bun ../../node_modules/typescript-7/bin/tsc --noEmit', 'apps/web')).toEqual({ kind: 'typecheck', dir: 'apps/web' })
    expect(interpretCommand('node ../../node_modules/typescript-7/bin/tsc --noEmit -p e2e', 'apps/web')).toEqual({ kind: 'typecheck', dir: 'apps/web/e2e' })
    expect(interpretCommand('bun ../../node_modules/typescript-7/bin/tsserver', 'apps/web')).toEqual({ kind: 'other' })
    expect(interpretCommand('npx --yes eslint .', 'packages/ui')).toEqual({ kind: 'lint', dir: 'packages/ui' })
    expect(interpretCommand('bun run --cwd apps/platform-api typecheck', '.')).toEqual({ kind: 'run', dir: 'apps/platform-api', script: 'typecheck' })
    expect(interpretCommand('bun --cwd=apps/web run lint', '.')).toEqual({ kind: 'run', dir: 'apps/web', script: 'lint' })
    expect(interpretCommand('bun run scripts/check.ts', '.')).toEqual({ kind: 'other' })
    expect(interpretCommand('  ', '.')).toEqual({ kind: 'other' })
  })

  it('a tsc -p project counts for the folder of that tsconfig only', () => {
    expect(interpretCommand('tsc --noEmit -p tsconfig.typecheck.json', 'packages/x')).toEqual({ kind: 'typecheck', dir: 'packages/x' })
    // The e2e tsconfig is not the electron package
    expect(interpretCommand('tsc --noEmit -p apps/electron/e2e/tsconfig.json', '.')).toEqual({ kind: 'typecheck', dir: 'apps/electron/e2e' })
    expect(interpretCommand('tsc --project=packages/y', '.')).toEqual({ kind: 'typecheck', dir: 'packages/y' })
  })

  it('handles Windows separators in cd', () => {
    expect(interpretCommand('cd ..\\test-client', 'apps/electron')).toEqual({ kind: 'cd', dir: 'apps/test-client' })
  })
})

describe('scripts CI runs on Windows', () => {
  it('flags POSIX-only syntax and ignores it inside quotes', () => {
    expect(posixOnlySyntax("bun test && for f in $(find . -name '*.isolated.ts'); do bun test \"$f\" || exit 1; done")).toEqual(['`for … in` loop', '`$(…)` command substitution'])
    expect(posixOnlySyntax("if [ -d workers/pages ]; then cd workers/pages; fi")).toEqual(['`if` statement', '`[ … ]` test'])
    expect(posixOnlySyntax('echo `date`')).toEqual(['backtick command substitution'])
    expect(posixOnlySyntax("echo 'if [ this ] $(x)'")).toEqual([])
    expect(posixOnlySyntax('NODE_OPTIONS=--max-old-space-size=8192 tsc --noEmit && cd ../cli && bun run typecheck')).toEqual([])
  })

  it('reports the script and the entry that reaches it', () => {
    const root = fixtureRoot({ test: 'bun test && bun run isolated', isolated: "for f in $(find . -name '*.isolated.ts'); do bun test \"$f\"; done" })
    expect(findWindowsShellProblems(root, basePackages, ['test'])).toEqual(['root script `isolated` (run by `bun run test`): `for … in` loop, `$(…)` command substitution'])
  })
})

describe('listWorkspacePackages', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ci-coverage-'))
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it('lists folders with a package.json and sees whether they have TypeScript', () => {
    const write = (path: string, text: string) => {
      mkdirSync(join(dir, path, '..'), { recursive: true })
      writeFileSync(join(dir, path), text)
    }
    write('packages/with-ts/package.json', JSON.stringify({ scripts: { typecheck: 'tsc --noEmit' } }))
    write('packages/with-ts/src/deep/index.ts', 'export {}')
    write('packages/assets/package.json', '{}')
    write('packages/assets/logo.svg', '<svg/>')
    write('packages/not-a-package/README.md', 'no package.json')
    write('apps/tool/package.json', '{}')
    write('apps/tool/tsconfig.json', '{}')
    expect(listWorkspacePackages(dir, { workspaces: ['packages/*', 'apps/*', 'missing/*'] })).toEqual([
      { dir: 'packages/assets', scripts: {}, hasTypeScript: false },
      { dir: 'packages/with-ts', scripts: { typecheck: 'tsc --noEmit' }, hasTypeScript: true },
      { dir: 'apps/tool', scripts: {}, hasTypeScript: true },
    ])
    expect(() => listWorkspacePackages(dir, { workspaces: ['packages/**'] })).toThrow(/Unsupported workspace pattern/)
    expect(listWorkspacePackages(dir, { workspaces: { packages: ['apps/*'] } }).map(p => p.dir)).toEqual(['apps/tool'])
  })
})
