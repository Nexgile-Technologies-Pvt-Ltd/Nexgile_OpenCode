/**
 * A link in a folder, in the three places that show a file which Git does not know yet: a person's diff, what a second opinion judges, and what a review is asked
 * about. Each shows what Git has of it, the path that the link leads to, and never the file behind it (#2305).
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readChangeSet } from '../../sessions/session-manager/prompt-commands'
import { fileStamps, folderChanges } from '../../threads/verify'
import { fileDiff } from './operations'

const SECRET = 'only for the one who owns this computer'
let root: string
let repo: string
const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@e.test', ...args], { cwd: repo })

beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'diff-links-')))
  repo = join(root, 'repo')
  mkdirSync(repo)
  writeFileSync(join(root, 'private.txt'), `${SECRET}\n`)
  git('init', '-q', '-b', 'main')
  writeFileSync(join(repo, 'known.txt'), 'one\n')
  git('add', '-A')
  git('commit', '-q', '-m', 'first')
  symlinkSync('../private.txt', join(repo, 'new.txt'))
  unlinkSync(join(repo, 'known.txt'))
  symlinkSync('../private.txt', join(repo, 'known.txt'))
  symlinkSync('..', join(repo, 'above'))
})
afterAll(() => rmSync(root, { recursive: true, force: true }))

test.skipIf(process.platform === 'win32')('a link is shown as the path that it leads to', async () => {
  for (const path of ['new.txt', 'known.txt']) {
    const diff = JSON.stringify(await fileDiff(repo, path, false))
    expect(diff).toContain('../private.txt')
    expect(diff).not.toContain(SECRET)
  }
  const judged = (await folderChanges(repo))!
  expect(judged.diff).toContain('new file mode 120000\n--- /dev/null\n+++ b/new.txt\n+../private.txt')
  expect(judged.diff).not.toContain(SECRET)
  expect(judged.files.find(({ path }) => path === 'new.txt')).toMatchObject({ added: 1 })
  const asked = JSON.stringify(await readChangeSet(repo, 'uncommitted'))
  expect(asked).toContain('+../private.txt')
  expect(asked).not.toContain(SECRET)
})

test.skipIf(process.platform === 'win32')('whether a file changed is not told by what a link leads to', () => {
  const before = fileStamps(repo, ['new.txt'])
  writeFileSync(join(root, 'private.txt'), 'something else\n')
  expect(fileStamps(repo, ['new.txt'])).toEqual(before)
  expect(before['new.txt']).not.toBe('')
  writeFileSync(join(root, 'private.txt'), `${SECRET}\n`)
})
