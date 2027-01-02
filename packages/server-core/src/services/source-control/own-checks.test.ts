/**
 * #2305: a repository with checks of its own before a commit and a push, and work of its own afterwards (Git's hooks), in the Source Control
 * view. Real Git, real scripts.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { addTrustedFolder, removeTrustedFolder } from '@nexgile/shared/config/trusted-folders'
import { hookStopOf } from '@nexgile/shared/git/hook-words'
import { gitWithHooks } from '../git-hooks'
import { commit, createBranch, getStatus, pull, push, stage, stop, switchBranch, sync } from './operations'

setDefaultTimeout(30_000)

const NAMES = { GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 't@example.com', GIT_CONFIG_GLOBAL: '/dev/null' }
const before: Record<string, string | undefined> = {}
let base: string
let repo: string
let count = 0

const sh = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
const put = (name: string, text = name) => writeFileSync(join(repo, name), text)
const hook = (name: string, ...lines: string[]) => {
  const file = join(repo, '.git/hooks', name)
  mkdirSync(join(repo, '.git/hooks'), { recursive: true })
  writeFileSync(file, `#!/bin/sh\n${lines.join('\n')}\n`)
  chmodSync(file, 0o755)
}
const said = async (work: Promise<unknown>) => {
  const message = await work.then(() => 'it went', (error: Error) => error.message)
  return hookStopOf(message) ?? message
}
const until = async (is: () => boolean) => {
  for (let tries = 0; tries < 200 && !is(); tries++) await Bun.sleep(25)
  expect(is()).toBe(true)
}
const isAlive = (pid: string) => {
  try {
    process.kill(Number(pid), 0)
    return true
  } catch {
    return false
  }
}
const left = () => readdirSync(join(repo, '.git')).filter(name => name.startsWith('nexgile-') || name.endsWith('.lock'))

beforeAll(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'own-checks-')))
  // Nothing of a folder runs before somebody trusts it, its checks neither
  addTrustedFolder(base)
  for (const [key, value] of Object.entries(NAMES)) {
    before[key] = process.env[key]
    process.env[key] = value
  }
})
afterAll(() => {
  for (const [key, value] of Object.entries(before)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  removeTrustedFolder(base)
  rmSync(base, { recursive: true, force: true })
})
beforeEach(async () => {
  repo = join(base, `repo-${++count}`)
  mkdirSync(repo)
  sh(repo, 'init', '-q', '-b', 'main')
  put('first.txt')
  await stage(repo, 'all')
  await commit(repo, 'First')
})

describe('a check before a commit', () => {
  test('that says no is named, with what it wrote and without its colours, and the commit is not made', async () => {
    hook('pre-commit', 'printf "\\033[31m1 problem\\033[0m\\n"', 'echo "src/a.ts:3 unused" >&2', 'exit 1')
    put('a.txt')
    await stage(repo, 'all')
    expect(await said(commit(repo, 'Add a'))).toEqual({ end: 'refused', hook: 'pre-commit', output: '1 problem\nsrc/a.ts:3 unused' })
    expect(sh(repo, 'log', '--format=%s')).toBe('First')
    expect(left()).toEqual([])
    // Repaired, it goes
    hook('pre-commit', 'exit 0')
    expect((await commit(repo, 'Add a')).summary).toBe('Add a')
  })

  test('the one that looks at the message is named too, also when it says nothing', async () => {
    hook('pre-commit', 'echo fine')
    hook('commit-msg', 'grep -q "^T-[0-9]" "$1" || exit 3')
    put('a.txt')
    await stage(repo, 'all')
    expect(await said(commit(repo, 'Add a'))).toEqual({ end: 'refused', hook: 'commit-msg', output: 'fine' })
    expect((await commit(repo, 'T-1 Add a')).summary).toBe('T-1 Add a')
  })

  test('what Git itself refuses stays in the words of Git, beside a check that said yes', async () => {
    hook('pre-commit', 'exit 0')
    await expect(commit(repo, 'Nothing')).rejects.toThrow('There are no staged changes to commit')
    await expect(switchBranch(repo, 'not-there')).rejects.toThrow(/^pathspec 'not-there'|invalid reference/)
  })

  test('a Git command of the check that fails does not count, only what the check makes of it', async () => {
    hook('pre-commit', 'git checkout -q not-there 2>/dev/null', 'exit 0')
    put('a.txt')
    await stage(repo, 'all')
    expect((await commit(repo, 'Add a')).summary).toBe('Add a')
  })

  test('can be stopped with all that it started, and the same files can be committed again', async () => {
    hook('pre-commit', `echo "Running the tests"`, `sleep 60 & echo $! > ${repo}/../child`, 'wait')
    put('a.txt')
    await stage(repo, 'all')
    const child = join(base, 'child')
    rmSync(child, { force: true })
    expect(await stop(repo)).toEqual({ stopped: false })
    const work = said(commit(repo, 'Add a'))
    await until(() => existsSync(child) && readFileSync(child, 'utf8').trim() !== '')
    const pid = readFileSync(child, 'utf8').trim()
    expect(isAlive(pid)).toBe(true)
    expect(await stop(repo)).toEqual({ stopped: true })
    expect(await work).toEqual({ end: 'stopped', hook: 'pre-commit', output: 'Running the tests' })
    await until(() => !isAlive(pid))
    expect(left()).toEqual([])
    expect(await stop(repo)).toEqual({ stopped: false })
    rmSync(join(repo, '.git/hooks/pre-commit'))
    expect((await commit(repo, 'Add a')).summary).toBe('Add a')
  })

  test('that takes too long is ended, and says so', async () => {
    hook('pre-commit', 'echo "Still waiting"', 'sleep 60')
    put('a.txt')
    await stage(repo, 'all')
    const run = await gitWithHooks(repo, ['commit', '-q', '-m', 'Add a'], { timeoutMs: 700 })
    expect(run).toMatchObject({ ok: false, ended: 'time', hook: 'pre-commit', stderr: 'Still waiting' })
    expect(left()).toEqual([])
  })

  test('that waits for an answer gets none, and does not wait', async () => {
    hook('pre-commit', 'read answer || echo "nobody answers"', 'exit 1')
    put('a.txt')
    await stage(repo, 'all')
    expect(await said(commit(repo, 'Add a'))).toEqual({ end: 'refused', hook: 'pre-commit', output: 'nobody answers' })
  })
})

describe('what a repository does after the work', () => {
  test('a commit that was made counts, also when somebody stops what comes after it', async () => {
    hook('post-commit', 'touch started', 'sleep 60')
    put('a.txt')
    await stage(repo, 'all')
    const work = commit(repo, 'Add a').then(done => done.summary, (error: Error) => error.message)
    await until(() => existsSync(join(repo, 'started')))
    await stop(repo)
    expect(await work).toBe('Add a')
  })

  test('a changed branch is changed, and the failed install after it is told as what it is', async () => {
    await createBranch(repo, 'other')
    hook('post-checkout', 'echo "install failed"', 'exit 1')
    expect(await said(switchBranch(repo, 'main'))).toEqual({ end: 'after', hook: 'post-checkout', output: 'install failed' })
    expect(sh(repo, 'branch', '--show-current')).toBe('main')
    expect(await said(createBranch(repo, 'third'))).toMatchObject({ end: 'after' })
    expect(sh(repo, 'branch', '--show-current')).toBe('third')
  })
})

describe('with a remote', () => {
  let other: string
  const change = (name: string, text: string) => {
    writeFileSync(join(other, name), text)
    sh(other, 'add', '-A')
    sh(other, 'commit', '-q', '-m', `Theirs: ${name}`)
    sh(other, 'push', '-q', 'origin', 'HEAD:main')
  }
  beforeEach(() => {
    const remote = join(base, `remote-${count}.git`)
    sh(base, 'init', '-q', '--bare', '-b', 'main', remote)
    sh(repo, 'remote', 'add', 'origin', remote)
    sh(repo, 'push', '-q', '-u', 'origin', 'main')
    other = join(base, `other-${count}`)
    sh(base, 'clone', '-q', remote, other)
  })

  test('a check before a push that says no is named, and nothing is there', async () => {
    hook('pre-push', 'cat > /dev/null', 'echo "2 tests failed"', 'exit 1')
    put('a.txt')
    await stage(repo, 'all')
    await commit(repo, 'Add a')
    for (const go of [push, sync]) expect(await said(go(repo))).toMatchObject({ end: 'refused', hook: 'pre-push', output: '2 tests failed' })
    await createBranch(repo, 'topic')
    expect(await said(push(repo))).toMatchObject({ end: 'refused', hook: 'pre-push' })
    expect(sh(other, 'ls-remote', 'origin')).not.toContain('topic')
  })

  test('a pull whose merge a check refuses says so, and the merge waits for its commit', async () => {
    hook('pre-merge-commit', 'echo "the types do not fit"', 'exit 1')
    put('a.txt')
    await stage(repo, 'all')
    await commit(repo, 'Mine')
    change('b.txt', 'theirs')
    expect(await said(pull(repo))).toMatchObject({ end: 'refused', hook: 'pre-merge-commit', output: 'the types do not fit' })
    const state = await getStatus(repo)
    expect(state.kind === 'repo' && state.status.merging).toBeTruthy()
    expect((await commit(repo, '')).summary).toStartWith("Merge branch 'main'")
  })

  test('a pull that somebody stops while the check of its merge runs leaves nothing that looks like their own changes', async () => {
    hook('pre-merge-commit', 'touch .git/started', 'sleep 60')
    put('a.txt')
    await stage(repo, 'all')
    await commit(repo, 'Mine')
    put('first.txt', 'changed and not staged')
    change('b.txt', 'theirs')
    const work = said(pull(repo))
    await until(() => existsSync(join(repo, '.git/started')))
    await stop(repo)
    expect(await work).toMatchObject({ end: 'stopped', hook: 'pre-merge-commit' })
    expect(sh(repo, 'status', '--porcelain')).toBe('M first.txt')
    expect(readFileSync(join(repo, 'first.txt'), 'utf8')).toBe('changed and not staged')
  })

  test('a push that the other side refuses stays in the words of Git', async () => {
    hook('pre-push', 'cat > /dev/null', 'exit 0')
    change('b.txt', 'theirs')
    put('a.txt')
    await stage(repo, 'all')
    await commit(repo, 'Mine')
    await expect(push(repo)).rejects.toThrow(/rejected/)
  })
})
