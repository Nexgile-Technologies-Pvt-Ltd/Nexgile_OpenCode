/**
 * #2305: the state of a large checkout is made from a copy of its own index, so that Git reads only the files that changed. Whatever somebody did to a folder and to its
 * index, the state is the one that reading every file gives.
 */
import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { stateTreeOf } from './state-tree'

setDefaultTimeout(process.platform === 'win32' ? 60_000 : 20_000)

let dir: string
let made = 0
const gitIn = (cwd: string, ...args: string[]): string => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
const put = (folder: string, files: Record<string, string>) => {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(folder, name, '..'), { recursive: true })
    writeFileSync(join(folder, name), text)
  }
}

beforeAll(() => { dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'state-tree-'))) })
afterAll(() => rmSync(dir, { recursive: true, force: true }))

/** A repository with a few files, one of them in a folder, and a second commit on `other` that changes `a.txt`. */
function repository(): string {
  const repo = join(dir, `repo-${++made}`)
  mkdirSync(repo)
  gitIn(repo, 'init', '-q', '-b', 'main')
  for (const [name, value] of [['user.email', 'dev@example.test'], ['user.name', 'Dev'], ['core.autocrlf', 'false']]) gitIn(repo, 'config', name!, value!)
  put(repo, { '.gitignore': 'dist/\n*.log\n', 'a.txt': 'one\ntwo\nthree\n', 'b.txt': 'bbbb\n', 'sub/c.txt': 'c\n', 'sub/d.txt': 'd\n', 'run.sh': 'echo\n', 'local.json': '{}\n' })
  gitIn(repo, 'add', '.')
  gitIn(repo, 'commit', '-qm', 'init')
  gitIn(repo, 'checkout', '-q', '-b', 'other')
  put(repo, { 'a.txt': 'one\nother\nthree\n' })
  gitIn(repo, 'commit', '-qam', 'other')
  gitIn(repo, 'checkout', '-q', 'main')
  return repo
}

/** Has Git write the name of each `.txt` file that it reads from now on, and comes back with those names. */
function countReads(repo: string): () => string[] {
  const log = join(dir, `read-${made}`)
  writeFileSync(log, '')
  // Git gives every file to this program on its way in, as it does for large files that are kept elsewhere
  gitIn(repo, 'config', 'filter.count.clean', `sh -c 'echo "$1" >> "${log.replace(/\\/g, '/')}"; cat' -- %f`)
  writeFileSync(join(repo, '.git', 'info', 'attributes'), '*.txt filter=count\n')
  return () => {
    const names = readFileSync(log, 'utf8').split('\n').filter(Boolean)
    writeFileSync(log, '')
    return [...new Set(names)].sort()
  }
}

const stateOf = (repo: string, largeFrom: number): Promise<string> =>
  stateTreeOf(repo, { scratch: join(dir, 'scratch'), name: 'test', noHooks: ['-c', `core.hooksPath=${join(dir, 'none')}`], timeoutMs: 20_000, largeFrom })
const FROM_COPY = 0
const READ_ALL = Number.POSITIVE_INFINITY

const filesOf = (repo: string, tree: string): string => gitIn(repo, 'ls-tree', '-r', tree)

/** What somebody may have done, and a part of the state that shows it was seen. */
const CASES: Array<[string, (repo: string) => void, RegExp | null]> = [
  ['nothing', () => {}, null],
  ['a file changed, one deleted, one new, one new that Git ignores', (repo) => {
    put(repo, { 'a.txt': 'changed\n', 'new.txt': 'n\n', 'dist/out.js': 'x', 'x.log': 'x' })
    rmSync(join(repo, 'b.txt'))
  }, /new\.txt/],
  ['a file staged and then changed again', (repo) => { put(repo, { 'a.txt': 'staged\n' }); gitIn(repo, 'add', 'a.txt'); put(repo, { 'a.txt': 'after\n' }) }, null],
  ['a file staged and deleted on the disk', (repo) => { put(repo, { 'new.txt': 'n\n' }); gitIn(repo, 'add', 'new.txt'); rmSync(join(repo, 'new.txt')) }, null],
  ['an ignored file that somebody staged', (repo) => { put(repo, { 'x.log': 'x' }); gitIn(repo, 'add', '-f', 'x.log') }, null],
  ['a file that is no longer followed and still there', (repo) => { gitIn(repo, 'rm', '-q', '--cached', 'b.txt') }, /b\.txt/],
  ['one that is no longer followed and ignored now', (repo) => { gitIn(repo, 'rm', '-q', '--cached', 'b.txt'); appendFileSync(join(repo, '.gitignore'), 'b.txt\n') }, /b\.txt/],
  ['a file that is announced only', (repo) => { put(repo, { 'later.txt': 'l\n' }); gitIn(repo, 'add', '-N', 'later.txt') }, /later\.txt/],
  ['the whole index emptied', (repo) => { gitIn(repo, 'rm', '-q', '-r', '--cached', '.') }, /a\.txt/],
  ['a folder moved, a file in the place of a folder', (repo) => { renameSync(join(repo, 'sub'), join(repo, 'moved')); writeFileSync(join(repo, 'sub'), 'a file\n') }, /moved\/c\.txt/],
  ['a file that may be run now, and a link in the place of another', (repo) => {
    if (process.platform === 'win32') return
    chmodSync(join(repo, 'run.sh'), 0o755)
    rmSync(join(repo, 'b.txt'))
    symlinkSync('a.txt', join(repo, 'b.txt'))
  }, process.platform === 'win32' ? null : /^100755 .*run\.sh$/m],
  ['a merge that stopped at a conflict', (repo) => {
    put(repo, { 'a.txt': 'one\nmain\nthree\n' })
    gitIn(repo, 'commit', '-qam', 'main')
    expect(() => gitIn(repo, 'merge', 'other')).toThrow()
    expect(gitIn(repo, 'ls-files', '-u')).not.toBe('')
  }, null],
  ['files that Git was told not to look at, and that changed', (repo) => {
    gitIn(repo, 'update-index', '--assume-unchanged', 'local.json')
    gitIn(repo, 'update-index', '--skip-worktree', 'b.txt')
    put(repo, { 'local.json': '{"mine":1}\n', 'b.txt': 'mine\n' })
  }, null],
  ['a repository in the repository', (repo) => {
    mkdirSync(join(repo, 'inner'))
    gitIn(join(repo, 'inner'), 'init', '-q')
    gitIn(join(repo, 'inner'), '-c', 'user.name=D', '-c', 'user.email=d@example.test', 'commit', '-q', '--allow-empty', '-m', 'x')
  }, /^160000 .*inner$/m],
  ['names with a line break and in another script', (repo) => { if (process.platform !== 'win32') put(repo, { 'h \nS b': 'x', '文.md': 'x' }); gitIn(repo, 'add', '.'); put(repo, { 'a.txt': 'x\n' }) }, null],
  ['an index in two parts, and one in a shorter form', (repo) => { gitIn(repo, 'update-index', '--split-index'); put(repo, { 'a.txt': 'x\n' }); gitIn(repo, 'add', 'a.txt'); gitIn(repo, 'update-index', '--index-version', '4') }, null],
  ['only some folders on the disk', (repo) => { gitIn(repo, 'sparse-checkout', 'set', '--no-cone', '/a.txt', '/.gitignore'); expect(existsSync(join(repo, 'sub'))).toBe(false); put(repo, { 'a.txt': 'x\n' }) }, null],
  ['an index that is broken', (repo) => { put(repo, { 'a.txt': 'x\n' }); writeFileSync(join(repo, '.git', 'index'), 'DIRC and then nothing') }, null],
  ['no index at all', (repo) => { put(repo, { 'a.txt': 'x\n' }); rmSync(join(repo, '.git', 'index')) }, null],
]

describe('the state of a large checkout', () => {
  for (const [name, change, shows] of CASES) {
    it(`is the same as of a small one: ${name}`, async () => {
      const repo = repository()
      change(repo)
      const index = join(repo, '.git', 'index')
      const before = existsSync(index) ? readFileSync(index) : null
      const all = await stateOf(repo, READ_ALL)
      const copy = await stateOf(repo, FROM_COPY)
      expect(filesOf(repo, copy)).toBe(filesOf(repo, all))
      expect(copy).toBe(all)
      if (name === 'nothing') expect(copy).toBe(gitIn(repo, 'rev-parse', 'HEAD^{tree}'))
      if (shows) expect(filesOf(repo, copy)).toMatch(shows)
      // Nothing of the checkout changed, and nothing is left behind
      expect(existsSync(index) ? readFileSync(index) : null).toEqual(before)
      expect(readdirSync(join(dir, 'scratch'))).toEqual([])
    })
  }

  it('is that of a worktree, whose index lies in the repository', async () => {
    const repo = repository()
    const worktree = join(dir, `worktree-${made}`)
    gitIn(repo, 'worktree', 'add', '-q', worktree, 'other')
    put(worktree, { 'sub/c.txt': 'changed\n', 'new.txt': 'n\n' })
    const copy = await stateOf(worktree, FROM_COPY)
    expect(copy).toBe(await stateOf(worktree, READ_ALL))
    expect(gitIn(worktree, 'diff', '--name-only', 'HEAD', copy)).toBe('new.txt\nsub/c.txt')
  })

  it('has a file that changed in the same moment in which the index was written', async () => {
    const repo = repository()
    // Only the time of the content and the size say that it changed, and both are the same
    gitIn(repo, 'config', 'core.trustctime', 'false')
    const [file, index] = [join(repo, 'b.txt'), join(repo, '.git', 'index')]
    const at = Math.floor(Date.now() / 1000) - 100
    utimesSync(file, at, at)
    gitIn(repo, 'update-index', '--refresh')
    writeFileSync(file, 'BBBB\n')
    utimesSync(file, at, at)
    utimesSync(index, at, at)
    expect(gitIn(repo, '--no-optional-locks', 'status', '--porcelain')).toBe('M b.txt')
    const copy = await stateOf(repo, FROM_COPY)
    expect(gitIn(repo, 'show', `${copy}:b.txt`)).toBe('BBBB')
  })

  it('reads the files that changed and no others; that of a small one reads all', async () => {
    const repo = repository()
    const reads = countReads(repo)
    // A file is as new as the index only when both were made in one go
    const at = statSync(join(repo, '.git', 'index')).mtimeMs / 1000 - 10
    for (const name of ['a.txt', 'b.txt', 'sub/c.txt', 'sub/d.txt']) utimesSync(join(repo, name), at, at)
    gitIn(repo, 'update-index', '--refresh')
    put(repo, { 'a.txt': 'changed\n' })
    reads()
    await stateOf(repo, FROM_COPY)
    expect(reads()).toEqual(['a.txt'])
    await stateOf(repo, READ_ALL)
    expect(reads()).toEqual(['a.txt', 'b.txt', 'sub/c.txt', 'sub/d.txt'])
  })

  it('takes the copy by itself once the index is large', async () => {
    const repo = repository()
    const one = gitIn(repo, 'hash-object', '-w', 'b.txt')
    const names = Array.from({ length: 12_000 }, (_, i) => `many/folder-${i % 100}/a-file-with-a-long-name-${i}.txt`)
    execFileSync('git', ['update-index', '--index-info'], { cwd: repo, input: names.map(name => `100644 ${one}\t${name}\n`).join('') })
    gitIn(repo, 'commit', '-qm', 'many')
    gitIn(repo, 'checkout', '-q', '--', 'many')
    expect(statSync(join(repo, '.git', 'index')).size).toBeGreaterThan(1024 * 1024)
    await Bun.sleep(1_100)
    gitIn(repo, 'update-index', '--refresh')
    const reads = countReads(repo)
    put(repo, { 'many/folder-1/a-file-with-a-long-name-1.txt': 'changed\n' })
    const tree = await stateTreeOf(repo, { scratch: join(dir, 'scratch'), name: 'test', noHooks: [], timeoutMs: 20_000 })
    expect(gitIn(repo, 'diff', '--name-only', 'HEAD', tree)).toBe('many/folder-1/a-file-with-a-long-name-1.txt')
    expect(reads()).toEqual(['many/folder-1/a-file-with-a-long-name-1.txt'])
  })
})
