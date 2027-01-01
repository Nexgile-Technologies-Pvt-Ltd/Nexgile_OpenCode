/** What a look for pushed commits does when its book is cleared or stopped while it reads (PRQ-6); all else is in person-git.test.ts. */
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { RunnerEventEntry } from '../../events-outbox.ts'
import { COMMITS_FILE, createCommitBook, type CommitBook } from '../commits.ts'

const OLIVIA = '0193a000-0000-7000-8000-000000000001'
const SHOP = '0193a000-0000-7000-8000-0000000000a1'

let dir: string
let folder: string
let told: RunnerEventEntry[]
let books: CommitBook[]

const git = (...args: string[]) => {
  const done = spawnSync('git', ['-c', 'user.name=Olivia', '-c', 'user.email=olivia@acme.test', '-c', 'commit.gpgSign=false', ...args], { cwd: folder, encoding: 'utf8' })
  expect([args, done.status, done.stderr]).toEqual([args, 0, expect.any(String)])
  return done.stdout.trim()
}
const open = () => {
  const book = createCommitBook({
    configDir: join(dir, 'config'), repositoryAt: () => ({ id: SHOP, server: 'github.com' }), emit: (events) => void told.push(...events), now: Date.now, graceMs: 60_000, saysSigned: () => false,
  })
  books.push(book)
  return book
}
const kept = () => JSON.parse(readFileSync(join(dir, 'config', COMMITS_FILE), 'utf8')) as { turns: object; waiting: object[] }
const place = () => ({ folders: [folder], chat: { id: 's1' } })
/** A turn of a person in which one commit was made and pushed; its look is at work when this returns. */
const turn = (book: CommitBook) => {
  book.turnBegins('s1', place())
  book.names('s1', [{ server: 'github.com', personId: OLIVIA, email: 'olivia@acme.test', why: null }])
  git('commit', '-q', '--allow-empty', '-m', 'Fix the total')
  const sha = git('rev-parse', 'HEAD')
  git('update-ref', 'refs/remotes/origin/main', sha)
  book.turnEnded('s1', place())
  return sha
}
const shas = () => told.flatMap(({ data }) => (data as { commits: { sha: string }[] }).commits.map((one) => one.sha))

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'commits-'))
  folder = join(dir, 'shop')
  for (const name of ['config', 'shop']) mkdirSync(join(dir, name))
  git('init', '-q', '-b', 'main')
  git('remote', 'add', 'origin', 'https://github.com/acme/shop.git')
  told = []
  books = []
})
afterEach(() => {
  for (const book of books) book.stop()
  rmSync(dir, { recursive: true, force: true })
})

test('a commit that is pushed is told once', async () => {
  const book = open()
  const sha = turn(book)
  await book.look()
  expect(shas()).toEqual([sha])
  expect(kept().waiting).toEqual([])
})

test.each([0, 5, 10, 20, 40])('the next turn begins while a look is at work, after %d ms: each commit is told once', async (after) => {
  const book = open()
  const first = turn(book)
  await Bun.sleep(after)
  const second = turn(book)
  await book.look()
  expect(shas().sort()).toEqual([first, second].sort())
  const third = turn(book)
  await book.look()
  expect(shas().sort()).toEqual([first, second, third].sort())
})

// how far the look is when it happens: before its first question to Git, in the middle, and at its end
test.each([0, 1, 5, 10, 20, 40])('the organisation has our bot again while a look is at work, after %d ms: nothing more is told or kept', async (after) => {
  const book = open()
  turn(book)
  await Bun.sleep(after)
  const before = [...told]
  book.clear()
  await book.look()
  expect(told).toEqual(before)
  expect(kept()).toEqual({ turns: {}, waiting: [] })
})

test.each([0, 1, 5, 10, 20, 40])('the runner stops while a look is at work, after %d ms: the next one tells it, and nobody tells it twice', async (after) => {
  const first = open()
  const sha = turn(first)
  await Bun.sleep(after)
  first.stop()
  const second = open()
  await Promise.all([first.look(), second.look()])
  expect(shas()).toEqual([sha])
})
