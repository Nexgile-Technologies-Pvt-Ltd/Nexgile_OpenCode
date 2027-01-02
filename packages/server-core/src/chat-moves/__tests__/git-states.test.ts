/**
 * CLI-5: thirty-odd made-up states of a repository, moved with real Git. A state is good when Git says the same on both
 * sides (`git status`, `git log`, `git diff`, what is staged), every file holds the same bytes, and the folder it came from
 * is as it was before, to the last object.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { appendFileSync, chmodSync, existsSync, renameSync, rmSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { commit, files, git, gitFolderOf, long, move, patient, put, says, setUp, tearDown, world, type World } from './move-lib'

beforeAll(setUp)
afterAll(tearDown)

/** What stands in the folder on the computer; the move has to make the same. */
const states: Record<string, (c: string, w: World) => void> = {
  'nothing changed': () => {},
  'one file changed': c => appendFileSync(join(c, 'src/total.ts'), '// more\n'),
  'staged and not staged in one file': c => {
    appendFileSync(join(c, 'src/total.ts'), '// staged\n')
    git(c, 'add', '-A')
    appendFileSync(join(c, 'src/total.ts'), '// not staged\n')
  },
  'two commits that are not pushed and three changed files': c => {
    put(c, 'src/voucher.ts', 'export const voucher = 1\n')
    commit(c, 'voucher')
    appendFileSync(join(c, 'src/voucher.ts'), '// two\n')
    commit(c, 'voucher two')
    appendFileSync(join(c, 'src/voucher.ts'), '// three\n')
    appendFileSync(join(c, 'README.md'), 'more\n')
    put(c, 'test/pay.ts', 'test\n')
  },
  'a staged rename': c => { git(c, 'mv', 'src/old name.ts', 'src/new name.ts') },
  'a rename that is not staged': c => renameSync(join(c, 'src/old name.ts'), join(c, 'src/new name.ts')),
  'a rename with a change, in a commit': c => {
    git(c, 'mv', 'src/old name.ts', 'src/newer.ts')
    appendFileSync(join(c, 'src/newer.ts'), '// changed\n')
    commit(c, 'renamed')
  },
  'the right to run given and taken': c => {
    chmodSync(join(c, 'README.md'), 0o755)
    chmodSync(join(c, 'run.sh'), 0o644)
  },
  'the right to run, staged': c => { git(c, 'update-index', '--chmod=+x', 'README.md') },
  'a binary file changed and a new one': c => {
    put(c, 'logo.bin', Buffer.from(Array.from({ length: 5_000 }, (_, i) => (i * 41) % 256)))
    put(c, 'new.bin', Buffer.from([0, 1, 2, 255, 254, 0, 13, 10, 13]))
  },
  'a link turned to another file': c => {
    rmSync(join(c, 'link.md'))
    symlinkSync('docs/a.md', join(c, 'link.md'))
  },
  'a new link that leads nowhere': c => symlinkSync('/Users/ana/elsewhere', join(c, 'away')),
  'a file became a link': c => {
    rmSync(join(c, 'docs/a.md'))
    symlinkSync('b.md', join(c, 'docs/a.md'))
  },
  'a link became a file': c => {
    rmSync(join(c, 'link.md'))
    put(c, 'link.md', 'a file now\n')
  },
  'Windows line ends in a changed file': c => put(c, 'src/total.ts', 'export const total = 1\r\nexport const tax = 3\r\n'),
  'mixed line ends and no end of the last line': c => put(c, 'mixed.txt', 'a\r\nb\nc\rd'),
  'text=auto in the repository, Windows line ends in the folder': c => {
    put(c, '.gitattributes', '* text=auto\n*.bat text eol=crlf\n')
    put(c, 'start.bat', 'echo a\r\necho b\r\n')
    commit(c, 'attributes')
    put(c, 'start.bat', 'echo a\r\necho c\r\n')
    put(c, 'docs/a.md', 'a\r\nmore\r\n')
  },
  'files deleted, staged and not': c => {
    git(c, 'rm', '-q', 'docs/a.md')
    rmSync(join(c, 'docs/b.md'))
  },
  'a file became a folder': c => {
    rmSync(join(c, 'README.md'))
    put(c, 'README.md/one.md', 'one\n')
  },
  'a folder became a file, staged': c => {
    rmSync(join(c, 'docs'), { recursive: true })
    put(c, 'docs', 'now a file\n')
    git(c, 'add', '-A')
  },
  'deleted in the index and there all the same': c => { git(c, 'rm', '-q', '--cached', 'docs/a.md') },
  'announced with git add -N': c => {
    put(c, 'soon.ts', 'soon\n')
    git(c, 'add', '-N', 'soon.ts')
  },
  'names with spaces, umlauts, quotes, a new line and a leading dash': c => {
    const names = ['mit Leer zeichen.md', 'Übergröße/Straße.md', '文.md', '-dash.md', '🙂.md', "it's.md", '(top)x.md']
    // Windows has no such names
    if (process.platform !== 'win32') names.push('it\'s "quoted".md', 'two\nlines.md', ':(top)x.md')
    for (const name of names) put(c, name, `${name}\n`)
    git(c, 'add', '--', '文.md')
  },
  'an empty file and a very long name': c => {
    put(c, 'empty', '')
    put(c, `${'deep/'.repeat(30)}${'n'.repeat(180)}.md`, 'x\n')
  },
  'no branch': c => {
    put(c, 'x.ts', 'x\n')
    commit(c, 'x')
    git(c, 'checkout', '-q', '--detach')
    put(c, 'y.ts', 'y\n')
  },
  'a merge with a conflict': c => {
    appendFileSync(join(c, 'src/total.ts'), '// ours\n')
    commit(c, 'ours')
    git(c, 'switch', '-qc', 'theirs', 'main')
    appendFileSync(join(c, 'src/total.ts'), '// theirs\n')
    put(c, 'theirs.ts', 'theirs\n')
    commit(c, 'theirs')
    git(c, 'switch', '-q', 'voucher')
    expect(() => git(c, 'merge', 'theirs')).toThrow()
  },
  'a merge that waits for its commit': c => {
    git(c, 'switch', '-qc', 'other', 'main')
    put(c, 'other.ts', 'other\n')
    commit(c, 'other')
    git(c, 'switch', '-q', 'voucher')
    put(c, 'mine.ts', 'mine\n')
    commit(c, 'mine')
    git(c, 'merge', '-q', '--no-commit', 'other')
  },
  'a merge commit that is not pushed': c => {
    git(c, 'switch', '-qc', 'other', 'main')
    put(c, 'other.ts', 'other\n')
    commit(c, 'other')
    git(c, 'switch', '-q', 'voucher')
    put(c, 'mine.ts', 'mine\n')
    commit(c, 'mine')
    git(c, 'merge', '-q', '--no-edit', 'other')
  },
  'a commit that is behind the Git host': (c, w) => {
    const seed = join(w.dir, 'seed')
    put(seed, 'later.ts', 'later\n')
    commit(seed, 'later')
    git(seed, 'push', '-q', join(w.dir, 'origin.git'), 'main')
    git(w.cloud, 'pull', '-q')
    put(c, 'mine.ts', 'mine\n')
    commit(c, 'mine')
  },
  'a commit the cloud has not fetched yet': (c, w) => {
    const seed = join(w.dir, 'seed')
    put(seed, 'later.ts', 'later\n')
    commit(seed, 'later')
    git(seed, 'push', '-q', join(w.dir, 'origin.git'), 'main')
    git(c, 'pull', '-q', 'origin', 'main')
    put(c, 'mine.ts', 'mine\n')
  },
  'a worktree of its own': (c, w) => {
    const other = join(w.dir, 'computer', 'shop-demo-tree')
    git(c, 'worktree', 'add', '-q', '-b', 'tree', other)
    put(other, 'tree.ts', 'tree\n')
    commit(other, 'tree')
    appendFileSync(join(other, 'README.md'), 'tree\n')
    w.computer = other
  },
  'a file that Git was told to pass over': c => {
    git(c, 'update-index', '--assume-unchanged', 'docs/a.md')
    appendFileSync(join(c, 'docs/b.md'), 'more\n')
  },
  'only a part of the files is checked out': c => {
    git(c, 'sparse-checkout', 'set', '--no-cone', '/*', '!/docs/')
    appendFileSync(join(c, 'README.md'), 'more\n')
    expect(existsSync(join(c, 'docs/a.md'))).toBe(false)
  },
  'a large file that is staged and then changed': c => {
    put(c, 'big.txt', long(200_000))
    git(c, 'add', 'big.txt')
    appendFileSync(join(c, 'big.txt'), 'end\n')
  },
  'amended and rebased commits': c => {
    put(c, 'a.ts', 'a\n')
    commit(c, 'a')
    put(c, 'a.ts', 'b\n')
    git(c, 'commit', '-qa', '--amend', '-m', 'b')
  },
}

describe.concurrent('a repository that moves', () => {
  for (const [name, change] of Object.entries(states)) {
    it(name, async () => {
      const w = world()
      change(w.computer, w)
      const [before, gitBefore, filesBefore] = [says(w.computer), gitFolderOf(w.computer), files(w.computer)]
      const branch = git(w.computer, 'branch', '--show-current').trim()
      const moved = await move(w)
      // A folder of which only a part is checked out arrives whole: the rest is as it is in the commit
      const arrived = files(moved.folder)
      if (name.startsWith('only a part')) for (const path of Object.keys(arrived)) if (path.startsWith('docs/')) delete arrived[path]
      expect(arrived).toEqual(filesBefore)
      expect(says(moved.folder)).toEqual(before)
      expect(moved.differs).toEqual([])
      expect(git(moved.folder, 'branch', '--show-current').trim()).toBe(branch)
      // Nothing is written on the computer: no object, no index, no reflog
      expect(gitFolderOf(w.computer)).toEqual(gitBefore)
      expect(files(w.computer)).toEqual(filesBefore)
      git(moved.folder, 'fsck', '--connectivity-only', '--no-dangling')
    }, patient(60_000))
  }
})
