/**
 * RPO-2.2: the one shape of a push, from GitHub's and GitLab's messages. The two fixtures are the hosts' documented
 * examples, shortened, with made-up names. A new branch, a deleted branch, a forced push and a tag are told apart for both
 * hosts, and `complete` is true only when the message lists every path the push changed.
 */
import { describe, expect, test } from 'bun:test'
import type { GitEvent } from './event-bus.ts'
import { defaultBranchCommit, githubPush, gitlabPush, PUSH_COMMITS_MAX, PUSH_FILES_PER_COMMIT, PUSH_PATHS_MAX, pushOf } from './push.ts'

const AFTER = '0d1a26e67d8f5eaf1f6ba5c57fc3c7d91ac0fd1c'
const BEFORE = '6113728f27ae82c7b1a177c8d03f9e96e0adf246'
const SHA256 = 'ab'.repeat(32)
const ZEROS = '0'.repeat(40)

const commit = (added: unknown[], removed: unknown[] = [], modified: unknown[] = []) => ({ id: AFTER, message: 'A change', added, removed, modified })
const files = (n: number, prefix: string) => Array.from({ length: n }, (_, i) => `${prefix}/${i}.ts`)

const github = (over: Record<string, unknown> = {}) => ({
  ref: 'refs/heads/main',
  before: BEFORE,
  after: AFTER,
  created: false,
  deleted: false,
  forced: false,
  base_ref: null,
  compare: 'https://github.com/octo-org/shop/compare/6113728f27ae...0d1a26e67d8f',
  commits: [commit(['src/new-name.ts'], ['src/old-name.ts'], ['README.md'])],
  head_commit: null,
  repository: { id: 1, full_name: 'octo-org/shop', default_branch: 'main' },
  ...over,
})

const gitlab = (over: Record<string, unknown> = {}) => ({
  object_kind: 'push',
  event_name: 'push',
  before: BEFORE,
  after: AFTER,
  ref: 'refs/heads/main',
  ref_protected: true,
  checkout_sha: AFTER,
  project_id: 15,
  project: { id: 15, name: 'Shop', path_with_namespace: 'acme/platform/shop', default_branch: 'main' },
  commits: [commit(['src/new-name.ts'], [], ['README.md'])],
  total_commits_count: 1,
  push_options: {},
  ...over,
})

const NEITHER = [null, 'push', 42, [], {}, { ref: 42 }, { ref: 'main', after: AFTER }, { ref: 'refs/heads/' }, { ref: 'refs/tags/' }, { ref: 'refs/merge-requests/1/head', after: AFTER }]

describe('both hosts', () => {
  test('the same push gives the same shape, but for what each message can promise', () => {
    const same = { branch: 'main', tag: null, change: 'updated', before: BEFORE, after: AFTER, defaultBranch: 'main' }
    expect(githubPush(github())).toEqual({ ...same, forced: false, files: ['src/new-name.ts', 'src/old-name.ts', 'README.md'], complete: true } as never)
    // GitLab names a renamed file only by its new path, and does not say whether the push was forced
    expect(gitlabPush(gitlab())).toEqual({ ...same, forced: null, files: ['src/new-name.ts', 'README.md'], complete: false } as never)
  })

  test('a new branch: no commit before it', () => {
    for (const p of [githubPush(github({ ref: 'refs/heads/feature/x', before: ZEROS, created: true })), gitlabPush(gitlab({ ref: 'refs/heads/feature/x', before: ZEROS }))]) {
      expect(p).toMatchObject({ branch: 'feature/x', tag: null, change: 'created', forced: false, before: null, after: AFTER, complete: false })
    }
  })

  test('a deleted branch: no commit after it', () => {
    for (const p of [githubPush(github({ after: ZEROS, deleted: true, commits: [] })), gitlabPush(gitlab({ after: ZEROS, checkout_sha: null, commits: [], total_commits_count: 0 }))]) {
      expect(p).toMatchObject({ branch: 'main', change: 'deleted', before: BEFORE, after: null, files: [], complete: false })
      expect(defaultBranchCommit(p!, 'main')).toBeNull()
    }
  })

  test('a tag is not a branch, new, moved or deleted, also one with the name of the default branch', () => {
    for (const p of [githubPush(github({ ref: 'refs/tags/main' })), gitlabPush(gitlab({ object_kind: 'tag_push', event_name: 'tag_push', ref: 'refs/tags/main' }))]) {
      expect(p).toMatchObject({ branch: null, tag: 'main', change: 'updated' })
      expect(defaultBranchCommit(p!, 'main')).toBeNull()
    }
    expect(gitlabPush(gitlab({ object_kind: 'tag_push', ref: 'refs/tags/v1/rc', before: ZEROS }))).toMatchObject({ branch: null, tag: 'v1/rc', change: 'created', before: null })
    expect(gitlabPush(gitlab({ object_kind: 'tag_push', ref: 'refs/tags/v1', after: ZEROS }))).toMatchObject({ tag: 'v1', change: 'deleted', after: null })
  })

  test('a forced push: GitHub says so; GitLab only shows one that went back to an earlier commit, else it is not known', () => {
    expect(githubPush(github({ forced: true }))).toMatchObject({ forced: true, complete: false })
    expect(gitlabPush(gitlab({ commits: [], total_commits_count: 0 }))).toMatchObject({ change: 'updated', forced: true, complete: false })
    expect(gitlabPush(gitlab({ total_commits_count: 3 }))).toMatchObject({ forced: null, complete: false })
    // the same commit again is no move
    expect(gitlabPush(gitlab({ before: AFTER, commits: [], total_commits_count: 0 }))).toMatchObject({ forced: null })
  })

  test('anything else is not a push', () => {
    for (const p of NEITHER) expect([githubPush(p), gitlabPush(p)]).toEqual([null, null])
    // a merge request's message names no ref of a push
    expect(gitlabPush({ object_kind: 'merge_request', ref: 'refs/heads/main' })).toBeNull()
  })

  test('commit ids: 40 or 64 hexadecimal characters, lower-cased; anything else is not known', () => {
    for (const [read, message] of [[githubPush, github], [gitlabPush, gitlab]] as const) {
      expect(read(message({ after: AFTER.toUpperCase() }))!.after).toBe(AFTER)
      expect(read(message({ after: SHA256 }))!.after).toBe(SHA256)
      expect(read(message({ before: 'HEAD~1' }))).toMatchObject({ change: 'updated', before: null, complete: false })
      for (const after of ['abc123', `${AFTER}\n`, undefined, 42]) expect(read(message({ after }))).toMatchObject({ change: 'updated', after: null, complete: false })
    }
  })
})

describe('the changed files of a message', () => {
  const paths = (over: Record<string, unknown>) => {
    const p = githubPush(github(over))!
    return p.complete ? p.files : null
  }

  test("every commit's added, removed and modified files, each once (a rename is its old and new path)", () => {
    expect(paths({ commits: [commit(['src/a.ts'], [], ['README.md']), commit(['src/new-name.ts'], ['src/old-name.ts'], ['src/a.ts'])] })?.sort()).toEqual(['README.md', 'src/a.ts', 'src/new-name.ts', 'src/old-name.ts'])
  })

  test('no commit: nothing changed when before is after, not known otherwise', () => {
    expect(paths({ commits: [], before: AFTER })).toEqual([])
    expect(paths({ commits: [] })).toBeNull()
  })

  test('not known: a new branch, a forced push, no before or after, no commit list, a commit without its lists', () => {
    for (const over of [
      { created: true, before: ZEROS },
      { forced: true },
      { before: undefined },
      { after: ZEROS },
      { commits: undefined },
      { commits: [{ id: AFTER, added: ['a'] }] },
      { commits: [null] },
    ]) {
      expect(paths(over)).toBeNull()
    }
    // what it lists is still told: one linked file is enough to know that the push matters
    expect(githubPush(github({ forced: true }))!.files).toHaveLength(3)
    expect(githubPush(github({ commits: [null, commit(['a.ts'])] }))).toMatchObject({ files: ['a.ts'], complete: false })
  })

  test('not known: 20 commits or more, a commit listing 3,000 files, more than 5,000 paths in all', () => {
    const commits = (n: number) => Array.from({ length: n }, (_, i) => commit([`f${i}`]))
    expect(paths({ commits: commits(PUSH_COMMITS_MAX - 1) })).toHaveLength(PUSH_COMMITS_MAX - 1)
    expect(paths({ commits: commits(PUSH_COMMITS_MAX) })).toBeNull()
    expect(paths({ commits: [commit(files(PUSH_FILES_PER_COMMIT - 1, 'a'))] })).toHaveLength(PUSH_FILES_PER_COMMIT - 1)
    expect(paths({ commits: [commit(files(PUSH_FILES_PER_COMMIT, 'a'))] })).toBeNull()
    expect(paths({ commits: [commit(files(2999, 'a')), commit(files(2001, 'b'))] })).toHaveLength(PUSH_PATHS_MAX)
    const many = githubPush(github({ commits: [commit(files(2999, 'a')), commit(files(2002, 'b'))] }))!
    expect([many.complete, many.files.length]).toEqual([false, PUSH_PATHS_MAX])
  })

  test('names that are not strings, or empty, are left out', () => {
    expect(paths({ commits: [commit(['ok.ts', '', 42, null])] })).toEqual(['ok.ts'])
  })

  test('GitLab: the newest 20 of 45 commits, never complete', () => {
    const p = gitlabPush(gitlab({ commits: Array.from({ length: 20 }, (_, i) => commit([`f${i + 25}`])), total_commits_count: 45 }))!
    expect([p.files.length, p.complete]).toEqual([20, false])
  })
})

describe('the default branch', () => {
  test('its pushed commit: the branch the message names, else the one that is known; not another branch', () => {
    const at = (over: Record<string, unknown>, known: string | null = null) => defaultBranchCommit(githubPush(github(over))!, known)
    expect(at({})).toBe(AFTER)
    expect(at({ ref: 'refs/heads/feature' }, 'feature')).toBeNull()
    expect(at({ ref: 'refs/heads/main-2' })).toBeNull()
    expect(at({ ref: 'refs/heads/trunk', repository: {} }, 'trunk')).toBe(AFTER)
    expect(at({ repository: {} })).toBeNull()
    expect(at({ after: 'abc123' })).toBeNull()
    for (const default_branch of ['', 'x'.repeat(256), 42]) expect(githubPush(github({ repository: { default_branch } }))!.defaultBranch).toBeNull()
    expect(gitlabPush(gitlab({ project: { default_branch: 'develop' } }))!.defaultBranch).toBe('develop')
  })
})

describe('pushOf', () => {
  const event = (over: Partial<GitEvent>): GitEvent => ({ provider: 'github', orgId: 'o', repositoryId: 'r', event: 'push', action: null, deliveryId: 'd', payload: github(), ...over })

  test("reads each host's message; one the platform found carries its own; other events are none", () => {
    expect(pushOf(event({}))?.forced).toBe(false)
    expect(pushOf(event({ provider: 'gitlab', event: 'Push Hook', payload: gitlab() }))?.forced).toBeNull()
    expect(pushOf(event({ provider: 'gitlab', event: 'Tag Push Hook', payload: gitlab({ object_kind: 'tag_push', ref: 'refs/tags/v1' }) }))?.tag).toBe('v1')
    const found = { branch: 'main', tag: null, change: 'updated', forced: null, before: BEFORE, after: AFTER, files: [], complete: false, defaultBranch: 'main' } as const
    expect(pushOf(event({ provider: 'gitlab', event: 'Push Hook', payload: null, push: { ...found, files: [] } }))).toEqual({ ...found, files: [] })
    expect(pushOf(event({ event: 'pull_request' }))).toBeNull()
    expect(pushOf(event({ provider: 'gitlab', event: 'Merge Request Hook' }))).toBeNull()
  })
})
