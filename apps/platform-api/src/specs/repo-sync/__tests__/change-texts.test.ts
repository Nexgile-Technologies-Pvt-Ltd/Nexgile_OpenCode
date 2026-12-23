/**
 * DBR-3.2: what the two Git hosts say of a change: the pull requests (merge requests) that brought a commit in, with what
 * people said on them, and an issue by its number. `GitHubHostClient` against OPS-01's fake GitHub, `GitLabHostClient`
 * against PLT-06's fake GitLab, each with real commits: a commit of one, of none, of several; the merge commit; a commit
 * the host does not know; notes of bots, of GitLab itself and internal ones left out; a confidential issue; the number of
 * comments; what a token without the right gets.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { startFakeGitHub, type FakeGitHub } from '../../../../../../infra/dev/fake-github/server.ts'
import { createFakeGitLab, type FakeGitLab } from '../../../../test/fakes/fake-gitlab.ts'
import { createFakeNetwork } from '../../../../test/fakes/fake-network.ts'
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
