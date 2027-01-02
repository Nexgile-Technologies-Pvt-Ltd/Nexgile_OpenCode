/**
 * #2305: a repository that keeps some files in Git LFS, and a thread that adds one of them: the pointer goes into the commit and the content up with
 * the push, and where Git LFS has no part in it, no whole file goes into the history without a word. Real Git, and the real Git LFS where it is there.
 */
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { StackGit } from './stack-git'
import { chatHooks, ThreadWorktrees } from './worktrees'

setDefaultTimeout(30_000)

const NO_LFS = !Bun.which('git-lfs')
const SET_UP = '[filter "lfs"]\n\tclean = git-lfs clean -- %f\n\tsmudge = git-lfs smudge --skip -- %f\n\tprocess = git-lfs filter-process --skip\n\trequired = true\n'
const PICTURE = Buffer.from(Array.from({ length: 900 }, (_, at) => (at * 7) % 256))
const oid = createHash('sha256').update(PICTURE).digest('hex')

let root: string
let repo: string
let remote: string
let worktrees: ThreadWorktrees
let settings: string

const run = (cwd: string, args: string[], env: Record<string, string> = {}) => {
  const names = { GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@example.com', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: settings }
  const done = spawnSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, ...names, ...env } })
  return { ok: done.status === 0, out: done.stdout.trim(), err: done.stderr }
}
const must = (cwd: string, args: string[], env?: Record<string, string>) => {
  const done = run(cwd, args, env)
  if (!done.ok) throw new Error(`git ${args.join(' ')}: ${done.err}`)
  return done.out
}
const setUp = (isSetUp: boolean) => writeFileSync(settings, isSetUp ? SET_UP : '')
const isThere = () => existsSync(join(remote, 'lfs/objects', oid.slice(0, 2), oid.slice(2, 4), oid))
const hook = (name: string, text: string) => writeFileSync(join(repo, '.git/hooks', name), `#!/bin/sh\n${text}\n`, { mode: 0o755 })
const isPointer = (cwd: string, file: string, at = 'HEAD') => must(cwd, ['cat-file', 'blob', `${at}:${file}`]).startsWith('version https://git-lfs')

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'large-of-threads-')))
  settings = join(root, 'settings')
  setUp(false)
  remote = join(root, 'remote.git')
  const first = join(root, 'first')
  must(root, ['init', '-q', '--bare', '-b', 'main', remote])
  must(root, ['init', '-q', '-b', 'main', first])
  writeFileSync(join(first, '.gitattributes'), '*.png filter=lfs diff=lfs merge=lfs -text\n')
  writeFileSync(join(first, 'whole.png'), 'was there as an ordinary file before')
  must(first, ['add', '.'])
  must(first, ['commit', '-q', '-m', 'First'])
  must(first, ['push', '-q', remote, 'main'])
  repo = join(root, 'repo')
  must(root, ['clone', '-q', remote, repo])
  mkdirSync(join(repo, '.git/hooks'), { recursive: true })
  worktrees = new ThreadWorktrees({ base: join(root, 'worktrees'), hooksBase: join(root, 'hooks') })
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

/** A thread in its worktree, and a chat in the checkout. */
async function places(): Promise<Array<{ at: string; env: Record<string, string> }>> {
  const place = await worktrees.prepare({ projectId: 'proj_1', threadId: 'thr_1234567890ab', title: 'Pictures', folder: repo })
  if (place.kind !== 'worktree') throw new Error('expected a worktree')
  return [
    { at: place.worktree, env: worktrees.commandEnv('proj_1', 'thr_1234567890ab') },
    { at: repo, env: { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.hooksPath', GIT_CONFIG_VALUE_0: chatHooks(join(root, 'chat-hooks')) } },
  ]
}

describe.skipIf(NO_LFS)('with Git LFS', () => {
  beforeEach(() => setUp(true))

  test('the first large file of a repository goes up with the push that names it', async () => {
    for (const [index, { at, env }] of (await places()).entries()) {
      rmSync(join(remote, 'lfs'), { recursive: true, force: true })
      writeFileSync(join(at, 'a.png'), PICTURE)
      must(at, ['add', 'a.png'], env)
      must(at, ['commit', '-q', '-m', 'A picture'], env)
      expect(isPointer(at, 'a.png')).toBe(true)
      expect(isThere()).toBe(false)
      must(at, ['push', '-q', 'origin', `HEAD:refs/heads/topic-${index}`], env)
      expect(isThere()).toBe(true)
    }
  })

  test('the repository\'s own check before a push has its say first, and gets what Git tells it', async () => {
    const [{ at, env }] = await places() as [{ at: string; env: Record<string, string> }]
    hook('pre-push', `cat > ${root}/refs; [ ! -e ${root}/no ]`)
    writeFileSync(join(at, 'a.png'), PICTURE)
    must(at, ['add', 'a.png'], env)
    must(at, ['commit', '-q', '-m', 'A picture'], env)
    writeFileSync(join(root, 'no'), '')
    expect(run(at, ['push', '-q', 'origin', 'HEAD:refs/heads/topic'], env).ok).toBe(false)
    expect(readFileSync(join(root, 'refs'), 'utf8')).toMatch(/^HEAD [0-9a-f]{40} refs\/heads\/topic 0{40}\n$/)
    expect(isThere()).toBe(false)
    rmSync(join(root, 'no'))
    must(at, ['push', '-q', 'origin', 'HEAD:refs/heads/topic'], env)
    expect(isThere()).toBe(true)
    // Nothing to push is nothing to send
    must(at, ['push', '-q', 'origin', 'HEAD:refs/heads/topic'], env)
  })

  test('a part of a stack that the app pushes by itself, without any hook, has its content there first', async () => {
    const before = process.env.GIT_CONFIG_GLOBAL
    process.env.GIT_CONFIG_GLOBAL = settings
    try {
      const [{ at, env }] = await places() as [{ at: string; env: Record<string, string> }]
      const stack = new StackGit({ scratch: join(root, 'scratch'), noHooks: () => worktrees.noHooks() })
      writeFileSync(join(at, 'a.png'), PICTURE)
      must(at, ['add', 'a.png'], env)
      must(at, ['commit', '-q', '-m', 'A picture'], env)
      const commit = must(at, ['rev-parse', 'HEAD'])
      expect(await stack.push(at, 'part', commit)).toEqual({ ok: true })
      expect(isThere()).toBe(true)
      // What cannot be sent keeps the commits that name it here
      writeFileSync(join(at, 'b.png'), Buffer.concat([PICTURE, PICTURE]))
      must(at, ['add', 'b.png'], env)
      must(at, ['commit', '-q', '-m', 'Another'], env)
      const other = must(at, ['cat-file', 'blob', 'HEAD:b.png']).match(/sha256:([0-9a-f]{64})/)![1]!
      rmSync(join(repo, '.git/lfs/objects', other.slice(0, 2)), { recursive: true })
      expect(await stack.push(at, 'other', must(at, ['rev-parse', 'HEAD']))).toMatchObject({ ok: false, isMoved: false })
      expect(must(remote, ['branch', '--list', 'other'])).toBe('')
    } finally {
      if (before === undefined) delete process.env.GIT_CONFIG_GLOBAL
      else process.env.GIT_CONFIG_GLOBAL = before
    }
  })
})

describe('without Git LFS, or before it is set up', () => {
  test('a file that belongs there is not committed whole, and the agent hears what to do', async () => {
    for (const { at, env } of await places()) {
      mkdirSync(join(at, 'pictures'), { recursive: true })
      for (const name of ['a.png', 'pictures/two words.png', 'bild-größe.png']) writeFileSync(join(at, name), PICTURE)
      writeFileSync(join(at, 'notes.txt'), 'an ordinary file')
      must(at, ['add', '.'], env)
      for (const more of [[], ['--no-verify']]) {
        const no = run(at, ['commit', '-q', '-m', 'Pictures', ...more], env)
        expect(no.ok).toBe(false)
        expect(no.err).toContain('this repository keeps a.png bild-größe.png pictures/two words.png in Git LFS')
        expect(no.err).toContain('`git lfs install`')
        expect(no.err).not.toContain('notes.txt')
      }
      must(at, ['reset', '-q'], env)
      must(at, ['add', 'notes.txt'], env)
      must(at, ['commit', '-q', '-m', 'Notes'], env)
      // On purpose: the repository says so itself
      writeFileSync(join(at, '.gitattributes'), '*.png filter=lfs diff=lfs merge=lfs -text\na.png !filter !diff !merge\n')
      must(at, ['add', '.gitattributes', 'a.png'], env)
      must(at, ['commit', '-q', '-m', 'One of them whole'], env)
    }
  })

  test('a file that was whole before, a pointer, and the files of a merge go through', async () => {
    const [{ at, env }] = await places() as [{ at: string; env: Record<string, string> }]
    writeFileSync(join(at, 'whole.png'), 'changed')
    writeFileSync(join(at, 'pointer.png'), `version https://git-lfs.github.com/spec/v1\noid sha256:${oid}\nsize ${PICTURE.length}\n`)
    must(at, ['add', '.'], env)
    must(at, ['commit', '-q', '-m', 'Both'], env)
    writeFileSync(join(repo, 'theirs.png'), PICTURE)
    must(repo, ['add', '.'])
    must(repo, ['commit', '-q', '-m', 'Theirs, whole'])
    must(at, ['merge', '--no-edit', '--no-ff', 'main'], env)
    // But a pointer that becomes the whole file does not
    writeFileSync(join(at, 'pointer.png'), PICTURE)
    must(at, ['add', '.'], env)
    expect(run(at, ['commit', '-q', '-m', 'Whole now'], env).err).toContain('pointer.png')
  })
})
