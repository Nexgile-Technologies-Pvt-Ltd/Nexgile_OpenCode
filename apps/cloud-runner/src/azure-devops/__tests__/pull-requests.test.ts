/**
 * RPO-3.3 (#972): a thread's pull request through `ThreadPullRequests` and the runner's client, against the made-up Azure
 * DevOps with a real Git repository, in a project and a repository with spaces and umlauts: read, open, describe, view with
 * its statuses, policies and comments, inline comments from the read just made, who the connection signs in as, how the
 * branch may be merged, and merging at the head that was read and never past a policy.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { CommandRunner } from '@nexgile/server-core/github-host-hooks'
import { createFakeAzureDevOps, type FakeAzureDevOps, type FakeAzureRepository } from '../../../../platform-api/test/fakes/fake-azure-devops.ts'
import { serveSources, type SourceServer } from '../../../../platform-api/test/fakes/source-server.ts'
import type { HostToken } from '../../gitlab/host-tokens.ts'
import { azureRepositoryOf } from '../../gitlab/router.ts'
import { READ_FRESH_MS, ThreadPullRequests } from '../../host-pull-requests.ts'
import { HostRequestError } from '../../host-rest.ts'
import { setLogWriters } from '../../log.ts'
import { AZURE_DESCRIPTION_MAX, AzureDevOpsClient, DESCRIPTION_CUT } from '../client.ts'
import { POLICY } from '../map.ts'
import { AZURE_CONTRIBUTE_MISSING, AzurePullRequests, REPOSITORY_FRESH_MS } from '../pull-requests.ts'

const PROJECT = 'Rückgaben & Zahlung'
const FULL_NAME = `contoso/${PROJECT}/Web Shop`
const TOKEN = `az-thread-${crypto.randomUUID()}`
const READER = `az-reader-${crypto.randomUUID()}`
const cwd = '/data/workspace/x'

let azure: FakeAzureDevOps
let server: SourceServer
let repository: FakeAzureRepository
let entries: HostToken[]
let restoreLog: () => void
let token = TOKEN
let now = Date.parse('2026-12-22T10:00:00Z')

beforeAll(async () => {
  restoreLog = setLogWriters({ info: () => {}, warn: () => {}, error: () => {} })
  azure = createFakeAzureDevOps()
  const org = azure.organisation('contoso')
  org.project(PROJECT)
  org.user('app@contoso.test', { projects: { [PROJECT]: 'contributor' } })
  org.user('reader@contoso.test', { projects: { [PROJECT]: 'reader' } })
  org.token(TOKEN, { person: 'app@contoso.test' })
  org.token(READER, { person: 'reader@contoso.test' })
  repository = org.repository(PROJECT, 'Web Shop')
  repository.write('main', { 'README.md': '# shop\n' })
  server = await serveSources([azure])
  const webBase = `${server.url}/contoso`
  entries = [{ provider: 'azure_devops', host: new URL(server.url).host, protocol: 'http', pathPrefix: 'contoso', webBase, webUrl: webBase, apiBase: webBase, username: 'nexgile', token: TOKEN, authScheme: 'basic', expiresAt: null, repositories: [FULL_NAME], scopes: null }]
})
afterAll(async () => {
  await server?.stop()
  restoreLog?.()
})
beforeEach(() => {
  token = TOKEN
  repository.policies.length = 0
  repository.guarded.clear()
  repository.denyPullRequests.clear()
  server.clearFaults()
  server.forget()
})

const page = () => `${server.url}/contoso/${encodeURIComponent(PROJECT)}/_git/${encodeURIComponent('Web Shop')}`
const prAt = (number: number) => ({ number, url: `${page()}/pullrequest/${number}`, repo: FULL_NAME })
const asked = () => server.seen.map(s => `${s.method} ${s.path.split('/_apis/')[1]!.split('?')[0]!.replace(/^git\/repositories\/[^/]+\//, '')}`)

function host(o: { origin?: string | null } = {}) {
  const origin = o.origin === undefined ? page() : o.origin
  const run: CommandRunner = async (command, args) => {
    if (command === 'git' && args.join(' ') === 'remote get-url origin') return origin === null ? { code: 2, stdout: '', stderr: 'error: No such remote' } : { code: 0, stdout: `${origin}\n`, stderr: '' }
    throw new Error(`unexpected ${command} ${args.join(' ')}`)
  }
  const client = new AzureDevOpsClient(async () => ({ token, authScheme: 'basic' }), { sleep: async ms => { now += ms }, now: () => now })
  return new ThreadPullRequests({ host: new AzurePullRequests(client, () => now), repositoryOf: url => azureRepositoryOf(url, entries), run, branchOnRemote: async () => true, now: () => new Date(now) })
}

let branches = 0
/** A new branch with one commit; its name and head. */
function branch(files: Record<string, string> = {}): { name: string; head: string } {
  const name = `nexgile/thread-${++branches}`
  return { name, head: repository.write(name, { [`src/${branches}.ts`]: 'export {}\n', ...files }, { from: 'main' }) }
}

describe('opening', () => {
  test('none, then opened on the default branch with title and description; asking again answers the open one', async () => {
    const t = host()
    const { name } = branch()
    expect(await t.prForBranch(cwd, name)).toBeUndefined()
    const opened = await t.prCreate(cwd, { head: name, title: 'Limits', body: 'What changed.' })
    expect(opened).toMatchObject({ repo: FULL_NAME, title: 'Limits', state: 'open', url: prAt(opened.number).url })
    expect(repository.pullRequests.find(p => p.id === opened.number)).toMatchObject({ source: name, target: 'main', title: 'Limits', description: 'What changed.', draft: false })
    expect(await t.prCreate(cwd, { head: name, title: 'Another', body: '' })).toMatchObject({ number: opened.number, title: 'Limits' })
    expect((await t.prForBranch(cwd, name))?.number).toBe(opened.number)
    expect(await t.requestsBy()).toBe('azure_devops')
  })

  test('the description can be read and changed, and is cut at 4,000 characters', async () => {
    const t = host()
    const { name } = branch()
    const { number } = await t.prCreate(cwd, { head: name, title: 'Long', body: 'x\n'.repeat(3_000) })
    const body = await t.prBody(cwd, prAt(number))
    expect([body.length <= AZURE_DESCRIPTION_MAX, body.endsWith(DESCRIPTION_CUT)]).toEqual([true, true])
    await t.prEditBody(cwd, prAt(number), 'Short now.')
    expect(await t.prBody(cwd, prAt(number))).toBe('Short now.')
  })

  test('PRQ-10: an open one goes into another branch, with its text; a closed one is opened again', async () => {
    const t = host()
    const [below, above] = [branch().name, branch().name]
    const opened = await t.prCreate(cwd, { head: above, base: below, title: 'Part 2', body: 'Stays.' })
    expect(opened.into).toBe(below)
    await t.prSetBase(cwd, prAt(opened.number), 'main')
    expect(await t.prForBranch(cwd, above)).toMatchObject({ into: 'main', state: 'open' })
    expect(await t.prBody(cwd, prAt(opened.number))).toBe('Stays.')
    await expect(t.prSetBase(cwd, prAt(opened.number), 'never-pushed')).rejects.toThrow(`!${opened.number} could not be changed to go into never-pushed: `)
    for (const name of ['', '-x', 'a b']) await expect(t.prSetBase(cwd, prAt(opened.number), name)).rejects.toThrow('is not a branch name')
    const pr = repository.pullRequests.find(p => p.id === opened.number)!
    Object.assign(pr, { status: 'abandoned', closedAt: now })
    await t.prReopen(cwd, prAt(opened.number))
    expect((await t.prForBranch(cwd, above))!.state).toBe('open')
  })

  test('a name that is no branch, a branch that is not there, and a connection that may only read say why', async () => {
    const t = host()
    for (const head of ['', '--upload-pack=x', 'a b']) await expect(t.prCreate(cwd, { head, title: 't', body: '' })).rejects.toThrow('is not a branch name')
    expect(server.requests).toBe(0)
    await expect(t.prCreate(cwd, { head: 'nexgile/never-pushed', title: 't', body: '' })).rejects.toThrow('Could not open a pull request from nexgile/never-pushed: The pull request cannot be activated because')
    token = READER
    const { name } = branch()
    const error = await host().prCreate(cwd, { head: name, title: 't', body: '' }).catch(e => e)
    expect(error).toBeInstanceOf(HostRequestError)
    expect(error).toMatchObject({ status: 403, message: `Could not open a pull request from ${name}: ${AZURE_CONTRIBUTE_MISSING}` })
  })

  test("a folder whose origin no connection serves, and an address that is no pull request of a connected repository, before any call", async () => {
    for (const origin of [null, 'https://dev.azure.com/other/_git/x', `${server.url}/contoso/${encodeURIComponent(PROJECT)}/_git/other`]) await expect(host({ origin }).prForBranch(cwd, 'main')).rejects.toThrow('Pull requests are not available for this Git host.')
    const t = host()
    for (const pr of [{ ...prAt(1), url: 'https://dev.azure.com/other/_git/x/pullrequest/1' }, { ...prAt(0) }, { ...prAt(1), url: `${server.url}/contoso/_git/other/pullrequest/1` }]) await expect(t.prView(cwd, pr)).rejects.toThrow('is not a pull request the runner can read')
    expect(server.requests).toBe(0)
  })
})

describe('reading', () => {
  test('the card: statuses, policies and comments; inline comments from that read for 15 seconds', async () => {
    const t = host()
    const { name, head } = branch()
    const { number } = await t.prCreate(cwd, { head: name, title: 'Limits', body: '' })
    const pr = repository.pullRequests.find(p => p.id === number)!
    pr.statuses.push({ id: 1, state: 'failed', description: null, genre: 'Nexgile', name: 'drift check', targetUrl: 'https://app.example.test/x', iteration: 1 })
    pr.threads.push({ id: 5, status: 'active', deleted: false, comments: [{ id: 1, author: 'p-1', content: 'Why 500?', type: 'text', by: { displayName: 'Mia', uniqueName: 'mia@contoso.test' } }] }, { id: 6, status: 'active', deleted: false, file: { path: 'src/limits.ts', line: 3 }, comments: [{ id: 1, author: 'p-1', content: 'Use a constant.', type: 'text', by: { uniqueName: 'mia@contoso.test' } }] })
    repository.policies.push({ branch: 'main', type: POLICY.build, status: 'running', settings: { displayName: 'PR build' }, buildId: 7 })
    server.forget()
    const view = await t.prView(cwd, prAt(number))
    expect(view).toMatchObject({ number, state: 'OPEN', headRefOid: head, mergeStateStatus: 'BLOCKED', comments: [{ body: 'Why 500?', author: { login: 'mia@contoso.test' }, authorAssociation: 'MEMBER' }] })
    expect(view.statusCheckRollup!.map(c => (c.__typename === 'CheckRun' ? `${c.name} ${c.status}` : `${c.context} ${c.state}`))).toEqual(['Nexgile/drift check FAILURE', 'PR build IN_PROGRESS'])
    // what is kept for ten minutes (the repository, who signs in) was read when it was opened
    const reads = asked()
    expect(reads).toHaveLength(5)
    expect(new Set(reads)).toEqual(new Set([`GET pullrequests/${number}`, `GET pullRequests/${number}/statuses`, `GET pullRequests/${number}/iterations`, 'GET policy/evaluations', `GET pullRequests/${number}/threads`]))
    expect((await t.prInlineComments(cwd, prAt(number))).map(c => [c.path, c.line, c.body])).toEqual([['src/limits.ts', 3, 'Use a constant.']])
    expect(server.requests).toBe(5)
    now += READ_FRESH_MS + 1
    await t.prInlineComments(cwd, prAt(number))
    expect(server.requests).toBe(10)
  })

  test('answers stand in the threads of their comments; one without a comment is a thread that is closed from the start (#2305)', async () => {
    const t = host()
    const { name } = branch()
    const { number } = await t.prCreate(cwd, { head: name, title: 'Limits', body: '' })
    const pr = repository.pullRequests.find(p => p.id === number)!
    const mia = (id: number, content: string) => ({ id, author: 'p-1', content, type: 'text' as const, by: { displayName: 'Mia', uniqueName: 'mia@contoso.test' } })
    pr.threads.push({ id: 5, status: 'active', deleted: false, comments: [mia(1, 'Why 500?')] }, { id: 6, status: 'active', deleted: false, file: { path: 'src/limits.ts', line: 3 }, comments: [mia(1, 'Use a constant.'), mia(2, 'Or two.')] }, { id: 7, status: 'fixed', deleted: false, comments: [mia(1, 'Done with.')] })
    const answers = [{ to: '5.1', body: 'The memory.' }, { to: '6.2', body: 'One is enough.' }, { body: 'All is done.' }, { to: '7.1', body: 'Too late' }, { to: '8.1', body: 'Nobody' }]
    expect((await t.prAnswer(cwd, prAt(number), answers)).map(w => w.state)).toEqual(['written', 'written', 'written', 'no_such_comment', 'no_such_comment'])
    const said = (id: number) => pr.threads.find(x => x.id === id)!.comments.map(c => c.content)
    expect([said(5), said(6), said(7)]).toEqual([['Why 500?', 'The memory.'], ['Use a constant.', 'Or two.', 'One is enough.'], ['Done with.']])
    // a policy of the branch may want every comment resolved: an answer must not hold the merge
    expect(pr.threads.filter(x => x.comments[0]!.content === 'All is done.').map(x => x.status)).toEqual(['closed'])
    expect([5, 6].map(id => pr.threads.find(x => x.id === id)!.status)).toEqual(['active', 'active'])
    expect((await t.prAnswer(cwd, prAt(number), answers.slice(0, 2))).map(w => w.state)).toEqual(['was_there', 'was_there'])
    // the address of a comment names its thread only
    expect((await t.prAnswer(cwd, prAt(number), [{ to: '6', body: 'By its address.' }])).map(w => w.state)).toEqual(['written'])
    expect(said(6).at(-1)).toBe('By its address.')
    token = READER
    const refused = await host().prAnswer(cwd, prAt(number), [{ to: '5.1', body: 'Again' }, { to: '5.1', body: 'And again' }])
    expect(refused).toEqual([{ state: 'refused', why: expect.stringContaining('It was not written') }, { state: 'not_tried', why: expect.any(String) }])
    expect(said(5)).toHaveLength(2)
  })

  test('who the connection signs in as is read once in ten minutes', async () => {
    const t = host()
    const { name } = branch()
    const { number } = await t.prCreate(cwd, { head: name, title: 'Who', body: '' })
    server.forget()
    expect(await t.viewerLogin(cwd, prAt(number))).toBe('app@contoso.test')
    expect(server.requests).toBe(0)
    now += REPOSITORY_FRESH_MS
    await t.viewerLogin(cwd, prAt(number))
    expect(asked()).toEqual(['GET connectionData'])
    expect(await t.baseFailingChecks(cwd, prAt(number), 'main')).toEqual({ branch: 'main', sha: '', names: [] })
  })

  test('a refused sign-in and a repository that is gone say so; a read is tried again after 503', async () => {
    const t = host()
    const { name } = branch()
    const { number } = await t.prCreate(cwd, { head: name, title: 'Try', body: '' })
    server.fail({ path: `/pullrequests/${number}`, times: 2 }, { kind: 'status', status: 503 })
    server.forget()
    expect((await t.prView(cwd, prAt(number))).number).toBe(number)
    expect(asked().filter(r => r === `GET pullrequests/${number}`)).toHaveLength(3)
    token = 'not-a-token'
    await expect(t.prView(cwd, prAt(number))).rejects.toThrow(`Could not read pull request !${number}: Azure DevOps refused the connection's sign-in`)
    token = TOKEN
    await expect(t.prView(cwd, prAt(99_999))).rejects.toThrow('Could not read pull request !99999: The requested pull request was not found.')
  })
})

describe('merging', () => {
  const open = async (files?: Record<string, string>) => {
    const t = host()
    const made = branch(files)
    const { number } = await t.prCreate(cwd, { head: made.name, title: 'Limits', body: '' })
    return { t, number, ...made, pr: repository.pullRequests.find(p => p.id === number)! }
  }

  test('at the head that was read: a merge commit on the target, the source branch kept', async () => {
    const { t, number, head, name, pr } = await open()
    expect(await t.mergeMethod(cwd, prAt(number))).toBe('merge')
    await t.prMerge(cwd, prAt(number), { method: 'merge', head })
    expect(pr.status).toBe('completed')
    expect(repository.git.isAncestor(head, 'refs/heads/main')).toBe(true)
    expect(repository.branches[name]).toBe(head)
    expect((await t.prView(cwd, prAt(number))).state).toBe('MERGED')
  })

  test('a push after the read is not merged unread; the next read has the new head', async () => {
    const { t, number, head, name, pr } = await open()
    const newer = repository.write(name, { 'src/late.ts': 'export const late = 1\n' })
    await expect(t.prMerge(cwd, prAt(number), { method: 'merge', head })).rejects.toThrow(`Pull request !${number} was not merged: its branch changed after it was read, so it was left for the next read`)
    expect(pr.status).toBe('active')
    expect((await t.prView(cwd, prAt(number))).headRefOid).toBe(newer)
  })

  test('a policy that is not met is not gone around, and a conflict says so', async () => {
    const { t, number, head, pr } = await open()
    repository.policies.push({ branch: 'main', type: POLICY.minimumReviewers, status: 'running' })
    await expect(t.prMerge(cwd, prAt(number), { method: 'merge', head })).rejects.toThrow(`Pull request !${number} was not merged: a policy of its target branch isn't met`)
    expect(pr.status).toBe('active')
    expect(server.seen.some(s => /bypass/i.test(s.path))).toBe(false)
    repository.policies.length = 0
    repository.write('main', { [`src/${branches}.ts`]: 'export const other = 1\n' })
    await expect(t.prMerge(cwd, prAt(number), { method: 'merge', head })).rejects.toThrow('it conflicts with its target branch')
  })

  test('the way that the branch allows: a squash, or a rebase with a merge commit', async () => {
    const { t, number, head, pr } = await open()
    const limit = { branch: 'main', type: POLICY.mergeStrategy, status: 'approved' as const, settings: { allowSquash: true } as Record<string, unknown> }
    repository.policies.push(limit)
    expect(await t.mergeMethod(cwd, prAt(number))).toBe('squash')
    await expect(t.prMerge(cwd, prAt(number), { method: 'merge', head })).rejects.toThrow("a policy of its target branch isn't met")
    limit.settings = { allowRebaseMerge: true }
    expect(await t.mergeMethod(cwd, prAt(number))).toBe('rebase')
    await t.prMerge(cwd, prAt(number), { method: 'rebase', head })
    expect(pr.status).toBe('completed')
  })

  test('waits for a merge that Azure DevOps is still at', async () => {
    const { t, number, head, pr } = await open()
    pr.slowMerge = 3
    await t.prMerge(cwd, prAt(number), { method: 'squash', head })
    expect(pr.slowMerge).toBe(0)
    expect((await t.prView(cwd, prAt(number))).state).toBe('MERGED')
  })

  test('a method or a head that is none, and one without the permission', async () => {
    const { t, number, head } = await open()
    server.forget()
    for (const o of [{ method: 'octopus' as 'merge', head }, { method: 'merge' as const, head: 'main' }, { method: 'merge' as const, head: '' }]) await expect(t.prMerge(cwd, prAt(number), o)).rejects.toThrow('cannot be merged at')
    expect(server.requests).toBe(0)
    repository.denyPullRequests.add('app@contoso.test')
    await expect(t.prMerge(cwd, prAt(number), { method: 'merge', head })).rejects.toThrow(`Pull request !${number} was not merged: ${AZURE_CONTRIBUTE_MISSING}`)
  })
})
