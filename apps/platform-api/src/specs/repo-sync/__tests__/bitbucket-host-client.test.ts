/**
 * RPO-4 (#973): what the client of Bitbucket Cloud does beside the cases of every host (`host-contract.test.ts`), against the
 * made-up Bitbucket with a real repository, through `safeFetch` and the fake network: which calls count against the hour's
 * limit, a tree that is too large for one answer, diffs, what each refusal says, waits, and pull requests. A token is only
 * ever in the `Authorization` header.
 */
import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { bitbucketUnderTest, type BitbucketUnderTest } from '../../../../test/helpers/host-clients.ts'
import { formParts } from '../../../../test/fakes/fake-bitbucket-cloud.ts'
import { knownTree } from '../../design-docs/tree-store.ts'
import { commitForm, pullRequestOf } from '../bitbucket-cloud-client.ts'
import { BITBUCKET_DESCRIPTION_MAX, NEXGILE_MARK, BitbucketHostAccessError, BitbucketHostRequestError, BitbucketHostScopeError, shortened } from '../bitbucket-host-client.ts'
import { refusalOf } from '../export.ts'
import { gitBlobSha, GitHostBranchMovedError, type GitTreeEntry, type TreePage } from '../git-host.ts'
import { HostRateLimitError } from '../host-error-types.ts'
import { hostFailureOf } from '../host-errors.ts'
import { pathsOfPush } from '../push-files.ts'

setDefaultTimeout(60_000)

const worlds: BitbucketUnderTest[] = []
async function world(options: { now?: () => number } = {}): Promise<BitbucketUnderTest> {
  const s = await bitbucketUnderTest(options)
  worlds.push(s)
  return s
}
afterAll(async () => {
  const urls = worlds.flatMap((s) => s.net.calls).join('\n')
  expect(urls).toContain('api.bitbucket.org')
  expect(urls).not.toContain('ATCTT')
  await Promise.all(worlds.map((s) => s.stop()))
})
const caught = (p: Promise<unknown>) => p.then(() => null, (err: unknown) => err as Error)
const paths = (entries: readonly GitTreeEntry[]) => entries.map((e) => e.path).sort()
/** The calls that count against the hour's limit. */
const ofApi = (s: BitbucketUnderTest) => s.asked().filter((r) => r.includes('/2.0/'))

describe('reading files', () => {
  test('branches, commits, folders and files cost no call of the API; a folder is read on the way down only, and once', async () => {
    const s = await world()
    const head = s.repository.write('main', { 'a/b/c/deep.ts': 'deep\n', 'a/x.ts': 'x\n', 'other/y.ts': 'y\n', 'other/z/z.ts': 'z\n' })
    const { treeSha } = (await s.host.getBranchHead(s.ref, 'main'))!
    expect((await s.host.readTreeListing(s.ref, treeSha)).entries.find((e) => e.path === 'a/b/c/deep.ts')).toEqual({ path: 'a/b/c/deep.ts', mode: '100644', type: 'blob', sha: gitBlobSha('deep\n') })
    s.asked()
    const other = s.client()
    expect(paths(await other.readTree(s.ref, treeSha, ['a/b/c', 'a/none', 'README.md']))).toEqual(['a/b/c/deep.ts'])
    // the root, `a` and `a/b` once each, and `a/b/c` with everything below it
    expect(s.asked()).toHaveLength(4)
    expect((await other.readFileAt(s.ref, head, 'a/x.ts', 100))!.sha).toBe(gitBlobSha('x\n'))
    expect((await other.readFileAt(s.ref, head, 'a/b/c/deep.ts', 100))!.sha).toBe(gitBlobSha('deep\n'))
    // the commit, one file, the folder `a/b/c` and the other file
    expect(s.asked()).toHaveLength(4)
    await s.host.getReleaseCommit(s.ref, { type: 'tag', name: 'none' })
    await s.host.changedPaths(s.ref, head, head)
    expect(ofApi(s)).toEqual([])
    await s.host.getReleaseCommit(s.ref, { type: 'commit', name: head.slice(0, 12).toUpperCase() })
    expect(ofApi(s)).toHaveLength(1)
  })

  test('a list that is too large is read folder by folder, and what an earlier commit has the same is not asked for again', async () => {
    const s = await world()
    const many = (folder: string, n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`${folder}/f${String(i).padStart(3, '0')}.ts`, `${folder} ${i}\n`]))
    const before = s.repository.write('main', { ...many('one', 60), ...many('two', 60), ...many('two/below', 60), 'top.md': 'top\n' })
    const small = s.client({ maxTreeBytes: 4_000 })
    const { treeSha } = (await small.getCommit(s.ref, before))!
    expect(await small.readTreeListing(s.ref, treeSha)).toEqual({ entries: [], truncated: true })
    await expect(small.readTree(s.ref, treeSha)).rejects.toThrow('too large for one read')
    expect(await s.client({ maxEntries: 50 }).readTreeListing(s.ref, treeSha)).toMatchObject({ truncated: true })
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
    // the commit, its root and `one`: `two` and what is below it are the same
    expect(s.asked()).toHaveLength(3)
    expect(hostFailureOf(await caught(small.readTreePart!(s.ref, after, '9.9', async () => null)))).toMatchObject({ kind: 'unavailable', status: 422, retry: false })
    expect(await small.readTreePart!(s.ref, 'f'.repeat(40), null, async () => null)).toBeNull()
    expect(s.client({ parts: false }).readTreePart).toBeUndefined()
  })

  test('a file of 30 MB is given up at the limit; a folder without what is below it; a link is no file', async () => {
    const s = await world()
    const head = s.repository.write('main', { 'data/dump.bin': crypto.getRandomValues(new Uint8Array(65_536)), 'data/zeros.bin': new Uint8Array(30 * 1024 * 1024), 'a b/ä.md': 'ä\n', 'a b/c/d.md': 'd\n', 'to.md': { link: 'README.md' }, lib: { submodule: '2'.repeat(40) } })
    const zeros = s.git.entry(head, 'data/zeros.bin')!.sha
    expect(await s.host.readFileAt(s.ref, head, 'data/zeros.bin', 1_000_000)).toEqual({ sha: zeros, bytes: null })
    expect((await s.host.readBlob(s.ref, zeros)).byteLength).toBe(30 * 1024 * 1024)
    // what cannot be packed smaller still fits its own size
    expect((await s.host.readFileAt(s.ref, head, 'data/dump.bin', 65_536))!.bytes!.byteLength).toBe(65_536)
    expect((await s.host.readFileAt(s.ref, head, 'data/dump.bin', 65_535))!.bytes).toBeNull()
    expect((await s.host.readFolder(s.ref, head, 'a b'))!.map((e) => [e.path, e.type])).toEqual([['a b/c', 'tree'], ['a b/ä.md', 'blob']])
    expect(paths((await s.host.readFolder(s.ref, head, ''))!)).toEqual(['README.md', 'a b', 'data', 'lib', 'to.md'])
    for (const path of ['README.md', 'to.md', 'lib', 'none', 'README.md/below']) expect(await s.host.readFolder(s.ref, head, path)).toBeNull()
    expect(await s.host.readFolder(s.ref, 'f'.repeat(40), '')).toBeNull()
    expect(await s.host.readFileAt(s.ref, head, 'to.md', 100)).toBeNull()
    // an id of something else is no commit, and none is no file
    expect(await s.host.getCommit(s.ref, zeros)).toBeNull()
    expect(await caught(s.host.readBlob(s.ref, '9'.repeat(40)))).toBeInstanceOf(BitbucketHostRequestError)
    expect(await caught(s.host.readBlob(s.ref, s.git.commit(head)!.tree))).toMatchObject({ status: 404 })
  })
})

describe('comparisons', () => {
  test('the lines are counted always, and the diffs come for as many files as asked, in one call', async () => {
    const s = await world()
    const base = s.repository.write('main', { 'a.ts': 'one\ntwo\n', 'b.bin': Uint8Array.from([0, 1]), 'gone.ts': 'gone\n', 'moved.ts': 'the same words\nin a file\nthat moves\n', 'moved too.ts': 'some words\nin another file\nthat moves\nand changes\n' })
    const head = s.repository.write('main', { 'a.ts': 'one\n2\n', 'b.bin': Uint8Array.from([0, 2]), 'gone.ts': null, 'moved.ts': null, 'new/moved.ts': 'the same words\nin a file\nthat moves\n', 'moved too.ts': null, 'new/moved too.ts': 'some words\nin another file\nthat moves\nand changed\n', 'z ü.ts': 'last\n' })
    s.asked()
    const plain = (await s.host.compareCommits(s.ref, base, head))!
    expect(plain.files.every((f) => f.patch === null)).toBe(true)
    expect(plain.files.find((f) => f.path === 'a.ts')).toMatchObject({ additions: 1, deletions: 1 })
    expect(ofApi(s)).toHaveLength(1)
    const all = new Map((await s.host.compareCommits(s.ref, base, head, { diffs: 10 }))!.files.map((f) => [f.path, f]))
    expect(ofApi(s)).toHaveLength(2)
    expect(all.get('a.ts')).toMatchObject({ status: 'modified', patch: '@@ -1,2 +1,2 @@\n one\n-two\n+2', additions: 1, deletions: 1 })
    expect(all.get('gone.ts')).toMatchObject({ status: 'removed', patch: '@@ -1 +0,0 @@\n-gone', deletions: 1 })
    expect(all.get('z ü.ts')).toMatchObject({ status: 'added', patch: '@@ -0,0 +1 @@\n+last', additions: 1 })
    expect(all.get('new/moved.ts')).toMatchObject({ status: 'renamed', previousPath: 'moved.ts', patch: null })
    expect(all.get('new/moved too.ts')).toMatchObject({ status: 'renamed', previousPath: 'moved too.ts', additions: 1 })
    expect(all.get('new/moved too.ts')!.patch).toContain('+and changed')
    expect(all.get('b.bin')).toMatchObject({ status: 'modified', patch: null, additions: 0 })
    // only some of them: they are named in the address
    const one = (await s.host.compareCommits(s.ref, base, head, { diffs: 1 }))!
    expect(one.files.filter((f) => f.patch !== null).map((f) => f.path)).toEqual(['a.ts'])
    expect(one.files).toHaveLength(plain.files.length)
    expect(ofApi(s).at(-1)).toContain('&path=a.ts')
    const four = (await s.host.compareCommits(s.ref, base, head, { diffs: 5 }))!
    expect(four.files.find((f) => f.path === 'new/moved too.ts')!.patch).toContain('-and changes')
  })

  test('a diff that Bitbucket cannot make in time is left out; the files are there', async () => {
    const s = await world()
    const base = s.git.head('main')!
    const head = s.repository.write('main', { 'a.ts': 'a\n' })
    s.server.fail({ path: '/diff/' }, { kind: 'status', status: 555 })
    expect((await s.host.compareCommits(s.ref, base, head, { diffs: 5 }))!.files).toEqual([{ path: 'a.ts', status: 'added', previousPath: null, additions: 1, deletions: 0, patch: null }])
    s.server.fail({ path: '/diffstat/' }, { kind: 'status', status: 555 })
    expect(hostFailureOf(await caught(s.host.compareCommits(s.ref, base, head)))).toMatchObject({ kind: 'unavailable', status: 555, retry: true })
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
    expect(ofApi(s)).toHaveLength(6)
    const more = s.git.write('more', many(3_500), { parent: base })!
    const cut = (await s.host.compareCommits(s.ref, base, more))!
    expect([cut.truncated, cut.files.length]).toEqual([true, 3_000])
    // the diffs of 300 files, named in addresses that are not too long
    s.asked()
    const diffs = (await s.host.compareCommits(s.ref, base, more, { diffs: 300 }))!
    expect(diffs.files.filter((f) => f.patch !== null)).toHaveLength(300)
    const asked = ofApi(s).filter((r) => r.includes('/diff/'))
    expect(asked.length).toBeLessThan(4)
    expect(Math.max(...asked.map((r) => r.length))).toBeLessThan(7_000)
    expect(await pathsOfPush(s.host, s.ref, base, more)).toBeNull()
    const whole = s.git.write('whole', many(3_000), { parent: base })!
    expect(new Set(await pathsOfPush(s.host, s.ref, base, whole)).size).toBe(3_000)
    // and when the two trees are too large to be read at once
    expect(await pathsOfPush(s.client({ maxTreeBytes: 5_000 }), s.ref, base, whole)).toBeNull()
  })

  test('the commits are counted, also those of a merged branch; commits that have nothing in common', async () => {
    const s = await world()
    const base = s.git.head('main')!
    s.repository.write('work', { 'w.md': '1\n' })
    s.repository.write('work', { 'w.md': '2\n' })
    s.repository.write('main', { 'm.md': 'm\n' })
    const pr = s.repository.pullRequest({ source: 'work' })
    expect(s.repository.merge(pr.id)).toBe(true)
    expect(await s.host.compareCommits(s.ref, base, s.git.head('main')!)).toMatchObject({ status: 'ahead', totalCommits: 4 })
    const alone = s.git.write('alone', { 'x.md': 'x\n' }, { parent: null })!
    expect((await s.host.compareCommits(s.ref, s.git.head('main')!, alone))!).toMatchObject({ status: 'diverged', totalCommits: 1 })
  })
})

describe('writing', () => {
  const commit = async (s: BitbucketUnderTest, branch: string, host = s.host, files = [{ path: 'spec.md', content: 'x\n' as string | Uint8Array }]) => {
    const head = (await host.getBranchHead(s.ref, 'main'))!
    return host.createCommit(s.ref, { parentSha: head.commitSha, baseTreeSha: head.treeSha, files, message: 'Export', branch })
  }

  test('each scope that is missing is named, before anything is written', async () => {
    const s = await world()
    await s.host.assertCanWrite(s.ref)
    const reader = s.client({ scopes: ['pullrequest'] })
    const noPush = await caught(reader.assertCanWrite(s.ref))
    expect(noPush).toBeInstanceOf(BitbucketHostScopeError)
    expect(noPush!.message).toContain('"repository:write"')
    expect(refusalOf(noPush)).toMatchObject({ code: 'conflict', details: { reason: 'bitbucket_scope_missing', scope: 'repository:write' } })
    expect(await caught(s.client({ scopes: ['repository:write'] }).assertCanWrite(s.ref))).toMatchObject({ scope: 'pullrequest:write', writes: true })
    // a write that is tried all the same is refused with the same words
    const push = await caught(commit(s, 'nexgile/a', reader))
    expect([push!.name, push!.message]).toEqual([noPush!.name, noPush!.message])
    expect(s.git.head('nexgile/a')).toBeNull()
    expect(await caught(reader.createBranch(s.ref, 'nexgile/b', s.git.head('main')!))).toMatchObject({ scope: 'repository:write' })
    expect(await caught(s.client({ scopes: ['repository:write'] }).findOpenPullRequest(s.ref, 'a', 'main'))).toMatchObject({ scope: 'pullrequest', writes: false })
    // a person's token has other words for the same
    await s.client({ kind: 'person', scopes: ['repository', 'repository:write', 'pullrequest', 'pullrequest:write'] }).assertCanWrite(s.ref)
    expect(await caught(s.client({ kind: 'person', scopes: ['repository', 'pullrequest', 'pullrequest:write'] }).assertCanWrite(s.ref))).toMatchObject({ scope: 'repository:write' })
    // a Bitbucket that does not tell: the first write says it
    s.fake.tellScopes(false)
    await reader.assertCanWrite(s.ref)
    expect(await caught(commit(s, 'nexgile/a', reader))).toMatchObject({ scope: 'repository:write' })
  })

  test('a branch that takes changes from pull requests only: the refusal has the words of Bitbucket', async () => {
    const s = await world()
    s.repository.guarded.add('main')
    const err = await caught(commit(s, 'main'))
    expect(refusalOf(err)).toMatchObject({ code: 'conflict', details: { reason: 'bitbucket_refused', hostStatus: 403 } })
    expect(refusalOf(err).message).toContain('pull requests only')
  })

  test('two exports that start at the same commit: one is there, the other says that the branch moved', async () => {
    const s = await world()
    const results = await Promise.allSettled([commit(s, 'main'), commit(s, 'main', s.client())])
    const lost = results.filter((r) => r.status === 'rejected')
    expect(lost).toHaveLength(1)
    expect((lost[0] as PromiseRejectedResult).reason).toBeInstanceOf(GitHostBranchMovedError)
    expect(s.git.commit(s.git.head('main')!)!.message.trim()).toBe('Export')
  })

  test('files with the names of the form\'s own fields, quotes and other scripts; a program stays one', async () => {
    const s = await world()
    s.repository.write('main', { 'tools/run "all".sh': { executable: 'echo\n' }, 'tools/plain.sh': 'echo\n' })
    const files = [
      { path: 'message', content: 'a file\n' },
      { path: 'branch', content: 'main' },
      { path: 'tools/run "all".sh', content: 'echo 2\n' },
      { path: 'tools/plain.sh', content: 'echo 2\n' },
      { path: '仕様/😀 100%.md', content: Uint8Array.from([13, 10, 45, 45, 0, 255]) },
      { path: 'empty', content: '' },
    ]
    const { commitSha } = await commit(s, 'nexgile/names', s.host, files)
    expect(s.git.commit(commitSha)!.message.trim()).toBe('Export')
    for (const f of files) expect(new Uint8Array(s.git.blob(s.git.entry(commitSha, f.path)!.sha))).toEqual(new Uint8Array(typeof f.content === 'string' ? Buffer.from(f.content) : f.content))
    expect(s.git.entry(commitSha, 'tools/run "all".sh')!.mode).toBe('100755')
    expect(s.git.entry(commitSha, 'tools/plain.sh')!.mode).toBe('100644')
    // the author is the token's own account
    expect(s.git.commit(commitSha)!.author.email).toEndWith('@bots.bitbucket.org')
    const form = commitForm({ message: 'x"\r\ny' }, [{ path: 'a\r\nb', content: '' }])
    expect(formParts(form.type, form.bytes).map((p) => [p.name, p.fileName, p.content.toString()])).toEqual([['message', null, 'x"\r\ny'], ['/a\r\nb', 'a%0D%0Ab', '']])
  })
})

describe('refusals and waits', () => {
  test('a token that ended, a repository that is gone, one that the token is not for', async () => {
    const s = await world()
    const token = 'ATCTTmade-up-that-ends'
    s.fake.token(token, { kind: 'repository', target: s.repository.fullName, scopes: ['repository:write', 'pullrequest:write'] })
    const host = s.client({ token })
    expect(await host.getBranchHead(s.ref, 'main')).not.toBeNull()
    s.fake.revoke(token)
    for (const call of [() => host.getBranchHead(s.ref, 'main'), () => host.readPullRequest(s.ref, 1), () => host.assertCanWrite(s.ref)]) {
      const out = await caught(call())
      expect(out).toBeInstanceOf(BitbucketHostAccessError)
      expect(hostFailureOf(out)).toEqual({ provider: 'bitbucket', status: 401, kind: 'access' })
      expect(refusalOf(out)).toMatchObject({ code: 'conflict', details: { reason: 'bitbucket_access_unavailable', cause: 'token_refused' } })
    }
    // renamed since the list was read: the API finds it by its id, and Git goes on under the name that it says
    const [renamed, base] = [s.client(), s.repository.git.head('main')!]
    await renamed.getBranchHead(s.ref, 'main')
    s.repository.slug = 'orders'
    s.asked()
    expect((await renamed.getBranchHead(s.ref, 'main'))!.commitSha).toBe(base)
    expect(ofApi(s)).toHaveLength(1)
    const head = s.repository.write('main', { 'src/new.ts': 'new\n' })
    expect((await renamed.readFileAt(s.ref, head, 'src/new.ts', 100))!.sha).toBe(gitBlobSha('new\n'))
    expect(ofApi(s)).toEqual([])
    // Git's own refusal does not say why: the API is asked
    expect(await caught(s.client({ scopes: ['webhook'] }).getBranchHead(s.ref, 'main'))).toMatchObject({ name: 'BitbucketHostScopeError', scope: 'repository', writes: false })
    s.fake.workspace('contoso').removeRepository('orders')
    for (const call of [() => s.host.getBranchHead(s.ref, 'main'), () => s.host.assertCanWrite(s.ref), () => s.host.readBlob(s.ref, '1'.repeat(40))]) expect(hostFailureOf(await caught(call()))).toMatchObject({ kind: 'gone' })
  })

  test('a call that is refused for the limit waits and goes on; a wait that is too long is a rate limit with its end', async () => {
    let now = Date.parse('2026-12-23T10:00:00Z')
    const s = await world({ now: () => now })
    s.server.fail({ path: '/2.0/' }, { kind: 'status', status: 429, retryAfter: 5 })
    expect(await s.host.readPullRequest(s.ref, 1)).toBeNull()
    expect(s.slept).toEqual([5_000])
    // Bitbucket Cloud does not say for how long: a request does not wait two minutes, and nothing more is sent
    s.server.fail({ path: '/2.0/' }, { kind: 'status', status: 429 })
    s.asked()
    const busy = await caught(s.host.readPullRequest(s.ref, 1))
    expect(busy).toBeInstanceOf(HostRateLimitError)
    expect(hostFailureOf(busy)).toEqual({ provider: 'bitbucket', status: 429, kind: 'rate_limited', retryAt: now + 120_000 })
    expect(refusalOf(busy)).toMatchObject({ code: 'unavailable', details: { reason: 'bitbucket_rate_limited' } })
    expect(await caught(s.client().readPullRequest(s.ref, 1))).toBeInstanceOf(HostRateLimitError)
    expect(ofApi(s)).toHaveLength(1)
    // files are read all the same: Git has a limit of its own
    expect(await s.host.getBranchHead(s.ref, 'main')).not.toBeNull()
    now += 121_000
    expect(await s.host.readPullRequest(s.ref, 1)).toBeNull()
    // a job has more patience
    s.server.fail({ path: '/2.0/' }, { kind: 'status', status: 429 })
    expect(await s.client({ patience: 'job' }).readPullRequest(s.ref, 1)).toBeNull()
    expect(s.slept.at(-1)).toBe(120_000)
  })

  test('the limit of Git is waited for like the other one, and does not hold up the API', async () => {
    const now = Date.parse('2026-12-23T10:00:00Z')
    const s = await world({ now: () => now })
    s.server.fail({ path: 'git-upload-pack' }, { kind: 'status', status: 429, retryAfter: 2 })
    expect(await s.host.getBranchHead(s.ref, 'main')).not.toBeNull()
    expect(s.slept).toEqual([2_000])
    s.server.fail({ path: 'git-upload-pack' }, { kind: 'status', status: 429, retryAfter: 600 })
    expect(hostFailureOf(await caught(s.host.getBranchHead(s.ref, 'main')))).toEqual({ provider: 'bitbucket', status: 429, kind: 'rate_limited', retryAt: now + 600_000 })
    expect(await s.host.readPullRequest(s.ref, 1)).toBeNull()
    // three refusals in a row end it
    const other = await world()
    other.server.fail({ path: 'git-upload-pack', times: 3 }, { kind: 'status', status: 429, retryAfter: 1 })
    expect(await caught(other.host.getBranchHead(other.ref, 'main'))).toBeInstanceOf(HostRateLimitError)
    expect(other.slept).toHaveLength(2)
  })

  test('when little of the hour is left, jobs call as seldom as it lasts and a person\'s request does not wait', async () => {
    const s = await world({ now: () => Date.parse('2026-12-23T10:00:00Z') })
    s.fake.nearLimit(1_000)
    const [job, person] = [s.client({ patience: 'job' }), s.client()]
    for (let i = 0; i < 3; i++) await person.readPullRequest(s.ref, 1)
    expect(s.slept).toEqual([])
    for (let i = 0; i < 3; i++) await job.readPullRequest(s.ref, 1)
    expect(s.slept).toEqual([3_600, 3_600])
  })

  test('an error of the server and a cut answer may be tried again; a call that writes is never sent twice', async () => {
    const s = await world()
    s.server.fail({ path: 'git-upload-pack' }, { kind: 'status', status: 500 })
    const down = await caught(s.host.getBranchHead(s.ref, 'main'))
    expect(hostFailureOf(down)).toMatchObject({ kind: 'unavailable', status: 500, retry: true })
    expect(refusalOf(down)).toMatchObject({ code: 'unavailable', details: { reason: 'bitbucket_unavailable', hostStatus: 500, endpoint: 'git.refs' } })
    s.server.fail({ path: '/pullrequests/' }, { kind: 'cut' })
    expect(hostFailureOf(await caught(s.host.readPullRequest(s.ref, 1)))).toMatchObject({ kind: 'unavailable', status: null, retry: true })
    s.repository.write('work', { 'w.md': 'w\n' })
    s.server.fail({ method: 'POST', path: '/pullrequests' }, { kind: 'status', status: 429, retryAfter: 1 })
    s.asked()
    expect(await caught(s.host.openPullRequest(s.ref, { head: 'work', base: 'main', title: 'T', body: '' }))).toBeInstanceOf(HostRateLimitError)
    expect(s.asked().filter((r) => r.startsWith('POST /2.0/'))).toHaveLength(1)
  })
})

describe('pull requests', () => {
  test('a text that is too long is cut at a line and says so; the same branches again find the open one; reviewers stay', async () => {
    const s = await world()
    s.repository.write('nexgile/long', { 'a.md': 'a\n' })
    const body = Array.from({ length: 900 }, (_, i) => `- \`.nexgile/specs/feature-${i}/requirements.md\` (revision ${i})`).join('\n')
    const pr = { head: 'nexgile/long', base: 'main', title: `${'T'.repeat(254)}😀`, body }
    const opened = await s.host.openPullRequest(s.ref, pr)
    const kept = s.repository.pullRequests.find((p) => p.id === opened.number)!
    expect(kept.title).toBe('T'.repeat(254))
    expect(kept.description.length).toBeLessThanOrEqual(BITBUCKET_DESCRIPTION_MAX)
    const lines = kept.description.split('\n')
    expect(lines.at(-1)).toContain('32,000 characters')
    expect(body).toContain(`${lines.at(-3)}\n`)
    expect(await s.host.openPullRequest(s.ref, pr)).toEqual(opened)
    kept.reviewers.push(s.fake.person('Grace Example'), s.fake.person('Olivia Example'))
    await s.host.updatePullRequestBody(s.ref, opened.number, 'Short')
    expect([kept.description, kept.title, kept.reviewers.length]).toEqual(['Short', 'T'.repeat(254), 2])
    expect(shortened(`${'😀'.repeat(200)}`, 100)).toMatch(/^(?:😀)+\n\n_This text is cut.+_$/u)
    // nothing to bring in: Bitbucket's own words
    s.git.setRef('refs/heads/same', s.git.head('main')!, null)
    expect(refusalOf(await caught(s.host.openPullRequest(s.ref, { ...pr, head: 'same' }))).message).toContain('no changes to be pulled')
  })

  test('its state: open, from another repository, merged with the whole id of its commit, declined, not there', async () => {
    const s = await world()
    const head = s.repository.write('work/one', { 'src/one.ts': 'one\n' })
    const pr = s.repository.pullRequest({ source: 'work/one', title: 'One', description: 'Text' })
    expect(await s.host.pullRequest(pr.id)).toMatchObject({ number: pr.id, state: 'open', draft: false, fork: false, title: 'One', description: 'Text', sourceBranch: 'work/one', targetBranch: 'main', head: s.git.head('work/one')!.slice(0, 12), author: { login: 'ada' }, mergedAt: null, mergeCommit: null })
    expect(await s.host.readPullRequest(s.ref, pr.id)).toEqual({ state: 'open', branch: 'work/one', headSha: head, mergeCommitSha: null, body: 'Text' })
    expect(s.repository.merge(pr.id, { squash: true })).toBe(true)
    const end = { state: 'merged' as const, branch: 'work/one', headSha: head, mergeCommitSha: s.git.head('main'), body: 'Text' }
    expect(await s.host.readPullRequest(s.ref, pr.id)).toEqual(end)
    // what comes to the branch later was not merged
    s.repository.write('work/one', { 'src/one.ts': 'later\n' })
    expect(await s.host.readPullRequest(s.ref, pr.id)).toEqual(end)
    expect((await s.host.pullRequest(pr.id))!.mergedAt).toBeInstanceOf(Date)
    s.repository.write('work/two', { 'two.ts': '2\n' })
    const fork = s.repository.pullRequest({ source: 'work/two', draft: true, fork: 'someone/order-service' })
    expect(await s.host.pullRequest(fork.id)).toMatchObject({ draft: true, fork: true })
    expect(await s.host.findOpenPullRequest(s.ref, 'work/two', 'main')).toBeNull()
    s.repository.decline(fork.id)
    expect((await s.host.readPullRequest(s.ref, fork.id))!.state).toBe('closed')
    expect(await s.host.readPullRequest(s.ref, 999_999)).toBeNull()
    expect(pullRequestOf({ id: 1, state: 'OPEN' })).toBeNull()
    // a branch whose name has a quote cannot change the question
    expect(await s.host.findOpenPullRequest(s.ref, 'x" OR state="OPEN', 'main')).toBeNull()
  })

  test('what people wrote about a commit: its pull requests, merged ones first, without what programs wrote and without ids', async () => {
    const s = await world()
    const first = s.repository.write('work', { 'w.md': '1\n' })
    s.git.setRef('refs/heads/next', s.git.head('main')!, null)
    const open = s.repository.pullRequest({ source: 'work', destination: 'next', title: 'Still open' })
    s.git.setRef('refs/heads/work-b', first, null)
    const pr = s.repository.pullRequest({ source: 'work-b', title: 'Refunds', description: 'Asked by @{557058:0f1c2d3e-aaaa-bbbb-cccc-0123456789ab}: refund within a day' })
    s.repository.comment(pr.id, 'Legal wants 30 days')
    s.repository.comment(pr.id, 'Build passed', { type: 'app_user', uuid: '{1}', displayName: 'A bot', nickname: 'bot' })
    s.repository.comment(pr.id, `Checked\n\n${NEXGILE_MARK}drift)`)
    s.repository.comment(pr.id, 'taken back').deleted = true
    s.repository.comment(pr.id, 'And @{557058:0f1c2d3e-aaaa-bbbb-cccc-0123456789ab} agrees')
    expect(s.repository.merge(pr.id)).toBe(true)
    const found = await s.host.pullRequestsOf(s.ref, first, 5)
    expect(found.map((c) => c.name)).toEqual([`#${pr.id}`, `#${open.id}`])
    expect(found[0]).toEqual({ name: `#${pr.id}`, title: 'Refunds', body: 'Asked by @somebody: refund within a day', url: `https://bitbucket.org/contoso/order-service/pull-requests/${pr.id}`, comments: ['Legal wants 30 days', 'And @somebody agrees'], people: ['Ada Example', 'ada', 'Ada Example', 'ada', 'Ada Example', 'ada'] })
    expect(await s.host.pullRequestsOf(s.ref, first, 1)).toHaveLength(1)
    expect(await s.host.readIssue(s.ref, 'merge_request', pr.id)).toMatchObject({ title: 'Refunds', comments: [] })
    expect(await s.host.readIssue(s.ref, 'merge_request', 77)).toBeNull()
    expect(await s.host.readIssue(s.ref, 'issue', pr.id)).toBeNull()
    s.repository.indexed = 'never'
    expect(await s.host.pullRequestsOf(s.ref, first, 5)).toEqual([])
    s.repository.indexed = 'running'
    expect(hostFailureOf(await caught(s.host.pullRequestsOf(s.ref, first, 5)))).toMatchObject({ kind: 'unavailable', retry: true })
  })
})
