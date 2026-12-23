/**
 * DBR-3.2: what the Git hosts say of a change: the pull requests (merge requests) that brought a commit in, with what
 * people said on them, and an issue by its number. `GitHubHostClient` against OPS-01's fake GitHub, `GitLabHostClient`
 * against PLT-06's fake GitLab, `AzureDevOpsHostClient` against RPO-3's fake Azure DevOps, each with real commits: a commit of one, of none, of several; the merge commit; a commit
 * the host does not know; notes of bots, of GitLab itself and internal ones left out; a confidential issue; the number of
 * comments; what a token without the right gets.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { startFakeGitHub, type FakeGitHub } from '../../../../../../infra/dev/fake-github/server.ts'
import { createFakeGitLab, type FakeGitLab } from '../../../../test/fakes/fake-gitlab.ts'
import { createFakeNetwork } from '../../../../test/fakes/fake-network.ts'
import { azureUnderTest, type AzureUnderTest } from '../../../../test/helpers/host-clients.ts'
import { PERMISSION_SETS } from '../../../modules/git/github/permission-sets.ts'
import { GitHubClient, GitHubError } from '../../../modules/git/github/client.ts'
import { CHANGE_COMMENTS_MAX, GitHubHostClient, type RepoRef } from '../git-host.ts'
import { GitLabHostClient } from '../gitlab-host-client.ts'

// each step of the fakes runs git, which is slow on Windows
setDefaultTimeout(60_000)

const REPO = 'acme-dev/hello-world'
const REF: RepoRef = { orgId: 'org', repositoryId: 'repo', owner: 'acme-dev', name: 'hello-world' }
const UNKNOWN = 'f'.repeat(40)

describe('GitHub', () => {
  let gh: FakeGitHub
  let host: GitHubHostClient
  beforeAll(async () => {
    gh = await startFakeGitHub({ port: 0 })
    host = client(PERMISSION_SETS.change_reason)
  })
  afterAll(() => gh.stop())

  const client = (permissions: Record<string, string>) =>
    new GitHubHostClient(new GitHubClient({ apiUrl: gh.apiUrl, webUrl: gh.webUrl }), async () => gh.state.createInstallationToken(1001, [REPO], permissions).token, 'inst')
  /** One of the fake's `_dev` routes. No platform takes its webhook here, which is no matter. */
  const dev = async (path: string, body: unknown = {}) => (await (await fetch(`${gh.webUrl}/_dev/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json()) as { number: number }
  /** A pull request with one commit of `text`; its number and that commit. */
  async function pull(head: string, title: string, o: { body?: string; merge?: boolean } = {}) {
    const { number } = await dev(`pulls/${REPO}`, { title, body: o.body ?? '', head })
    await dev(`pulls/${REPO}/${number}/push`, { files: { [`src/${head}.ts`]: `// ${title}\n` }, message: title })
    const commit = gh.state.sha(REPO, head)!
    if (o.merge !== false) await dev(`pulls/${REPO}/${number}/merge`)
    return { number, commit, merged: gh.state.sha(REPO, 'main')! }
  }

  test('a commit of one pull request: its title, its text, its address and what people said, the oldest first; no bot', async () => {
    const { number, commit, merged } = await pull('limit', 'Raise the limit to 500', { body: 'The auditors asked for it: BIL-12.' })
    await dev(`pulls/${REPO}/${number}/comment`, { body: 'Coverage 91 %', login: 'codecov[bot]' })
    await dev(`pulls/${REPO}/${number}/comment`, { body: 'As agreed with the bank.' })
    gh.state.pull(REPO, number)!.reviewComments.push({ id: 9_001, author: 'acme-owner', body: 'Why 500 and not 400?', path: 'src/limit.ts', line: 1, createdAt: '2026-12-01T10:00:00Z', resolved: false })
    const expected = [{ name: `#${number}`, title: 'Raise the limit to 500', body: 'The auditors asked for it: BIL-12.', url: `${gh.webUrl}/${REPO}/pull/${number}`, comments: ['As agreed with the bank.', 'Why 500 and not 400?'], people: ['acme-owner', 'acme-owner', 'acme-owner'] }]
    expect(await host.pullRequestsOf(REF, commit, 2)).toEqual(expected)
    // a rule may rest on what the merge itself made of the lines
    expect(await host.pullRequestsOf(REF, merged, 2)).toEqual(expected)
  })

  test('none: a commit pushed without one, and one GitHub does not know', async () => {
    expect(await host.pullRequestsOf(REF, gh.state.commits(REPO, 'main', 100).at(-1)!.sha, 2)).toEqual([])
    expect(await host.pullRequestsOf(REF, UNKNOWN, 2)).toEqual([])
    await expect(host.pullRequestsOf(REF, 'main', 2)).rejects.toThrow(TypeError)
  })

  test('several: the merged one first, and no more than were asked for', async () => {
    const first = await pull('fee', 'Fee: first try', { merge: false })
    await dev(`pulls/${REPO}/${first.number}/close`)
    // the same branch again, and this one was merged
    const second = await dev(`pulls/${REPO}`, { title: 'Fee for late payment', head: 'fee' })
    await dev(`pulls/${REPO}/${second.number}/merge`)
    expect((await host.pullRequestsOf(REF, first.commit, 5)).map((p) => p.name)).toEqual([`#${second.number}`, `#${first.number}`])
    expect((await host.pullRequestsOf(REF, first.commit, 1)).map((p) => p.name)).toEqual([`#${second.number}`])
  })

  test('comments: the first of people, however many bots and people wrote', async () => {
    const { number, commit } = await pull('many', 'Many comments')
    for (let i = 0; i < CHANGE_COMMENTS_MAX + 5; i++) await dev(`pulls/${REPO}/${number}/comment`, { body: `Comment ${i}` })
    const [found] = await host.pullRequestsOf(REF, commit, 1)
    expect(found!.comments).toHaveLength(CHANGE_COMMENTS_MAX)
    expect(found!.comments[0]).toBe('Comment 0')
  })

  test('an issue by its number; a pull request is one too; none for a number nobody has', async () => {
    const { number } = await dev(`issues/${REPO}`, { title: 'Refunds above 500 euros', body: 'The bank refuses them.', login: 'kim' })
    expect(await host.readIssue(REF, 'issue', number)).toEqual({ name: `#${number}`, title: 'Refunds above 500 euros', body: 'The bank refuses them.', url: `${gh.webUrl}/${REPO}/issues/${number}`, comments: [], people: ['kim'] })
    const pr = await pull('as-issue', 'A pull request named like an issue')
    expect(await host.readIssue(REF, 'issue', pr.number)).toMatchObject({ name: `#${pr.number}`, title: 'A pull request named like an issue' })
    expect(await host.readIssue(REF, 'issue', 99_999)).toBeNull()
  })

  test('a token without the rights gets nothing, which is an error and not "none"', async () => {
    const { commit } = await pull('rights', 'Rights')
    const poor = client({ metadata: 'read' })
    await expect(poor.pullRequestsOf(REF, commit, 1)).rejects.toBeInstanceOf(GitHubError)
    await expect(poor.readIssue(REF, 'issue', 1)).rejects.toBeInstanceOf(GitHubError)
  })

  test('a very long text is cut', async () => {
    const { commit } = await pull('long', 'Long', { body: 'x'.repeat(200_000) })
    expect((await host.pullRequestsOf(REF, commit, 1))[0]!.body).toHaveLength(50_000)
  })
})

describe('GitLab', () => {
  const PROJECT = 7001
  let gitlab: FakeGitLab
  let host: GitLabHostClient
  beforeAll(() => {
    gitlab = createFakeGitLab({ baseUrl: 'https://gitlab.test' })
    const net = createFakeNetwork()
    net.route('gitlab.test', { addresses: ['93.184.215.14'], port: gitlab.port })
    gitlab.addGroup({ id: 77, fullPath: 'acme' })
    gitlab.addProject({ id: PROJECT, path: 'shop', groupId: 77 })
    gitlab.seedRepository(PROJECT, { 'README.md': '# Shop\n' })
    const token = `glpat-${crypto.randomUUID()}`
    gitlab.addToken(token, { kind: 'project', targetId: PROJECT, scopes: ['read_api', 'read_repository'] })
    host = new GitLabHostClient(async () => ({ baseUrl: 'https://gitlab.test', projectId: PROJECT, token, scopes: ['read_api', 'read_repository'] }), { resolve: net.resolve, fetch: net.fetch })
  })
  afterAll(() => gitlab.stop())

  test('a commit of a merge request: its texts, and the notes that every member may read, the oldest first', async () => {
    const commit = gitlab.commitFiles(PROJECT, 'limit', { 'src/limit.ts': 'export const LIMIT = 500\n' }, 'Raise the limit', 'main')
    const mr = gitlab.openMergeRequest(PROJECT, { source: 'limit', title: 'Raise the limit to 500', description: 'See #1.', author: 'kim' })
    gitlab.addNote(PROJECT, mr.iid, { body: 'added 1 commit', author: 'kim', system: true, createdAt: '2026-12-01T09:00:00Z' })
    gitlab.addNote(PROJECT, mr.iid, { body: 'Second: fine with me.', author: 'lee', createdAt: '2026-12-01T11:00:00Z' })
    gitlab.addNote(PROJECT, mr.iid, { body: 'First: the bank asked for it.', author: 'kim', createdAt: '2026-12-01T10:00:00Z' })
    gitlab.addNote(PROJECT, mr.iid, { body: 'The customer pays late, do not tell.', author: 'lee', internal: true, createdAt: '2026-12-01T10:30:00Z' })
    gitlab.addNote(PROJECT, mr.iid, { body: 'Pipeline passed', author: 'project_7001_bot_ab12', bot: true, createdAt: '2026-12-01T10:40:00Z' })
    expect(await host.pullRequestsOf(REF, commit, 2)).toEqual([
      { name: `!${mr.iid}`, title: 'Raise the limit to 500', body: 'See #1.', url: `https://gitlab.test/acme/shop/-/merge_requests/${mr.iid}`, comments: ['First: the bank asked for it.', 'Second: fine with me.'], people: ['kim', 'kim', 'kim', 'kim', 'lee', 'lee'] },
    ])
  })

  test('none, unknown, and several with the merged one first', async () => {
    const first = gitlab.commitFiles(PROJECT, 'main', { 'src/base.ts': 'export {}\n' }, 'Without a merge request')
    expect(await host.pullRequestsOf(REF, first, 2)).toEqual([])
    expect(await host.pullRequestsOf(REF, UNKNOWN, 2)).toEqual([])
    const commit = gitlab.commitFiles(PROJECT, 'fee', { 'src/fee.ts': 'export const FEE = 5\n' }, 'Fee', 'main')
    const open = gitlab.openMergeRequest(PROJECT, { source: 'fee', title: 'Fee, first try' })
    const merged = gitlab.openMergeRequest(PROJECT, { source: 'fee', target: 'main', title: 'Fee for late payment' })
    merged.state = 'merged'
    expect((await host.pullRequestsOf(REF, commit, 2)).map((r) => r.name)).toEqual([`!${merged.iid}`, `!${open.iid}`])
    expect((await host.pullRequestsOf(REF, commit, 1)).map((r) => r.name)).toEqual([`!${merged.iid}`])
  })

  test('an issue and a merge request by number; a confidential issue is as none', async () => {
    const open = gitlab.addIssue(PROJECT, { title: 'Refunds above 500', description: 'The bank refuses them.', author: 'kim' })
    const secret = gitlab.addIssue(PROJECT, { title: 'A customer in trouble', confidential: true })
    expect(await host.readIssue(REF, 'issue', open)).toEqual({ name: `#${open}`, title: 'Refunds above 500', body: 'The bank refuses them.', url: `https://gitlab.test/acme/shop/-/issues/${open}`, comments: [], people: ['kim', 'kim'] })
    expect(await host.readIssue(REF, 'issue', secret)).toBeNull()
    expect(await host.readIssue(REF, 'issue', 999)).toBeNull()
    expect(await host.readIssue(REF, 'merge_request', 1)).toMatchObject({ name: '!1', title: 'Raise the limit to 500' })
    expect(await host.readIssue(REF, 'merge_request', 999)).toBeNull()
  })
})

describe('Azure DevOps', () => {
  let s: AzureUnderTest
  beforeAll(async () => {
    s = await azureUnderTest()
  })
  afterAll(() => s.stop())

  const KIM = { name: 'Kim Lee', email: 'kim.lee@contoso.test' }
  const kim = { displayName: KIM.name, uniqueName: KIM.email, descriptor: 'aad.a2lt' }
  const page = (number: number) => `https://dev.azure.com/contoso/R%C3%BCckgaben%20%26%20Zahlung/_git/Order%20service/pullrequest/${number}`
  /** A pull request with one commit, and that commit. */
  function pull(branch: string, title: string, description = '') {
    const commit = s.repository.write(branch, { [`src/${branch}.ts`]: `// ${title}\n` }, { message: title })!
    return { commit, pr: s.repository.pullRequest({ source: branch, title, description, author: KIM }) }
  }

  test('a commit of one pull request: its whole text, its address and what people said, the oldest first; no program, nobody by their id', async () => {
    const long = `The bank asked for it. ${'More about it. '.repeat(60)}Agreed with @<8C8C7D32-6B1F-47F4-B2E9-30B477B5AB3D>.`
    const { commit, pr } = pull('limit', 'Raise the limit to 500', long)
    const thread = (id: number, ...comments: (typeof pr.threads)[number]['comments']) => pr.threads.push({ id, status: 'active', deleted: false, comments })
    thread(1, { id: 1, author: 'kim', by: kim, content: 'Second: fine with me.', type: 'text', at: '2026-12-01T11:00:00Z' }, { id: 2, author: 'lee', by: { displayName: 'Lee' }, content: 'Third: and with me.', type: 'text', at: '2026-12-01T12:00:00Z' })
    thread(2, { id: 1, author: 'kim', by: kim, content: 'First: why 500 and not 400?', type: 'text', at: '2026-12-01T10:00:00Z' }, { id: 2, author: 'kim', by: kim, content: 'Taken back', type: 'text', at: '2026-12-01T10:01:00Z', deleted: true })
    thread(3, { id: 1, author: 'kim', by: kim, content: 'Kim Lee joined as a reviewer', type: 'system', at: '2026-12-01T09:00:00Z' })
    thread(4, { id: 1, author: 'build', by: { displayName: 'Project Collection Build Service (contoso)', descriptor: 'svc.YnVpbGQ' }, content: 'Coverage 91 %', type: 'text', at: '2026-12-01T09:00:00Z' })
    thread(5, { id: 1, author: 'app', by: { displayName: 'Release app', descriptor: 'aadsp.YXBw' }, content: 'Released', type: 'text', at: '2026-12-01T09:00:00Z' })
    thread(6, { id: 1, author: 'kim', by: kim, content: '<!-- nexgile-drift-check -->\nDrift: none', type: 'text', at: '2026-12-01T09:00:00Z' })
    pr.threads.push({ id: 7, status: 'closed', deleted: true, comments: [{ id: 1, author: 'kim', content: 'A deleted thread', type: 'text' }] })
    expect(s.repository.complete(pr.id)).toBe(true)
    const expected = [{ name: `!${pr.id}`, title: 'Raise the limit to 500', body: long.replace(/@<[^>]+>/, '@somebody'), url: page(pr.id), comments: ['First: why 500 and not 400?', 'Second: fine with me.', 'Third: and with me.'], people: [KIM.name, KIM.email, KIM.name, KIM.email, KIM.name, KIM.email, 'Lee'] }]
    expect(await s.host.pullRequestsOf(s.ref, commit, 2)).toEqual(expected)
    // the merge itself, whose lines a rule may rest on
    expect(await s.host.pullRequestsOf(s.ref, s.git.head('main')!, 2)).toEqual(expected)
  })

  test('none: a commit pushed without one, one that is not merged yet, and one Azure DevOps does not know', async () => {
    const alone = s.repository.write('main', { 'src/base.ts': 'export {}\n' }, { message: 'Without a pull request' })!
    expect(await s.host.pullRequestsOf(s.ref, alone, 2)).toEqual([])
    expect(await s.host.pullRequestsOf(s.ref, pull('open', 'Still open').commit, 2)).toEqual([])
    expect(await s.host.pullRequestsOf(s.ref, UNKNOWN, 2)).toEqual([])
    await expect(s.host.pullRequestsOf(s.ref, 'main', 2)).rejects.toThrow(TypeError)
  })

  test('no more than were asked for, and at most 20 comments', async () => {
    const { commit, pr } = pull('fee', 'Fee for late payment')
    const again = s.repository.pullRequest({ source: 'fee', target: 'release', title: 'Fee, in the release', author: KIM })
    s.git.setRef('refs/heads/release', s.git.head('main')!, null)
    for (let i = 0; i < CHANGE_COMMENTS_MAX + 5; i++) pr.threads.push({ id: 100 + i, status: 'active', deleted: false, comments: [{ id: 1, author: 'kim', by: kim, content: `Comment ${i}`, type: 'text', at: new Date(Date.UTC(2026, 11, 1, 10, i)).toISOString() }] })
    expect([s.repository.complete(pr.id), s.repository.complete(again.id)]).toEqual([true, true])
    expect((await s.host.pullRequestsOf(s.ref, commit, 5)).map((p) => p.name).sort()).toEqual([`!${pr.id}`, `!${again.id}`].sort())
    const [found, more] = await s.host.pullRequestsOf(s.ref, commit, 1)
    expect(more).toBeUndefined()
    expect(found!.comments).toHaveLength(CHANGE_COMMENTS_MAX)
    expect(found!.comments[0]).toBe('Comment 0')
  })

  test('a pull request by its number; `#12` is a work item of Azure Boards, which is not asked for', async () => {
    const { pr } = pull('by-number', 'By its number', 'See !1.')
    expect(await s.host.readIssue(s.ref, 'merge_request', pr.id)).toEqual({ name: `!${pr.id}`, title: 'By its number', body: 'See !1.', url: page(pr.id), comments: [], people: [KIM.name, KIM.email] })
    expect(await s.host.readIssue(s.ref, 'merge_request', 99_999)).toBeNull()
    s.asked()
    expect(await s.host.readIssue(s.ref, 'issue', pr.id)).toBeNull()
    expect(s.asked()).toEqual([])
  })

  test('a personal token that only reads is enough; one that was taken back is an error and not "none"', async () => {
    const { commit, pr } = pull('rights', 'Rights')
    s.repository.complete(pr.id)
    const token = `made-up-${crypto.randomUUID()}`
    s.organisation.user('reader@example.test', { projects: { 'Rückgaben & Zahlung': 'reader' } })
    s.organisation.token(token, { person: 'reader@example.test', scopes: ['vso.code'] })
    expect((await s.client({ token }).pullRequestsOf(s.ref, commit, 1)).map((p) => p.title)).toEqual(['Rights'])
    s.organisation.revoke(token)
    await expect(s.client({ token }).pullRequestsOf(s.ref, commit, 1)).rejects.toMatchObject({ name: 'AzureHostAccessError', reason: 'token_refused' })
  })
})
