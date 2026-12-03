/**
 * RUN-16: the git folders a commit writes outside its working directory (`gitWriteFolders`), with real repositories:
 * the top of a checkout (nothing: `.git` is inside), a subfolder (the top's `.git`), a linked worktree (its own git
 * folder and the repository's), a submodule-style `.git` file, a folder in no repository and a broken `.git` file.
 */
import { afterAll, describe, expect, it } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { gitWriteFolders } from '../git-folders.ts'

// The real path by the OS's own rules: on Windows the temp folder holds a short name (RUNNER~1) that git expands
const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'run16-git-folders-')))
afterAll(() => rmSync(base, { recursive: true, force: true }))

const env = { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: base, GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com' }
function git(cwd: string, ...args: string[]) {
  const r = spawnSync('git', args, { cwd, env, encoding: 'utf8' })
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`)
  return r.stdout.trim()
}

const hasGit = spawnSync('git', ['--version']).status === 0

describe.skipIf(!hasGit)('gitWriteFolders', () => {
  const repo = join(base, 'repo')
  mkdirSync(join(repo, 'src', 'deep'), { recursive: true })
  if (hasGit) {
    git(repo, 'init', '-q', '-b', 'main')
    writeFileSync(join(repo, 'src', 'a.txt'), 'a\n')
    git(repo, 'add', '.')
    git(repo, 'commit', '-q', '-m', 'one')
  }

  it('the top of a checkout needs nothing more (its .git is inside)', () => {
    expect(gitWriteFolders(repo)).toEqual([])
  })

  it('a subfolder needs the top\'s .git folder', () => {
    expect(gitWriteFolders(join(repo, 'src', 'deep'))).toEqual([join(repo, '.git')])
  })

  it('a linked worktree needs its own git folder and the repository\'s', () => {
    const wt = join(base, 'config', 'worktrees', 'thread-repo-1234')
    git(repo, 'worktree', 'add', '-q', '-b', 'nexgile/thread', wt)
    expect(gitWriteFolders(wt)).toEqual([join(repo, '.git', 'worktrees', 'thread-repo-1234'), join(repo, '.git')])
    // From a subfolder of the worktree: the same two
    mkdirSync(join(wt, 'src', 'deep'), { recursive: true })
    expect(gitWriteFolders(join(wt, 'src', 'deep'))).toEqual([join(repo, '.git', 'worktrees', 'thread-repo-1234'), join(repo, '.git')])
    // And a commit there works with exactly those writable (checked in the sandbox test); the folders exist
    // resolve(): git on Windows writes the path with / (C:/Users/...)
    expect(resolve(git(wt, 'rev-parse', '--git-common-dir'))).toBe(join(repo, '.git'))
  })

  it('a .git file without commondir (a submodule\'s) needs only its folder', () => {
    const modules = join(base, 'super', '.git', 'modules', 'sub')
    mkdirSync(modules, { recursive: true })
    const sub = join(base, 'super', 'sub')
    mkdirSync(sub, { recursive: true })
    writeFileSync(join(sub, '.git'), 'gitdir: ../.git/modules/sub\n')
    expect(gitWriteFolders(sub)).toEqual([modules])
  })

  it('nothing for a folder in no repository, a broken .git file or one naming a missing folder', () => {
    const plain = mkdtempSync(join(tmpdir(), 'run16-plain-'))
    try {
      expect(gitWriteFolders(plain)).toEqual([])
      writeFileSync(join(plain, '.git'), 'not a gitdir line\n')
      expect(gitWriteFolders(plain)).toEqual([])
      writeFileSync(join(plain, '.git'), 'gitdir: /nonexistent/run16/gitdir\n')
      expect(gitWriteFolders(plain)).toEqual([])
    } finally {
      rmSync(plain, { recursive: true, force: true })
    }
  })
})
