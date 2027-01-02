import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  checkRepoPaths,
  commit,
  createBranch,
  discard,
  fetchRemotes,
  fileDiff,
  getStatus,
  initRepository,
  listBranches,
  pull,
  push,
  stage,
  switchBranch,
  sync,
  unstage,
} from './operations'
import { withGitEnv } from './git-exec'
import { MAX_FILES_PER_LIST, parsePorcelainV2 } from './status'
import { buildCommitMessagePrompt, collectCommitContext, CONVENTIONAL_HEADER, normalizeCommitMessage } from './commit-message'

// Each of these starts dozens of programs, and Windows needs long to start one
setDefaultTimeout(30_000)

const IDENTITY = { GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 't@example.com' }
const savedEnv: Record<string, string | undefined> = {}
let base: string

const sh = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...IDENTITY } }).trim()

function freshRepo(name: string): string {
  const dir = join(base, name)
  mkdirSync(dir)
  sh(dir, 'init', '-q', '-b', 'main')
  // Windows runners default to autocrlf, which would rewrite the checked-out files compared below
  sh(dir, 'config', 'core.autocrlf', 'false')
  return dir
}

async function repoStatus(dir: string) {
  const result = await getStatus(dir)
  if (result.kind !== 'repo') throw new Error(`expected a repository, got ${result.kind}`)
  return result.status
}

beforeAll(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'source-control-')))
  // The service runs git with the server's environment: give commits an identity
  for (const [key, value] of Object.entries(IDENTITY)) {
    savedEnv[key] = process.env[key]
    process.env[key] = value
  }
})

afterAll(() => {
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  rmSync(base, { recursive: true, force: true })
})

describe('withGitEnv (PRQ-6)', () => {
  it('gives the git of one person\'s work more settings, and nobody else\'s', async () => {
    const [mine, theirs] = [freshRepo('named'), freshRepo('unnamed')]
    const olivia = { GIT_AUTHOR_NAME: 'Olivia', GIT_AUTHOR_EMAIL: '1+olivia@users.noreply.github.com' }
    await Promise.all([[mine, olivia], [theirs, {}]].map(async ([dir, env]) => withGitEnv(env as Record<string, string>, async () => {
      writeFileSync(join(dir as string, 'a.txt'), 'a')
      await stage(dir as string, ['a.txt'])
      await commit(dir as string, 'Add a')
    })))
    expect(sh(mine, 'log', '-1', '--format=%an <%ae>, %cn')).toBe('Olivia <1+olivia@users.noreply.github.com>, Test')
    expect(sh(theirs, 'log', '-1', '--format=%an')).toBe('Test')
  })
})

describe('parsePorcelainV2', () => {
  it('reads branch headers, staged, unstaged, renamed, untracked and conflicted entries', () => {
    const output = [
      '# branch.oid 0123456789abcdef0123456789abcdef01234567',
      '# branch.head feature/x',
      '# branch.upstream origin/feature/x',
      '# branch.ab +2 -1',
      '1 M. N... 100644 100644 100644 aaa bbb src/staged only.ts',
      '1 .M N... 100644 100644 100644 aaa aaa src/unstaged.ts',
      '1 MM N... 100644 100644 100644 aaa bbb both.ts',
      '1 A. N... 000000 100644 100644 000 bbb added.ts',
      '1 .D N... 100644 100644 000000 aaa aaa gone.ts',
      '2 R. N... 100644 100644 100644 aaa aaa R100 new name.ts',
      'old name.ts',
      'u UU N... 100644 100644 100644 100644 a b c conflict.ts',
      '? new file.txt',
      '! ignored.log',
      '',
    ].join('\0')
    const parsed = parsePorcelainV2(output)
    expect(parsed.branch).toBe('feature/x')
    expect(parsed.head).toBe('0123456')
    expect(parsed.upstream).toBe('origin/feature/x')
    expect([parsed.ahead, parsed.behind]).toEqual([2, 1])
    expect(parsed.staged).toEqual([
      { path: 'src/staged only.ts', status: 'modified' },
      { path: 'both.ts', status: 'modified' },
      { path: 'added.ts', status: 'added' },
      { path: 'new name.ts', origPath: 'old name.ts', status: 'renamed' },
    ])
    expect(parsed.unstaged).toEqual([
      { path: 'src/unstaged.ts', status: 'modified' },
      { path: 'both.ts', status: 'modified' },
      { path: 'gone.ts', status: 'deleted' },
      { path: 'new file.txt', status: 'untracked' },
    ])
    expect(parsed.conflicts).toEqual([{ path: 'conflict.ts', status: 'conflicted' }])
  })

  it('reports a detached HEAD and a repository without commits', () => {
    expect(parsePorcelainV2('# branch.oid abcdef1234\0# branch.head (detached)\0').branch).toBeNull()
    const initial = parsePorcelainV2('# branch.oid (initial)\0# branch.head main\0')
    expect(initial.head).toBeNull()
    expect(initial.branch).toBe('main')
    expect(initial.upstream).toBeNull()
  })
})

describe('checkRepoPaths', () => {
  it('accepts repository-relative paths and rejects ones that leave the repository', () => {
    expect(checkRepoPaths(['a/b.ts', 'c\\d.ts', './e.ts'])).toEqual(['a/b.ts', 'c/d.ts', 'e.ts'])
    expect(() => checkRepoPaths(['../outside'])).toThrow()
    expect(() => checkRepoPaths(['a/../../outside'])).toThrow()
    expect(() => checkRepoPaths(['/etc/passwd'])).toThrow()
    expect(() => checkRepoPaths(['C:/Windows'])).toThrow()
    expect(() => checkRepoPaths([])).toThrow()
    expect(() => checkRepoPaths('a.ts')).toThrow()
  })
})

describe('status, staging and commits', () => {
  it('explains a folder outside a repository and initializes one there', async () => {
    const dir = join(base, 'plain')
    mkdirSync(dir)
    expect(await getStatus(dir)).toEqual({ kind: 'not-a-repo' })
    expect((await getStatus(join(base, 'missing'))).kind).toBe('unavailable')
    const result = await initRepository(dir)
    expect(result.kind).toBe('repo')
  })

  it('names the first branch "main", or as the person set it in git', async () => {
    const config = join(base, 'person.gitconfig')
    // The whole computer may have a name too: whoever installs Git for Windows chooses one
    const before = { GIT_CONFIG_GLOBAL: process.env.GIT_CONFIG_GLOBAL, GIT_CONFIG_NOSYSTEM: process.env.GIT_CONFIG_NOSYSTEM }
    Object.assign(process.env, { GIT_CONFIG_GLOBAL: config, GIT_CONFIG_NOSYSTEM: '1' })
    try {
      const branchOf = async (name: string) => {
        const dir = join(base, name)
        mkdirSync(dir)
        const result = await initRepository(dir)
        return result.kind === 'repo' ? result.status.branch : result.kind
      }
      writeFileSync(config, '')
      expect(await branchOf('named-by-us')).toBe('main')
      writeFileSync(config, '[init]\n\tdefaultBranch = trunk\n')
      expect(await branchOf('named-by-them')).toBe('trunk')
    } finally {
      for (const [name, value] of Object.entries(before)) {
        if (value === undefined) delete process.env[name]
        else process.env[name] = value
      }
    }
  })

  it('names the repositories below a folder that is not one itself, as in a cloud workspace', async () => {
    const dir = join(base, 'cloud')
    for (const path of ['acme/web', 'acme/api', 'globex/api', 'acme/notes', 'a/b/too-deep', 'node_modules/pkg']) {
      mkdirSync(join(dir, path), { recursive: true })
    }
    writeFileSync(join(dir, 'a', 'b', 'notes.txt'), 'a folder of its own, no group\n')
    for (const path of ['acme/web', 'acme/api', 'globex/api', 'a/b/too-deep', 'node_modules/pkg']) {
      await initRepository(join(dir, path))
    }
    expect(await getStatus(dir)).toEqual({
      kind: 'not-a-repo',
      repositories: ['acme/api', 'acme/web', 'globex/api'].map(path => join(dir, path)),
    })
  })

  it('names a project of a GitLab subgroup and of Azure DevOps too, which lie deeper (#1212)', async () => {
    const dir = join(base, 'groups')
    const paths = ['acme/platform/shop', 'acme/platform/tools/ci/lint', 'fabrikam/Shop Next/eshop', 'globex/web']
    for (const path of paths) {
      mkdirSync(join(dir, path), { recursive: true })
      await initRepository(join(dir, path))
    }
    writeFileSync(join(dir, 'acme', 'platform', '.DS_Store'), '')
    expect(await getStatus(dir)).toEqual({ kind: 'not-a-repo', repositories: paths.map(path => join(dir, path)) })
  })

  it('lists changes, stages and unstages files, and commits the staged ones', async () => {
    const dir = freshRepo('basic')
    writeFileSync(join(dir, 'a.txt'), 'one\n')
    writeFileSync(join(dir, 'b [glob].txt'), 'two\n')
    mkdirSync(join(dir, 'sub'))
    writeFileSync(join(dir, 'sub', 'c.txt'), 'three\n')

    // Before the first commit: untracked files listed one by one, no HEAD
    let status = await repoStatus(dir)
    expect(status.branch).toBe('main')
    expect(status.head).toBeNull()
    expect(status.unstaged.map(c => [c.path, c.status]).sort()).toEqual([
      ['a.txt', 'untracked'], ['b [glob].txt', 'untracked'], ['sub/c.txt', 'untracked'],
    ])

    // Paths are literal: "b [glob].txt" is not a pattern
    await stage(dir, ['b [glob].txt'])
    status = await repoStatus(dir)
    expect(status.staged).toEqual([{ path: 'b [glob].txt', status: 'added' }])

    // Unstaging works before the first commit too
    await unstage(dir, ['b [glob].txt'])
    expect((await repoStatus(dir)).staged).toEqual([])

    await stage(dir, 'all')
    expect((await repoStatus(dir)).staged).toHaveLength(3)
    await unstage(dir, 'all')
    expect((await repoStatus(dir)).staged).toHaveLength(0)

    await expect(commit(dir, 'feat: nothing staged')).rejects.toThrow(/no staged changes/)
    await stage(dir, ['a.txt', 'sub/c.txt'])
    await expect(commit(dir, '   ')).rejects.toThrow(/commit message/)
    const first = await commit(dir, 'feat: add a and c\n\nBody line.')
    expect(first.summary).toBe('feat: add a and c')
    expect(first.commit).toMatch(/^[0-9a-f]{7,}$/)
    expect(sh(dir, 'log', '-1', '--format=%B').trim()).toBe('feat: add a and c\n\nBody line.')

    status = await repoStatus(dir)
    expect(status.head).toBe(first.commit.slice(0, 7))
    expect(status.staged).toEqual([])
    expect(status.unstaged).toEqual([{ path: 'b [glob].txt', status: 'untracked' }])

    // Modify, stage, then modify again: one file in both lists
    writeFileSync(join(dir, 'a.txt'), 'one\nmore\n')
    await stage(dir, ['a.txt'])
    writeFileSync(join(dir, 'a.txt'), 'one\nmore\nagain\n')
    status = await repoStatus(dir)
    expect(status.staged).toEqual([{ path: 'a.txt', status: 'modified' }])
    expect(status.unstaged).toContainEqual({ path: 'a.txt', status: 'modified' })

    // Staged diff: HEAD -> index; unstaged diff: index -> working tree
    expect(await fileDiff(dir, 'a.txt', true)).toEqual({ path: 'a.txt', original: 'one\n', modified: 'one\nmore\n' })
    expect(await fileDiff(dir, 'a.txt', false)).toEqual({ path: 'a.txt', original: 'one\nmore\n', modified: 'one\nmore\nagain\n' })
    expect(await fileDiff(dir, 'b [glob].txt', false)).toEqual({ path: 'b [glob].txt', original: '', modified: 'two\n' })
    await expect(fileDiff(dir, '../escape.txt', false)).rejects.toThrow(/outside the repository/)

    // A file that is not UTF-8 is compared in its own character set
    writeFileSync(join(dir, 'latin.txt'), Buffer.from('Pr\xfcfung\n', 'latin1'))
    await stage(dir, ['latin.txt'])
    writeFileSync(join(dir, 'latin.txt'), Buffer.from('Pr\xfcfung \xe4\n', 'latin1'))
    expect(await fileDiff(dir, 'latin.txt', false)).toEqual({ path: 'latin.txt', original: 'Prüfung\n', modified: 'Prüfung ä\n' })
    rmSync(join(dir, 'latin.txt'))
    await stage(dir, ['latin.txt'])

    // Deleting a tracked file and staging the deletion
    rmSync(join(dir, 'sub', 'c.txt'))
    await stage(dir, ['sub/c.txt'])
    expect((await repoStatus(dir)).staged).toContainEqual({ path: 'sub/c.txt', status: 'deleted' })
    expect(await fileDiff(dir, 'sub/c.txt', true)).toEqual({ path: 'sub/c.txt', original: 'three\n', modified: '' })
  })

  it("shows an untracked file's original side as empty, whatever git makes of its name as a path (DSK-12 step 7)", async () => {
    // `git show :<name>` of a file that is not in the index is no revision, and without `--` git takes the name as a
    // path and shows HEAD's commit instead: git 2.55 (the macOS 15 runner) always, older versions when HEAD changed a
    // file the name matches as a pattern ("b o.txt" for "b [glob].txt"). The diff view showed that as the original.
    const dir = freshRepo('untracked-name')
    writeFileSync(join(dir, 'b o.txt'), 'tracked\n')
    sh(dir, 'add', 'b o.txt')
    sh(dir, 'commit', '-q', '-m', 'feat: add b o')
    writeFileSync(join(dir, 'b [glob].txt'), 'two\n')
    expect(await fileDiff(dir, 'b [glob].txt', false)).toEqual({ path: 'b [glob].txt', original: '', modified: 'two\n' })
    expect(await fileDiff(dir, 'b [glob].txt', true)).toEqual({ path: 'b [glob].txt', original: '', modified: '' })
  })

  it.skipIf(process.platform === 'win32')('shows of a link where it leads, as Git does, and never a file behind one', async () => {
    const dir = freshRepo('links')
    const elsewhere = freshRepo('links-elsewhere')
    writeFileSync(join(elsewhere, 'secret.txt'), 'kept elsewhere\n')
    writeFileSync(join(dir, 'a.txt'), 'here\n')
    symlinkSync(join(elsewhere, 'secret.txt'), join(dir, 'link.txt'))
    symlinkSync(elsewhere, join(dir, 'folder'))
    symlinkSync('a.txt', join(dir, 'own.txt'))
    expect(await fileDiff(dir, 'link.txt', false)).toEqual({ path: 'link.txt', original: '', modified: join(elsewhere, 'secret.txt') })
    expect(await fileDiff(dir, 'own.txt', false)).toEqual({ path: 'own.txt', original: '', modified: 'a.txt' })
    // through a folder that is a link: no file of this repository
    expect(await fileDiff(dir, 'folder/secret.txt', false)).toEqual({ path: 'folder/secret.txt', original: '', modified: '' })
    // committed, it is the same text on both sides
    sh(dir, 'add', '.')
    sh(dir, 'commit', '-q', '-m', 'feat: links')
    expect(await fileDiff(dir, 'link.txt', false)).toEqual({ path: 'link.txt', original: join(elsewhere, 'secret.txt'), modified: join(elsewhere, 'secret.txt') })
  })

  it('shows renames with their old name, and flags binary files', async () => {
    const dir = freshRepo('rename')
    writeFileSync(join(dir, 'old.txt'), 'content\n')
    writeFileSync(join(dir, 'image.bin'), Buffer.from([0, 1, 2, 3, 0, 255]))
    await stage(dir, 'all')
    await commit(dir, 'chore: initial')
    sh(dir, 'mv', 'old.txt', 'new.txt')
    const status = await repoStatus(dir)
    expect(status.staged).toEqual([{ path: 'new.txt', origPath: 'old.txt', status: 'renamed' }])
    expect(await fileDiff(dir, 'new.txt', true, 'old.txt')).toEqual({ path: 'new.txt', original: 'content\n', modified: 'content\n' })

    // Unstaging a rename takes both names
    await unstage(dir, ['new.txt', 'old.txt'])
    const after = await repoStatus(dir)
    expect(after.staged).toEqual([])
    expect(after.unstaged.map(c => [c.path, c.status]).sort()).toEqual([['new.txt', 'untracked'], ['old.txt', 'deleted']])

    writeFileSync(join(dir, 'image.bin'), Buffer.from([0, 9, 9, 9]))
    expect((await fileDiff(dir, 'image.bin', false)).binary).toBe(true)
  })

  it('discards unstaged changes: tracked files revert, untracked files are deleted, staged work stays', async () => {
    const dir = freshRepo('discard')
    writeFileSync(join(dir, 'keep.txt'), 'original\n')
    await stage(dir, 'all')
    await commit(dir, 'chore: initial')

    writeFileSync(join(dir, 'keep.txt'), 'staged edit\n')
    await stage(dir, ['keep.txt'])
    writeFileSync(join(dir, 'keep.txt'), 'staged edit\nunstaged edit\n')
    writeFileSync(join(dir, 'scratch.txt'), 'temp\n')

    await discard(dir, ['keep.txt'])
    expect(readFileSync(join(dir, 'keep.txt'), 'utf8')).toBe('staged edit\n')
    expect(existsSync(join(dir, 'scratch.txt'))).toBe(true)

    await discard(dir, 'all')
    expect(existsSync(join(dir, 'scratch.txt'))).toBe(false)
    const status = await repoStatus(dir)
    expect(status.unstaged).toEqual([])
    expect(status.staged).toEqual([{ path: 'keep.txt', status: 'modified' }])
  })

  it('discards, stages and unstages more files than the view has room for', async () => {
    const dir = freshRepo('many')
    const names = Array.from({ length: MAX_FILES_PER_LIST + 60 }, (_, i) => `packages/orders/src/area-${i % 7}/part-${i}.ts`)
    for (let area = 0; area < 7; area++) mkdirSync(join(dir, `packages/orders/src/area-${area}`), { recursive: true })
    const write = (text: string) => { for (const name of names) writeFileSync(join(dir, name), text) }
    write('first\n')
    await stage(dir, 'all')
    await commit(dir, 'chore: initial')

    write('changed by a program\n')
    for (let i = 0; i < 40; i++) writeFileSync(join(dir, `new-${i}.txt`), 'new\n')
    const shown = await repoStatus(dir)
    expect([shown.unstaged.length, shown.truncated]).toEqual([MAX_FILES_PER_LIST, true])

    await stage(dir, names)
    expect(sh(dir, 'diff', '--name-only')).toBe('')
    await unstage(dir, names)
    expect(sh(dir, 'diff', '--cached', '--name-only')).toBe('')

    await discard(dir, 'all')
    expect(sh(dir, 'status', '--porcelain')).toBe('')
    expect(readFileSync(join(dir, names.at(-1)!), 'utf8')).toBe('first\n')
  }, 60_000)

  it('serializes concurrent changes to one repository', async () => {
    const dir = freshRepo('concurrent')
    for (let i = 0; i < 8; i++) writeFileSync(join(dir, `f${i}.txt`), `${i}\n`)
    await Promise.all(Array.from({ length: 8 }, (_, i) => stage(dir, [`f${i}.txt`])))
    expect((await repoStatus(dir)).staged).toHaveLength(8)
  })
})

describe('branches', () => {
  it('creates, lists and switches branches, including before the first commit', async () => {
    const dir = freshRepo('branches')
    // Unborn: creating a branch renames the branch the first commit will make
    await createBranch(dir, 'trunk')
    expect((await repoStatus(dir)).branch).toBe('trunk')
    expect(await listBranches(dir)).toEqual([{ name: 'trunk', remote: false, current: true }])

    writeFileSync(join(dir, 'a.txt'), 'a\n')
    await stage(dir, 'all')
    await commit(dir, 'chore: initial')

    await createBranch(dir, 'feature/one')
    expect((await repoStatus(dir)).branch).toBe('feature/one')
    await expect(createBranch(dir, 'bad name')).rejects.toThrow(/not a valid branch name/)
    await expect(createBranch(dir, `feature/${'x'.repeat(300)}`)).rejects.toThrow('The branch name is too long. Choose a shorter one.')
    await expect(createBranch(dir, '-x')).rejects.toThrow()
    await expect(createBranch(dir, 'feature/one')).rejects.toThrow(/already exists/)

    const branches = await listBranches(dir)
    expect(branches.map(b => [b.name, b.current]).sort()).toEqual([['feature/one', true], ['trunk', false]])

    await switchBranch(dir, 'trunk')
    expect((await repoStatus(dir)).branch).toBe('trunk')
    await expect(switchBranch(dir, 'does-not-exist')).rejects.toThrow()

    // A thread has the branch open in its own copy
    sh(dir, 'worktree', 'add', '-q', join(base, 'thread-copy'), 'feature/one')
    await expect(switchBranch(dir, 'feature/one')).rejects.toThrow(/^"feature\/one" is already open in another copy of this repository, such as a thread's own: .*thread-copy$/)

    // A file that the switch would write over: git's words, without its labels. Some versions leave out their advice
    await createBranch(dir, 'notes')
    writeFileSync(join(dir, 'notes.md'), 'here\n')
    await stage(dir, 'all')
    await commit(dir, 'docs: notes')
    await switchBranch(dir, 'trunk')
    writeFileSync(join(dir, 'notes.md'), 'mine\n')
    const refused = await switchBranch(dir, 'notes').then(() => '', (error: Error) => error.message)
    expect(refused).toMatch(/^The following untracked working tree files would be overwritten by checkout:\n\tnotes\.md(?:\nPlease move or remove them before you switch branches\.)?$/)
    expect(readFileSync(join(dir, 'notes.md'), 'utf8')).toBe('mine\n')
  })
})

describe('sync with a remote', () => {
  it('publishes a branch, pushes and pulls commits, and fetches remote branches', async () => {
    const remote = join(base, 'remote.git')
    sh(base, 'init', '-q', '--bare', '-b', 'main', remote)
    const mine = freshRepo('mine')
    await expect(sync(mine)).rejects.toThrow(/no remote/)
    sh(mine, 'remote', 'add', 'origin', remote)
    writeFileSync(join(mine, 'a.txt'), 'a\n')
    await stage(mine, 'all')
    await commit(mine, 'chore: initial')

    // No upstream yet: sync publishes the branch
    expect(await sync(mine)).toEqual({ published: true, pulled: false, pushed: true })
    let status = await repoStatus(mine)
    expect(status.upstream).toBe('origin/main')
    expect([status.ahead, status.behind]).toEqual([0, 0])
    expect(status.remotes).toEqual(['origin'])

    // Someone else pushes a commit and a new branch
    const theirs = join(base, 'theirs')
    sh(base, 'clone', '-q', remote, theirs)
    writeFileSync(join(theirs, 'b.txt'), 'b\n')
    sh(theirs, 'add', '.')
    sh(theirs, 'commit', '-q', '-m', 'feat: add b')
    sh(theirs, 'push', '-q', 'origin', 'main')
    sh(theirs, 'push', '-q', 'origin', 'main:topic')

    // A local commit too: sync pulls (merging) and pushes the result
    writeFileSync(join(mine, 'c.txt'), 'c\n')
    await stage(mine, ['c.txt'])
    await commit(mine, 'feat: add c')
    expect(await sync(mine)).toEqual({ published: false, pulled: true, pushed: true })
    expect(existsSync(join(mine, 'b.txt'))).toBe(true)
    status = await repoStatus(mine)
    expect([status.ahead, status.behind]).toEqual([0, 0])
    expect(sh(remote, 'log', '-1', '--format=%s', 'main')).toBe(sh(mine, 'log', '-1', '--format=%s'))

    // Fetch brings the remote branch; switching to it creates a tracking branch
    await fetchRemotes(mine)
    expect((await listBranches(mine)).some(b => b.remote && b.name === 'origin/topic')).toBe(true)
    await switchBranch(mine, 'origin/topic', true)
    status = await repoStatus(mine)
    expect(status.branch).toBe('topic')
    expect(status.upstream).toBe('origin/topic')

    // Push and pull on their own
    writeFileSync(join(mine, 'd.txt'), 'd\n')
    await stage(mine, ['d.txt'])
    await commit(mine, 'feat: add d')
    expect(await push(mine)).toEqual({ published: false })
    sh(theirs, 'fetch', '-q')
    expect(sh(theirs, 'log', '-1', '--format=%s', 'origin/topic')).toBe('feat: add d')
    sh(theirs, 'checkout', '-q', '-b', 'topic', 'origin/topic')
    writeFileSync(join(theirs, 'e.txt'), 'e\n')
    sh(theirs, 'add', '.')
    sh(theirs, 'commit', '-q', '-m', 'feat: add e')
    sh(theirs, 'push', '-q', 'origin', 'topic')
    // Pushing before pulling is refused in the words the view knows (`gitErrorKey` of app-ui), fetched or not
    await expect(push(mine)).rejects.toThrow(/! \[rejected\].*\(fetch first\)/)
    await fetchRemotes(mine)
    await expect(push(mine)).rejects.toThrow(/! \[rejected\].*\(non-fast-forward\)/)
    await pull(mine)
    expect(existsSync(join(mine, 'e.txt'))).toBe(true)

    // Both sides change the same line: the reason in words, then the merge is finished here
    const both = async (mineText: string, theirsText: string) => {
      sh(theirs, 'pull', '-q')
      writeFileSync(join(theirs, 'e.txt'), theirsText)
      sh(theirs, 'commit', '-q', '-am', 'feat: theirs')
      sh(theirs, 'push', '-q', 'origin', 'topic')
      writeFileSync(join(mine, 'e.txt'), mineText)
      await stage(mine, 'all')
      await commit(mine, 'feat: mine')
      await expect(sync(mine)).rejects.toThrow(/^The remote changed the same lines as you in 1 file\. Open what is under Merge Changes/)
      expect(await repoStatus(mine)).toMatchObject({ merging: true, conflicts: [{ path: 'e.txt' }] })
    }
    await both('mine\n', 'theirs\n')
    await stage(mine, ['e.txt'])
    await expect(commit(mine, '')).rejects.toThrow(/^e\.txt still has the marks of the conflict/)
    writeFileSync(join(mine, 'e.txt'), 'mine and theirs\n')
    await stage(mine, ['e.txt'])
    expect((await commit(mine, '')).summary).toStartWith("Merge branch 'topic' of")
    expect((await repoStatus(mine)).merging).toBeUndefined()
    await sync(mine)
    // Keeping only one's own lines leaves nothing staged, and still needs the commit
    await both('mine 2\n', 'theirs 2\n')
    writeFileSync(join(mine, 'e.txt'), 'mine 2\n')
    await stage(mine, ['e.txt'])
    expect(await repoStatus(mine)).toMatchObject({ merging: true, conflicts: [], staged: [] })
    expect((await commit(mine, 'Merge theirs')).summary).toBe('Merge theirs')
    // A merge can be given up: the files are as before it, with a change that was not committed
    await sync(mine)
    writeFileSync(join(mine, 'd.txt'), 'not committed\n')
    sh(theirs, 'pull', '-q')
    writeFileSync(join(theirs, 'e.txt'), 'theirs 3\n')
    sh(theirs, 'commit', '-q', '-am', 'feat: theirs')
    sh(theirs, 'push', '-q', 'origin', 'topic')
    writeFileSync(join(mine, 'e.txt'), 'mine 3\n')
    await stage(mine, ['e.txt'])
    const own = await commit(mine, 'feat: mine')
    await expect(pull(mine)).rejects.toThrow(/^The remote changed the same lines/)
    writeFileSync(join(mine, 'e.txt'), 'half done\n')
    await stage(mine, ['e.txt'])
    await discard(mine, 'merge')
    expect(await repoStatus(mine)).toMatchObject({ conflicts: [], staged: [], unstaged: [{ path: 'd.txt' }] })
    expect((await repoStatus(mine)).merging).toBeUndefined()
    expect([readFileSync(join(mine, 'e.txt'), 'utf-8'), readFileSync(join(mine, 'd.txt'), 'utf-8')]).toEqual(['mine 3\n', 'not committed\n'])
    expect(sh(mine, 'rev-parse', '--short', 'HEAD')).toBe(own.commit)
    await expect(discard(mine, 'merge')).rejects.toThrow('No merge is open here any more.')
    await discard(mine, ['d.txt'])
    sh(mine, 'pull', '-q', '-X', 'ours', '--no-rebase', '--no-edit')
    expect(await sync(mine)).toEqual({ published: false, pulled: true, pushed: true })
    writeFileSync(join(mine, 'd.txt'), 'again\n')
    await stage(mine, 'all')
    await commit(mine, 'feat: again')
    expect(await sync(mine)).toEqual({ published: false, pulled: true, pushed: true })
    await expect(commit(mine, ' ')).rejects.toThrow('Enter a commit message')

    // A new local branch is published by push
    await createBranch(mine, 'feature/new')
    expect(await push(mine)).toEqual({ published: true })
    expect((await repoStatus(mine)).upstream).toBe('origin/feature/new')
    // Some 120 git processes: a few ms each on macOS and Linux, 100-250 ms each on Windows
  }, 120_000)
})

describe('AI commit message', () => {
  it('builds the prompt from the staged changes only', async () => {
    const dir = freshRepo('message')
    writeFileSync(join(dir, 'README.md'), '# Hello\n')
    await stage(dir, 'all')
    await commit(dir, 'docs(readme): add title')
    writeFileSync(join(dir, 'README.md'), '# Hello\n\nUsage notes.\n')
    writeFileSync(join(dir, 'unstaged.txt'), 'not staged\n')

    await expect(collectCommitContext(dir)).rejects.toThrow(/Stage the changes/)
    await stage(dir, ['README.md'])
    const context = await collectCommitContext(dir)
    expect(context.branch).toBe('main')
    expect(context.recentSubjects).toEqual(['docs(readme): add title'])
    expect(context.stat).toContain('README.md')
    expect(context.diff).toContain('+Usage notes.')
    expect(context.diff).not.toContain('unstaged.txt')

    const prompt = buildCommitMessagePrompt(context)
    expect(prompt).toContain('Conventional Commits')
    expect(prompt).toContain('- docs(readme): add title')
    expect(prompt).toContain('+Usage notes.')
    expect(prompt).toContain('Branch: main')
  })

  it('cuts a very large diff', async () => {
    const dir = freshRepo('large')
    writeFileSync(join(dir, 'big.txt'), 'x'.repeat(100).concat('\n').repeat(400))
    await stage(dir, 'all')
    const context = await collectCommitContext(dir)
    expect(context.diffTruncated).toBe(true)
    expect(buildCommitMessagePrompt(context)).toContain('cut at')
  })

  it('cleans model replies into Conventional Commits messages', () => {
    expect(normalizeCommitMessage('feat(api): add search endpoint')).toBe('feat(api): add search endpoint')
    expect(normalizeCommitMessage('```\nfix: handle empty input.\n\nThe parser crashed on "".\n```')).toBe('fix: handle empty input\n\nThe parser crashed on "".')
    expect(normalizeCommitMessage('Here is a commit message:\n\nrefactor!: drop the v1 API\n\n\n\nBREAKING CHANGE: v1 is gone.')).toBe('refactor!: drop the v1 API\n\nBREAKING CHANGE: v1 is gone.')
    expect(normalizeCommitMessage('<think>the diff adds docs</think>docs: describe setup')).toBe('docs: describe setup')
    expect(normalizeCommitMessage('"chore(deps): bump bun"')).toBe('chore(deps): bump bun')
    expect(normalizeCommitMessage('Commit message: test: cover the parser')).toBe('test: cover the parser')
    // No Conventional Commits header in the reply: made into one
    expect(normalizeCommitMessage('Update the README')).toBe('chore: update the README')
    expect(normalizeCommitMessage('')).toBeNull()
    expect(normalizeCommitMessage(null)).toBeNull()
    expect(normalizeCommitMessage('   \n  ')).toBeNull()
    for (const message of ['feat(api): add search endpoint', 'refactor!: drop the v1 API', 'chore: update the README']) {
      expect(CONVENTIONAL_HEADER.test(message)).toBe(true)
    }
    expect(CONVENTIONAL_HEADER.test('feature: nope')).toBe(false)
  })
})
