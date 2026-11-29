/**
 * RUN-05: a thread worktree in `<config>/worktrees` is trusted only while the checkout it was made from is, so
 * untrusting a repository reaches its threads' worktrees too. A folder there that is not a worktree, or whose
 * links to its checkout disagree, is not trusted; the rest of the config folder stays trusted.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { addTrustedFolder, isFolderTrusted, removeTrustedFolder, resolveConfigDir, setConfigFolderTrustRule } from '@nexgile/shared/config'
import { checkoutOfWorktree, worktreeTrustRule } from '../worktree-trust.ts'
import { git, repoAt, restoreTrustedFolders, saveTrustedFolders, untrustAllIn } from './fixtures.ts'

const posix = process.platform !== 'win32'
let base: string
let saved: string[]

beforeAll(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'worktree-trust-')))
  saved = saveTrustedFolders()
})
afterEach(() => {
  setConfigFolderTrustRule(null)
  untrustAllIn(base)
})
afterAll(() => {
  restoreTrustedFolders(saved)
  rmSync(base, { recursive: true, force: true })
})

describe.skipIf(!posix)('worktreeTrustRule', () => {
  it('a worktree follows its checkout; the rest of the config folder stays trusted', () => {
    const configDir = join(base, 'config')
    const app = repoAt(join(base, 'workspace', 'acme', 'app'), { 'README.md': '# app\n' })
    const wt = join(configDir, 'worktrees', 'thread-app-0123abcd')
    mkdirSync(join(configDir, 'worktrees'), { recursive: true })
    git(app, 'worktree', 'add', '-q', '-b', 'nexgile/thread-x/one', wt)
    expect(checkoutOfWorktree(wt)).toBe(app)
    const rule = worktreeTrustRule(configDir)
    expect(rule(wt)).toBe(false)
    expect(rule(join(wt, 'src', 'deep'))).toBe(false)
    addTrustedFolder(app)
    expect(rule(wt)).toBe(true)
    expect(rule(join(wt, 'src', 'deep'))).toBe(true)
    removeTrustedFolder(app)
    expect(rule(wt)).toBe(false)
    // Outside the worktrees folder, and the folder itself: as before
    expect(rule(configDir)).toBe(true)
    expect(rule(join(configDir, 'workspaces', 'w1'))).toBe(true)
    expect(rule(join(configDir, 'worktrees'))).toBe(true)
  })

  it('a folder that is not a worktree, or whose links disagree, is not trusted', () => {
    const configDir = join(base, 'config2')
    const app = repoAt(join(base, 'workspace', 'acme', 'app2'), { 'README.md': '# app\n' })
    const other = repoAt(join(base, 'workspace', 'acme', 'trusted'), { 'README.md': '# other\n' })
    addTrustedFolder(app)
    addTrustedFolder(other)
    const rule = worktreeTrustRule(configDir)
    const plain = join(configDir, 'worktrees', 'plain')
    mkdirSync(plain, { recursive: true })
    expect(rule(plain)).toBe(false)
    // A clone (a `.git` folder, not a file) is no worktree
    const clone = join(configDir, 'worktrees', 'clone')
    git(base, 'clone', '-q', app, clone)
    expect(rule(clone)).toBe(false)
    // An untrusted repository's worktree whose `.git` file was rewritten to name a trusted checkout's worktree
    const untrusted = repoAt(join(base, 'workspace', 'acme', 'untrusted'), { 'README.md': '# u\n' })
    const theirs = join(configDir, 'worktrees', 'thread-trusted-1')
    git(other, 'worktree', 'add', '-q', '-b', 'b1', theirs)
    const mine = join(configDir, 'worktrees', 'thread-untrusted-1')
    git(untrusted, 'worktree', 'add', '-q', '-b', 'b2', mine)
    expect(rule(mine)).toBe(false)
    expect(rule(theirs)).toBe(true)
    writeFileSync(join(mine, '.git'), `gitdir: ${join(other, '.git', 'worktrees', 'thread-trusted-1')}\n`)
    expect(checkoutOfWorktree(mine)).toBeNull()
    expect(rule(mine)).toBe(false)
    writeFileSync(join(mine, '.git'), 'not a pointer\n')
    expect(rule(mine)).toBe(false)
  })

  it('installed, isFolderTrusted reads it for the app folder\'s worktrees only', () => {
    const configDir = resolveConfigDir()
    const app = repoAt(join(base, 'workspace', 'acme', 'app3'), { 'README.md': '# app\n' })
    const wt = join(configDir, 'worktrees', `thread-app3-${process.pid}`)
    mkdirSync(join(configDir, 'worktrees'), { recursive: true })
    git(app, 'worktree', 'add', '-q', '-b', 'b3', wt)
    try {
      expect(isFolderTrusted(wt)).toBe(true) // the desktop rule: inside the app's folder
      setConfigFolderTrustRule(worktreeTrustRule(configDir))
      expect(isFolderTrusted(wt)).toBe(false)
      expect(isFolderTrusted(configDir)).toBe(true)
      addTrustedFolder(app)
      expect(isFolderTrusted(wt)).toBe(true)
      setConfigFolderTrustRule(null)
      removeTrustedFolder(app)
      expect(isFolderTrusted(wt)).toBe(true)
    } finally {
      git(app, 'worktree', 'remove', '--force', wt)
    }
  })
})
