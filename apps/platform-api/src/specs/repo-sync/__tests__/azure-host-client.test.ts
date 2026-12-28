/**
 * RPO-3.2 (#971): what `AzureDevOpsHostClient` does beside the cases of every host (`host-contract.test.ts`), against the
 * made-up Azure DevOps with a real repository, through `safeFetch` and the fake network: a tree that is too large for one
 * answer, a file of 100 MB, 3,500 changed files, diffs, what each refusal says, waits, pull requests and what the drift check
 * writes there. A token is only ever in the `Authorization` header.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { azureUnderTest, type AzureUnderTest } from '../../../../test/helpers/host-clients.ts'
import { knownTree } from '../../design-docs/tree-store.ts'
import { AZURE_DESCRIPTION_MAX, AzureHostAccessError, AzureHostRequestError, AzureHostScopeError, changesOf, shortened } from '../azure-host-client.ts'
import { refusalOf } from '../export.ts'
import { gitBlobSha, GitHostBranchMovedError, type GitTreeEntry, type TreePage } from '../git-host.ts'
import { HostRateLimitError } from '../host-error-types.ts'
import { hostFailureOf } from '../host-errors.ts'
import { pathsOfPush } from '../push-files.ts'

setDefaultTimeout(60_000)

const worlds: AzureUnderTest[] = []
const secrets: string[] = []
async function world(options: { now?: () => number } = {}): Promise<AzureUnderTest> {
  const s = await azureUnderTest(options)
  worlds.push(s)
  return s
}
afterAll(async () => {
  const urls = worlds.flatMap((s) => s.net.calls).join('\n')
  expect(urls).toContain('dev.azure.com')
  for (const s of secrets) expect(urls).not.toContain(s)
  await Promise.all(worlds.map((s) => s.stop()))
})
const caught = (p: Promise<unknown>) => p.then(() => null, (err: unknown) => err as Error)
const paths = (entries: readonly GitTreeEntry[]) => entries.map((e) => e.path).sort()

describe('reading files', () => {
  test('the size of each file is known from the list; a folder is read on the way down only', async () => {
    const s = await world()
    const head = s.repository.write('main', { 'a/b/c/deep.ts': 'deep\n', 'a/x.ts': 'x\n', 'other/y.ts': 'y\n', 'other/z/z.ts': 'z\n' })
    const { treeSha } = (await s.host.getCommit(s.ref, head))!
    const { entries } = await s.host.readTreeListing(s.ref, treeSha)
    expect(entries.find((e) => e.path === 'a/b/c/deep.ts')).toEqual({ path: 'a/b/c/deep.ts', mode: '100644', type: 'blob', sha: gitBlobSha('deep\n'), size: 5 })
    expect(entries.find((e) => e.path === 'a')).not.toHaveProperty('size')
    s.asked()
    expect(paths(await s.host.readTree(s.ref, treeSha, ['a/b/c', 'a/none']))).toEqual(['a/b/c/deep.ts'])
    // the root, `a`, `a/b` once each and `a/b/c` with everything below it
    const asked = s.asked()
    expect(asked).toHaveLength(4)
    expect(asked.filter((r) => r.includes('recursive=true'))).toHaveLength(1)
  })

  test('a list that is too large is read folder by folder, and what an earlier commit has the same is not asked for again', async () => {
    const s = await world()
    const many = (folder: string, n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`${folder}/f${String(i).padStart(3, '0')}.ts`, `${folder} ${i}\n`]))
    const before = s.repository.write('main', { ...many('one', 60), ...many('two', 60), ...many('two/below', 60), 'top.md': 'top\n' })
    const small = s.client({ maxTreeBytes: 40_000 })
    const { treeSha } = (await small.getCommit(s.ref, before))!
    expect(await small.readTreeListing(s.ref, treeSha)).toEqual({ entries: [], truncated: true })
    await expect(small.readTree(s.ref, treeSha)).rejects.toThrow('too large for one read')
    const whole = async (commit: string, known: GitTreeEntry[] | null) => {
      const out: GitTreeEntry[] = []
      let cursor: string | null = null
      do {
        const page: TreePage = (await small.readTreePart!(s.ref, commit, cursor, async () => (known ? knownTree(known) : null)))!
        out.push(...page.entries)
        cursor = page.next
      } while (cursor)
      return out
    }
    const first = await whole(before, null)
    expect(paths(first)).toEqual(paths((await s.host.readTreeListing(s.ref, treeSha)).entries))
    const after = s.repository.write('main', { 'one/new.ts': 'new\n' })
    s.asked()
    const second = await whole(after, first)
    expect(paths(second)).toEqual([...paths(first), 'one/new.ts'].sort())
    // the root and `one`: `two` and what is below it are the same
    expect(s.asked().filter((r) => r.includes('/trees/'))).toHaveLength(2)
    expect(hostFailureOf(await caught(small.readTreePart!(s.ref, after, '9.9', async () => null)))).toMatchObject({ kind: 'unavailable', status: 422, retry: false })
    expect(await small.readTreePart!(s.ref, 'f'.repeat(40), null, async () => null)).toBeNull()
  })

  test('a file of 100 MB is never read: its size is in the list, and asked for by path it is given up at the limit', async () => {
    const s = await world()
    const large = new Uint8Array(100 * 1024 * 1024)
    const head = s.repository.write('main', { 'data/dump.bin': large, 'data/small.txt': 'small\n' })
    const { treeSha } = (await s.host.getCommit(s.ref, head))!
    const entry = (await s.host.readTreeListing(s.ref, treeSha)).entries.find((e) => e.path === 'data/dump.bin')!
    expect(entry.size).toBe(large.byteLength)
    const started = performance.now()
    expect(await s.host.readFileAt(s.ref, head, 'data/dump.bin', 1_000_000)).toEqual({ sha: entry.sha, bytes: null })
    expect(await s.host.readBlobUpTo(s.ref, entry.sha, 1_000_000)).toBeNull()
    expect(await caught(s.host.readBlob(s.ref, entry.sha))).toBeInstanceOf(AzureHostRequestError)
    expect(performance.now() - started).toBeLessThan(5_000)
    expect(await s.host.readFileAt(s.ref, head, 'data/small.txt', 6)).toMatchObject({ bytes: new TextEncoder().encode('small\n') })
  })

  test('a folder without what is below it; no folder where a file, a link or nothing is; a link is no file', async () => {
    const s = await world()
    const head = s.repository.write('main', { 'a b/ä.md': 'ä\n', 'a b/c/d.md': 'd\n', 'to.md': { link: 'README.md' }, lib: { submodule: '2'.repeat(40) } })
    expect((await s.host.readFolder(s.ref, head, 'a b'))!.map((e) => [e.path, e.type])).toEqual([['a b/c', 'tree'], ['a b/ä.md', 'blob']])
    expect(paths((await s.host.readFolder(s.ref, head, ''))!)).toEqual(['README.md', 'a b', 'lib', 'to.md'])
    for (const path of ['README.md', 'to.md', 'lib', 'none']) expect(await s.host.readFolder(s.ref, head, path)).toBeNull()
    expect(await s.host.readFolder(s.ref, 'f'.repeat(40), '')).toBeNull()
    expect(await s.host.readFileAt(s.ref, head, 'to.md', 100)).toBeNull()
  })
})

describe('comparisons', () => {
  test('diffs are made for as many files as asked: text, none for a binary, a large or an only moved file', async () => {
    const s = await world()
    const base = s.repository.write('main', { 'a.ts': 'one\ntwo\n', 'b.bin': Uint8Array.from([0, 1]), 'big.txt': 'x\n'.repeat(200_000), 'gone.ts': 'gone\n', 'moved.ts': 'the same words\nin a file\nthat moves\n' })
    const head = s.repository.write('main', { 'a.ts': 'one\n2\n', 'b.bin': Uint8Array.from([0, 2]), 'big.txt': 'y\n'.repeat(200_000), 'gone.ts': null, 'moved.ts': null, 'new/moved.ts': 'the same words\nin a file\nthat moves\n', 'z.ts': 'last\n' })
    s.asked()
    const plain = (await s.host.compareCommits(s.ref, base, head))!
    expect(plain.files.every((f) => f.patch === null && f.additions === 0 && f.deletions === 0)).toBe(true)
    expect(s.asked().filter((r) => r.includes('/blobs/'))).toEqual([])
    const all = new Map((await s.host.compareCommits(s.ref, base, head, { diffs: 10 }))!.files.map((f) => [f.path, f]))
    expect(all.get('a.ts')).toMatchObject({ status: 'modified', patch: '@@ -1,2 +1,2 @@\n one\n-two\n+2', additions: 1, deletions: 1 })
    expect(all.get('gone.ts')).toMatchObject({ status: 'removed', patch: '@@ -1 +0,0 @@\n-gone', deletions: 1 })
    expect(all.get('z.ts')).toMatchObject({ status: 'added', patch: '@@ -0,0 +1 @@\n+last', additions: 1 })
    expect(all.get('new/moved.ts')).toMatchObject({ status: 'renamed', previousPath: 'moved.ts', patch: null })
    for (const path of ['b.bin', 'big.txt']) expect(all.get(path)).toMatchObject({ status: 'modified', patch: null, additions: 0 })
    const one = (await s.host.compareCommits(s.ref, base, head, { diffs: 1 }))!
    expect(one.files.filter((f) => f.patch !== null).map((f) => f.path)).toEqual(['a.ts'])
    expect(one.files).toHaveLength(plain.files.length)
  })

  test('2,900 files are listed whole, from several pages; of 3,500 the first 3,000, and it says that there are more', async () => {
    const s = await world()
    const many = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`gen/d${i % 90}/f${i}.ts`, `${i}\n`]))
    const base = s.git.head('main')!
    const some = s.git.write('some', many(2_900), { parent: base })!
    s.asked()
    const listed = (await s.host.compareCommits(s.ref, base, some))!
    expect(listed.truncated).toBe(false)
    expect(new Set(listed.files.map((f) => f.path)).size).toBe(2_900)
    expect(s.asked().filter((r) => r.includes('/diffs/commits')).length).toBe(3)
    const more = s.git.write('more', many(3_500), { parent: base })!
    const cut = (await s.host.compareCommits(s.ref, base, more))!
    expect([cut.truncated, cut.files.length]).toEqual([true, 3_000])
    // the paths of a push: 3,000 are all of them; one more, and nothing is said
    expect(await pathsOfPush(s.host, s.ref, base, more)).toBeNull()
    const whole = s.git.write('whole', many(3_000), { parent: base })!
    expect(new Set(await pathsOfPush(s.host, s.ref, base, whole)).size).toBe(3_000)
  })

  test('commits that have nothing in common are told apart from ones that have', async () => {
    const s = await world()
    const alone = s.git.write('alone', { 'x.md': 'x\n' }, { parent: null })!
    expect((await s.host.compareCommits(s.ref, s.git.head('main')!, alone))!.status).toBe('diverged')
  })

  test('the kinds of a change as Azure DevOps writes them', () => {
    const [was, is] = ['1'.repeat(40), '2'.repeat(40)]
    const change = (changeType: string, path: string, more: object = {}, item: object = {}) => ({ changeType, item: { path, objectId: is, originalObjectId: was, gitObjectType: 'blob', ...item }, ...more })
    expect(
      changesOf([
        change('edit', '/a'),
        change('add', '/b', {}, { originalObjectId: undefined }),
        change('delete', '/c', {}, { objectId: undefined }),
        change('edit, rename', '/d', { sourceServerItem: '/old d' }),
        change('delete, sourceRename', '/old d'),
        change('rename', '/e', { originalPath: '/old e' }),
        change('edit', '/folder', {}, { isFolder: true }),
        change('edit', '/tree', {}, { gitObjectType: 'tree' }),
        change('edit', '/module', {}, { gitObjectType: 'commit' }),
        { changeType: 'delete', originalPath: '/f', item: { originalObjectId: was } },
        null,
        { changeType: 'edit' },
      ]),
    ).toEqual([
      { path: 'a', status: 'modified', previousPath: null, before: was, after: is },
      { path: 'b', status: 'added', previousPath: null, before: null, after: is },
      { path: 'c', status: 'removed', previousPath: null, before: was, after: null },
      { path: 'd', status: 'renamed', previousPath: 'old d', before: was, after: is },
      { path: 'e', status: 'renamed', previousPath: 'old e', before: was, after: is },
      { path: 'module', status: 'modified', previousPath: null, before: was, after: is },
      { path: 'f', status: 'removed', previousPath: null, before: was, after: null },
    ])
  })
})

describe('writing', () => {
  const file = [{ path: 'spec.md', content: 'x\n' }]
  const commit = async (s: AzureUnderTest, branch: string, host = s.host) => {
    const head = (await host.getBranchHead(s.ref, 'main'))!
    return host.createCommit(s.ref, { parentSha: head.commitSha, baseTreeSha: head.treeSha, files: file, message: 'Export', branch })
  }

  test('each permission that is missing is named, before anything is written', async () => {
    const s = await world()
    await s.host.assertCanWrite(s.ref)
    s.repository.denyPullRequests.add(s.clientId)
    const noPull = await caught(s.host.assertCanWrite(s.ref))
    expect(noPull).toBeInstanceOf(AzureHostScopeError)
    expect(noPull!.message).toContain('"Contribute to pull requests"')
    s.repository.denyPush.add(s.clientId)
    const noPush = await caught(s.host.assertCanWrite(s.ref))
    expect(noPush!.message).toContain('"Contribute"')
    expect(refusalOf(noPush)).toMatchObject({ code: 'conflict', details: { reason: 'azure_devops_permission_missing', scope: 'Contribute' } })
    // a write that is tried all the same is refused with the same words
    const push = await caught(commit(s, 'nexgile/a'))
    expect([push!.name, push!.message]).toEqual([noPush!.name, noPush!.message])
    expect(s.git.head('nexgile/a')).toBeNull()
    expect(await caught(s.host.createBranch(s.ref, 'nexgile/b', s.git.head('main')!))).toMatchObject({ scope: 'Create branch' })
  })

  test("a personal token that only reads: Azure DevOps refuses the write as if it had ended, and the message names the scope", async () => {
    const s = await world()
    const token = `made-up-${crypto.randomUUID()}`
    secrets.push(token)
    s.organisation.user('person@example.test', { projects: { 'Rückgaben & Zahlung': 'contributor' } })
    s.organisation.token(token, { person: 'person@example.test', scopes: ['vso.code'] })
    const host = s.client({ token })
    expect((await caught(commit(s, 'nexgile/a', host)))!).toMatchObject({ name: 'AzureHostScopeError', scope: 'Code (Read & write)' })
    s.organisation.revoke(token)
    expect(await caught(commit(s, 'nexgile/a', s.client({ token })))).toMatchObject({ name: 'AzureHostAccessError', reason: 'token_refused' })
  })

  test('a branch that takes changes from pull requests only: the refusal has the words of Azure DevOps', async () => {
    const s = await world()
    s.repository.guarded.add('main')
    const err = await caught(commit(s, 'main'))
    expect(refusalOf(err)).toMatchObject({ code: 'conflict', details: { reason: 'azure_devops_refused', hostStatus: 403 } })
    expect(refusalOf(err).message).toContain('you must use a pull request')
  })

  test('two exports that start at the same commit: one is there, the other says that the branch moved', async () => {
    const s = await world()
    const results = await Promise.allSettled([commit(s, 'main'), commit(s, 'main', s.client())])
    const lost = results.filter((r) => r.status === 'rejected')
    expect(lost).toHaveLength(1)
    expect((lost[0] as PromiseRejectedResult).reason).toBeInstanceOf(GitHostBranchMovedError)
    expect(s.git.commit(s.git.head('main')!)!.message.trim()).toBe('Export')
  })
})

describe('refusals and waits', () => {
  test('taken out of the organisation, an ended secret, a repository that is gone or turned off', async () => {
    const s = await world()
    s.repository.disabled = true
    expect(hostFailureOf(await caught(s.host.getCommit(s.ref, s.git.head('main')!)))).toEqual({ provider: 'azure_devops', kind: 'gone', status: 403 })
    s.repository.disabled = false
    const { id } = s.repository
    s.organisation.removeRepository('Rückgaben & Zahlung', 'Order service')
    expect(id).toBeString()
    expect(await s.host.getBranchHead(s.ref, 'main')).toBeNull()
    expect(hostFailureOf(await caught(s.host.assertCanWrite(s.ref)))).toMatchObject({ kind: 'gone' })
    expect(hostFailureOf(await caught(s.host.readBlob(s.ref, '1'.repeat(40))))).toMatchObject({ kind: 'gone' })
    s.organisation.removeUser(s.clientId)
    const out = await caught(s.host.getBranchHead(s.ref, 'main'))
    expect(out).toBeInstanceOf(AzureHostAccessError)
    expect(hostFailureOf(out)).toEqual({ provider: 'azure_devops', status: 401, kind: 'access' })
    expect(refusalOf(out)).toMatchObject({ code: 'conflict', details: { reason: 'azure_devops_access_unavailable', cause: 'token_refused' } })
    s.fake.endTokens()
    s.fake.app({ clientId: s.clientId, secret: 'made-up-other' })
    expect(await caught(s.host.getBranchHead(s.ref, 'main'))).toBeInstanceOf(AzureHostAccessError)
  })

  test('a short wait that came with status 200 is waited for; a long one is a rate limit with its end, and nothing is sent', async () => {
    let now = Date.parse('2026-12-23T10:00:00Z')
    const s = await world({ now: () => now })
    await s.host.getBranchHead(s.ref, 'main')
    s.fake.throttle({ retryAfter: 120 })
    await s.host.getBranchHead(s.ref, 'main').catch(() => {})
    s.asked()
    const busy = await caught(s.client({ patienceMs: 1_000 }).getBranchHead(s.ref, 'main'))
    expect(busy).toBeInstanceOf(HostRateLimitError)
    expect(hostFailureOf(busy)).toEqual({ provider: 'azure_devops', status: 429, kind: 'rate_limited', retryAt: Date.parse('2026-12-23T10:02:00Z') })
    expect(refusalOf(busy)).toMatchObject({ code: 'unavailable', details: { reason: 'azure_devops_rate_limited' } })
    expect(s.asked()).toEqual([])
    now += 121_000
    expect(await s.client().getBranchHead(s.ref, 'main')).not.toBeNull()
  })

  test('an error of the server and a cut answer may be tried again', async () => {
    const s = await world()
    s.server.fail({ path: /\/refs/, times: 1 }, { kind: 'status', status: 500 })
    const down = await caught(s.host.getBranchHead(s.ref, 'main'))
    expect(hostFailureOf(down)).toMatchObject({ kind: 'unavailable', status: 500, retry: true })
    expect(refusalOf(down)).toMatchObject({ code: 'unavailable', details: { reason: 'azure_devops_unavailable', hostStatus: 500, endpoint: 'refs.list' } })
    s.server.fail({ path: /\/refs/, times: 1 }, { kind: 'cut' })
    expect(hostFailureOf(await caught(s.host.getBranchHead(s.ref, 'main')))).toMatchObject({ kind: 'unavailable', status: null, retry: true })
    expect(await s.host.getBranchHead(s.ref, 'main')).not.toBeNull()
  })
})

describe('pull requests', () => {
  let s: AzureUnderTest
  beforeAll(async () => {
    s = await world()
  })

  test('a text that is too long is cut at a line and says so; the same branches again find the open one', async () => {
    s.repository.write('nexgile/long', { 'a.md': 'a\n' })
    const body = Array.from({ length: 200 }, (_, i) => `- \`.nexgile/specs/feature-${i}/requirements.md\` (revision ${i})`).join('\n')
    const pr = { head: 'nexgile/long', base: 'main', title: 'T'.repeat(500), body }
    const opened = await s.host.openPullRequest(s.ref, pr)
    const kept = s.repository.pullRequests.find((p) => p.id === opened.number)!
    expect(kept.title).toHaveLength(400)
    expect(kept.description.length).toBeLessThanOrEqual(AZURE_DESCRIPTION_MAX)
    const lines = kept.description.split('\n')
    expect(lines.at(-1)).toContain('4,000 characters')
    expect(body).toContain(`${lines.at(-3)}\n`)
    expect(await s.host.openPullRequest(s.ref, pr)).toEqual(opened)
    await s.host.updatePullRequestBody(s.ref, opened.number, body)
    expect(kept.description.length).toBeLessThanOrEqual(AZURE_DESCRIPTION_MAX)
    expect(shortened(`${'😀'.repeat(60)}`, 50, 'cut')).toMatch(/^(?:😀)+\n\ncut$/u)
    expect(shortened('short', 50, 'cut')).toBe('short')
  })

  test('its state: open, a draft from another repository, completed with its commit, abandoned, not there', async () => {
    const head = s.repository.write('work/one', { 'src/one.ts': 'one\n' })
    const pr = s.repository.pullRequest({ source: 'work/one', title: 'One', description: 'Text', labels: ['drift-ok'], author: { name: 'Olivia', email: 'olivia@example.test' } })
    expect(await s.host.pullRequest(pr.id, { labels: true })).toMatchObject({ number: pr.id, state: 'open', draft: false, fork: false, title: 'One', description: 'Text', sourceBranch: 'work/one', targetBranch: 'main', sha: head, labels: ['drift-ok'], author: { login: 'olivia@example.test' }, mergedAt: null, mergeCommitSha: null })
    expect(await s.host.readPullRequest(s.ref, pr.id)).toEqual({ state: 'open', branch: 'work/one', headSha: head, mergeCommitSha: null, body: 'Text' })
    expect(s.repository.complete(pr.id, { squash: true })).toBe(true)
    const end = { state: 'merged' as const, branch: 'work/one', headSha: head, mergeCommitSha: s.git.head('main'), body: 'Text' }
    expect(await s.host.readPullRequest(s.ref, pr.id)).toEqual(end)
    // what comes to the branch later was not merged
    s.repository.write('work/one', { 'src/one.ts': 'later\n' })
    expect(await s.host.readPullRequest(s.ref, pr.id)).toEqual(end)
    expect((await s.host.pullRequest(pr.id))!.mergedAt).toBeInstanceOf(Date)
    s.repository.write('work/two', { 'two.ts': '2\n' })
    const fork = s.repository.pullRequest({ source: 'work/two', draft: true, fork: true })
    expect(await s.host.pullRequest(fork.id)).toMatchObject({ draft: true, fork: true })
    expect(await s.host.findOpenPullRequest(s.ref, 'work/two', 'main')).toBeNull()
    s.repository.abandon(fork.id)
    expect((await s.host.readPullRequest(s.ref, fork.id))!.state).toBe('closed')
    expect(await s.host.readPullRequest(s.ref, 999_999)).toBeNull()
  })

  test('its files after the last push, from where the branch began, with their diffs; a limit says that there are more', async () => {
    s.repository.write('work/files', { 'f/a.ts': 'a\n', 'f/b.ts': 'b\n' })
    const pr = s.repository.pullRequest({ source: 'work/files' })
    s.repository.write('main', { 'on-main.ts': 'later\n' })
    s.repository.write('work/files', { 'f/b.ts': 'b2\n', 'README.md': null })
    const { files, truncated } = await s.host.listPullRequestFiles(pr.id, 300)
    expect(truncated).toBe(false)
    expect(files.map((f) => [f.status, f.path, f.patch])).toEqual([['removed', 'README.md', '@@ -1 +0,0 @@\n-# A fake repository'], ['added', 'f/a.ts', '@@ -0,0 +1 @@\n+a'], ['added', 'f/b.ts', '@@ -0,0 +1 @@\n+b2']])
    const two = await s.host.listPullRequestFiles(pr.id, 2, 0)
    expect([two.files.length, two.truncated, two.files.every((f) => f.patch === null)]).toEqual([2, true, true])
    const many = s.git.write('work/many', Object.fromEntries(Array.from({ length: 1_500 }, (_, i) => [`m/${i}.ts`, `${i}\n`])), { parent: s.git.head('main') })
    expect(many).toBeString()
    const large = s.repository.pullRequest({ source: 'work/many' })
    expect((await s.host.listPullRequestFiles(large.id, 3_000, 0)).files).toHaveLength(1_500)
    expect(await s.host.listPullRequestFiles(large.id, 300, 0)).toMatchObject({ truncated: true })
  })

  test('the drift status goes on the last iteration, once; another check of its name is not taken for it, and an older commit writes nothing', async () => {
    const first = s.repository.write('work/status', { 's.ts': 's\n' })
    const pr = s.repository.pullRequest({ source: 'work/status' })
    const show = (head: string, state: 'pending' | 'succeeded', description: string) => s.host.showStatus(pr.id, head, { state, description, targetUrl: 'https://app.example.test/x' })
    pr.statuses.push({ id: 1, state: 'pending', description: 'build', genre: 'ci', name: 'Nexgile drift check', targetUrl: null, iteration: 1 })
    expect(await show(first, 'pending', 'Queued')).toBe('set')
    // queued and running look the same
    expect(await show(first, 'pending', 'Running')).toBe('shown')
    const second = s.repository.write('work/status', { 's.ts': 's2\n' })
    expect(await show(first, 'succeeded', 'late')).toBe('older')
    expect(await show(second, 'succeeded', 'x'.repeat(400))).toBe('set')
    expect(await show(second, 'succeeded', 'x'.repeat(400))).toBe('shown')
    // another verdict of the same state is written, and it is the newest that counts
    expect(await show(second, 'succeeded', '1 of 2')).toBe('set')
    expect(await show(second, 'succeeded', 'x'.repeat(400))).toBe('set')
    expect(pr.statuses.map((x) => [x.genre, x.state, x.description?.length, x.iteration, x.targetUrl])).toEqual([
      ['ci', 'pending', 5, 1, null],
      ['nexgile', 'pending', 6, 1, 'https://app.example.test/x'],
      ['nexgile', 'succeeded', 255, 2, 'https://app.example.test/x'],
      ['nexgile', 'succeeded', 6, 2, 'https://app.example.test/x'],
      ['nexgile', 'succeeded', 255, 2, 'https://app.example.test/x'],
    ])
  })

  test('one comment in a closed thread, found again by its author and changed in place; deleted, it says so', async () => {
    s.repository.write('work/comment', { 'c.ts': 'c\n' })
    const pr = s.repository.pullRequest({ source: 'work/comment' })
    pr.threads.push({ id: 5, status: 'active', deleted: false, comments: [{ id: 1, author: 'someone', content: 'Hello', type: 'text' }] }, { id: 6, status: 'closed', deleted: false, comments: [{ id: 1, author: 'someone', content: 'joined', type: 'system' }] })
    const made = await s.host.createComment(pr.id, 'Drift: none')
    const me = await s.host.currentUserId()
    expect(await s.host.listComments(pr.id)).toEqual([{ threadId: 5, commentId: 1, body: 'Hello', authorId: 'someone' }, { ...made, body: 'Drift: none', authorId: me }])
    expect(pr.threads.at(-1)!.status).toBe('closed')
    expect(await s.host.updateComment(pr.id, made, 'Drift: two')).toBe('updated')
    expect(pr.threads.at(-1)!.comments.map((c) => c.content)).toEqual(['Drift: two'])
    pr.threads.at(-1)!.deleted = true
    expect(await s.host.updateComment(pr.id, made, 'x')).toBe('gone')
    expect((await s.host.listComments(pr.id)).map((c) => c.threadId)).toEqual([5])
  })
})
