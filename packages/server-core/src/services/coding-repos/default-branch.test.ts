/** #2305: the default branch of a repository gets another name at its Git server, or another branch takes its place. Real Git, with a bare repository as server. */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { RenamedBranch } from '../../threads/renamed-branch'
import { ThreadWorktrees } from '../../threads/worktrees'
import { onDefaultBranchRenamed } from './default-branch'
import { resolveBase } from './worktree'

let dir: string
let server: string
let clone: string
let heard: RenamedBranch[]
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=Mia', '-c', 'user.email=mia@acme.test', ...args], { cwd, encoding: 'utf8' }).trim()
const head = () => git(clone, 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD')

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'default-branch-')))
  server = join(dir, 'server.git')
  const first = join(dir, 'first')
  clone = join(dir, 'clone')
  execFileSync('git', ['init', '-q', '--bare', '-b', 'master', server])
  execFileSync('git', ['init', '-q', '-b', 'master', first])
  git(first, 'commit', '-q', '--allow-empty', '-m', 'first')
  git(first, 'branch', 'release')
  git(first, 'push', '-q', server, 'master', 'release')
  execFileSync('git', ['clone', '-q', server, clone])
  heard = []
  onDefaultBranchRenamed(renamed => { heard.push(renamed) })
})
afterEach(() => {
  onDefaultBranchRenamed(null)
  rmSync(dir, { recursive: true, force: true })
})

/** As a Git host does it: the branch is called `main` from now on, and a commit follows. */
function renameAtServer(): string {
  git(server, 'branch', '-m', 'master', 'main')
  const next = git(server, 'commit-tree', '-p', 'main', '-m', 'after the change', 'main^{tree}')
  git(server, 'update-ref', 'refs/heads/main', next)
  return next
}

describe('what new work starts from (resolveBase)', () => {
  it('the branch of before is gone: the one of now, with its newest commit, and whoever keeps the name hears of it once', async () => {
    // what the person has open is not what it starts from
    git(clone, 'switch', '-q', '-c', 'mine')
    const newest = renameAtServer()
    expect(await resolveBase(clone)).toBe('origin/main')
    expect([head(), git(clone, 'rev-parse', 'origin/main')]).toEqual(['origin/main', newest])
    expect(heard).toEqual([{ checkout: clone, was: 'master', now: 'main' }])
    expect(await resolveBase(clone)).toBe('origin/main')
    expect(heard).toHaveLength(1)
    // the branches of a person are theirs
    expect(git(clone, 'branch', '--format=%(refname:short)').split('\n')).toEqual(['master', 'mine'])
  })

  it('also when a fetch took the remote branch of before away', async () => {
    git(clone, 'switch', '-q', '-c', 'mine')
    renameAtServer()
    git(clone, 'fetch', '-q', '--prune', 'origin')
    expect(await resolveBase(clone)).toBe('origin/main')
  })

  it('a clone without origin/HEAD takes the default branch of its server, and says nothing of a branch that never was it', async () => {
    git(clone, 'remote', 'set-head', 'origin', '--delete')
    git(server, 'branch', '-m', 'master', 'trunk')
    expect(await resolveBase(clone)).toBe('origin/trunk')
    expect(heard).toEqual([])
  })

  it('stays with the branch of before while that is there, and while the server does not answer', async () => {
    git(server, 'branch', 'main', 'master')
    git(server, 'symbolic-ref', 'HEAD', 'refs/heads/main')
    expect(await resolveBase(clone)).toBe('origin/master')
    renameSync(server, `${server}.away`)
    expect(await resolveBase(clone)).toBe('origin/master')
    expect([head(), heard]).toEqual(['origin/master', []])
  })

  it('a fetch that fails for another reason says nothing of the branch', async () => {
    git(server, 'branch', 'main', 'master')
    git(server, 'symbolic-ref', 'HEAD', 'refs/heads/main')
    // another program of this computer holds it just now
    mkdirSync(join(clone, '.git/refs/remotes/origin'), { recursive: true })
    writeFileSync(join(clone, '.git/refs/remotes/origin/master.lock'), '')
    git(server, 'update-ref', 'refs/heads/master', git(server, 'commit-tree', '-p', 'master', '-m', 'next', 'master^{tree}'))
    expect([await resolveBase(clone), heard]).toEqual(['origin/master', []])
  })

  it('a branch that is gone while the server has no default branch any more: as before', async () => {
    git(server, 'update-ref', '-d', 'refs/heads/master')
    expect(await resolveBase(clone)).toBe('origin/master')
    expect(heard).toEqual([])
  })
})

describe('a thread and a project that lead to the branch of before', () => {
  const worktrees = () => new ThreadWorktrees({ base: join(dir, 'worktrees'), hooksBase: join(dir, 'hooks') })

  it('Update from base takes what came into the branch of now, and a start from a named base too', async () => {
    const place = await worktrees().prepare({ projectId: 'p', threadId: 'thr_11111111aaaa', title: 'Voucher', folder: clone })
    if (place.kind !== 'worktree') throw new Error('expected a worktree')
    expect(place.base).toBe('origin/master')
    const newest = renameAtServer()
    expect(await worktrees().updateFromBase({ worktree: place.worktree, base: place.base }, { GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@acme.test', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@acme.test' })).toEqual({ outcome: 'merged' })
    expect(git(place.worktree, 'merge-base', 'HEAD', newest)).toBe(newest)
    expect(heard).toEqual([{ checkout: clone, was: 'master', now: 'main' }])
  })

  it('a named base that is the default one follows it; another one that is gone is said, and not replaced', async () => {
    renameAtServer()
    git(server, 'branch', '-D', 'release')
    git(clone, 'update-ref', '-d', 'refs/remotes/origin/release')
    await expect(worktrees().namedBase(clone, 'release')).rejects.toThrow('The base branch "release" is not in')
    expect([await worktrees().namedBase(clone, 'master'), heard.length]).toEqual(['origin/main', 1])
  })
})
