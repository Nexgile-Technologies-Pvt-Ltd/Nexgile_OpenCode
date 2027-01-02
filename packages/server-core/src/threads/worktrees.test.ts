/**
 * THR-05 (#146): a worktree per thread, against real git repositories.
 *
 * - Two threads edit the same file without conflict in the person's checkout.
 * - Branch and path names match `nexgile/thread-<project8>/<slug>` and
 *   `~/.nexgile-opencode/worktrees/thread-<repo>-<thread8>`.
 * - A worktree with an unpushed commit is not removed when the thread is resolved.
 * Plus: `.worktreeinclude`, the setup command, the `Nexgile-Thread:` trailer, the snapshot that
 * Reopen puts back, Update from base, and Max Worktrees.
 */

import { afterEach, beforeEach, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { hookStopOf } from '@nexgile/shared/git/hook-words'
import { getThreadReportCallbacks, forgetThreadSessions } from '@nexgile/shared/agent'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getThreadCommandEnv } from '@nexgile/shared/agent'
import { CO_AUTHOR_SETTING, NO_COMMIT_SETTING } from '@nexgile/shared/git/person-git'
import { setExtraCommandEnv } from '@nexgile/shared/agent/extra-env'
import { createProject, loadProject, loadProjectById, updateProject } from '@nexgile/shared/projects'
import { appendProjectChatEntry, newThreadsId, readProjectChat, readThreadsIndex, updateThreads, type ThreadRecord } from '@nexgile/shared/threads'
import { threadState } from '@nexgile/shared/threads/state'
import { DEFAULT_THREADS_SETTINGS } from '@nexgile/shared/threads/settings'
import { threadBranch, threadIdKey, threadSlug, threadTrailer, threadWorktreeName, worktreeKeptText } from '@nexgile/shared/threads/worktrees'
import type { CreateSessionOptions } from '@nexgile/shared/protocol'
import type { SessionCompletionEvent } from '../sessions/SessionManager'
import { ThreadRunner, type ThreadRunnerSessions } from './runner'
import { folderChanges } from './verify'
import { chatHooks, setOwnGitEnv, setPersonInHooks, ThreadWorktrees } from './worktrees'
import { setWorktreeSubmodules } from '../services/coding-repos/worktree-submodules'

const sh = (cwd: string, args: string[], env: Record<string, string> = {}) =>
  execFileSync('git', args, { cwd, env: { ...process.env, ...env }, encoding: 'utf8' }).trim()

/** The setup command runs through the system shell: cmd.exe on Windows, sh elsewhere. */
const win = process.platform === 'win32'
// A test here runs git over a hundred times; each run takes ~60ms on Windows, a few ms elsewhere
if (win) setDefaultTimeout(30_000)

let dir: string
let repo: string
let origin: string
let base: string
let worktrees: ThreadWorktrees

function initRepo(): void {
  origin = join(dir, 'origin.git')
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin])
  repo = join(dir, 'shop')
  mkdirSync(repo)
  sh(repo, ['init', '-q', '-b', 'main'])
  sh(repo, ['config', 'user.email', 'dev@example.com'])
  sh(repo, ['config', 'user.name', 'Dev'])
  // Files come back byte for byte (Git for Windows checks out CRLF by default); worktrees share it
  sh(repo, ['config', 'core.autocrlf', 'false'])
  writeFileSync(join(repo, '.gitignore'), 'node_modules/\n.env\n*.log\n')
  writeFileSync(join(repo, 'app.ts'), 'export const a = 1\n')
  sh(repo, ['add', '.'])
  sh(repo, ['commit', '-qm', 'init'])
  sh(repo, ['remote', 'add', 'origin', origin])
  sh(repo, ['push', '-q', '-u', 'origin', 'main'])
  sh(repo, ['remote', 'set-head', 'origin', 'main'])
}

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'thr05-')))
  base = join(dir, 'home', '.nexgile', 'worktrees')
  worktrees = new ThreadWorktrees({ base, hooksBase: join(dir, 'home', '.nexgile', 'thread-hooks') })
  initRepo()
})

afterEach(async () => {
  // The runners leave their chats marked as threads: a later test file's chat 's1' would be one (DSK-13)
  forgetThreadSessions()
  // On Windows a git the code started can hold a file for a moment after the test (EBUSY)
  for (let attempt = 0; ; attempt++) {
    try {
      rmSync(dir, { recursive: true, force: true })
      return
    } catch (error) {
      if (attempt >= 30) throw error
      await Bun.sleep(100)
    }
  }
})

describe('names', () => {
  it('follows the branch and folder patterns', () => {
    expect(threadIdKey('proj_1a2b3c4d')).toBe('1a2b3c4d')
    expect(threadIdKey('thr_0123456789ab')).toBe('01234567')
    expect(threadIdKey('x')).toMatch(/^[0-9a-f]{8}$/)
    expect(threadSlug('Fix the Café login — now!')).toBe('fix-the-cafe-login-now')
    const health = { threadId: 'thr_9f8e7d6c5b4a', title: 'Add GET /health' }
    expect(threadBranch('proj_1a2b3c4d', health)).toBe('nexgile/thread-1a2b3c4d/add-get-health')
    expect(threadBranch('proj_1a2b3c4d', health, 2)).toBe('nexgile/thread-1a2b3c4d/add-get-health-2')
    // the hundredth thread of one title has a name of its own
    expect(threadBranch('proj_1a2b3c4d', health, 99)).toBe('nexgile/thread-1a2b3c4d/add-get-health-99')
    expect(threadBranch('proj_1a2b3c4d', health, 100)).toBe('nexgile/thread-1a2b3c4d/add-get-health-9f8e7d6c')
    expect(threadWorktreeName('My Shop', 'thr_0123456789ab')).toBe('thread-my-shop-01234567')
    expect(threadTrailer('proj_1a2b3c4d', 'thr_0123456789ab')).toBe('Nexgile-Thread: 1a2b3c4d/01234567')
    expect(worktreeKeptText({ worktreeKept: { reason: 'unpushed', unpushed: 2, at: 'now' }, branch: 'b' })).toEqual({
      key: 'threads.worktree.kept.unpushed', values: { count: 2, branch: 'b' },
    })
  })
})

describe('the branch of a thread whose title is not in Latin letters', () => {
  const branch = (title: string, branchWords?: string) => threadBranch('proj_1a2b3c4d', { threadId: 'thr_9f8e7d6c5b4a', title, ...(branchWords ? { branchWords } : {}) }).split('/').at(-1)

  it('has the English words that came with it', () => {
    expect(branch('商品案内ページを作る', 'Add product page')).toBe('add-product-page')
    expect(branch('إضافة ساعات العمل إلى صفحة المتجر', 'add opening hours')).toBe('add-opening-hours')
    expect(branch('Исправить цену чашки', 'fix the price of the cup')).toBe('fix-the-price-of-the-cup')
  })

  it('has what is left of it and the characters of its thread without them, never only "task"', () => {
    expect(branch('商品案内ページを作る')).toBe('task-9f8e7d6c')
    expect(branch('商品案内ページ「商品案内.html」を作成')).toBe('html-9f8e7d6c')
    expect(branch('CSV エクスポートを追加する')).toBe('csv-9f8e7d6c')
    // words that are no English ones help nobody
    expect(branch('商品案内ページを作る', '商品案内')).toBe('task-9f8e7d6c')
  })

  it('keeps the words of a Latin title, whatever else was given, and every letter of them', () => {
    expect(branch('Größe der Töpfe ändern', 'change the size')).toBe('grosse-der-topfe-andern')
    expect(branch('Ændre prisen på smørrebrød')).toBe('aendre-prisen-pa-smorrebrod')
    expect(branch('Fix the 商品 page')).toBe('fix-the-page')
    expect(branch('2027-01-02')).toBe('2027-01-02')
  })
})

describe('ThreadWorktrees', () => {
  it('starts the hundred and first thread of one title too: each night the same task, and every branch stays', async () => {
    const tip = sh(repo, ['rev-parse', 'HEAD'])
    const names = ['same-task', ...Array.from({ length: 98 }, (_, at) => `same-task-${at + 2}`)]
    writeFileSync(join(dir, 'refs'), names.map(name => `create refs/heads/nexgile/thread-1a2b3c4d/${name} ${tip}\n`).join(''))
    execFileSync('git', ['update-ref', '--stdin'], { cwd: repo, input: readFileSync(join(dir, 'refs')) })
    for (const threadId of ['thr_aaaaaaaa0000', 'thr_bbbbbbbb0000']) {
      expect(await worktrees.prepare({ projectId: 'proj_1a2b3c4d', threadId, title: 'Same task', folder: repo })).toMatchObject({ branch: `nexgile/thread-1a2b3c4d/same-task-${threadIdKey(threadId)}` })
    }
  }, 60_000)

  it('gives two threads their own worktree and branch: both edit the same file, the checkout is untouched', async () => {
    const a = await worktrees.prepare({ projectId: 'proj_1a2b3c4d', threadId: 'thr_aaaaaaaa0000', title: 'Rename a', folder: repo })
    const b = await worktrees.prepare({ projectId: 'proj_1a2b3c4d', threadId: 'thr_bbbbbbbb0000', title: 'Rename a', folder: repo })
    if (a.kind !== 'worktree' || b.kind !== 'worktree') throw new Error('expected worktrees')
    expect(a.worktree).toBe(join(base, 'thread-shop-aaaaaaaa'))
    expect(b.worktree).toBe(join(base, 'thread-shop-bbbbbbbb'))
    expect(a.branch).toBe('nexgile/thread-1a2b3c4d/rename-a')
    expect(b.branch).toBe('nexgile/thread-1a2b3c4d/rename-a-2')
    expect(a.base).toBe('origin/main')
    expect(sh(a.worktree, ['rev-parse', '--abbrev-ref', 'HEAD'])).toBe(a.branch)
    // Not tracking its base, so a bare `git push` never lands on main.
    expect(() => sh(a.worktree, ['rev-parse', '--abbrev-ref', '@{upstream}'])).toThrow()
    // Locked with the thread's name.
    expect(sh(repo, ['worktree', 'list', '--porcelain'])).toContain('locked nexgile-thread proj_1a2b3c4d/thr_aaaaaaaa0000')

    writeFileSync(join(a.worktree, 'app.ts'), 'export const a = 2\n')
    writeFileSync(join(b.worktree, 'app.ts'), 'export const a = 3\n')
    sh(a.worktree, ['commit', '-qam', 'a two'])
    sh(b.worktree, ['commit', '-qam', 'a three'])
    expect(readFileSync(join(repo, 'app.ts'), 'utf8')).toBe('export const a = 1\n')
    expect(sh(repo, ['status', '--porcelain'])).toBe('')
    expect(sh(repo, ['rev-parse', '--abbrev-ref', 'HEAD'])).toBe('main')
    expect(sh(repo, ['show', `${a.branch}:app.ts`])).toBe('export const a = 2')
    expect(sh(repo, ['show', `${b.branch}:app.ts`])).toBe('export const a = 3')
  })

  it('makes a worktree again that the end of the app cut off before a record knew it, and leaves every other folder alone', async () => {
    const request = { projectId: 'proj_1a2b3c4d', threadId: 'thr_cutoff000000', title: 'Cut off', folder: repo }
    const at = join(base, 'thread-shop-cutoff00')
    const branch = 'nexgile/thread-1a2b3c4d/cut-off'
    const branches = () => sh(repo, ['branch', '--list', 'nexgile/*', '--format', '%(refname:short)']).split('\n').filter(Boolean)
    expect(await worktrees.prepare(request)).toMatchObject({ worktree: at, branch })
    // whole, half checked out, and not known to git yet
    for (const cut of [() => {}, () => { rmSync(join(at, 'app.ts')) }, () => { rmSync(join(at, '.git')) }, () => { rmSync(at, { recursive: true }) }]) {
      cut()
      expect(await worktrees.prepare(request)).toMatchObject({ worktree: at, branch })
      expect(readFileSync(join(at, 'app.ts'), 'utf8')).toBe('export const a = 1\n')
      expect(sh(at, ['status', '--porcelain'])).toBe('')
      expect(branches()).toEqual([branch])
      expect(sh(repo, ['worktree', 'list', '--porcelain']).match(/^worktree /gm)).toHaveLength(2)
    }
    // Its branch has work that somebody put there: the branch stays
    sh(at, ['commit', '-q', '--allow-empty', '-m', 'work'])
    const again = await worktrees.prepare(request)
    expect(again).toMatchObject({ worktree: at, branch: `${branch}-2` })
    expect(branches()).toEqual([branch, `${branch}-2`])
    // The record knows it now
    worktrees.isKnown(at)
    writeFileSync(join(at, 'app.ts'), 'export const a = 2\n')
    await expect(worktrees.prepare(request)).rejects.toThrow('already exists')
    expect(readFileSync(join(at, 'app.ts'), 'utf8')).toBe('export const a = 2\n')
    expect(readdirSync(base)).toEqual(['thread-shop-cutoff00'])
  })

  it('leaves no note of a worktree that could not be made', async () => {
    const request = { projectId: 'proj_1a2b3c4d', threadId: 'thr_nofolder0000', title: 'No folder', folder: repo }
    mkdirSync(join(repo, 'new'))
    writeFileSync(join(repo, 'new', 'a.ts'), 'a')
    await expect(worktrees.prepare({ ...request, folder: join(repo, 'new') })).rejects.toThrow('commit it')
    expect(readdirSync(base)).toEqual([])
  })

  // THR-05-18: the fetch of the base cannot reach origin (offline, or the remote gone): the
  // thread starts from the last known origin/main, at once; nothing hangs.
  it('starts from the last known base when origin cannot be reached', async () => {
    sh(repo, ['remote', 'set-url', 'origin', join(dir, 'gone.git')])
    const started = Date.now()
    const a = await worktrees.prepare({ projectId: 'proj_1a2b3c4d', threadId: 'thr_offline00000', title: 'Offline', folder: repo })
    expect(Date.now() - started).toBeLessThan(20_000)
    if (a.kind !== 'worktree') throw new Error('expected a worktree')
    expect(a.base).toBe('origin/main')
    expect(sh(a.worktree, ['rev-parse', 'HEAD'])).toBe(sh(repo, ['rev-parse', 'origin/main']))
    // And a named base branch too.
    expect(await worktrees.namedBase(repo, 'main')).toBe('origin/main')
  })

  it('starts from the commit of a checkout that is on no branch, so that what the thread changes counts', async () => {
    sh(repo, ['remote', 'remove', 'origin'])
    sh(repo, ['checkout', '-q', '--detach'])
    const a = await worktrees.prepare({ projectId: 'proj_1a2b3c4d', threadId: 'thr_detached0000', title: 'Detached', folder: repo })
    if (a.kind !== 'worktree') throw new Error('expected a worktree')
    expect(a.base).toBe(sh(repo, ['rev-parse', 'HEAD']))
    writeFileSync(join(a.worktree, 'count.ts'), 'export const n = 33\n')
    sh(a.worktree, ['add', '.'])
    sh(a.worktree, ['commit', '-qm', 'count'])
    expect((await folderChanges(a.worktree, a.base))?.files).toEqual([{ path: 'count.ts', added: 1, removed: 0 }])
  })

  it('works in the folder itself outside git, and in the same subfolder of its worktree', async () => {
    const plain = join(dir, 'plain')
    mkdirSync(plain)
    expect(await worktrees.prepare({ projectId: 'p', threadId: 'thr_cccccccc0000', title: 'x', folder: plain })).toEqual({ kind: 'folder', folder: plain })
    mkdirSync(join(repo, 'web'))
    writeFileSync(join(repo, 'web', 'index.ts'), '')
    sh(repo, ['add', '.'])
    sh(repo, ['commit', '-qm', 'web'])
    sh(repo, ['push', '-q'])
    const place = await worktrees.prepare({ projectId: 'p', threadId: 'thr_dddddddd0000', title: 'web', folder: join(repo, 'web') })
    if (place.kind !== 'worktree') throw new Error('expected a worktree')
    expect(place.workDir).toBe(join(place.worktree, 'web'))
    expect(existsSync(join(place.workDir, 'index.ts'))).toBe(true)
  })

  it('refuses a folder whose files its base does not have, starts in an empty one, and takes one whose changes follow', async () => {
    const start = (threadId: string, folder: string, more: { changesFollow?: boolean } = {}) => worktrees.prepare({ projectId: 'p', threadId, title: 'tools', folder, ...more })
    const tools = join(repo, 'packages', 'tools')
    mkdirSync(tools, { recursive: true })
    // Git keeps no empty folder: the thread still has one to start in
    const empty = await start('thr_e0000000', tools)
    if (empty.kind !== 'worktree') throw new Error('expected a worktree')
    expect(empty.workDir).toBe(join(empty.worktree, 'packages', 'tools'))
    expect(existsSync(empty.workDir)).toBe(true)
    // Ignored files alone are nothing a commit could bring
    writeFileSync(join(tools, 'run.log'), 'x')
    expect((await start('thr_e1111111', tools)).kind).toBe('worktree')

    writeFileSync(join(tools, 'index.ts'), 'export {}\n')
    const refused = 'The folder packages/tools is not in origin/main, which the thread starts from: commit it and push it, then start the thread again'
    await expect(start('thr_e2222222', tools)).rejects.toThrow(refused)
    sh(repo, ['add', '.'])
    sh(repo, ['commit', '-qm', 'tools'])
    await expect(start('thr_e2222222', tools)).rejects.toThrow(refused)
    // Nothing of the refused thread stays behind
    expect((await worktrees.threadWorktreesOf(repo)).length).toBe(2)
    expect(sh(repo, ['branch', '--list', 'nexgile/*']).split('\n').length).toBe(2)
    // A chat that moves to a thread brings its uncommitted files along
    const moved = await start('thr_e3333333', tools, { changesFollow: true })
    if (moved.kind !== 'worktree') throw new Error('expected a worktree')
    expect(existsSync(moved.workDir)).toBe(true)
    sh(repo, ['push', '-q'])
    const place = await start('thr_e4444444', tools)
    if (place.kind !== 'worktree') throw new Error('expected a worktree')
    expect(existsSync(join(place.workDir, 'index.ts'))).toBe(true)
  })

  it('brings back a worktree with the empty folder the thread works in', async () => {
    const tools = join(repo, 'tools')
    mkdirSync(tools)
    const place = await worktrees.prepare({ projectId: 'p', threadId: 'thr_abababab0000', title: 'tools', folder: tools })
    if (place.kind !== 'worktree') throw new Error('expected a worktree')
    sh(repo, ['worktree', 'remove', '--force', '--force', place.worktree])
    await worktrees.reopen({ projectId: 'p', thread: { id: 'thr_abababab0000', worktree: place.worktree, branch: place.branch, folder: tools } })
    expect(existsSync(place.workDir)).toBe(true)
  })

  it('names the folder when a setup command has none to run in', async () => {
    const gone = join(dir, 'gone')
    const setup = await worktrees.runSetup('echo hi', gone, {})
    expect(setup.state).toBe('failed')
    expect(setup.output).toContain(`the folder ${gone} does not exist`)
  })

  it('copies the ignored files .worktreeinclude lists, and nothing else', async () => {
    mkdirSync(join(repo, 'node_modules', 'left-pad'), { recursive: true })
    writeFileSync(join(repo, 'node_modules', 'left-pad', 'index.js'), 'module.exports = 1\n')
    writeFileSync(join(repo, '.env'), 'SECRET=1\n')
    writeFileSync(join(repo, 'debug.log'), 'noise\n')
    writeFileSync(join(repo, 'wip.ts'), 'my own work\n')
    writeFileSync(join(repo, '.worktreeinclude'), 'node_modules/\n.env\nwip.ts\n')
    const place = await worktrees.prepare({ projectId: 'p', threadId: 'thr_e0000000', title: 'x', folder: repo })
    if (place.kind !== 'worktree') throw new Error('expected a worktree')
    expect(readFileSync(join(place.worktree, 'node_modules', 'left-pad', 'index.js'), 'utf8')).toBe('module.exports = 1\n')
    expect(readFileSync(join(place.worktree, '.env'), 'utf8')).toBe('SECRET=1\n')
    expect(existsSync(join(place.worktree, 'debug.log'))).toBe(false) // not listed
    expect(existsSync(join(place.worktree, 'wip.ts'))).toBe(false) // listed, but not ignored: the person's own work
  })

  it('on a machine of its own a thread has all that was installed, whatever .worktreeinclude lists, and the checkout keeps it', async () => {
    writeFileSync(join(repo, '.gitignore'), 'node_modules\n.venv\n.env\n*.log\n/nested\n')
    mkdirSync(join(repo, 'packages', 'a', 'node_modules', '.bin'), { recursive: true })
    writeFileSync(join(repo, 'packages', 'a', 'package.json'), '{}\n')
    sh(repo, ['add', '.'])
    sh(repo, ['commit', '-qm', 'packages'])
    sh(repo, ['push', '-q'])
    writeFileSync(join(repo, 'packages', 'a', 'node_modules', 'tool.js'), 'console.log(1)\n', { mode: 0o755 })
    symlinkSync('../tool.js', join(repo, 'packages', 'a', 'node_modules', '.bin', 'tool'))
    mkdirSync(join(repo, '.venv', 'bin'), { recursive: true })
    writeFileSync(join(repo, '.venv', 'bin', 'pip'), `#!${repo}/.venv/bin/python\n`, { mode: 0o755 })
    writeFileSync(join(repo, '.env'), 'A=1\n')
    writeFileSync(join(repo, '-rf.log'), 'a name like an option\n')
    writeFileSync(join(repo, 'wip.ts'), 'somebody\'s own work\n')
    writeFileSync(join(repo, '.worktreeinclude'), '.env\n')
    // The branch of the thread has a link where the checkout has a folder now
    mkdirSync(join(dir, 'elsewhere'))
    symlinkSync(join(dir, 'elsewhere'), join(repo, 'packages', 'link'))
    sh(repo, ['add', 'packages/link'])
    sh(repo, ['commit', '-qm', 'a link'])
    sh(repo, ['push', '-q'])
    rmSync(join(repo, 'packages', 'link'))
    mkdirSync(join(repo, 'packages', 'link', 'node_modules'), { recursive: true })
    writeFileSync(join(repo, 'packages', 'link', 'node_modules', 'x.js'), '')
    // Of a package that it does not have, and another repository
    mkdirSync(join(repo, 'packages', 'later', 'node_modules'), { recursive: true })
    writeFileSync(join(repo, 'packages', 'later', 'package.json'), '{}\n')
    sh(repo, ['add', 'packages/later'])
    sh(repo, ['commit', '-qm', 'not pushed'])
    writeFileSync(join(repo, 'packages', 'later', 'node_modules', 'x.js'), '')
    mkdirSync(join(repo, 'nested', '.git'), { recursive: true })
    const own = new ThreadWorktrees({ base, hooksBase: join(dir, 'hooks'), withIgnored: true })
    const place = await own.prepare({ projectId: 'p', threadId: 'thr_e1000000', title: 'x', folder: repo })
    if (place.kind !== 'worktree') throw new Error('expected a worktree')
    const there = (...path: string[]) => join(place.worktree, ...path)
    expect(statSync(there('packages', 'a', 'node_modules', 'tool.js')).ino).toBe(statSync(join(repo, 'packages', 'a', 'node_modules', 'tool.js')).ino)
    expect(readlinkSync(there('packages', 'a', 'node_modules', '.bin', 'tool'))).toBe('../tool.js')
    expect(readFileSync(there('.venv', 'bin', 'pip'), 'utf8')).toBe(`#!${repo}/.venv/bin/python\n`)
    expect([existsSync(there('.env')), existsSync(there('-rf.log'))]).toEqual([true, true])
    expect([existsSync(there('wip.ts')), existsSync(there('packages', 'later')), existsSync(there('nested'))]).toEqual([false, false, false])
    expect(readdirSync(join(dir, 'elsewhere'))).toEqual([])
    expect(sh(place.worktree, ['status', '--porcelain'])).toBe('')
    rmSync(there('packages', 'a', 'node_modules'), { recursive: true })
    expect(existsSync(join(repo, 'packages', 'a', 'node_modules', 'tool.js'))).toBe(true)
  })

  it('adds the thread trailer to every commit, after the repository\'s own hook', async () => {
    writeFileSync(join(repo, '.git', 'hooks', 'commit-msg'), '#!/bin/sh\necho "Checked-By: repo-hook" >> "$1"\n', { mode: 0o755 })
    const place = await worktrees.prepare({ projectId: 'proj_1a2b3c4d', threadId: 'thr_ffffffff0000', title: 'x', folder: repo })
    if (place.kind !== 'worktree') throw new Error('expected a worktree')
    const env = worktrees.commandEnv('proj_1a2b3c4d', 'thr_ffffffff0000', {})
    expect(env).toMatchObject({ GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.hooksPath' })
    writeFileSync(join(place.worktree, 'app.ts'), 'export const a = 9\n')
    sh(place.worktree, ['commit', '-qam', 'change a'], env)
    sh(place.worktree, ['commit', '-q', '--allow-empty', '--no-verify', '-m', 'second'], env)
    const first = sh(place.worktree, ['log', '-1', '--skip=1', '--format=%B'])
    expect(first).toContain('Checked-By: repo-hook')
    expect(first).toContain('Nexgile-Thread: 1a2b3c4d/ffffffff')
    expect(first.match(/Nexgile-Thread:/g)).toHaveLength(1)
    // The co-author line comes by itself too, so no agent amends its commit for it, and never twice
    expect(first.match(/Co-Authored-By: Nexgile Code <noreply@nexgile\.com>/g)).toHaveLength(1)
    sh(place.worktree, ['commit', '-q', '--allow-empty', '-m', 'third', '-m', 'Co-Authored-By: Nexgile Code <noreply@nexgile.com>'], env)
    expect(sh(place.worktree, ['log', '-1', '--format=%B']).match(/co-authored-by/gi)).toHaveLength(1)
    sh(place.worktree, ['reset', '-q', '--hard', 'HEAD~1'])
    // --no-verify skips commit-msg but not prepare-commit-msg: the trailer is still there.
    expect(sh(place.worktree, ['log', '-1', '--format=%B'])).toContain('Nexgile-Thread: 1a2b3c4d/ffffffff')
    // A commit outside the thread's commands carries none.
    sh(repo, ['commit', '-q', '--allow-empty', '-m', 'mine'])
    expect(sh(repo, ['log', '-1', '--format=%B'])).not.toContain('Nexgile-Thread')
  })

  it.skipIf(process.platform === 'win32')('PRQ-6: names the person beside our bot, and makes no commit in our name where only theirs counts', async () => {
    const { PATH } = process.env
    const bin = join(dir, 'bin')
    mkdirSync(bin)
    writeFileSync(join(bin, 'git-credential-nexgile'), `#!/bin/sh\necho "$1" >> ${dir}/told\n`, { mode: 0o755 })
    try {
      setPersonInHooks(true)
      process.env.PATH = `${bin}:${PATH}`
      const place = await worktrees.prepare({ projectId: 'proj_1a2b3c4d', threadId: 'thr_ffffffff0000', title: 'x', folder: repo })
      if (place.kind !== 'worktree') throw new Error('expected a worktree')
      const thread = worktrees.commandEnv('proj_1a2b3c4d', 'thr_ffffffff0000', {})
      const chat = { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.hooksPath', GIT_CONFIG_VALUE_0: chatHooks(join(dir, 'chat-hooks')) }
      writeFileSync(join(repo, '.git', 'hooks', 'commit-msg'), '#!/bin/sh\necho "Checked-By: repo-hook" >> "$1"\n', { mode: 0o755 })
      sh(repo, ['config', CO_AUTHOR_SETTING, 'Zoë Müller <1+zoe@users.noreply.github.com>'])
      for (const [cwd, env, isThread] of [[place.worktree, thread, true], [repo, chat, false]] as const) {
        sh(cwd, ['commit', '-q', '--allow-empty', '-m', 'one'], env)
        const message = sh(cwd, ['log', '-1', '--format=%B'])
        expect(message).toContain('Co-authored-by: Zoë Müller <1+zoe@users.noreply.github.com>')
        expect(message).toContain('Checked-By: repo-hook')
        expect(message.includes('Nexgile-Thread')).toBe(isThread)
        sh(cwd, ['commit', '-q', '--allow-empty', '--amend', '--no-edit'], env)
        expect(sh(cwd, ['log', '-1', '--format=%B']).match(/Zoë/g)).toHaveLength(1)
      }
      sh(repo, ['config', CO_AUTHOR_SETTING, ''])
      sh(repo, ['commit', '-q', '--allow-empty', '-m', 'two'], chat)
      expect(sh(repo, ['log', '-1', '--format=%B'])).not.toContain('Co-authored-by')
      sh(repo, ['config', NO_COMMIT_SETTING, 'Link your GitHub account first.'])
      for (const [cwd, env] of [[place.worktree, thread], [repo, chat]] as const) {
        const head = sh(cwd, ['rev-parse', 'HEAD'])
        for (const more of [[], ['--no-verify']]) expect(() => sh(cwd, ['commit', '-q', '--allow-empty', '-m', 'no', ...more], env)).toThrow('Link your GitHub account first.')
        expect(sh(cwd, ['rev-parse', 'HEAD'])).toBe(head)
      }
      expect(readFileSync(join(dir, 'told'), 'utf8')).toBe('commit\n'.repeat(4))
      // Outside the cloud the hooks have none of it
      setPersonInHooks(false)
      expect(readFileSync(join(chatHooks(join(dir, 'desktop')), 'prepare-commit-msg'), 'utf8')).not.toContain(NO_COMMIT_SETTING)
    } finally {
      process.env.PATH = PATH
      setPersonInHooks(false)
    }
  })

  it('refuses a commit that holds the value of a secret of the thread\'s commands, also with --no-verify', async () => {
    const place = await worktrees.prepare({ projectId: 'p', threadId: 'thr_5ec0000000', title: 'x', folder: repo })
    if (place.kind !== 'worktree') throw new Error('expected a worktree')
    const secrets = { DEPLOY_TOKEN: 'nw-7f3a9c$HOME "x"', SIGNING_KEY: '-----BEGIN KEY-----\nabc123def456\n-----END KEY-----', STAGE: 'staging', PLAIN: 'postgres' }
    const names = [...Object.keys(secrets), 'NOT_SET', 'not a name; touch hacked']
    const env = { ...secrets, ...worktrees.commandEnv('p', 'thr_5ec0000000', {}, names) }
    const commit = (args: string[]) => spawnSync('git', ['commit', '-q', ...args], { cwd: place.worktree, env: { ...process.env, ...env }, encoding: 'utf8' })
    const head = () => sh(place.worktree, ['rev-parse', 'HEAD']).trim()
    const before = head()

    mkdirSync(join(place.worktree, 'Größe und mehr'))
    writeFileSync(join(place.worktree, 'Größe und mehr', 'deploy.env'), `A=1\nTOKEN=${secrets.DEPLOY_TOKEN}\n`)
    sh(place.worktree, ['add', '-A'])
    for (const args of [['-m', 'settings'], ['--no-verify', '-m', 'settings']]) {
      const refused = commit(args)
      expect(refused.status).not.toBe(0)
      expect(refused.stderr).toContain('the value of the secret DEPLOY_TOKEN stands in Größe und mehr/deploy.env.')
      expect(refused.stderr).not.toContain('nw-7f3a9c')
    }
    expect(head()).toBe(before)

    writeFileSync(join(place.worktree, 'Größe und mehr', 'deploy.env'), secrets.SIGNING_KEY)
    expect(commit(['-am', 'key']).stderr).toContain('the secret SIGNING_KEY stands in Größe und mehr/deploy.env.')

    // The names of the variables, and values that ordinary text could hold, are no secret
    writeFileSync(join(place.worktree, 'Größe und mehr', 'deploy.env'), 'TOKEN=${DEPLOY_TOKEN}\nstage: staging\ndb: postgres\n')
    expect(commit(['-am', 'settings'])).toMatchObject({ status: 0, stderr: '' })

    // A value that is in the repository already can be taken out, and does not hold back another change of its file
    writeFileSync(join(place.worktree, 'old.env'), `TOKEN=${secrets.DEPLOY_TOKEN}\n`)
    sh(place.worktree, ['add', '-A'])
    sh(place.worktree, ['commit', '-qm', 'by hand'])
    writeFileSync(join(place.worktree, 'old.env'), `TOKEN=${secrets.DEPLOY_TOKEN}\nB=2\n`)
    expect(commit(['-am', 'another line'])).toMatchObject({ status: 0, stderr: '' })
    writeFileSync(join(place.worktree, 'old.env'), 'TOKEN=${DEPLOY_TOKEN}\n')
    expect(commit(['-am', 'taken out'])).toMatchObject({ status: 0, stderr: '' })
    expect(existsSync(join(place.worktree, 'hacked'))).toBe(false)
  })

  it('runs the setup command with a timeout and keeps its output', async () => {
    const ok = await worktrees.runSetup(win ? 'echo installing && echo %GREETING%' : 'echo installing && echo "$GREETING"', repo, { GREETING: 'hello' })
    expect(ok.state).toBe('done')
    expect(ok.output).toContain('installing')
    expect(ok.output).toContain('hello')
    const failed = await worktrees.runSetup(win ? 'echo boom 1>&2 & exit 3' : 'echo boom >&2; exit 3', repo, {})
    expect(failed).toMatchObject({ state: 'failed' })
    expect(failed.output).toContain('boom')
    const slow = await worktrees.runSetup(win ? 'ping -n 6 127.0.0.1 >nul' : 'sleep 5', repo, {}, 200)
    expect(slow.state).toBe('timed_out')
  })

  it('keeps a worktree whose branch has a commit no remote has, and removes it once pushed', async () => {
    const thread = { id: 'thr_11111111aaaa', worktree: '', base: 'origin/main' }
    const place = await worktrees.prepare({ projectId: 'p', threadId: thread.id, title: 'Unpushed', folder: repo })
    if (place.kind !== 'worktree') throw new Error('expected a worktree')
    thread.worktree = place.worktree
    writeFileSync(join(place.worktree, 'app.ts'), 'export const a = 5\n')
    sh(place.worktree, ['commit', '-qam', 'not pushed'])
    expect(await worktrees.remove({ projectId: 'p', thread, why: 'resolved' })).toEqual({ outcome: 'kept', kept: { reason: 'unpushed', unpushed: 1 } })
    expect(existsSync(place.worktree)).toBe(true)

    sh(place.worktree, ['push', '-q', 'origin', place.branch])
    const removed = await worktrees.remove({ projectId: 'p', thread, why: 'resolved' })
    expect(removed).toEqual({ outcome: 'removed' })
    expect(existsSync(place.worktree)).toBe(false)
    // The branch is never deleted.
    expect(sh(repo, ['rev-parse', '--verify', place.branch])).toMatch(/^[0-9a-f]{40}$/)
  })

  it('fills in the submodules of a new worktree, and never throws away what was done in one (RPO-11)', async () => {
    const lib = join(dir, 'core.git')
    execFileSync('git', ['clone', '-q', '--bare', origin, lib])
    const pinned = sh(repo, ['rev-parse', 'HEAD'])
    writeFileSync(join(repo, '.gitmodules'), '[submodule "core"]\n\tpath = libs/core\n\turl = ../core.git\n')
    sh(repo, ['add', '.gitmodules'])
    sh(repo, ['update-index', '--add', '--cacheinfo', `160000,${pinned},libs/core`])
    sh(repo, ['commit', '-qm', 'core'])
    sh(repo, ['push', '-q', 'origin', 'main'])
    const filled: Array<[string, string | undefined]> = []
    setWorktreeSubmodules(async (worktree, before) => {
      filled.push([worktree, before])
      if (existsSync(join(worktree, 'libs/core/.git'))) return
      execFileSync('git', ['clone', '-q', lib, join(worktree, 'libs/core')])
      sh(join(worktree, 'libs/core'), ['config', 'user.email', 'dev@example.com'])
      sh(join(worktree, 'libs/core'), ['config', 'user.name', 'Dev'])
    })
    try {
      const place = await worktrees.prepare({ projectId: 'p', threadId: 'thr_55555555aaaa', title: 'Core', folder: repo })
      if (place.kind !== 'worktree') throw new Error('expected a worktree')
      const core = join(place.worktree, 'libs/core')
      expect(filled).toEqual([[place.worktree, undefined]])
      const thread = { id: 'thr_55555555aaaa', worktree: place.worktree, base: place.base }
      const resolve = () => worktrees.remove({ projectId: 'p', thread, why: 'resolved' })

      writeFileSync(join(core, 'new.ts'), 'x\n')
      expect(await resolve()).toEqual({ outcome: 'kept', kept: { reason: 'failed', detail: 'The submodule libs/core has changes that are not committed' } })
      sh(core, ['add', '.'])
      sh(core, ['commit', '-qm', 'in core'])
      expect(await resolve()).toMatchObject({ kept: { reason: 'failed', detail: 'The submodule libs/core has changes that are not committed' } })
      sh(place.worktree, ['commit', '-qam', 'moves core'])
      sh(place.worktree, ['push', '-q', 'origin', place.branch])
      expect(await resolve()).toMatchObject({ kept: { reason: 'failed', detail: 'The submodule libs/core has commits that are not pushed' } })
      sh(core, ['push', '-q', 'origin', 'HEAD:refs/heads/moved'])

      // Update from base says which commit the worktree was at, for the submodules that move with it
      writeFileSync(join(repo, 'other.ts'), 'x\n')
      sh(repo, ['add', 'other.ts'])
      sh(repo, ['commit', '-qm', 'other'])
      sh(repo, ['push', '-q', 'origin', 'main'])
      const before = sh(place.worktree, ['rev-parse', 'HEAD'])
      expect(await worktrees.updateFromBase(thread)).toEqual({ outcome: 'merged' })
      expect(filled.at(-1)).toEqual([place.worktree, before])
      sh(place.worktree, ['push', '-q', 'origin', place.branch])
      expect(await resolve()).toEqual({ outcome: 'removed' })

      await worktrees.reopen({ projectId: 'p', thread: { id: thread.id, worktree: place.worktree, branch: place.branch, snapshotRef: undefined, folder: repo } })
      expect(filled.at(-1)).toEqual([place.worktree, undefined])
      expect(existsSync(join(core, 'app.ts'))).toBe(true)
      // A host that fails leaves the worktree as Git made it
      setWorktreeSubmodules(() => Promise.reject(new Error('offline')))
      expect(await worktrees.prepare({ projectId: 'p', threadId: 'thr_66666666aaaa', title: 'Offline', folder: repo })).toMatchObject({ kind: 'worktree' })
    } finally {
      setWorktreeSubmodules(null)
    }
  })

  it('keeps a working, pinned or merging worktree', async () => {
    const place = await worktrees.prepare({ projectId: 'p', threadId: 'thr_22222222aaaa', title: 'x', folder: repo })
    if (place.kind !== 'worktree') throw new Error('expected a worktree')
    const thread = { id: 'thr_22222222aaaa', worktree: place.worktree, base: place.base }
    expect(await worktrees.remove({ projectId: 'p', thread: { ...thread, running: true }, why: 'resolved' })).toMatchObject({ kept: { reason: 'working' } })
    expect(await worktrees.remove({ projectId: 'p', thread: { ...thread, pinned: true }, why: 'resolved' })).toMatchObject({ kept: { reason: 'pinned' } })
    writeFileSync(join(place.worktree, '.git-merge-head-probe'), '')
    // As a merge leaves it: newer git refuses `update-ref MERGE_HEAD`, so the file is written
    writeFileSync(sh(place.worktree, ['rev-parse', '--path-format=absolute', '--git-path', 'MERGE_HEAD']), `${sh(place.worktree, ['rev-parse', 'HEAD'])}\n`)
    expect(await worktrees.remove({ projectId: 'p', thread, why: 'resolved' })).toMatchObject({ kept: { reason: 'merging' } })
  })

  it('saves uncommitted changes before removal, and Reopen puts them back', async () => {
    const id = 'thr_33333333aaaa'
    const place = await worktrees.prepare({ projectId: 'p', threadId: id, title: 'Snap', folder: repo })
    if (place.kind !== 'worktree') throw new Error('expected a worktree')
    writeFileSync(join(place.worktree, 'app.ts'), 'export const a = 7\n')
    writeFileSync(join(place.worktree, 'new.ts'), 'brand new\n')
    writeFileSync(join(place.worktree, 'trace.log'), 'ignored, not saved\n')
    const removed = await worktrees.remove({ projectId: 'p', thread: { id, worktree: place.worktree, base: place.base }, why: 'resolved' })
    expect(removed).toEqual({ outcome: 'removed', snapshotRef: 'refs/nexgile/snapshots/33333333' })
    expect(existsSync(place.worktree)).toBe(false)
    // The person's checkout is untouched.
    expect(sh(repo, ['status', '--porcelain'])).toBe('')

    await worktrees.reopen({ projectId: 'p', thread: { id, worktree: place.worktree, branch: place.branch, snapshotRef: 'refs/nexgile/snapshots/33333333', folder: repo } })
    expect(readFileSync(join(place.worktree, 'app.ts'), 'utf8')).toBe('export const a = 7\n')
    expect(readFileSync(join(place.worktree, 'new.ts'), 'utf8')).toBe('brand new\n')
    expect(existsSync(join(place.worktree, 'trace.log'))).toBe(false)
    expect(sh(place.worktree, ['rev-parse', '--abbrev-ref', 'HEAD'])).toBe(place.branch)
    expect(() => sh(repo, ['rev-parse', '--verify', '--quiet', 'refs/nexgile/snapshots/33333333'])).toThrow()
  })

  it('saves the same work when two save it in the same moment, and never an empty folder', async () => {
    const id = 'thr_44444444aaaa'
    const place = await worktrees.prepare({ projectId: 'p', threadId: id, title: 'Twice', folder: repo })
    if (place.kind !== 'worktree') throw new Error('expected a worktree')
    writeFileSync(join(place.worktree, 'app.ts'), 'export const a = 7\n')
    const files = sh(place.worktree, ['ls-files']).split('\n').sort()
    const saved = await Promise.all(Array.from({ length: 4 }, () => worktrees.snapshot(place.worktree, id)))
    expect(new Set(saved)).toEqual(new Set(['refs/nexgile/snapshots/44444444']))
    expect(sh(repo, ['ls-tree', '-r', '--name-only', saved[0]!]).split('\n').sort()).toEqual(files)
    expect(sh(repo, ['show', `${saved[0]!}:app.ts`])).toBe('export const a = 7')
  })

  it('names a file in conflict as it is called, in any script', async () => {
    const as = { GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@x', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@x' }
    const save = (dir: string, text: string) => {
      writeFileSync(join(dir, '订单.ts'), text)
      sh(dir, ['add', '.'])
      sh(dir, ['commit', '-qm', text.trim()], as)
    }
    save(repo, 'one\n')
    sh(repo, ['push', '-q'])
    const place = await worktrees.prepare({ projectId: 'p', threadId: 'thr_55555555aaaa', title: 'Names', folder: repo })
    if (place.kind !== 'worktree') throw new Error('expected a worktree')
    save(place.worktree, 'theirs\n')
    save(repo, 'ours\n')
    sh(repo, ['push', '-q'])
    expect(await worktrees.updateFromBase({ worktree: place.worktree, base: place.base })).toEqual({ outcome: 'conflict', detail: '订单.ts' })
  })

  it('its own merges have what the host gives them beside their environment, such as what signs a commit (PRQ-7)', async () => {
    const save = (dir: string, name: string) => {
      writeFileSync(join(dir, name), name)
      sh(dir, ['add', name])
      sh(dir, ['commit', '-qm', name], { GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@x', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@x' })
    }
    const committers = (dir: string) => sh(dir, ['log', '--merges', '--format=%cn'])
    const asked: Array<string | undefined> = []
    setOwnGitEnv(async env => {
      asked.push(env.GIT_CONFIG_COUNT)
      return { GIT_COMMITTER_NAME: 'signer', GIT_COMMITTER_EMAIL: 'signer@acme.test' }
    })
    try {
      const branches: string[] = []
      for (const name of ['one', 'two']) {
        const place = await worktrees.prepare({ projectId: 'p', threadId: `thr_${name}aaaaaaaaaa`, title: name, folder: repo })
        if (place.kind !== 'worktree') throw new Error('expected a worktree')
        save(place.worktree, name)
        branches.push(place.branch)
      }
      expect(asked).toEqual([])
      const place = await worktrees.prepare({ projectId: 'p', threadId: 'thr_threeaaaaaaaa', title: 'After both', folder: repo, after: branches })
      if (place.kind !== 'worktree') throw new Error('expected a worktree')
      expect(committers(place.worktree)).toBe('signer\nsigner')
      expect(asked.length).toBe(1)
      save(repo, 'main-moves')
      sh(repo, ['push', '-q'])
      expect(await worktrees.updateFromBase({ worktree: place.worktree, base: place.base }, { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'nexgile.test', GIT_CONFIG_VALUE_0: 'x' })).toEqual({ outcome: 'merged' })
      expect(committers(place.worktree)).toBe('signer\nsigner\nsigner')
      // the settings that the thread's commands have already count
      expect(asked.at(-1)).toBe('1')
    } finally {
      setOwnGitEnv(async () => ({}))
    }
  })

  it('#2305: a check of the repository that refuses the merge is named, and nothing of the merge stays', async () => {
    const as = { GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@x', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@x' }
    const hook = (...lines: string[]) => {
      mkdirSync(join(repo, '.git/hooks'), { recursive: true })
      writeFileSync(join(repo, '.git/hooks/pre-merge-commit'), ['#!/bin/sh', ...lines, ''].join('\n'), { mode: 0o755 })
    }
    const place = await worktrees.prepare({ projectId: 'p', threadId: 'thr_77777777aaaa', title: 'Checked', folder: repo })
    if (place.kind !== 'worktree') throw new Error('expected a worktree')
    const thread = { worktree: place.worktree, base: place.base }
    writeFileSync(join(place.worktree, 'app.ts'), 'export const a = 4\n')
    sh(place.worktree, ['commit', '-qam', 'four'], as)
    writeFileSync(join(place.worktree, 'notes.txt'), 'of the thread, not added\n')
    const before = sh(place.worktree, ['rev-parse', 'HEAD'])
    writeFileSync(join(repo, 'other.ts'), 'x\n')
    sh(repo, ['add', '.'])
    sh(repo, ['commit', '-qm', 'other'], as)
    sh(repo, ['push', '-q'])
    const isAsBefore = () => {
      expect(sh(place.worktree, ['rev-parse', 'HEAD'])).toBe(before)
      expect(sh(place.worktree, ['status', '--porcelain'])).toBe('?? notes.txt')
      expect(existsSync(join(place.worktree, 'other.ts'))).toBe(false)
    }

    hook('echo "the types do not fit"', 'exit 1')
    for (const env of [{}, worktrees.commandEnv('p', 'thr_77777777aaaa')]) {
      const result = await worktrees.updateFromBase(thread, env)
      expect(result.outcome).toBe('failed')
      expect(hookStopOf(result.detail!)).toEqual({ end: 'refused', hook: 'pre-merge-commit', output: 'the types do not fit' })
      isAsBefore()
    }
    // A commit that cannot be made for another reason leaves nothing behind either
    hook('exit 0')
    expect(await worktrees.updateFromBase(thread, { GIT_COMMITTER_NAME: '', GIT_COMMITTER_EMAIL: '' })).toMatchObject({ outcome: 'failed', detail: expect.stringContaining('ident') })
    isAsBefore()
    expect(await worktrees.updateFromBase(thread)).toEqual({ outcome: 'merged' })
  })

  it('updates from base by merging, refuses with uncommitted changes, and leaves a conflict', async () => {
    const place = await worktrees.prepare({ projectId: 'p', threadId: 'thr_44444444aaaa', title: 'Upd', folder: repo })
    if (place.kind !== 'worktree') throw new Error('expected a worktree')
    const thread = { worktree: place.worktree, base: place.base }
    expect(await worktrees.updateFromBase(thread)).toEqual({ outcome: 'up_to_date' })

    // main moves on the remote
    writeFileSync(join(repo, 'other.ts'), 'x\n')
    sh(repo, ['add', '.'])
    sh(repo, ['commit', '-qm', 'other'])
    sh(repo, ['push', '-q'])
    writeFileSync(join(place.worktree, 'app.ts'), 'export const a = 4\n')
    expect(await worktrees.updateFromBase(thread)).toEqual({ outcome: 'refused', detail: 'dirty' })
    sh(place.worktree, ['commit', '-qam', 'four'], { GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@x', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@x' })
    expect(await worktrees.updateFromBase(thread)).toEqual({ outcome: 'merged' })
    expect(existsSync(join(place.worktree, 'other.ts'))).toBe(true)

    writeFileSync(join(repo, 'app.ts'), 'export const a = 100\n')
    sh(repo, ['commit', '-qam', 'hundred'])
    sh(repo, ['push', '-q'])
    expect(await worktrees.updateFromBase(thread)).toEqual({ outcome: 'conflict', detail: 'app.ts' })
    expect(await worktrees.updateFromBase(thread)).toEqual({ outcome: 'refused', detail: 'merging' })
    // The person's checkout is untouched.
    expect(sh(repo, ['status', '--porcelain'])).toBe('')
  })

  it('Max Worktrees: makes room by removing resolved, then idle, worktrees; never a working one', async () => {
    const small = new ThreadWorktrees({ base, hooksBase: join(dir, 'hooks'), maxPerRepo: 2 })
    const made: Array<Pick<ThreadRecord, 'id' | 'worktree' | 'base' | 'running' | 'resolvedAt' | 'lastActivityAt' | 'createdAt'>> = []
    for (const [n, over] of [[1, { running: true }], [2, {}]] as const) {
      const id = `thr_5555555${n}aaaa`
      const place = await small.prepare({ projectId: 'p', threadId: id, title: `t${n}`, folder: repo })
      if (place.kind !== 'worktree') throw new Error('expected a worktree')
      made.push({ id, worktree: place.worktree, base: place.base, createdAt: '2026-11-10T00:00:00.000Z', ...over })
    }
    const room = await small.makeRoom(repo, 'p', made)
    expect(room.room).toBe(true)
    expect(room.removed.map(r => r.thread.id)).toEqual(['thr_55555552aaaa'])
    expect(existsSync(made[0]!.worktree!)).toBe(true)
    // Only a working one left, and the cap is reached again: no room, nothing removed.
    await small.prepare({ projectId: 'p', threadId: 'thr_55555553aaaa', title: 't3', folder: repo })
    const none = await small.makeRoom(repo, 'p', [made[0]!])
    expect(none).toEqual({ room: false, removed: [] })
  })
})

// ─── The runner with worktrees ───────────────────────────────────────────────

class FakeSessions {
  readonly created: Array<CreateSessionOptions & { id: string }> = []
  readonly sent = new Map<string, string[]>()
  private readonly complete = new Set<(evt: SessionCompletionEvent) => void>()
  readonly api = {
    createSession: async (_ws: string, options?: CreateSessionOptions) => {
      const id = `s${this.created.length + 1}`
      this.created.push({ ...options!, id })
      return { id } as never
    },
    sendMessage: async (sessionId: string, message: string) => { this.sent.set(sessionId, [...(this.sent.get(sessionId) ?? []), message]) },
    onSessionComplete: (listener: (evt: SessionCompletionEvent) => void) => {
      this.complete.add(listener)
      return () => { this.complete.delete(listener) }
    },
    onSessionActivity: () => () => {},
    cancelProcessing: async () => {},
    isWaitingForPerson: () => false,
  } as unknown as ThreadRunnerSessions
  end(sessionId: string, finalText = 'Done.') {
    for (const l of [...this.complete]) l({ sessionId, workspaceId: 'ws', reason: 'complete', finalText })
  }
}

describe('ThreadRunner with worktrees', () => {
  let root: string
  let sessions: FakeSessions
  let runner: ThreadRunner

  beforeEach(() => {
    root = join(dir, 'workspace')
    sessions = new FakeSessions()
    runner = new ThreadRunner(
      {
        sessions: sessions.api,
        settings: () => ({ ...DEFAULT_THREADS_SETTINGS, maxAtOnce: 3 }),
        changed: () => {},
        isFolderTrusted: () => true,
        worktrees,
        setupEnv: async () => ({ PORT: '4100' }),
      },
      (_ws, idOrSlug) => loadProject(root, idOrSlug) ?? loadProjectById(root, idOrSlug)!,
    )
  })

  const add = (slug: string, title: string, over: Partial<ThreadRecord> = {}): ThreadRecord => {
    const th: ThreadRecord = { id: newThreadsId('thr'), title, task: `Do ${title}`, createdAt: new Date().toISOString(), folder: repo, isolation: 'worktree', waitsFor: [], doneWhen: [], labels: [], ...over }
    updateThreads(root, slug, threads => { threads.push(th) })
    appendProjectChatEntry(root, slug, { id: newThreadsId('msg'), at: th.createdAt, kind: 'thread_card', threadId: th.id, title })
    return th
  }
  const get = (slug: string, id: string) => readThreadsIndex(root, slug).threads.find(t => t.id === id)!

  it('starts each thread in its own worktree and tells it so; Chat and folder isolation stay in the folder', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: repo })
    const a = add(project.slug, 'Edit app')
    const b = add(project.slug, 'Edit app too')
    const chat = add(project.slug, 'Explain', { mode: 'chat' })
    const shared = add(project.slug, 'Shared', { isolation: 'folder' })
    await runner.schedule('ws', project.id)
    const ra = get(project.slug, a.id)
    expect(ra.worktree).toBe(join(base, `thread-shop-${threadIdKey(a.id)}`))
    expect(ra.branch).toBe(`nexgile/thread-${threadIdKey(project.id)}/edit-app`)
    expect(ra.base).toBe('origin/main')
    expect(get(project.slug, b.id).branch).toBe(`nexgile/thread-${threadIdKey(project.id)}/edit-app-too`)
    expect(sessions.created.find(s => s.name === 'Edit app')!.workingDirectory).toBe(ra.worktree)
    expect(sessions.created.find(s => s.name === 'Explain')!.workingDirectory).toBe(repo)
    expect(get(project.slug, chat.id).worktree).toBeUndefined()
    expect(get(project.slug, shared.id).worktree).toBeUndefined()
    const first = sessions.sent.get(sessions.created.find(s => s.name === 'Edit app')!.id)![0]!
    expect(first).toContain(`You work in a git worktree of your own: ${ra.worktree}`)
    expect(first).toContain(ra.branch!)
    expect(first).toContain(`Nexgile-Thread: ${threadIdKey(project.id)}/${threadIdKey(a.id)}`)
    const env = getThreadCommandEnv(sessions.created[0]!.id)!
    const index = Number(env.GIT_CONFIG_COUNT) - 1
    expect(env[`GIT_CONFIG_KEY_${index}`]).toBe('core.hooksPath')
    expect(env[`GIT_CONFIG_VALUE_${index}`]).toBe(worktrees.hooksDir(a.id))
  })

  it('starts a Queued thread whose worktree was made in the moment in which the app ended', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: repo })
    const th = add(project.slug, 'Edit app')
    await worktrees.prepare({ projectId: project.id, threadId: th.id, title: th.title, folder: repo })
    expect(threadState(get(project.slug, th.id))).toBe('queued')
    await runner.schedule('ws', project.id)
    const record = get(project.slug, th.id)
    expect(threadState(record)).toBe('working')
    expect(record.branch).toBe(`nexgile/thread-${threadIdKey(project.id)}/edit-app`)
    expect(readdirSync(base)).toEqual([`thread-shop-${threadIdKey(th.id)}`])
  })

  it('marks what the end of the app cut off without starting the Queued ones', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: repo })
    const cut = add(project.slug, 'Cut off', { running: true, sessionId: 'gone' })
    const next = add(project.slug, 'Next')
    await runner.markCutOff('ws', project.slug)
    expect(threadState(get(project.slug, cut.id))).toBe('stopped')
    expect(threadState(get(project.slug, next.id))).toBe('queued')
    expect(sessions.created).toEqual([])
    await runner.schedule('ws', project.id)
    expect(threadState(get(project.slug, next.id))).toBe('working')
  })

  it('tells a thread\'s git which variables hold secrets: the workspace\'s and the project\'s', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: repo })
    updateProject(root, project.slug, { environment: { variables: [{ name: 'STAGE', value: 'staging' }], secretNames: ['PROJECT_TOKEN'] } })
    const thread = add(project.slug, 'Edit app')
    setExtraCommandEnv(() => ({ WORKSPACE_TOKEN: 'made-up-value-1' }))
    try {
      await runner.schedule('ws', project.id)
    } finally {
      setExtraCommandEnv(null)
    }
    const hook = readFileSync(join(worktrees.hooksDir(thread.id), 'prepare-commit-msg'), 'utf8')
    expect(hook).toContain('for name in WORKSPACE_TOKEN PROJECT_TOKEN; do')
    expect(hook).not.toContain('made-up-value-1')
  })

  it('runs the setup command first; a failed one waits on Retry setup or Start anyway', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: repo })
    const setupCommand = win ? 'if exist ready.txt (echo port %PORT%) else (exit 1)' : 'test -f ready.txt && echo "port $PORT"'
    updateProject(root, project.slug, { environment: { variables: [], secretNames: [], setupCommand } })
    const th = add(project.slug, 'Needs setup')
    await runner.schedule('ws', project.id)
    await runner.settled()
    await runner.schedule('ws', project.id)
    let rec = get(project.slug, th.id)
    expect(rec.setup?.state).toBe('failed')
    expect(threadState(rec)).toBe('needs_you')
    expect(sessions.created).toHaveLength(0)

    writeFileSync(join(rec.worktree!, 'ready.txt'), '')
    await runner.retrySetup('ws', project.id, th.id)
    await runner.settled()
    await runner.schedule('ws', project.id)
    rec = get(project.slug, th.id)
    expect(rec.setup).toMatchObject({ state: 'done' })
    expect(rec.setup?.output).toContain('port 4100')
    expect(threadState(rec)).toBe('working')
    expect(sessions.created).toHaveLength(1)

    const other = add(project.slug, 'Skips setup')
    await runner.schedule('ws', project.id)
    await runner.settled()
    expect(threadState(get(project.slug, other.id))).toBe('needs_you')
    await runner.startAnyway('ws', project.id, other.id)
    await runner.schedule('ws', project.id)
    expect(get(project.slug, other.id).setup?.state).toBe('skipped')
    expect(sessions.created.map(s => s.name)).toEqual(['Needs setup', 'Skips setup'])
  })

  it('resolving keeps a worktree with an unpushed commit; a clean one goes and Reopen brings it back', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: repo })
    const kept = add(project.slug, 'Has commit')
    const clean = add(project.slug, 'Has edits')
    await runner.schedule('ws', project.id)
    const k = get(project.slug, kept.id)
    const c = get(project.slug, clean.id)
    writeFileSync(join(k.worktree!, 'app.ts'), 'export const a = 11\n')
    sh(k.worktree!, ['commit', '-qam', 'eleven'])
    writeFileSync(join(c.worktree!, 'notes.md'), 'draft\n')
    for (const s of sessions.created) {
      await getThreadReportCallbacks(s.id)!.report({ outcome: 'finished', summary: 'Done.', did: '' })
      sessions.end(s.id)
    }

    const resolvedKept = await runner.resolveThread('ws', project.id, kept.id)
    expect(resolvedKept.resolvedAt).toBeDefined()
    expect(resolvedKept.worktreeKept).toMatchObject({ reason: 'unpushed', unpushed: 1 })
    expect(existsSync(k.worktree!)).toBe(true)

    const resolvedClean = await runner.resolveThread('ws', project.id, clean.id)
    expect(resolvedClean.worktreeRemovedAt).toBeDefined()
    expect(resolvedClean.snapshotRef).toBe(`refs/nexgile/snapshots/${threadIdKey(clean.id)}`)
    expect(existsSync(c.worktree!)).toBe(false)

    const reopened = await runner.reopenThread('ws', project.id, clean.id)
    expect(reopened.resolvedAt).toBeUndefined()
    expect(reopened.worktreeRemovedAt).toBeUndefined()
    expect(readFileSync(join(c.worktree!, 'notes.md'), 'utf8')).toBe('draft\n')
    expect(threadState(get(project.slug, clean.id))).toBe('finished')
  })

  it('Reopen right after Resolve, and by two people at once: everybody gets the whole worktree with its edits', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: repo })
    const thread = add(project.slug, 'Has edits')
    await runner.schedule('ws', project.id)
    const worktree = get(project.slug, thread.id).worktree!
    writeFileSync(join(worktree, 'notes.md'), 'draft\n')
    const chat = sessions.created[0]!
    await getThreadReportCallbacks(chat.id)!.report({ outcome: 'finished', summary: 'Done.', did: '' })
    sessions.end(chat.id)

    const resolving = runner.resolveThread('ws', project.id, thread.id)
    const reopened = Promise.all([1, 2, 3].map(async () => {
      const back = await runner.reopenThread('ws', project.id, thread.id)
      return { open: !back.resolvedAt && !back.worktreeRemovedAt, notes: readFileSync(join(worktree, 'notes.md'), 'utf8') }
    }))
    await resolving
    expect(await reopened).toEqual(Array.from({ length: 3 }, () => ({ open: true, notes: 'draft\n' })))
    expect(get(project.slug, thread.id)).not.toHaveProperty('worktreeRemovedAt')
  })

  it('a message to an open thread whose worktree went to make room brings it back first, never the checkout', async () => {
    const small = new ThreadWorktrees({ base, hooksBase: join(dir, 'hooks'), maxPerRepo: 1 })
    const one = new ThreadRunner(
      { sessions: sessions.api, settings: () => ({ ...DEFAULT_THREADS_SETTINGS, maxAtOnce: 3 }), changed: () => {}, isFolderTrusted: () => true, worktrees: small },
      (_ws, idOrSlug) => loadProject(root, idOrSlug) ?? loadProjectById(root, idOrSlug)!,
    )
    const project = createProject(root, { name: 'Shop', workingDirectory: repo })
    const a = add(project.slug, 'First')
    await one.schedule('ws', project.id)
    const firstPlace = get(project.slug, a.id).worktree!
    writeFileSync(join(firstPlace, 'notes.md'), 'kept\n')
    sessions.end(sessions.created[0]!.id)
    // B needs the only place: A is idle, so its worktree goes (snapshotted).
    const b = add(project.slug, 'Second')
    await one.schedule('ws', project.id)
    expect(get(project.slug, a.id).worktreeRemovedAt).toBeDefined()
    expect(existsSync(firstPlace)).toBe(false)
    sessions.end(sessions.created[1]!.id)

    // The person writes to A: its worktree comes back (B's goes) before the words reach it.
    expect(await one.sendFromPerson('ws', project.id, a.id, 'One more thing')).toBe('resumed')
    const aSession = sessions.created[0]!.id
    for (let i = 0; i < 100 && !(sessions.sent.get(aSession) ?? []).includes('One more thing'); i++) await new Promise(r => setTimeout(r, 20))
    expect(sessions.sent.get(aSession)).toContain('One more thing')
    expect(existsSync(firstPlace)).toBe(true)
    expect(readFileSync(join(firstPlace, 'notes.md'), 'utf8')).toBe('kept\n')
    expect(get(project.slug, a.id).worktreeRemovedAt).toBeUndefined()
    expect(get(project.slug, b.id).worktreeRemovedAt).toBeDefined()
    // Nothing of A's ever ran in the person's checkout.
    expect(existsSync(join(repo, 'notes.md'))).toBe(false)
  })

  it('starts new worktrees from the project\'s base branch, and lists the branches to choose from', async () => {
    sh(repo, ['checkout', '-q', '-b', 'develop'])
    writeFileSync(join(repo, 'dev.ts'), 'export const dev = true\n')
    sh(repo, ['add', '.'])
    sh(repo, ['commit', '-qm', 'dev'])
    sh(repo, ['push', '-q', 'origin', 'develop'])
    sh(repo, ['checkout', '-q', 'main'])
    sh(repo, ['branch', '-q', 'local-only'])
    expect(await worktrees.branchChoices(repo)).toEqual({ default: 'main', names: ['develop', 'local-only', 'main'] })

    const project = createProject(root, { name: 'Shop', workingDirectory: repo })
    updateProject(root, project.slug, { threadSettings: { baseBranch: 'develop' } })
    const th = add(project.slug, 'On develop')
    await runner.schedule('ws', project.id)
    const rec = get(project.slug, th.id)
    expect(rec.base).toBe('origin/develop')
    expect(existsSync(join(rec.worktree!, 'dev.ts'))).toBe(true)

    // A local-only branch is used as it is; one the repository lacks fails the thread with why.
    updateProject(root, project.slug, { threadSettings: { baseBranch: 'local-only' } })
    const local = add(project.slug, 'On local')
    await runner.schedule('ws', project.id)
    expect(get(project.slug, local.id).base).toBe('local-only')
    updateProject(root, project.slug, { threadSettings: { baseBranch: 'gone' } })
    const missing = add(project.slug, 'Nowhere')
    await runner.schedule('ws', project.id)
    const failed = get(project.slug, missing.id)
    expect(failed.lastReport?.report.outcome).toBe('failed')
    expect(failed.lastReport?.report.summary).toContain('The base branch "gone" is not in')
  })

  it('works in the folder itself while the repository has no commit to branch from', async () => {
    const fresh = join(dir, 'fresh')
    mkdirSync(fresh)
    sh(fresh, ['init', '-q'])
    const project = createProject(root, { name: 'Fresh', workingDirectory: fresh })
    const th = add(project.slug, 'First code', { folder: fresh })
    await runner.schedule('ws', project.id)
    expect(get(project.slug, th.id).worktree).toBeUndefined()
    expect(threadState(get(project.slug, th.id))).toBe('working')
    expect(sessions.created[0]!.workingDirectory).toBe(fresh)
  })

  it('#2305: tells a thread which check of the repository refused the merge, and what it wrote', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: repo })
    const th = add(project.slug, 'Checked')
    await runner.schedule('ws', project.id)
    const rec = get(project.slug, th.id)
    writeFileSync(join(rec.worktree!, 'app.ts'), 'export const a = 12\n')
    sh(rec.worktree!, ['commit', '-qam', 'twelve'])
    sessions.end(sessions.created[0]!.id)
    writeFileSync(join(repo, 'other.ts'), 'x\n')
    sh(repo, ['add', 'other.ts'])
    sh(repo, ['commit', '-qm', 'other'])
    sh(repo, ['push', '-q'])
    mkdirSync(join(repo, '.git/hooks'), { recursive: true })
    writeFileSync(join(repo, '.git/hooks/pre-merge-commit'), '#!/bin/sh\necho "2 tests failed"\nexit 1\n', { mode: 0o755 })

    expect(await runner.updateFromBase('ws', project.id, th.id)).toMatchObject({ outcome: 'failed' })
    const told = sessions.sent.get(sessions.created[0]!.id)!.at(-1)!
    expect(told).toContain('the Git hook `pre-merge-commit`')
    expect(told).toContain('2 tests failed')
    expect(told).toContain('Do not go around the check')
    expect(threadState(get(project.slug, th.id))).toBe('working')
  })

  it('posts how Update from base went and tells a conflicting thread to resolve it', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: repo })
    const th = add(project.slug, 'Conflicts')
    await runner.schedule('ws', project.id)
    const rec = get(project.slug, th.id)
    writeFileSync(join(rec.worktree!, 'app.ts'), 'export const a = 12\n')
    sh(rec.worktree!, ['commit', '-qam', 'twelve'])
    sessions.end(sessions.created[0]!.id)
    writeFileSync(join(repo, 'app.ts'), 'export const a = 13\n')
    sh(repo, ['commit', '-qam', 'thirteen'])
    sh(repo, ['push', '-q'])

    const result = await runner.updateFromBase('ws', project.id, th.id)
    expect(result).toEqual({ outcome: 'conflict', detail: 'app.ts' })
    const event = readProjectChat(root, project.slug).find(e => e.kind === 'event' && e.event === 'update_from_base')
    expect(event).toMatchObject({ threadId: th.id, outcome: 'conflict', detail: 'app.ts' })
    const told = sessions.sent.get(sessions.created[0]!.id)!
    expect(told.at(-1)).toContain('conflicts in: app.ts')
    expect(threadState(get(project.slug, th.id))).toBe('working')
  })
})
