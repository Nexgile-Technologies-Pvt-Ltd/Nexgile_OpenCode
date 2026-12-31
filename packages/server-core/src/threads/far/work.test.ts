/** MCH-2: a thread's branch and what it did not commit, handed over to the workspace's repository. With the real Git. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { spawnSync } from 'child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { delimiter, join } from 'path'
import type { ThreadRecord } from '@nexgile/shared/threads'
import { threadTurnRef } from '@nexgile/shared/threads/review'
import { ThreadReviewGit } from '../review'
import { checkoutsOf, commitsOf, dropWork, farChangesRef, otherChangesRef, packWork, placeWork, WorkNeedsMore } from './work'

const THREAD = 'thr_0123456789ab'
const BRANCH = 'nexgile/thread-1/one'
let dir: string
let home: string
let there: string
const git = (cwd: string, ...args: string[]) => {
  const run = spawnSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.test', ...args], { cwd, encoding: 'utf8' })
  if (run.status !== 0) throw new Error(`git ${args.join(' ')}: ${run.stderr}`)
  return run.stdout.trim()
}

// In the cloud each Git runs in a sandbox of its repository, and has no path to where the runner keeps what goes over the line
const path = process.env.PATH
let sandbox: string
beforeAll(() => {
  sandbox = mkdtempSync(join(tmpdir(), 'far-git-'))
  writeFileSync(join(sandbox, 'git'), `#!/bin/sh\nfor word; do case "$word" in */packs/*) echo "fatal: Unable to create '$word': No such file or directory" >&2; exit 128;; esac; done\nexec ${JSON.stringify(Bun.which('git')!)} "$@"\n`)
  chmodSync(join(sandbox, 'git'), 0o755)
  process.env.PATH = `${sandbox}${delimiter}${path}`
})
afterAll(() => {
  process.env.PATH = path
  rmSync(sandbox, { recursive: true, force: true })
})

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'far-work-'))
  mkdirSync(join(dir, 'packs'))
  home = join(dir, 'home')
  mkdirSync(home)
  git(home, 'init', '-q', '-b', 'main')
  writeFileSync(join(home, 'a.txt'), 'a\n')
  git(home, 'add', '-A')
  git(home, 'commit', '-qm', 'first')
  // The machine's disk is a copy of the workspace's
  there = join(dir, 'there')
  spawnSync('cp', ['-a', home, there])
  git(there, 'checkout', '-qb', BRANCH)
})
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

const review = () => new ThreadReviewGit({ scratch: join(dir, 'review'), hooksBase: join(dir, 'hooks') })
const pack = async (has: string[], last?: string, checkout: Partial<Parameters<typeof packWork>[0]['checkout']> = {}) =>
  packWork({ checkout: { worktree: there, folder: home, branch: BRANCH, base: 'main', ...checkout }, threadId: THREAD, has, last, file: join(dir, 'packs', 'work.bundle'), review: review() })
const change = (name: string, text = name) => { writeFileSync(join(there, name), text) }

describe('the work of a thread elsewhere', () => {
  it('its commits, what it did not commit and new files are in the workspace, whose own checkout stays as it is', async () => {
    const has = await commitsOf(there)
    expect(has).toEqual([git(home, 'rev-parse', 'HEAD')])
    change('b.txt')
    git(there, 'add', '-A')
    git(there, 'commit', '-qm', 'second')
    change('a.txt', 'changed\n')
    change('new.txt')
    git(there, 'update-ref', threadTurnRef(THREAD), 'HEAD~1')
    const { head, file, state } = (await pack(has))!
    expect(head).toMatchObject({ place: 'work', folder: home, branch: BRANCH, base: has[0], commit: git(there, 'rev-parse', 'HEAD') })
    await placeWork(head, file!, THREAD)
    expect(git(home, 'show', `${BRANCH}:b.txt`)).toBe('b.txt')
    expect(git(home, 'diff', '--name-only', BRANCH, farChangesRef(THREAD)).split('\n')).toEqual(['a.txt', 'new.txt'])
    expect(git(home, 'rev-parse', threadTurnRef(THREAD))).toBe(has[0]!)
    expect([git(home, 'status', '--porcelain'), git(home, 'branch', '--show-current')]).toEqual(['', 'main'])
    // Nothing of it is left behind there, and nothing goes again
    expect(git(there, 'for-each-ref', 'refs/nexgile/handing')).toBe('')
    expect(git(there, 'status', '--porcelain')).toContain('new.txt')
    expect(await pack(has, state)).toBeNull()

    // It committed them: nothing is beside the branch any more
    git(there, 'add', '-A')
    git(there, 'commit', '-qm', 'third')
    const next = (await pack([head.commit, head.changes!], state))!
    await placeWork(next.head, next.file!, THREAD)
    expect(git(home, 'rev-parse', BRANCH)).toBe(git(there, 'rev-parse', 'HEAD'))
    expect(git(home, 'for-each-ref', farChangesRef(THREAD))).toBe('')
  })

  it('what the workspace lacks is asked for whole, and nothing is moved until it came', async () => {
    change('b.txt')
    git(there, 'add', '-A')
    git(there, 'commit', '-qm', 'second')
    const second = git(there, 'rev-parse', 'HEAD')
    change('c.txt')
    git(there, 'add', '-A')
    git(there, 'commit', '-qm', 'third')
    // It says that the workspace has the second one, which it does not
    const { head, file } = (await pack([second]))!
    await expect(placeWork(head, file!, THREAD)).rejects.toBeInstanceOf(WorkNeedsMore)
    await expect(placeWork(head, null, THREAD)).rejects.toBeInstanceOf(WorkNeedsMore)
    expect(git(home, 'branch', '--list', BRANCH)).toBe('')
    const whole = (await pack([]))!
    await placeWork(whole.head, whole.file!, THREAD)
    expect(git(home, 'log', '--format=%s', BRANCH).split('\n')).toEqual(['third', 'second', 'first'])
  })

  it('a branch that went back goes back in the workspace too, and one without news needs no bundle', async () => {
    change('b.txt')
    git(there, 'add', '-A')
    git(there, 'commit', '-qm', 'second')
    const first = (await pack([]))!
    await placeWork(first.head, first.file!, THREAD)
    git(there, 'reset', '-q', '--hard', 'HEAD~1')
    const back = (await pack([first.head.commit, git(home, 'rev-parse', 'main')], first.state))!
    expect(back.file).toBeUndefined()
    await placeWork(back.head, null, THREAD)
    expect(git(home, 'rev-parse', BRANCH)).toBe(git(home, 'rev-parse', 'main'))
  })

  it('another repository of the thread has its own place, and all of it goes with the thread', async () => {
    change('other.txt')
    const { head, file } = (await pack([], undefined, { isOther: true }))!
    await placeWork(head, file!, THREAD)
    expect(git(home, 'diff', '--name-only', BRANCH, otherChangesRef(THREAD, home))).toBe('other.txt')
    expect(git(home, 'for-each-ref', threadTurnRef(THREAD))).toBe('')
    await dropWork(home, THREAD)
    expect(git(home, 'for-each-ref', 'refs/nexgile/far')).toBe('')
    expect(git(home, 'branch', '--list', BRANCH)).not.toBe('')
  })

  it('a branch that somebody has checked out in the workspace moves with their folder, or stays when they changed it', async () => {
    git(home, 'checkout', '-qb', BRANCH)
    change('b.txt')
    git(there, 'add', '-A')
    git(there, 'commit', '-qm', 'second')
    const first = (await pack([]))!
    await placeWork(first.head, first.file!, THREAD)
    expect([git(home, 'status', '--porcelain'), existsSync(join(home, 'b.txt')), git(home, 'rev-parse', 'HEAD')]).toEqual(['', true, first.head.commit])
    // Both change the same file now
    writeFileSync(join(home, 'b.txt'), 'by hand\n')
    change('b.txt', 'by the thread\n')
    git(there, 'commit', '-qam', 'third')
    const second = (await pack([], first.state))!
    await placeWork(second.head, second.file!, THREAD)
    expect([git(home, 'rev-parse', 'HEAD'), git(home, 'status', '--porcelain')]).toEqual([first.head.commit, 'M b.txt'])
    expect(git(home, 'show', `${second.head.commit}:b.txt`)).toBe('by the thread')
    expect(git(home, 'rev-parse', `${farChangesRef(THREAD)}-branch`)).toBe(second.head.commit)
    git(home, 'checkout', '-q', '-f', 'main')
    await placeWork(second.head, null, THREAD)
    expect([git(home, 'rev-parse', BRANCH), git(home, 'for-each-ref', `${farChangesRef(THREAD)}-branch`)]).toEqual([second.head.commit, ''])
  })

  it('knows the checkouts of a thread that are still there', () => {
    const thread = { worktree: '/w/1', branch: 'x', base: 'main', repos: [{ folder: '/r/2', worktree: '/w/2', branch: 'x', base: 'dev' }, { folder: '/r/3', worktree: '/w/3', branch: 'x', base: 'main', removedAt: 'now' }] } as unknown as ThreadRecord
    expect(checkoutsOf(thread, '/r/1')).toEqual([{ worktree: '/w/1', folder: '/r/1', branch: 'x', base: 'main' }, { worktree: '/w/2', folder: '/r/2', branch: 'x', base: 'dev', isOther: true }])
    expect(checkoutsOf({ ...thread, worktreeRemovedAt: 'now', repos: undefined }, '/r/1')).toEqual([])
  })
})
