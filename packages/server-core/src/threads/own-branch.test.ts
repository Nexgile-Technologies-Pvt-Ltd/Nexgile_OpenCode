/** #2305: a thread's branch gets another name while it works. With real Git, a clone and its remote. */
import { afterAll, describe, expect, it } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MAY_RENAME, PUSHES } from '@nexgile/shared/threads/branch-names'
import { dropRefusedBranch, newNameOf } from './own-branch'

const root = mkdtempSync(join(tmpdir(), 'own-branch-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))
const TRAILER = 'Nexgile-Thread: 1a2b3c4d/9f8e7d6c'
const OWN = 'nexgile/thread-1a2b3c4d/x'
let count = 0

function world() {
  const at = join(root, String(++count))
  const sh = (dir: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@acme.test', ...args], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', `${at}.git`])
  execFileSync('git', ['clone', '-q', `${at}.git`, at], { stdio: 'ignore' })
  const git = (...args: string[]) => sh(at, ...args)
  const commit = (message: string) => { writeFileSync(join(at, 'a.txt'), `${Math.random()}`); git('add', '.'); git('commit', '-q', '-m', message) }
  git('checkout', '-q', '-b', 'main')
  commit('First')
  git('push', '-q', 'origin', 'main')
  git('checkout', '-q', '-b', OWN)
  const look = (taken: string[] = [], branch = OWN, isRefused = false) => newNameOf({ worktree: at, branch, base: 'origin/main', trailer: TRAILER, isRefused }, new Set(taken))
  return { at, git, commit, look }
}
const mine = `Line 1\n\n${TRAILER}`

describe('the new name of a thread\'s branch', () => {
  it('is followed when it was renamed, and when the work went on in a new one', async () => {
    const a = world()
    a.commit(mine)
    expect(await a.look()).toBeUndefined()
    a.git('branch', '-m', 'feature/x')
    expect(await a.look()).toBe('feature/x')
    const b = world()
    b.commit(mine)
    b.git('checkout', '-q', '-b', 'feature/x')
    b.commit(mine)
    // until it is pushed it may be one for a try, from which the thread comes back
    expect(await b.look()).toBeUndefined()
    // where the host takes none of the first name, there is no way back: the second branch is a new name
    expect(await b.look([], OWN, true)).toBe('feature/x')
    b.git('push', '-q', 'origin', 'feature/x')
    expect(await b.look()).toBe('feature/x')
    await dropRefusedBranch({ worktree: b.at, branch: OWN })
    expect(b.git('branch', '--format=%(refname:short)').split('\n')).toEqual(['feature/x', 'main'])
  })
  it('leaves a second branch where it is that has more than the new one', async () => {
    const a = world()
    a.commit(mine)
    a.git('checkout', '-q', '-b', 'try', 'main')
    await dropRefusedBranch({ worktree: a.at, branch: OWN })
    expect(a.git('branch', '--format=%(refname:short)').split('\n')).toContain(OWN)
  })
  it('is followed when the thread pushed it already', async () => {
    const a = world()
    a.commit(mine)
    a.git('branch', '-m', 'feature/x')
    a.git('push', '-q', 'origin', 'feature/x')
    a.commit(mine)
    expect(await a.look()).toBe('feature/x')
  })
  it('is not one that belongs to somebody else', async () => {
    const a = world()
    // a colleague's branch of this name is on the remote, and the thread has its commit
    a.commit('By a colleague')
    a.git('push', '-q', 'origin', `${OWN}:feature/x`)
    a.commit(mine)
    a.git('branch', '-m', 'feature/x')
    expect(await a.look()).toBeUndefined()
    // the base, another thread's branch, and no branch at all
    const b = world()
    b.git('checkout', '-q', 'main')
    expect(await b.look()).toBeUndefined()
    b.git('checkout', '-q', '-b', 'feature/other')
    expect(await b.look(['feature/other'])).toBeUndefined()
    b.git('checkout', '-q', '--detach')
    expect(await b.look()).toBeUndefined()
    // only a look at another branch: the work is still in its own
    const c = world()
    c.commit(mine)
    c.git('checkout', '-q', '-b', 'try', 'main')
    expect(await c.look()).toBeUndefined()
  })
  it('is not guessed while the remote does not answer', async () => {
    const a = world()
    a.commit(mine)
    a.git('branch', '-m', 'feature/x')
    a.git('remote', 'set-url', 'origin', join(root, 'not-there'))
    expect(await a.look()).toBeUndefined()
  })
})

it('knows the commands that may rename and those that push', () => {
  for (const command of ['git branch -m feature/x', 'git -C /w branch -M a b', 'cd /w && git branch --move a b', 'git checkout -b feature/x', 'git switch -c feature/x', 'git checkout -q -B x']) expect({ command, is: MAY_RENAME.test(command) }).toEqual({ command, is: true })
  for (const command of ['git branch', 'git branch -a', 'git checkout main', 'git commit -m "branch -m"', 'echo checkout -b']) expect({ command, is: MAY_RENAME.test(command) }).toEqual({ command, is: false })
  expect(PUSHES.test('git add . && git -C /w push -u origin x')).toBe(true)
  expect(PUSHES.test('git stash')).toBe(false)
})
