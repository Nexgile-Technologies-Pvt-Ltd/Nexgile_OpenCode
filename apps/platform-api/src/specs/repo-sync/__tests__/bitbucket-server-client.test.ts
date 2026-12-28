/**
 * RPO-4 (#973): what the client of a Bitbucket Data Center server does beside the cases of every host
 * (`host-contract.test.ts`), against the made-up server with a real repository, through `safeFetch` and the fake network:
 * diffs that are made here, commits that are made here and pushed over Git, versions of pull requests and comments, what each
 * refusal says, waits; and the client of a connection that is of either product. A token is only ever in the
 * `Authorization` header.
 */
import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { git } from '../../../../../../infra/dev/fake-github/repos.ts'
import { bitbucketServerUnderTest, bitbucketUnderTest, type BitbucketServerUnderTest } from '../../../../test/helpers/host-clients.ts'
import { NEXGILE_MARK, BitbucketHostAccessError, BitbucketHostRequestError, BitbucketHostScopeError } from '../bitbucket-host-client.ts'
import { BitbucketConnectionClient } from '../bitbucket-connection-client.ts'
import { refusalOf } from '../export.ts'
import { GitHostBranchMovedError, type GitFileChange } from '../git-host.ts'
import { HostRateLimitError } from '../host-error-types.ts'
import { hostFailureOf } from '../host-errors.ts'
import { pathsOfPush } from '../push-files.ts'

setDefaultTimeout(60_000)

const worlds: BitbucketServerUnderTest[] = []
async function world(options: { now?: () => number } = {}): Promise<BitbucketServerUnderTest> {
  const s = await bitbucketServerUnderTest(options)
  worlds.push(s)
  return s
}
afterAll(async () => {
  const urls = worlds.flatMap((s) => s.net.calls).join('\n')
  expect(urls).toContain('bitbucket.contoso.test')
  expect(urls).not.toContain('made-up-')
  await Promise.all(worlds.map((s) => s.stop()))
})
const caught = (p: Promise<unknown>) => p.then(() => null, (err: unknown) => err as Error)
const ofApi = (s: BitbucketServerUnderTest) => s.asked().filter((r) => r.includes(' /api/'))

describe('comparisons', () => {
  test('the diffs come for as many files as asked, with one request of Git; a picture and a moved file have none', async () => {
    const s = await world()
    const base = s.repository.write('main', { 'a.ts': 'one\ntwo\n', 'b.bin': Uint8Array.from([0, 1]), 'gone.ts': 'gone\n', 'moved.ts': 'the same words\nin a file\nthat moves\n' })
    const head = s.repository.write('main', { 'a.ts': 'one\n2\n', 'b.bin': Uint8Array.from([0, 2]), 'gone.ts': null, 'moved.ts': null, 'new/moved.ts': 'the same words\nin a file\nthat moves\n', 'z ü.ts': 'last\n' })
    const all = new Map((await s.host.compareCommits(s.ref, base, head, { diffs: 10 }))!.files.map((f) => [f.path, f]))
    expect(all.get('a.ts')).toMatchObject({ status: 'modified', patch: '@@ -1,2 +1,2 @@\n one\n-two\n+2', additions: 1, deletions: 1 })
    expect(all.get('gone.ts')).toMatchObject({ status: 'removed', patch: '@@ -1 +0,0 @@\n-gone', deletions: 1 })
    expect(all.get('z ü.ts')).toMatchObject({ status: 'added', patch: '@@ -0,0 +1 @@\n+last', additions: 1 })
    expect(all.get('new/moved.ts')).toMatchObject({ status: 'renamed', previousPath: 'moved.ts', patch: null })
    expect(all.get('b.bin')).toMatchObject({ status: 'modified', patch: null, additions: 0 })
    s.asked()
    const one = (await s.host.compareCommits(s.ref, base, head, { diffs: 1 }))!
    expect(one.files.filter((f) => f.patch !== null).map((f) => f.path)).toEqual(['a.ts'])
    // the common commit and the list of files; the history and the blobs come over Git, whose requests count too
    expect(s.asked().map((r) => r.split('?')[0]!.replace(/[0-9a-f]{40}/, '<commit>'))).toEqual(['POST git-upload-pack', 'GET /api/latest/projects/SHOP/repos/order-service/commits/<commit>/merge-base', 'GET /api/latest/projects/SHOP/repos/order-service/compare/changes', 'POST git-upload-pack'])
  })

  test('from the commit that both have: what was changed on the other branch meanwhile is no difference', async () => {
    const s = await world()
    const start = s.git.head('main')!
    const head = s.repository.write('work', { 'w.md': 'w\n' }, { from: 'main' })
    const base = s.repository.write('main', { 'm.md': 'm\n' })
    expect((await s.host.compareCommits(s.ref, base, head))!).toMatchObject({ status: 'diverged', totalCommits: 1, files: [{ path: 'w.md', status: 'added' }] })
    expect(await s.host.mergeBaseOf(s.ref, base, head)).toBe(start)
    const alone = s.git.write('alone', { 'x.md': 'x\n' }, { parent: null })!
    expect(await s.host.mergeBaseOf(s.ref, base, alone)).toBeNull()
  })

  test('2,900 files are listed whole; of 3,500 the first 3,000, and it says that there are more; a file that is too large stays without a diff, and the others have theirs', async () => {
    const s = await world()
    const many = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`gen/d${i % 90}/f${i}.ts`, `${i}\n`]))
    const base = s.git.head('main')!
    const listed = (await s.host.compareCommits(s.ref, base, s.git.write('some', many(2_900), { parent: base })!))!
    expect([listed.truncated, new Set(listed.files.map((f) => f.path)).size]).toEqual([false, 2_900])
    const more = s.git.write('more', many(3_500), { parent: base })!
    const cut = (await s.host.compareCommits(s.ref, base, more, { diffs: 100 }))!
    expect([cut.truncated, cut.files.length, cut.files.filter((f) => f.patch !== null).length]).toEqual([true, 3_000, 100])
    expect(await pathsOfPush(s.host, s.ref, base, more)).toBeNull()
    const large = s.git.write('large', { 'a.md': 'a\n', 'large.txt': 'x'.repeat(300_000), 'z.md': 'z\n' }, { parent: base })!
    expect((await s.host.compareCommits(s.ref, base, large, { diffs: 10 }))!.files.map((f) => [f.path, f.patch !== null])).toEqual([['a.md', true], ['large.txt', false], ['z.md', true]])
  })
})

describe('writing', () => {
  const commit = async (s: BitbucketServerUnderTest, branch: string, host = s.host, files: GitFileChange[] = [{ path: 'spec.md', content: 'x\n' }]) => {
    const head = (await host.getBranchHead(s.ref, 'main'))!
    return host.createCommit(s.ref, { parentSha: head.commitSha, baseTreeSha: head.treeSha, files, message: 'Export', branch })
  }

  test('a commit has the files byte for byte, in folders that are new or not; everything else stays as it was, also what the names are not UTF-8 of; a program stays one', async () => {
    const s = await world()
    s.repository.write('main', { 'docs/a/one.md': '1\n', 'docs/a/two.md': '2\n', 'docs/run.sh': { executable: 'echo\n' }, 'docs-x': 'beside the folder\n', 'src/index.ts': 'export {}\n' })
    const files = [
      { path: 'docs/a/two.md', content: 'changed\n' },
      { path: 'docs/run.sh', content: 'echo 2\n' },
      { path: 'docs/new/仕様/😀 100%.md', content: Uint8Array.from([13, 10, 45, 0, 255]) },
      { path: 'docs.md', content: '' },
      { path: 'z "quoted".md', content: 'z\n' },
    ]
    const { commitSha } = await commit(s, 'nexgile/names', s.host, files)
    expect(s.git.head('nexgile/names')).toBe(commitSha)
    expect(s.git.commit(commitSha)).toMatchObject({ parents: [s.git.head('main')!], message: expect.stringMatching(/^Export\n?$/) })
    for (const f of files) expect(new Uint8Array(s.git.blob(s.git.entry(commitSha, f.path)!.sha))).toEqual(new Uint8Array(typeof f.content === 'string' ? Buffer.from(f.content) : f.content))
    expect(s.git.entry(commitSha, 'docs/run.sh')!.mode).toBe('100755')
    for (const path of ['docs/a/one.md', 'docs-x', 'src', 'README.md']) expect([path, s.git.entry(commitSha, path)!.sha]).toEqual([path, s.git.entry('main', path)!.sha])
    expect(s.git.changes('main', commitSha).map((c) => c.path).sort()).toEqual(files.map((f) => f.path).sort())
    // Git itself finds nothing wrong with the objects, also not with the order of a folder's names
    expect((await git(['fsck', '--strict', '--no-dangling'], { cwd: s.git.dir })).code).toBe(0)
  })

  test('its author is the person whose token it is; the token of a project is nobody\'s', async () => {
    const s = await world()
    const token = `made-up-${crypto.randomUUID()}`
    s.fake.token(token, { kind: 'person', target: 'SHOP', permission: 'write', user: s.fake.user('jose', 'José <Müller>') })
    const { commitSha } = await commit(s, 'nexgile/person', s.client({ token }))
    expect(s.git.commit(commitSha)!.author).toMatchObject({ name: 'José Müller', email: 'jose@contoso.test' })
    expect(s.git.commit((await commit(s, 'nexgile/project', s.client({ kind: 'project' }))).commitSha)!.author).toMatchObject({ name: 'Nexgile', email: 'specs@nexgile.invalid' })
  })

  test('a token that only reads is refused before anything is written, and by the write itself', async () => {
    const s = await world()
    await s.host.assertCanWrite(s.ref)
    await s.client({ kind: 'person' }).assertCanWrite(s.ref)
    const reader = s.client({ permission: 'read' })
    const missing = await caught(reader.assertCanWrite(s.ref))
    expect(missing).toBeInstanceOf(BitbucketHostScopeError)
    expect(refusalOf(missing)).toMatchObject({ code: 'conflict', details: { reason: 'bitbucket_scope_missing', scope: 'Repository write' } })
    expect(await caught(commit(s, 'nexgile/a', reader))).toMatchObject({ scope: 'Repository write', writes: true })
    expect(await caught(reader.createBranch(s.ref, 'nexgile/b', s.git.head('main')!))).toMatchObject({ scope: 'Repository write' })
    expect(Object.keys(s.git.branches())).toEqual(['main'])
    // it may say something about a pull request all the same
    await reader.assertCanReport()
  })

  test('a branch that takes changes from pull requests only: refused with the words of the server\'s hook', async () => {
    const s = await world()
    s.repository.guarded.add('main')
    const err = await caught(commit(s, 'main'))
    expect(refusalOf(err)).toMatchObject({ code: 'conflict', details: { reason: 'bitbucket_refused' } })
    expect(refusalOf(err).message).toContain('Branch refs/heads/main can only be modified through pull requests. Check your branch permissions configuration with the project administrator.')
    expect(refusalOf(err).message).not.toContain('---')
  })

  test('two exports that start at the same commit: one is there, the other says that the branch moved; an answer that got lost is found out', async () => {
    const s = await world()
    const results = await Promise.allSettled([commit(s, 'main'), commit(s, 'main', s.client(), [{ path: 'other.md', content: 'o\n' }])])
    const lost = results.filter((r) => r.status === 'rejected')
    expect(lost).toHaveLength(1)
    expect((lost[0] as PromiseRejectedResult).reason).toBeInstanceOf(GitHostBranchMovedError)
    s.server.fail({ method: 'POST', path: '/git-receive-pack' }, { kind: 'cut', afterBytes: 0 })
    const { commitSha } = await commit(s, 'nexgile/lost')
    expect(s.git.head('nexgile/lost')).toBe(commitSha)
    // and one that was not done is not said to be
    s.server.fail({ method: 'POST', path: '/git-receive-pack' }, { kind: 'cut' })
    expect(hostFailureOf(await caught(commit(s, 'nexgile/cut')))).toMatchObject({ kind: 'unavailable', retry: true })
    expect(s.git.head('nexgile/cut')).toBeNull()
  })

  test('a branch is made at a commit; one that is there already is left alone when it is at another', async () => {
    const s = await world()
    const at = s.git.head('main')!
    await s.host.createBranch(s.ref, 'nexgile/x', at)
    await s.host.createBranch(s.ref, 'nexgile/x', at)
    s.repository.write('nexgile/x', { 'x.md': 'x\n' })
    expect(await caught(s.host.createBranch(s.ref, 'nexgile/x', at))).toBeInstanceOf(GitHostBranchMovedError)
  })
})

describe('pull requests', () => {
  test('the same branches again find the open one; a description changes at the version that is there, and the reviewers stay', async () => {
    const s = await world()
    s.repository.write('work', { 'w.md': 'w\n' }, { from: 'main' })
    const text = { head: 'work', base: 'main', title: '😀'.repeat(200), body: 'What changed.' }
    // one with the same branches that goes into the repository this one was forked from is not taken for it
    s.repository.pullRequest({ source: 'work', into: 'UP/web' })
    expect(await s.host.findOpenPullRequest(s.ref, 'work', 'main')).toBeNull()
    const made = await s.host.openPullRequest(s.ref, text)
    const pr = s.repository.pullRequests[1]!
    expect([...pr.title].every((c) => c === '😀') && pr.title.length <= 255).toBe(true)
    expect(await s.host.openPullRequest(s.ref, text)).toEqual(made)
    expect(await s.host.findOpenPullRequest(s.ref, 'work', 'other')).toBeNull()
    pr.reviewers.push({ user: s.fake.user('mia'), status: 'APPROVED' })
    // somebody changes it between the read and the write
    s.server.fail({ method: 'PUT', path: '/pull-requests/' }, { kind: 'status', status: 409, body: { errors: [{ message: 'out of date', exceptionName: 'com.atlassian.bitbucket.pull.PullRequestOutOfDateException' }] } })
    await s.host.updatePullRequestBody(s.ref, pr.id, 'Another text')
    expect(pr).toMatchObject({ description: 'Another text', version: 1, reviewers: [{ status: 'APPROVED' }], draft: false })
    s.server.fail({ method: 'PUT', path: '/pull-requests/', times: 3 }, { kind: 'status', status: 409, body: { errors: [{ message: 'out of date' }] } })
    expect(refusalOf(await caught(s.host.updatePullRequestBody(s.ref, pr.id, 'A third one')))).toMatchObject({ code: 'conflict', details: { reason: 'bitbucket_refused', hostStatus: 409 } })
  })

  test('its state: open, of a fork, merged with its commit, declined, not there; the files that it changes', async () => {
    const s = await world()
    const head = s.repository.write('work', { 'w.md': 'w\n' }, { from: 'main' })
    s.repository.write('main', { 'm.md': 'm\n' })
    const pr = s.repository.pullRequest({ source: 'work', title: 'Work' })
    const read = (await s.host.pullRequest(pr.id))!
    expect(read).toMatchObject({ number: pr.id, state: 'open', sourceBranch: 'work', targetBranch: 'main', head, fork: false, mergeCommit: null, author: { login: 'ada' } })
    expect(await s.host.headOf(read)).toBe(head)
    expect((await s.host.listPullRequestFiles(pr.id, 100)).files).toMatchObject([{ path: 'w.md', status: 'added', patch: '@@ -0,0 +1 @@\n+w' }])
    expect(await s.host.pullRequest(s.repository.pullRequest({ source: 'work', fork: '~MIA/order-service' }).id)).toMatchObject({ fork: true })
    s.repository.merge(pr.id)
    const end = { state: 'merged' as const, branch: 'work', headSha: head, mergeCommitSha: s.git.head('main')!, body: read.description }
    expect(await s.host.readPullRequest(s.ref, pr.id)).toEqual(end)
    // what comes to the branch later was not merged
    s.repository.write('work', { 'w.md': 'later\n' })
    expect(await s.host.readPullRequest(s.ref, pr.id)).toEqual(end)
    const declined = s.repository.pullRequest({ source: 'work' })
    s.repository.decline(declined.id)
    expect((await s.host.readPullRequest(s.ref, declined.id))!.state).toBe('closed')
    expect([await s.host.pullRequest(99), await s.host.readPullRequest(s.ref, 99), await s.host.readIssue(s.ref, 'issue', 1)]).toEqual([null, null, null])
  })

  test('what people wrote about a commit: with the answers, without what programs wrote', async () => {
    const s = await world()
    const head = s.repository.write('work', { 'w.md': 'w\n' }, { from: 'main' })
    const pr = s.repository.pullRequest({ source: 'work', title: 'Why 500', description: 'Because.', author: s.fake.user('pat', 'Pat Person') })
    const first = s.repository.comment(pr.id, 'Is it enough?', s.fake.user('mia', 'Mia Example'))
    s.repository.comment(pr.id, 'Later.')
    s.repository.comment(pr.id, 'Yes.', undefined, { answers: first })
    s.repository.comment(pr.id, `${NEXGILE_MARK}drift-check)\nTwo links moved.`)
    s.repository.comment(pr.id, 'Built.', s.fake.token('made-up-bot', { kind: 'project', target: 'SHOP', permission: 'write' }))
    const [change, ...others] = await s.host.pullRequestsOf(s.ref, head, 5)
    expect(others).toEqual([])
    expect(change).toMatchObject({ name: `#${pr.id}`, title: 'Why 500', body: 'Because.', comments: ['Is it enough?', 'Yes.', 'Later.'], url: expect.stringMatching(/\/pull-requests\/1$/) })
    expect(change!.people).toContain('Mia Example')
  })

  test('a build status is written over by its key, cancelled in the server\'s word; a comment is changed by whom it is of, at its version', async () => {
    const s = await world()
    const head = s.git.head('main')!
    const status = { name: 'Nexgile drift check', url: 'https://app.example.test/x', branch: 'main' }
    await s.host.setBuildStatus(head, { ...status, state: 'INPROGRESS', description: 'x'.repeat(400) })
    expect(s.repository.builds(head)[0]!.description).toHaveLength(255)
    await s.host.setBuildStatus(head, { ...status, state: 'STOPPED', description: 'Stopped.' })
    expect(s.repository.builds(head)).toMatchObject([{ key: 'nexgile-drift-check', state: 'CANCELLED', ref: 'refs/heads/main', updates: 2 }])
    s.repository.write('work', { 'w.md': 'w\n' })
    const pr = s.repository.pullRequest({ source: 'work' })
    const mark = `${NEXGILE_MARK}drift-check)`
    await s.host.createComment(pr.id, `${mark}\none`)
    const theirs = s.repository.comment(pr.id, `${mark}\nquoted by a person`)
    const [ours] = (await s.host.commentsWith(pr.id, mark)).map((c) => c.id)
    s.server.fail({ method: 'PUT', path: '/comments/' }, { kind: 'status', status: 409, body: { errors: [{ message: 'out of date' }] } })
    expect(await s.host.updateComment(pr.id, ours!, `${mark}\ntwo`)).toBe('updated')
    expect(pr.comments[0]).toMatchObject({ text: `${mark}\ntwo`, version: 1 })
    expect(await s.host.updateComment(pr.id, theirs.id, 'x')).toBe('not_ours')
    expect(await s.host.updateComment(pr.id, 999_999, 'x')).toBe('not_ours')
    expect(theirs.text).toContain('quoted by a person')
  })
})

describe('refusals and waits', () => {
  test('a token that ended, a repository that is gone, one that the token is not for', async () => {
    const s = await world()
    const ended = await caught(s.client({ token: 'made-up-nobody' }).getBranchHead(s.ref, 'main'))
    expect(ended).toBeInstanceOf(BitbucketHostAccessError)
    expect(refusalOf(ended)).toMatchObject({ details: { reason: 'bitbucket_access_unavailable', cause: 'token_refused' } })
    s.fake.repository('OTHER/x')
    s.fake.token('made-up-other', { kind: 'project', target: 'OTHER', permission: 'write' })
    expect(hostFailureOf(await caught(s.client({ token: 'made-up-other' }).getBranchHead(s.ref, 'main')))).toMatchObject({ kind: 'gone' })
    s.fake.removeRepository('SHOP/order-service')
    expect(await caught(s.host.getBranchHead(s.ref, 'main'))).toBeInstanceOf(BitbucketHostRequestError)
    expect(hostFailureOf(await caught(s.host.pullRequest(1)))).toBeNull()
  })

  test('Git and the API wait for the same limit: a short one is waited for, a long one is told with its end, and nothing is sent meanwhile', async () => {
    const clock = { now: Date.parse('2026-12-23T10:00:00Z') }
    const s = await world({ now: () => clock.now })
    s.server.fail({ path: '/git-upload-pack' }, { kind: 'status', status: 429, retryAfter: 3 })
    expect(await s.host.getBranchHead(s.ref, 'main')).not.toBeNull()
    expect(s.slept).toEqual([3_000])
    s.server.fail({ path: '/pull-requests/' }, { kind: 'status', status: 429, retryAfter: 600 })
    const busy = await caught(s.host.pullRequest(1))
    expect(busy).toBeInstanceOf(HostRateLimitError)
    expect(hostFailureOf(busy)).toMatchObject({ kind: 'rate_limited', retryAt: clock.now + 600_000 })
    s.asked()
    expect(await caught(s.host.branchHead('main'))).toBeInstanceOf(HostRateLimitError)
    expect(s.asked()).toEqual([])
    clock.now += 600_000
    expect(await s.host.pullRequest(1)).toBeNull()
  })

  test('an error of the server may be tried again; a call that writes is never sent twice', async () => {
    const s = await world()
    s.server.fail({ path: '/pull-requests/1' }, { kind: 'status', status: 503 })
    expect(hostFailureOf(await caught(s.host.pullRequest(1)))).toMatchObject({ kind: 'unavailable', status: 503, retry: true })
    s.server.fail({ method: 'POST', path: '/builds' }, { kind: 'status', status: 429, retryAfter: 1 })
    ofApi(s)
    expect(await caught(s.host.setBuildStatus(s.git.head('main')!, { state: 'FAILED', name: 'x', description: '', url: 'https://x.test', branch: null }))).toBeInstanceOf(HostRateLimitError)
    expect(ofApi(s)).toHaveLength(1)
  })
})

test('the client of a connection asks the product that it is of, and reads the connection again after a failure', async () => {
  const [server, cloud] = [await world(), await bitbucketUnderTest()]
  try {
    for (const [s, url] of [[server, 'https://bitbucket.contoso.test/git/projects/SHOP/repos/order-service'], [cloud, 'https://bitbucket.org/contoso/order-service']] as const) {
      let reads = 0
      const access = () => (s.host as unknown as { connection(): Promise<never> }).connection()
      const host = new BitbucketConnectionClient(async () => {
        if (++reads === 1) throw new Error('the database is away')
        return access()
      })
      expect((await caught(host.pullRequestUrl(7)))!.message).toBe('the database is away')
      expect(await host.pullRequestUrl(7)).toBe(`${url}/pull-requests/7`)
      const base = s.git.head('main')!
      const head = s.git.write('work', { 'w.md': 'w\n' }, { parent: base })!
      expect((await host.compareCommits(s.ref, base, head, { diffs: 1 }))!.files).toMatchObject([{ path: 'w.md', additions: 1 }])
      expect(await host.mergeBaseOf(s.ref, base, head)).toBe(base)
      expect(await host.getReleaseCommit(s.ref, { type: 'commit', name: head.slice(0, 12) })).toMatchObject({ commitSha: head })
      expect(reads).toBe(2)
      // a repository that Git does not show: the API of the right product says why, and Cloud's where it is
      const lost = new BitbucketConnectionClient(async () => ({ ...((await access()) as object), cloneUrl: `${url}-none.git` }) as never).branchHead('main')
      if (s === cloud) expect(await lost).toBe(s.git.head('main'))
      else expect(await caught(lost)).toBeInstanceOf(BitbucketHostScopeError)
    }
  } finally {
    await cloud.stop()
  }
})
