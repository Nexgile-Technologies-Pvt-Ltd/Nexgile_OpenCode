/** The branch and the commit of a folder, read from git's files as git itself says them (SHW-2). */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gitStateOf, rememberedGitState } from '../git-state.ts'

let root = ''
let repo = ''
const git = (cwd: string, ...args: string[]): string => {
  const done = Bun.spawnSync(['git', '-c', 'user.name=T', '-c', 'user.email=t@example.test', '-c', 'commit.gpgsign=false', ...args], { cwd })
  if (done.exitCode !== 0) throw new Error(`git ${args.join(' ')}: ${done.stderr.toString()}`)
  return done.stdout.toString().trim()
}
const commit = (cwd: string): string => {
  git(cwd, 'commit', '--allow-empty', '-m', 'x')
  return git(cwd, 'rev-parse', 'HEAD')
}

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'git-state-'))
  repo = join(root, 'repo')
  mkdirSync(join(repo, 'app', 'src'), { recursive: true })
  git(repo, 'init', '-b', 'main')
})
afterAll(() => rmSync(root, { recursive: true, force: true }))

describe('the state of a folder', () => {
  it('is what git says, also below the top, after a pack and in a worktree', () => {
    const first = commit(repo)
    expect(gitStateOf(repo)).toEqual({ branch: 'main', commit: first })
    expect(gitStateOf(join(repo, 'app', 'src'))).toEqual({ branch: 'main', commit: first })
    git(repo, 'checkout', '-b', 'feat/größe-🧪')
    git(repo, 'pack-refs', '--all')
    expect(gitStateOf(repo)).toEqual({ branch: 'feat/größe-🧪', commit: first })
    const second = commit(repo)
    expect(gitStateOf(repo)).toEqual({ branch: 'feat/größe-🧪', commit: second })
    const tree = join(root, 'tree')
    git(repo, 'worktree', 'add', '-b', 'voucher-total', tree)
    const third = commit(tree)
    expect(gitStateOf(tree)).toEqual({ branch: 'voucher-total', commit: third })
    expect(gitStateOf(repo)?.commit).toBe(second)
    git(tree, 'pack-refs', '--all')
    expect(gitStateOf(tree)).toEqual({ branch: 'voucher-total', commit: third })
    git(repo, 'checkout', '--detach', first)
    expect(gitStateOf(repo)).toEqual({ branch: null, commit: first })
  })

  it('is nothing without a repository, before the first commit, and for files that only look like one', () => {
    const plain = join(root, 'plain')
    mkdirSync(plain)
    expect(gitStateOf(plain)).toBeNull()
    expect(gitStateOf(join(root, 'not-there'))).toBeNull()
    const empty = join(root, 'empty')
    mkdirSync(empty)
    git(empty, 'init', '-b', 'main')
    expect(gitStateOf(empty)).toBeNull()
    const made = (name: string, head: string, more: Record<string, string> = {}): string => {
      const dir = join(root, name)
      mkdirSync(join(dir, '.git', 'refs', 'heads'), { recursive: true })
      writeFileSync(join(dir, '.git', 'HEAD'), head)
      for (const [path, text] of Object.entries(more)) writeFileSync(join(dir, '.git', path), text)
      return dir
    }
    const at = 'a'.repeat(40)
    expect(gitStateOf(made('up', 'ref: refs/heads/../../../secret', { secret: at }))).toBeNull()
    // Windows has no file of this name
    if (process.platform !== 'win32') expect(gitStateOf(made('markup', 'ref: refs/heads/<b>', { 'refs/heads/<b>': at }))).toBeNull()
    expect(gitStateOf(made('lines', `ref: refs/heads/a\r\nx: y`, {}))).toBeNull()
    expect(gitStateOf(made('no-commit', 'ref: refs/heads/a', { 'refs/heads/a': 'hello' }))).toBeNull()
    const dir = join(root, 'elsewhere')
    mkdirSync(dir)
    writeFileSync(join(dir, '.git'), 'no gitdir here')
    expect(gitStateOf(dir)).toBeNull()
    symlinkSync(join(repo, '.git'), join(plain, '.git'))
    expect(gitStateOf(plain)?.commit).toMatch(/^[0-9a-f]{40}$/)
  })

  it('is remembered for two seconds', () => {
    let now = 0
    const of = rememberedGitState(() => now)
    git(repo, 'checkout', 'main')
    const before = of(repo)
    const next = commit(repo)
    now = 1_999
    expect(of(repo)).toEqual(before)
    now = 2_000
    expect(of(repo)?.commit).toBe(next)
  })
})
