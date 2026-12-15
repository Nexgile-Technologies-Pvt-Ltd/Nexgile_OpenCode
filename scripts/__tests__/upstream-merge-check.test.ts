/**
 * FND-07: the upstream merge check (scripts/upstream-merge-check.ts).
 *
 * Each case builds a throwaway repository in the system temp folder: a base
 * commit, an "ours" branch that moves `old/` to `new/` and removes `gone/`
 * (the rename map and removed paths of its docs/upstream-merges.md), and an
 * "upstream" branch with one kind of change. The script runs as a subprocess,
 * as `bun run upstream:check` does, and must leave the working tree, the index
 * and every ref exactly as they were. Needs only `git` (2.38 or newer).
 */
import { afterAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { dirname, join } from 'path'
import { createFakeCommand, FAKE_COMMAND_SETUP_MS, withPathFirst } from '../../packages/shared/src/__tests__/fake-command.ts'
import {
  assertGitVersion,
  classifyConflicts,
  conflictKind,
  contentArea,
  exitCodeFor,
  parseArgs,
  parseGitVersion,
  parseMergeMap,
  parseMergeTreeZ,
  renameFor,
  removedFor,
  summaryLine,
  underPrefix,
  type CheckReport,
} from '../upstream-merge-check.ts'

const SCRIPT = join(import.meta.dir, '..', 'upstream-merge-check.ts')
const REPO_ROOT = join(import.meta.dir, '..', '..')
const TEMP_ROOT = mkdtempSync(join(tmpdir(), 'upstream-merge-check-'))
const EMPTY_GITCONFIG = join(TEMP_ROOT, 'empty-gitconfig')
writeFileSync(EMPTY_GITCONFIG, '')

afterAll(() => {
  rmSync(TEMP_ROOT, { recursive: true, force: true })
})

// A test runs Git 10 to 20 times: about 1.2 s on the Windows runner, and once a single merge there took over 4 s (DSK-06)
if (process.platform === 'win32') setDefaultTimeout(30_000)

/** Git and the script run without the developer's own Git config, in English. */
const HERMETIC_ENV: Record<string, string> = {
  ...(process.env as Record<string, string>),
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: EMPTY_GITCONFIG,
  GIT_AUTHOR_NAME: 'Test',
  GIT_AUTHOR_EMAIL: 'test@example.com',
  GIT_COMMITTER_NAME: 'Test',
  GIT_COMMITTER_EMAIL: 'test@example.com',
  LC_ALL: 'C',
}

function git(cwd: string, ...args: string[]): string {
  const proc = Bun.spawnSync(['git', ...args], { cwd, env: HERMETIC_ENV, stdout: 'pipe', stderr: 'pipe' })
  if (proc.exitCode !== 0) throw new Error(`git ${args.join(' ')} failed: ${proc.stderr.toString()}`)
  return proc.stdout.toString()
}

function write(dir: string, path: string, content: string): void {
  mkdirSync(dirname(join(dir, path)), { recursive: true })
  writeFileSync(join(dir, path), content)
}

const MAP_DOC = `# Upstream merges (test)

<!-- rename-map:start -->
| Old path (upstream) | New path (this repository) | Since | Issue |
|---|---|---|---|
| \`old/\` | \`new/\` | \`abc1234\` | test move |
<!-- rename-map:end -->

<!-- removed-paths:start -->
| Path | Removed in | Reason |
|---|---|---|
| \`gone/\` | \`abc1234\` | removed in the test |
| \`Dockerfile.server\` | \`abc1234\` | removed in the test |
<!-- removed-paths:end -->
`

const BIG = Array.from({ length: 40 }, (_, i) => `upstream line ${i + 1}`).join('\n') + '\n'
const UNICODE_FILE = Array.from({ length: 12 }, (_, i) => `u${i + 1}`).join('\n') + '\n'
const REWRITTEN = Array.from({ length: 80 }, (_, i) => `our completely different line ${i + 1}`).join('\n') + '\n'

let repoCount = 0

/**
 * base:     old/a.txt, old/b.txt, old/big.txt, old/ünïcode file.txt, gone/thing.txt, Dockerfile.server, README.md
 * ours:     old/ -> new/ (git mv), new/big.txt rewritten so rename detection cannot pair it, gone/ and
 *           Dockerfile.server deleted, README.md line 1 and new/ünïcode file.txt line 1 changed, docs added
 * upstream: whatever `upstream` does, on top of base
 */
function makeRepo(upstream: (dir: string) => void, options: { remote?: boolean } = {}): string {
  const dir = join(TEMP_ROOT, `repo-${++repoCount}`)
  mkdirSync(dir)
  git(dir, 'init', '-q', '-b', 'main')
  write(dir, 'old/a.txt', 'a1\na2\na3\n')
  write(dir, 'old/b.txt', 'b1\nb2\nb3\n')
  write(dir, 'old/big.txt', BIG)
  write(dir, 'old/ünïcode file.txt', UNICODE_FILE)
  write(dir, 'gone/thing.txt', 'thing\n')
  write(dir, 'Dockerfile.server', 'FROM scratch\n')
  write(dir, 'README.md', 'Title\n\nBody\n')
  git(dir, 'add', '-A')
  git(dir, 'commit', '-q', '-m', 'base')
  git(dir, 'tag', 'base')

  git(dir, 'switch', '-q', '-c', 'upstream')
  upstream(dir)
  git(dir, 'add', '-A')
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'upstream change')
  git(dir, 'tag', 'upstream-tags/v1.0.0')

  git(dir, 'switch', '-q', 'main')
  git(dir, 'mv', 'old', 'new')
  git(dir, 'commit', '-q', '-m', 'move old/ to new/')
  write(dir, 'new/big.txt', REWRITTEN)
  write(dir, 'new/ünïcode file.txt', UNICODE_FILE.replace('u1', 'u1 ours'))
  write(dir, 'README.md', 'Our title\n\nBody\n')
  write(dir, 'docs/upstream-merges.md', MAP_DOC)
  git(dir, 'rm', '-q', '-r', 'gone', 'Dockerfile.server')
  git(dir, 'add', '-A')
  git(dir, 'commit', '-q', '-m', 'ours')
  if (options.remote) git(dir, 'remote', 'add', 'upstream', 'https://example.invalid/upstream.git')
  return dir
}

interface RunResult {
  code: number
  stdout: string
  stderr: string
}

/** Repository state the script must not change: status, HEAD, every ref. */
function snapshot(dir: string): string {
  return [
    git(dir, 'status', '--porcelain', '--untracked-files=all'),
    git(dir, 'rev-parse', 'HEAD'),
    git(dir, 'symbolic-ref', '-q', 'HEAD'),
    git(dir, 'for-each-ref', '--format=%(refname) %(objectname)'),
  ].join('\n--\n')
}

function runScript(cwd: string, args: string[], env: Record<string, string> = HERMETIC_ENV): RunResult {
  const proc = Bun.spawnSync([process.execPath, SCRIPT, ...args], { cwd, env, stdout: 'pipe', stderr: 'pipe' })
  return { code: proc.exitCode ?? -1, stdout: proc.stdout.toString(), stderr: proc.stderr.toString() }
}

/** Runs the script, checks it changed nothing, and returns the parsed --json report and the exit code. */
function check(dir: string, ref = 'upstream-tags/v1.0.0', extra: string[] = []): { code: number; report: CheckReport; text: RunResult } {
  const before = snapshot(dir)
  const upstreamBefore = git(dir, 'rev-parse', ref)
  const json = runScript(dir, [ref, '--json', ...extra])
  const text = runScript(dir, [ref, ...extra])
  expect(snapshot(dir)).toBe(before)
  expect(git(dir, 'rev-parse', ref)).toBe(upstreamBefore)
  expect(json.stderr).toBe('')
  const report = JSON.parse(json.stdout) as CheckReport
  expect(text.code).toBe(json.code)
  expect(text.stdout.trim().split('\n').at(-1)).toBe(summaryLine(report))
  return { code: json.code, report, text }
}

function showInTree(dir: string, tree: string, path: string): string {
  return git(dir, 'show', `${tree}:${path}`)
}

describe('upstream merge check on throwaway repositories', () => {
  it('(a) an upstream edit to a moved file merges to the new path: exit 0, all counts 0', () => {
    const dir = makeRepo(d => write(d, 'old/a.txt', 'a1\na2 upstream\na3\n'))
    const { code, report } = check(dir)
    expect(code).toBe(0)
    expect([report.conflicts, report.atOldPaths, report.removedPathsReAdded]).toEqual([0, 0, 0])
    expect(showInTree(dir, report.tree, 'new/a.txt')).toBe('a1\na2 upstream\na3\n')
    expect(git(dir, 'status', '--porcelain')).toBe('')
  })

  it('(b) a file upstream added in a moved folder lands at the new path; without merge.directoryRenames it is an extra conflict', () => {
    const dir = makeRepo(d => write(d, 'old/added.txt', 'new upstream file\n'))
    const { code, report } = check(dir)
    expect(code).toBe(0)
    expect(report.atOldPaths).toBe(0)
    expect(report.conflicts).toBe(0)
    expect(showInTree(dir, report.tree, 'new/added.txt')).toBe('new upstream file\n')
    expect(report.withoutDirectoryRenames.extraConflicts).toBeGreaterThanOrEqual(1)
    expect(report.withoutDirectoryRenames.fileLocationConflicts).toBe(1)
    expect(report.withoutDirectoryRenames.conflicts).toBe(1)
  })

  it('(c) a file upstream added under a removed path is reported as re-added', () => {
    const dir = makeRepo(d => write(d, 'gone/new.txt', 'comes back\n'))
    const { code, report } = check(dir)
    expect(code).toBe(1)
    expect(report.removedPathsReAdded).toBe(1)
    expect(report.removedList).toEqual([{ path: 'gone/new.txt', removedPath: 'gone/', onHead: false }])
    expect(report.conflicts).toBe(0)
    expect(report.atOldPaths).toBe(0)
  })

  it('(c) an upstream edit to a removed file is a modify/delete conflict under a removed path, and re-added', () => {
    const dir = makeRepo(d => {
      write(d, 'gone/thing.txt', 'thing, edited upstream\n')
      write(d, 'Dockerfile.server', 'FROM scratch\nRUN true\n')
    })
    const { code, report } = check(dir)
    expect(code).toBe(1)
    expect(report.conflicts).toBe(2)
    expect(report.conflictKinds).toEqual({ 'modify/delete': 2 })
    expect(report.groups.modifyDelete).toEqual({ underRemovedPath: 2, atOldPath: 0, other: 0 })
    expect(report.removedList.map(r => r.path).sort()).toEqual(['Dockerfile.server', 'gone/thing.txt'])
  })

  it('(d) upstream editing the same line as ours is 1 content conflict', () => {
    const dir = makeRepo(d => write(d, 'README.md', 'Upstream title\n\nBody\n'))
    const { code, report, text } = check(dir)
    expect(code).toBe(1)
    expect(report.conflicts).toBe(1)
    expect(report.conflictList).toEqual([{ path: 'README.md', kind: 'content', area: 'other' }])
    expect(report.groups.content).toEqual({ sourceFolders: 0, byFolder: {}, versionAndLockFiles: 0, otherFiles: 1 })
    expect(text.stdout).toContain('README.md  [content, other file]')
  })

  it('(e) a moved file that ours rewrote is left at the old path when upstream edits it (modify/delete at an old path)', () => {
    const dir = makeRepo(d => write(d, 'old/big.txt', BIG.replace('upstream line 7', 'upstream line 7, edited')))
    const { code, report, text } = check(dir)
    expect(code).toBe(1)
    expect(report.conflictList).toEqual([{ path: 'old/big.txt', kind: 'modify/delete', location: 'old-path' }])
    expect(report.atOldPaths).toBe(1)
    expect(report.atOldPathList[0]).toMatchObject({
      path: 'old/big.txt',
      suggestedPath: 'new/big.txt',
      suggestedPathOnHead: true,
      onHead: false,
      action: 'port-to-new-path',
    })
    expect(text.stdout).toContain("old/big.txt -> new/big.txt  (apply upstream's change to the new path by hand)")
  })

  it('(e) a moved file that ours changed a lot, but still shares a fifth of its lines, takes upstream\'s edit at the new path (find-renames=20%)', () => {
    // FND-04: protocol/channels.ts moved and is 24% like upstream's; at Git's default (50%) upstream's edit stops at the old path
    const lines = Array.from({ length: 10 }, (_, i) => `shared line ${i + 1}`)
    const dir = join(TEMP_ROOT, `repo-${++repoCount}`)
    mkdirSync(dir)
    git(dir, 'init', '-q', '-b', 'main')
    write(dir, 'old/kept.txt', lines.join('\n') + '\n')
    write(dir, 'docs/upstream-merges.md', MAP_DOC)
    git(dir, 'add', '-A')
    git(dir, 'commit', '-q', '-m', 'base')
    git(dir, 'switch', '-q', '-c', 'upstream')
    write(dir, 'old/kept.txt', lines.map(line => (line === 'shared line 2' ? 'shared line 2, edited upstream' : line)).join('\n') + '\n')
    git(dir, 'commit', '-q', '-am', 'upstream edit')
    git(dir, 'tag', 'upstream-tags/v1.0.0')
    git(dir, 'switch', '-q', 'main')
    git(dir, 'mv', 'old', 'new')
    // ours keeps 3 of the 10 lines (2 among them) and adds 8 of its own: about 25% like the base
    const ours = [...lines.slice(0, 3), ...Array.from({ length: 8 }, (_, i) => `our line ${i + 1}`)]
    write(dir, 'new/kept.txt', ours.join('\n') + '\n')
    git(dir, 'add', '-A')
    git(dir, 'commit', '-q', '-m', 'move and rewrite')
    const similarity = git(dir, 'diff', '-M1%', '--summary', 'HEAD~1', 'HEAD').match(/\((\d+)%\)/)
    expect(Number(similarity?.[1])).toBeLessThan(50)
    expect(Number(similarity?.[1])).toBeGreaterThanOrEqual(20)

    const { code, report } = check(dir)
    expect(report.strategyOptions).toEqual(['find-renames=20%'])
    expect([report.conflicts, report.atOldPaths]).toEqual([0, 0])
    expect(code).toBe(0)
    expect(showInTree(dir, report.tree, 'new/kept.txt')).toBe(['shared line 1', 'shared line 2, edited upstream', 'shared line 3', ...ours.slice(3)].join('\n') + '\n')
  })

  it('handles paths with spaces, non-ASCII letters and emoji without quoting them', () => {
    const dir = makeRepo(d => {
      write(d, 'old/héllo wörld 📄.txt', 'hi\n')
      write(d, 'old/dir with space/x.txt', 'x\n')
      write(d, 'old/ünïcode file.txt', UNICODE_FILE.replace('u1', 'u1 upstream'))
    })
    const { code, report, text } = check(dir)
    expect(code).toBe(1)
    expect(report.conflictList).toEqual([{ path: 'new/ünïcode file.txt', kind: 'content', area: 'other' }])
    expect(showInTree(dir, report.tree, 'new/héllo wörld 📄.txt')).toBe('hi\n')
    expect(showInTree(dir, report.tree, 'new/dir with space/x.txt')).toBe('x\n')
    expect(report.atOldPaths).toBe(0)
    expect(text.stdout).toContain('new/ünïcode file.txt  [content, other file]')
  })

  it('groups source-folder, version and lock-file conflicts', () => {
    const dir = makeRepo(() => {})
    // a second scenario on top: both sides change the same lines of a source file, a package.json and bun.lock
    git(dir, 'switch', '-q', '-c', 'base2', 'base')
    write(dir, 'packages/core/src/index.ts', 'export const x = 1\n')
    write(dir, 'packages/core/package.json', '{ "version": "1.0.0" }\n')
    write(dir, 'bun.lock', 'lock 1\n')
    git(dir, 'add', '-A')
    git(dir, 'commit', '-q', '-m', 'base2')
    git(dir, 'switch', '-q', '-c', 'up2')
    write(dir, 'packages/core/src/index.ts', 'export const x = 2\n')
    write(dir, 'packages/core/package.json', '{ "version": "2.0.0" }\n')
    write(dir, 'bun.lock', 'lock 2\n')
    git(dir, 'commit', '-q', '-am', 'up2')
    git(dir, 'switch', '-q', 'base2')
    write(dir, 'packages/core/src/index.ts', 'export const x = 3\n')
    write(dir, 'packages/core/package.json', '{ "version": "3.0.0" }\n')
    write(dir, 'bun.lock', 'lock 3\n')
    write(dir, 'docs/upstream-merges.md', MAP_DOC)
    git(dir, 'add', '-A')
    git(dir, 'commit', '-q', '-m', 'ours2')
    const { code, report } = check(dir, 'up2')
    expect(code).toBe(1)
    expect(report.conflicts).toBe(3)
    expect(report.groups.content).toEqual({
      sourceFolders: 1,
      byFolder: { 'packages/core/src': 1 },
      versionAndLockFiles: 2,
      otherFiles: 0,
    })
  })

  it('leaves a dirty working tree exactly as it was', () => {
    const dir = makeRepo(d => write(d, 'README.md', 'Upstream title\n\nBody\n'))
    write(dir, 'untracked.txt', 'not committed\n')
    write(dir, 'new/a.txt', 'a1 dirty\na2\na3\n')
    git(dir, 'add', 'new/a.txt')
    write(dir, 'new/b.txt', 'b1 unstaged\nb2\nb3\n')
    const before = snapshot(dir)
    const { code } = check(dir)
    expect(code).toBe(1)
    expect(snapshot(dir)).toBe(before)
    expect(readFileSync(join(dir, 'new/b.txt'), 'utf-8')).toBe('b1 unstaged\nb2\nb3\n')
  })

  it('--base uses the given merge base', () => {
    const dir = makeRepo(d => write(d, 'old/a.txt', 'a1\na2 upstream\na3\n'))
    const computed = check(dir).report
    const given = check(dir, 'upstream-tags/v1.0.0', ['--base', 'base']).report
    expect(given.mergeBaseGiven).toBe(true)
    expect(given.mergeBase).toBe(git(dir, 'rev-parse', 'base').trim())
    expect(given.mergeBase).toBe(computed.mergeBase)
    expect(given.tree).toBe(computed.tree)
    // With the upstream commit itself as the base, the upstream side has no changes: same tree as HEAD.
    const self = check(dir, 'upstream-tags/v1.0.0', ['--base=upstream-tags/v1.0.0']).report
    expect(self.tree).toBe(git(dir, 'rev-parse', 'HEAD^{tree}').trim())
  })

  it('--json prints valid JSON with the same numbers as the summary line', () => {
    const dir = makeRepo(d => {
      write(d, 'README.md', 'Upstream title\n\nBody\n')
      write(d, 'gone/new.txt', 'x\n')
    })
    const json = runScript(dir, ['upstream-tags/v1.0.0', '--json'])
    const report = JSON.parse(json.stdout) as CheckReport
    expect(report).toMatchObject({ conflicts: 1, atOldPaths: 0, removedPathsReAdded: 1 })
    expect(report.upstreamCommit).toBe(git(dir, 'rev-parse', 'upstream-tags/v1.0.0^{commit}').trim())
    expect(report.head).toBe(git(dir, 'rev-parse', 'HEAD').trim())
    expect(report.settings).toMatchObject({ 'merge.directoryRenames': 'true', 'merge.renameLimit': '0', 'diff.renameLimit': '0' })
    expect(typeof report.durationMs).toBe('number')
  })

  it('after the merge is done, the check of the same tag is clean (exit 0)', () => {
    const dir = makeRepo(d => {
      write(d, 'old/a.txt', 'a1\na2 upstream\na3\n')
      write(d, 'old/added.txt', 'added\n')
    })
    git(dir, '-c', 'merge.directoryRenames=true', 'merge', '-q', '--no-ff', '--no-edit', 'upstream-tags/v1.0.0')
    expect(git(dir, 'rev-parse', 'HEAD^2').trim()).toBe(git(dir, 'rev-parse', 'upstream-tags/v1.0.0^{commit}').trim())
    const { code, report } = check(dir)
    expect(code).toBe(0)
    expect([report.conflicts, report.atOldPaths, report.removedPathsReAdded]).toEqual([0, 0, 0])
  })

  it('works from a subfolder of the repository', () => {
    const dir = makeRepo(d => write(d, 'old/a.txt', 'a1\na2 upstream\na3\n'))
    const result = runScript(join(dir, 'new'), ['upstream-tags/v1.0.0'])
    expect(result.code).toBe(0)
  })
})

describe('upstream merge check errors (exit code 2)', () => {
  const dir = makeRepo(() => {})

  it('a missing upstream ref names the commands to add the remote and fetch the tags', () => {
    const before = snapshot(dir)
    const result = runScript(dir, ['upstream-tags/v9.9.9'])
    expect(result.code).toBe(2)
    expect(result.stderr).toContain('"upstream-tags/v9.9.9" is not a commit')
    expect(result.stderr).toContain('git remote add upstream https://github.com/craft-ai-agents/craft-agents-oss.git')
    expect(result.stderr).toContain("git fetch --no-tags upstream '+refs/tags/*:refs/tags/upstream-tags/*'")
    expect(snapshot(dir)).toBe(before)
  })

  it('with an upstream remote, a missing ref names only the fetch command', () => {
    const withRemote = makeRepo(() => {}, { remote: true })
    const result = runScript(withRemote, ['upstream-tags/v9.9.9'])
    expect(result.code).toBe(2)
    expect(result.stderr).not.toContain('git remote add')
    expect(result.stderr).toContain('git fetch --no-tags upstream')
  })

  it('a missing --base ref', () => {
    const result = runScript(dir, ['upstream-tags/v1.0.0', '--base', 'no-such-ref'])
    expect(result.code).toBe(2)
    expect(result.stderr).toContain('merge base "no-such-ref" is not a commit')
  })

  it('usage errors print the usage', () => {
    for (const args of [[], ['--nope'], ['a', 'b'], ['upstream-tags/v1.0.0', '--base'], ['--base', 'x', '--base', 'y', 'ref'], ['--json']]) {
      const result = runScript(dir, args)
      expect({ args, code: result.code }).toEqual({ args, code: 2 })
      expect(result.stderr).toContain('Usage: bun run upstream:check')
    }
  })

  it('--help prints the usage and exits 0', () => {
    const result = runScript(dir, ['--help'])
    expect(result.code).toBe(0)
    expect(result.stdout).toContain('Usage: bun run upstream:check')
  })

  it('outside a Git repository', () => {
    const plain = join(TEMP_ROOT, 'not-a-repo')
    mkdirSync(plain, { recursive: true })
    const result = runScript(plain, ['upstream-tags/v1.0.0'], { ...HERMETIC_ENV, GIT_CEILING_DIRECTORIES: TEMP_ROOT })
    expect(result.code).toBe(2)
    expect(result.stderr).toContain('not a git repository')
  })

  it('without docs/upstream-merges.md, or with a malformed one', () => {
    const noDoc = makeRepo(() => {})
    rmSync(join(noDoc, 'docs/upstream-merges.md'))
    const missing = runScript(noDoc, ['upstream-tags/v1.0.0'])
    expect(missing.code).toBe(2)
    expect(missing.stderr).toContain('docs/upstream-merges.md was not found')

    write(noDoc, 'docs/upstream-merges.md', MAP_DOC.replace('<!-- rename-map:end -->', ''))
    const malformed = runScript(noDoc, ['upstream-tags/v1.0.0'])
    expect(malformed.code).toBe(2)
    expect(malformed.stderr).toContain('rename-map:start')
    // the script read the edited working-tree file and changed nothing
    expect(git(noDoc, 'status', '--porcelain')).toBe(' M docs/upstream-merges.md\n')
  })

  it('unrelated histories are a Git error with Git\'s message', () => {
    const unrelated = makeRepo(() => {})
    git(unrelated, 'switch', '-q', '--orphan', 'other')
    write(unrelated, 'other.txt', 'x\n')
    git(unrelated, 'add', 'other.txt')
    git(unrelated, 'commit', '-q', '-m', 'unrelated')
    git(unrelated, 'switch', '-q', 'main')
    const result = runScript(unrelated, ['other'])
    expect(result.code).toBe(2)
    expect(result.stderr).toContain('git merge-tree failed')
    expect(result.stderr).toContain('unrelated histories')
  })

  it('refuses Git older than 2.38, naming the version it found (stubbed git --version)', () => {
    const stubDir = join(TEMP_ROOT, 'old-git')
    createFakeCommand(stubDir, 'git', 'console.log("git version 2.37.1")\n')
    const result = runScript(dir, ['upstream-tags/v1.0.0'], withPathFirst(HERMETIC_ENV, stubDir))
    expect(result.code).toBe(2)
    expect(result.stderr).toContain('needs Git 2.38 or newer')
    expect(result.stderr).toContain('found Git 2.37.1')
  }, FAKE_COMMAND_SETUP_MS)

  it('refuses a Git whose merge-tree has no -X, which the rename threshold needs (stubbed git)', () => {
    const stubDir = join(TEMP_ROOT, 'git-without-x')
    // Git 2.41's merge-tree usage: no -X line. Everything else goes to the real git, which UPSTREAM_TEST_REAL_GIT names.
    createFakeCommand(stubDir, 'git', [
      'const args = process.argv.slice(2)',
      'if (args[0] === "--version") { console.log("git version 2.41.0"); process.exit(0) }',
      'if (args[0] === "merge-tree" && args[1] === "-h") {',
      '  console.error("usage: git merge-tree [--write-tree] [<options>] <branch1> <branch2>")',
      '  console.error("    --[no-]merge-base <commit>")',
      '  process.exit(129)',
      '}',
      'const real = Bun.spawnSync([process.env.UPSTREAM_TEST_REAL_GIT, ...args], { stdin: "inherit", stdout: "inherit", stderr: "inherit" })',
      'process.exit(real.exitCode ?? 1)',
      '',
    ].join('\n'))
    const env = { ...withPathFirst(HERMETIC_ENV, stubDir), UPSTREAM_TEST_REAL_GIT: Bun.which('git')! }
    const result = runScript(dir, ['upstream-tags/v1.0.0'], env)
    expect(result.code).toBe(2)
    expect(result.stderr).toContain('merge-tree has -X (Git 2.42 or newer)')
  }, FAKE_COMMAND_SETUP_MS)
})

describe('upstream merge check helpers', () => {
  it('parses Git versions from every platform', () => {
    expect(parseGitVersion('git version 2.43.0\n')).toEqual([2, 43, 0])
    expect(parseGitVersion('git version 2.39.3 (Apple Git-145)')).toEqual([2, 39, 3])
    expect(parseGitVersion('git version 2.45.1.windows.1')).toEqual([2, 45, 1])
    expect(parseGitVersion('git version 3.0')).toEqual([3, 0, 0])
    expect(parseGitVersion('not git')).toBeNull()
    expect(assertGitVersion('git version 2.38.0')).toEqual([2, 38, 0])
    expect(assertGitVersion('git version 3.1.0')).toEqual([3, 1, 0])
    expect(() => assertGitVersion('git version 2.37.9')).toThrow('found Git 2.37.9')
    expect(() => assertGitVersion('git version 1.99.0')).toThrow('found Git 1.99.0')
    expect(() => assertGitVersion('hello')).toThrow('Could not read the Git version')
  })

  it('parses arguments', () => {
    expect(parseArgs(['upstream-tags/v0.16.2'])).toEqual({ upstreamRef: 'upstream-tags/v0.16.2', base: undefined, json: false })
    expect(parseArgs(['--json', 'x', '--base', 'y'])).toEqual({ upstreamRef: 'x', base: 'y', json: true })
    expect(parseArgs(['x', '--base=y'])).toEqual({ upstreamRef: 'x', base: 'y', json: false })
    expect(parseArgs(['-h'])).toBe('help')
    expect(() => parseArgs([])).toThrow('Name the upstream ref')
    expect(() => parseArgs(['x', '--base='])).toThrow('--base needs a ref')
    expect(() => parseArgs(['x', '--base', '--json'])).toThrow('Not a valid ref')
    expect(() => parseArgs(['x\ny'])).toThrow('Not a valid ref')
  })

  it('parses the rename map and the removed paths, with CRLF line endings too', () => {
    const map = parseMergeMap(MAP_DOC)
    expect(map.renames).toEqual([{ oldPath: 'old/', newPath: 'new/', since: 'abc1234', issue: 'test move' }])
    expect(map.removed.map(r => r.path)).toEqual(['gone/', 'Dockerfile.server'])
    expect(parseMergeMap(MAP_DOC.replace(/\n/g, '\r\n'))).toEqual(map)
  })

  it('rejects malformed maps', () => {
    const bad = (from: string, to: string) => () => parseMergeMap(MAP_DOC.replace(from, to))
    expect(bad('<!-- removed-paths:start -->', '')).toThrow('removed-paths:start')
    expect(bad('| `old/` | `new/` | `abc1234` | test move |', '')).toThrow('the rename map has no rows')
    expect(bad('| `old/` | `new/` | `abc1234` | test move |', '| `old/` | `new/` | `abc1234` |')).toThrow('expected 4 columns')
    expect(bad('`old/` | `new/`', '`old\\dir/` | `new/`')).toThrow('use forward slashes')
    expect(bad('`old/` | `new/`', '`/old/` | `new/`')).toThrow('relative to the repository root')
    expect(bad('`old/` | `new/`', '`../old/` | `new/`')).toThrow('relative to the repository root')
    expect(bad('`old/` | `new/`', '`old/` | `new`')).toThrow('both be folders')
    expect(bad('| `old/` | `new/` | `abc1234` | test move |', '| `old/` | `new/` | `abc1234` | test move |\n| `old/` | `other/` | x | y |')).toThrow('mapped twice')
    expect(bad('| `old/` | `new/` | `abc1234` | test move |', 'not a table row')).toThrow('not a table row')
    expect(bad('<!-- rename-map:start -->', '<!-- rename-map:start -->\n<!-- rename-map:start -->')).toThrow('more than one')
  })

  it('matches prefixes on folder boundaries and prefers the longest rename', () => {
    expect(underPrefix('apps/electron/src/renderer/App.tsx', 'apps/electron/src/renderer/')).toBe(true)
    expect(underPrefix('apps/electron/src/renderer-extra/App.tsx', 'apps/electron/src/renderer/')).toBe(false)
    expect(underPrefix('Dockerfile.server', 'Dockerfile.server')).toBe(true)
    expect(underPrefix('Dockerfile.server.bak', 'Dockerfile.server')).toBe(false)
    expect(underPrefix('apps/webui/x', 'apps/webui')).toBe(true)
    const renames = [
      { oldPath: 'a/', newPath: 'x/', since: '', issue: '' },
      { oldPath: 'a/b/', newPath: 'y/', since: '', issue: '' },
    ]
    expect(renameFor('a/b/c.ts', renames)?.newPath).toBe('y/')
    expect(renameFor('a/c.ts', renames)?.newPath).toBe('x/')
    expect(renameFor('b/c.ts', renames)).toBeUndefined()
    expect(removedFor('gone/x', parseMergeMap(MAP_DOC).removed)?.path).toBe('gone/')
  })

  it('parses merge-tree -z output and classifies conflicts', () => {
    const tree = 'a'.repeat(40)
    const out = [
      tree, 'README.md', 'old/x.ts', 'gone/y.ts', 'pkg/package.json', 'packages/a/src/z.ts', '',
      '1', 'README.md', 'Auto-merging', 'Auto-merging README.md\n',
      '1', 'README.md', 'CONFLICT (contents)', 'CONFLICT (content): Merge conflict in README.md\n',
      '1', 'old/x.ts', 'CONFLICT (modify/delete)', 'CONFLICT (modify/delete): old/x.ts deleted in HEAD and modified in up.\n',
      '1', 'gone/y.ts', 'CONFLICT (modify/delete)', 'CONFLICT (modify/delete): gone/y.ts deleted in HEAD and modified in up.\n',
      '1', 'pkg/package.json', 'CONFLICT (contents)', 'CONFLICT (content): Merge conflict in pkg/package.json\n',
      '1', 'packages/a/src/z.ts', 'CONFLICT (contents)', 'CONFLICT (add/add): Merge conflict in packages/a/src/z.ts\n',
      '2', 'old/n.ts', 'new/n.ts', 'Path updated due to directory rename', 'Path updated: old/n.ts added in up inside a directory that was renamed in HEAD; moving it to new/n.ts.\n',
      '',
    ].join('\0')
    const parsed = parseMergeTreeZ(out)
    expect(parsed.tree).toBe(tree)
    expect(parsed.conflictedPaths).toEqual(['README.md', 'old/x.ts', 'gone/y.ts', 'pkg/package.json', 'packages/a/src/z.ts'])
    expect(parsed.messages).toHaveLength(7)
    expect(parsed.messages[6]!.paths).toEqual(['old/n.ts', 'new/n.ts'])
    expect(parsed.messages.map(conflictKind)).toEqual(['other', 'content', 'modify/delete', 'modify/delete', 'content', 'add/add', 'other'])
    const map = parseMergeMap(MAP_DOC)
    expect(classifyConflicts(parsed, map)).toEqual([
      { path: 'README.md', kind: 'content', area: 'other' },
      { path: 'old/x.ts', kind: 'modify/delete', location: 'old-path' },
      { path: 'gone/y.ts', kind: 'modify/delete', location: 'removed-path' },
      { path: 'pkg/package.json', kind: 'content', area: 'versions' },
      { path: 'packages/a/src/z.ts', kind: 'add/add' },
    ])
    expect(() => parseMergeTreeZ('not a tree id\0')).toThrow('Unexpected git merge-tree output')
  })

  it('sorts files into areas', () => {
    expect(contentArea('packages/app-ui/src/renderer/App.tsx')).toEqual({ area: 'source', folder: 'packages/app-ui/src' })
    expect(contentArea('apps/electron/src/main/index.ts')).toEqual({ area: 'source', folder: 'apps/electron/src' })
    expect(contentArea('packages/shared/tests/models-pi.test.ts')).toEqual({ area: 'other' })
    expect(contentArea('package.json')).toEqual({ area: 'versions' })
    expect(contentArea('packages/ui/package.json')).toEqual({ area: 'versions' })
    expect(contentArea('bun.lock')).toEqual({ area: 'versions' })
    expect(contentArea('scripts/build/common.ts')).toEqual({ area: 'other' })
  })

  it('exit code is 0 only when all three counts are 0', () => {
    expect(exitCodeFor({ conflicts: 0, atOldPaths: 0, removedPathsReAdded: 0 })).toBe(0)
    expect(exitCodeFor({ conflicts: 1, atOldPaths: 0, removedPathsReAdded: 0 })).toBe(1)
    expect(exitCodeFor({ conflicts: 0, atOldPaths: 1, removedPathsReAdded: 0 })).toBe(1)
    expect(exitCodeFor({ conflicts: 0, atOldPaths: 0, removedPathsReAdded: 1 })).toBe(1)
  })
})

describe("this repository's docs/upstream-merges.md", () => {
  const doc = readFileSync(join(REPO_ROOT, 'docs/upstream-merges.md'), 'utf-8')
  const map = parseMergeMap(doc)

  it('maps the three folders the app UI move (cc05c931) took to packages/app-ui', () => {
    for (const part of ['renderer', 'shared', 'transport']) {
      expect(map.renames).toContainEqual({
        oldPath: `apps/electron/src/${part}/`,
        newPath: `packages/app-ui/src/${part}/`,
        since: 'cc05c931',
        issue: 'folder reorganisation',
      })
    }
  })

  it('every new path of the rename map exists and no old path does', () => {
    for (const row of map.renames) {
      expect({ path: row.newPath, exists: existsSync(join(REPO_ROOT, row.newPath)) }).toEqual({ path: row.newPath, exists: true })
      expect({ path: row.oldPath, exists: existsSync(join(REPO_ROOT, row.oldPath)) }).toEqual({ path: row.oldPath, exists: false })
    }
  })

  it('lists every removed path that desktop-only-scope.test.ts guards, plus the removed locale files, and none of them exists', () => {
    const removed = map.removed.map(r => r.path.replace(/\/$/, ''))
    const scope = readFileSync(join(REPO_ROOT, 'scripts/__tests__/desktop-only-scope.test.ts'), 'utf-8')
    const guarded = [...scope.slice(scope.indexOf('for (const p of ['), scope.indexOf(']) {')).matchAll(/'([^']+)'/g)].map(m => m[1]!)
    expect(guarded.length).toBe(9)
    for (const path of guarded) expect(removed).toContain(path)
    for (const locale of ['de', 'es', 'hu', 'ja', 'pl', 'zh-Hans']) expect(removed).toContain(`packages/shared/src/i18n/locales/${locale}.json`)
    for (const path of removed) expect({ path, exists: existsSync(join(REPO_ROOT, path)) }).toEqual({ path, exists: false })
  })

  it('documents the Git settings, the procedure and the conflict rules', () => {
    for (const text of [
      'merge.directoryRenames=true',
      'merge.renameLimit=0',
      'diff.renameLimit=0',
      'merge.conflictStyle=zdiff3',
      'merge --no-ff -X find-renames=20%',
      "git fetch --no-tags upstream '+refs/tags/*:refs/tags/upstream-tags/*'",
      'bun run upstream:check',
      '## Procedure',
      '## Conflict rules',
      'git revert -m 1',
    ]) {
      expect(doc).toContain(text)
    }
  })

  it('the root package.json runs the script as upstream:check', () => {
    const pkg = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf-8')) as { scripts: Record<string, string> }
    expect(pkg.scripts['upstream:check']).toBe('bun run scripts/upstream-merge-check.ts')
  })
})
