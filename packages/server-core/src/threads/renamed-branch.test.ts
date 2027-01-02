import { afterEach, beforeEach, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createProject, loadProject, updateProject } from '@nexgile/shared/projects'
import { readThreadsIndex, updateThreads, type ThreadRecord } from '@nexgile/shared/threads'
import { followRenamedBranch } from './renamed-branch'

let dir: string
let root: string
let shop: string

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'renamed-branch-')))
  root = join(dir, 'workspace')
  shop = join(dir, 'acme', 'shop')
  for (const folder of [shop, join(shop, 'web'), join(dir, 'acme', 'shop-docs')]) mkdirSync(folder, { recursive: true })
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const thread = (id: string, over: Partial<ThreadRecord>): ThreadRecord => ({
  id, title: id, task: id, createdAt: '2027-01-02T10:00:00.000Z', folder: shop, isolation: 'worktree', waitsFor: [], doneWhen: [], labels: [], ...over,
})
const other = (folder: string, base: string) => ({ folder, worktree: `${folder}-w`, branch: 'nexgile/thread-1/late', base })

// LST (#2305)
it('threads and a project that name a default branch which has another name now name the new one; those of other branches and repositories stay', () => {
  const docs = join(dir, 'acme', 'shop-docs')
  const { slug } = createProject(root, { name: 'Shop', workingDirectory: join(shop, 'web') })
  updateProject(root, slug, { threadSettings: { baseBranch: 'master', verify: true } })
  updateThreads(root, slug, threads => void threads.push(
    thread('th_started', { folder: join(shop, 'web'), base: 'origin/master' }),
    thread('th_waits', { baseBranch: 'master' }),
    thread('th_release', { base: 'origin/release/1' }),
    thread('th_both', { folder: docs, base: 'origin/master', repos: [other(shop, 'origin/master'), other(docs, 'origin/master')] }),
  ))
  const renamed = { checkout: shop, was: 'master', now: 'main' }
  expect(followRenamedBranch(loadProject(root, slug)!, renamed)).toBe(true)
  const now = Object.fromEntries(readThreadsIndex(root, slug).threads.map(t => [t.id, t]))
  expect(now.th_started!.base).toBe('origin/main')
  expect([now.th_waits!.base, now.th_waits!.baseBranch]).toEqual([undefined, 'main'])
  expect(now.th_release!.base).toBe('origin/release/1')
  expect([now.th_both!.base, ...now.th_both!.repos!.map(repo => repo.base)]).toEqual(['origin/master', 'origin/main', 'origin/master'])
  expect(loadProject(root, slug)!.config.threadSettings).toEqual({ baseBranch: 'main', verify: true })
  expect(followRenamedBranch(loadProject(root, slug)!, renamed)).toBe(false)
})
