import { afterEach, beforeEach, expect, test } from 'bun:test'
import type { RenamedRepository } from '@nexgile/shared/threads/renamed-repository'
import { setLogWriters } from '../../log.ts'
import type { RenamedCheckout, RenamedDefaultBranch } from '../checkouts.ts'
import { followRenames, type RenameFollowers } from '../renamed-repositories.ts'

const one = (was: string): RenamedCheckout => ({ was, host: 'github.com', repo: { id: 'r-1', fullName: 'acme-dev/webshop', cloneUrl: 'https://github.com/acme-dev/webshop.git', defaultBranch: 'main', mountPath: '/data/workspace/acme-dev/hello-world' } })

let waiting: RenamedCheckout[]
let branches: RenamedDefaultBranch[]
const checkouts = {
  renamed: () => [...waiting],
  followed: (done: RenamedCheckout) => { waiting = waiting.filter(r => r !== done) },
  renamedBranches: () => [...branches],
  followedBranch: (done: RenamedDefaultBranch) => { branches = branches.filter(r => r !== done) },
}
const asked: string[] = []
const followers = (over: Partial<RenameFollowers> = {}): RenameFollowers => ({
  threads: async (r: RenamedRepository) => { asked.push(`threads ${r.was.fullName}`); return true },
  chats: r => { asked.push(`chats ${r.was.fullName} ${r.now.fullName}`) },
  index: async name => { asked.push(`index ${name}`) },
  branch: r => { asked.push(`branch ${r.was} ${r.now}`) },
  ...over,
})

let restore: () => void
beforeEach(() => {
  asked.length = 0
  waiting = [one('acme-dev/hello-world')]
  branches = []
  restore = setLogWriters({ info: () => {}, warn: () => {}, error: () => {} })
})
afterEach(() => restore())

test('everything that is kept by the name is told once', async () => {
  await followRenames(checkouts, followers())
  await followRenames(checkouts, followers())
  expect(asked).toEqual(['chats acme-dev/hello-world acme-dev/webshop', 'index acme-dev/hello-world', 'threads acme-dev/hello-world'])
})

test('where the pages are on another port than the repositories, a request is known by its page, on GitHub alone', async () => {
  const at: unknown[] = []
  const pages = { githubPages: 'https://localhost:4112', threads: async (r: RenamedRepository) => { at.push([r.was.host, r.now.cloneUrl]); return true } }
  await followRenames(checkouts, followers(pages))
  waiting = [{ ...one('acme-dev/hello-world'), host: 'gitlab.example.test' }]
  waiting[0]!.repo.provider = 'gitlab'
  await followRenames(checkouts, followers(pages))
  expect(at).toEqual([['localhost:4112', 'https://localhost:4112/acme-dev/webshop.git'], ['gitlab.example.test', 'https://github.com/acme-dev/webshop.git']])
})

test('what fails, and Threads that has not started, is asked again after the next sync; one of them holds no other up', async () => {
  waiting = [one('acme-dev/first'), one('acme-dev/hello-world')]
  await followRenames(checkouts, followers({ index: async (name) => { if (name === 'acme-dev/first') throw new Error('the disk is full') } }))
  expect(waiting.map(r => r.was)).toEqual(['acme-dev/first'])
  await followRenames(checkouts, followers({ threads: async () => false }))
  expect(waiting).toHaveLength(1)
  await followRenames(checkouts, followers({ index: null }))
  expect(waiting).toEqual([])
})

test('a default branch with another name is told once, and again when it could not be kept', async () => {
  waiting = []
  branches = [{ checkout: '/data/workspace/acme-dev/hello-world', was: 'master', now: 'main' }]
  await followRenames(checkouts, followers({ branch: () => { throw new Error('the disk is full') } }))
  expect(branches).toHaveLength(1)
  await followRenames(checkouts, followers())
  await followRenames(checkouts, followers())
  expect(asked).toEqual(['branch master main'])
})
