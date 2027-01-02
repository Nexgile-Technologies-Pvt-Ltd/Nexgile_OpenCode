/**
 * RPO-4 (#973): a thread's pull request on a Bitbucket Data Center server, through `ThreadPullRequests` and the runner's
 * client, against the made-up server with a real Git repository, below a path of its host: what
 * `pull-requests.test.ts` has for Bitbucket Cloud, and what is different here: versions, the ways to merge as a setting of
 * the repository, comments from the activities, and tokens that may not merge.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { CommandRunner } from '@nexgile/server-core/github-host-hooks'
import { createFakeBitbucketServer, type FakeBitbucketServer, type FakeServerRepository, type FakeServerUser } from '../../../../platform-api/test/fakes/fake-bitbucket-server.ts'
import { serveSources, type SourceServer } from '../../../../platform-api/test/fakes/source-server.ts'
import type { HostToken } from '../../gitlab/host-tokens.ts'
import { bitbucketRepositoryOf } from '../../gitlab/router.ts'
import { ThreadPullRequests } from '../../host-pull-requests.ts'
import { setLogWriters } from '../../log.ts'
import { BITBUCKET_DESCRIPTION_CUT, BITBUCKET_DESCRIPTION_MAX, BitbucketRest } from '../client.ts'
import { BitbucketCloudClient } from '../cloud-client.ts'
import { BITBUCKET_FRESH_MS, BitbucketPullRequests } from '../pull-requests.ts'
import { BITBUCKET_MERGE_ELSEWHERE, BitbucketServerClient, serverPerson } from '../server-client.ts'

const FULL_NAME = 'SHOP/web'
const [PROJECT_TOKEN, READER, PERSON] = ['project', 'reader', 'person'].map(k => `bbdc-${k}-${crypto.randomUUID()}`) as [string, string, string]
const cwd = '/data/workspace/x'

let bitbucket: FakeBitbucketServer
let server: SourceServer
let repository: FakeServerRepository
let restoreLog: () => void
let mia: FakeServerUser
let service: FakeServerUser
let token = PERSON
let now = Date.parse('2026-12-23T10:00:00Z')
let entries: HostToken[]
let PAGE: string

beforeAll(async () => {
  restoreLog = setLogWriters({ info: () => {}, warn: () => {}, error: () => {} })
  bitbucket = createFakeBitbucketServer({ basePath: '/git', now: () => now })
  repository = bitbucket.repository(FULL_NAME)
  repository.write('main', { 'README.md': '# web\n' })
  service = bitbucket.token(PROJECT_TOKEN, { kind: 'project', target: 'SHOP', permission: 'write' })
  bitbucket.token(READER, { kind: 'repository', target: FULL_NAME, permission: 'read' })
  bitbucket.token(PERSON, { kind: 'person', target: '*', permission: 'write', user: bitbucket.user('pat.person', 'Pat Person') })
  mia = bitbucket.user('mia', 'Mia Example')
  server = await serveSources([bitbucket], { now: () => now })
  PAGE = `${bitbucket.baseUrl}/projects/SHOP/repos/web`
  entries = [{ provider: 'bitbucket', host: 'bitbucket.contoso.test', protocol: 'https', pathPrefix: 'git', webBase: bitbucket.baseUrl, webUrl: bitbucket.baseUrl, apiBase: `${bitbucket.baseUrl}/rest`, username: 'x-token-auth', token: PERSON, authScheme: 'bearer', expiresAt: null, repositories: [FULL_NAME], scopes: null }]
})
afterAll(async () => {
  await server?.stop()
  restoreLog?.()
})
beforeEach(() => {
  token = PERSON
  now += 60 * 60_000
  repository.vetoes.length = 0
  repository.mergeStrategies = ['no-ff', 'squash', 'ff']
  server.clearFaults()
  server.forget()
})

const prAt = (number: number) => ({ number, url: `${PAGE}/pull-requests/${number}`, repo: FULL_NAME })
const asked = () => server.seen.map(s => `${s.method} ${s.path.split('?')[0]!.replace('/git/rest', '').replace('/api/latest/projects/SHOP/repos/web', '').replace(/[0-9a-f]{40}/, '<commit>').replace(/\/pull-requests\/\d+/, '/<pr>')}`.trim()).sort()

function host(origin = `${bitbucket.baseUrl}/scm/shop/web.git`) {
  const run: CommandRunner = async (command, args) => {
    if (command === 'git' && args.join(' ') === 'remote get-url origin') return { code: 0, stdout: `${origin}\n`, stderr: '' }
    throw new Error(`unexpected ${command} ${args.join(' ')}`)
  }
  const rest = new BitbucketRest(async () => token, { fetch: ((url: string, init?: RequestInit) => server.ask(url, init)) as typeof fetch, sleep: async ms => { now += ms }, now: () => now })
  return new ThreadPullRequests({ host: new BitbucketPullRequests({ cloud: new BitbucketCloudClient(rest), data_center: new BitbucketServerClient(rest) }, () => now), repositoryOf: url => bitbucketRepositoryOf(url, entries), run, branchOnRemote: async () => true, now: () => new Date(now) })
}

let branches = 0
/** A new branch with one commit; its name and head. */
function branch(files: Record<string, string> = {}): { name: string; head: string } {
  const name = `nexgile/thread-${++branches}`
  return { name, head: repository.write(name, { [`src/${branches}.ts`]: 'export {}\n', ...files }, { from: 'main' }) }
}
const pullRequest = (number: number) => repository.pullRequests.find(p => p.id === number)!

describe('opening', () => {
  test('none, then opened on the default branch with title and description; asking again answers the open one', async () => {
    const t = host()
    const { name } = branch()
    expect(await t.prForBranch(cwd, name)).toBeUndefined()
    const opened = await t.prCreate(cwd, { head: name, title: 'Limits', body: 'What changed.' })
    expect(opened).toMatchObject({ repo: FULL_NAME, title: 'Limits', state: 'open', url: prAt(opened.number).url })
    expect(pullRequest(opened.number)).toMatchObject({ source: name, target: 'main', title: 'Limits', description: 'What changed.', draft: false })
    expect(await t.prCreate(cwd, { head: name, title: 'Another', body: '' })).toMatchObject({ number: opened.number, title: 'Limits' })
    repository.write('release/2', { 'NOTES.md': 'x\n' }, { from: 'main' })
    const other = branch()
    expect(pullRequest((await t.prCreate(cwd, { head: other.name, base: 'release/2', title: 'Limits', body: '' })).number).target).toBe('release/2')
    expect(await t.requestsBy()).toBe('bitbucket')
  })

  test('the newest of a branch when none is open; one from a fork, or into the repository this one was forked from, is another', async () => {
    const t = host()
    const { name } = branch()
    const first = await t.prCreate(cwd, { head: name, title: 'First', body: '' })
    repository.decline(first.number)
    expect(await t.prForBranch(cwd, name)).toMatchObject({ number: first.number, state: 'closed' })
    const second = await t.prCreate(cwd, { head: name, title: 'Second', body: '' })
    expect(await t.prForBranch(cwd, name)).toMatchObject({ number: second.number, state: 'open' })
    repository.decline(second.number)
    expect(await t.prForBranch(cwd, name)).toMatchObject({ number: second.number, state: 'closed' })
    repository.pullRequest({ source: name, fork: 'FAB/web', title: 'Of a fork' })
    repository.pullRequest({ source: name, into: 'UP/web', title: 'Into the one it was forked from' })
    expect(await t.prForBranch(cwd, name)).toMatchObject({ number: second.number, state: 'closed' })
  })

  test('the description can be read and changed; a long one is cut, the reviewers stay, and a change by somebody else in between does not stop it', async () => {
    const t = host()
    const { name } = branch()
    const { number } = await t.prCreate(cwd, { head: name, title: 'Long', body: 'x\n'.repeat(20_000) })
    const body = await t.prBody(cwd, prAt(number))
    expect([body.length <= BITBUCKET_DESCRIPTION_MAX, body.endsWith(BITBUCKET_DESCRIPTION_CUT)]).toEqual([true, true])
    pullRequest(number).reviewers = [{ user: mia, status: 'APPROVED' }]
    server.fail({ method: 'PUT', path: `/pull-requests/${number}` }, { kind: 'status', status: 409, body: { errors: [{ message: 'out of date', exceptionName: 'com.atlassian.bitbucket.pull.PullRequestOutOfDateException' }] } })
    await t.prEditBody(cwd, prAt(number), 'Short now. 👍')
    expect(await t.prBody(cwd, prAt(number))).toBe('Short now. 👍')
    expect(pullRequest(number)).toMatchObject({ title: 'Long', reviewers: [{ user: mia, status: 'APPROVED' }] })
  })

  test('PRQ-10: an open one goes into another branch, with its text and its reviewers; a declined one is opened again', async () => {
    const t = host()
    const [below, above] = [branch().name, branch().name]
    const opened = await t.prCreate(cwd, { head: above, base: below, title: 'Part 2', body: 'Stays.' })
    expect(opened.into).toBe(below)
    await t.prSetBase(cwd, prAt(opened.number), 'main')
    expect(await t.prForBranch(cwd, above)).toMatchObject({ into: 'main', state: 'open', title: 'Part 2' })
    expect(await t.prBody(cwd, prAt(opened.number))).toBe('Stays.')
    await expect(t.prSetBase(cwd, prAt(opened.number), 'never-pushed')).rejects.toThrow(`#${opened.number} could not be changed to go into never-pushed: `)
    Object.assign(pullRequest(opened.number), { state: 'DECLINED' })
    await t.prReopen(cwd, prAt(opened.number))
    expect((await t.prForBranch(cwd, above))!.state).toBe('open')
  })

  test('a branch that is not there, and a repository without a default branch, say why', async () => {
    const t = host()
    await expect(t.prCreate(cwd, { head: 'nexgile/never-pushed', title: 't', body: '' })).rejects.toThrow('Could not open a pull request from nexgile/never-pushed: Repository "web" of project with key "SHOP" has no branch "nexgile/never-pushed"')
    token = 'nobody'
    await expect(host().prForBranch(cwd, 'main')).rejects.toThrow("Bitbucket refused the connection's token")
    await expect(host('https://bitbucket.contoso.test/scm/shop/web.git').prForBranch(cwd, 'main')).rejects.toThrow('Pull requests are not available for this Git host.')
  })
})

describe('reading', () => {
  test('AUT-7: a build by its name or key, with its words and without a time, which this address does not give', async () => {
    const { head } = branch()
    const build = (key: string, state: string, name: string, description: string) => ({ key, state, name, url: 'https://ci.example.test/7', description, ref: null, updates: 1 })
    ;(repository.builds(head) as unknown[]).push(build('SHOP-MAIN', 'SUCCESSFUL', 'Size of the page', '412 kB'), build('ci', 'INPROGRESS', 'Build #7', ''), build('old', 'CANCELLED', 'old', ''), build('odd', 'UNKNOWN', 'odd', ''))
    const check = (name: string) => host().checkAt!(cwd, head, name, 'main')
    expect(await check('Size of the page')).toEqual({ state: 'done', texts: ['412 kB'] })
    expect(await check('SHOP-MAIN')).toEqual({ state: 'done', texts: ['412 kB'] })
    expect([await check('Build #7'), await check('old'), await check('odd'), await check('nothing')]).toEqual([{ state: 'running' }, { state: 'failed' }, { state: 'failed' }, { state: 'none' }])
  })

  test('the card: builds, merge checks and comments with their answers; a resolved thread, a draft and what Nexgile wrote are left out', async () => {
    const t = host()
    const { name, head } = branch()
    const { number } = await t.prCreate(cwd, { head: name, title: 'Limits', body: '' })
    ;(repository.builds(head) as unknown[]).push({ key: 'nexgile-drift-check', state: 'FAILED', name: 'Nexgile drift check', url: 'https://app.example.test/x', description: '', ref: null, updates: 1 }, { key: 'ci', state: 'INPROGRESS', name: 'Build #7', url: 'https://ci.example.test/7', description: '', ref: null, updates: 1 }, { key: 'old', state: 'CANCELLED', name: '', url: 'https://ci.example.test/6', description: '', ref: null, updates: 1 })
    const why = repository.comment(number, 'Why 500?', mia)
    now += 1_000
    const line = repository.comment(number, 'Use a constant.', mia, { anchor: { path: 'src/limits.ts', line: 3, lineType: 'ADDED' } })
    now += 1_000
    repository.comment(number, 'Because of the memory.', undefined, { answers: why })
    repository.comment(number, 'I agree.', mia, { answers: line })
    repository.comment(number, 'Done with.', mia, { resolved: true })
    repository.comment(number, '[//]: # (nexgile-drift-check)\nTwo links moved.', service)
    pullRequest(number).reviewers = [{ user: mia, status: 'UNAPPROVED' }]
    repository.vetoes.push({ summaryMessage: 'Not all required reviewers have approved yet', detailedMessage: 'Need 2 approvals.' })
    server.forget()
    const view = await t.prView(cwd, prAt(number))
    expect(view).toMatchObject({ number, state: 'OPEN', headRefOid: head, mergeStateStatus: 'BLOCKED', reviewDecision: 'REVIEW_REQUIRED', baseRefName: 'main' })
    expect(view.comments!.map(c => [c.author!.login, c.body, c.authorAssociation, c.url])).toEqual([
      ['mia', 'Why 500?', 'MEMBER', `${PAGE}/pull-requests/${number}/overview?commentId=${why.id}`],
      ['ada', 'Because of the memory.', 'MEMBER', expect.any(String)],
    ])
    expect(view.statusCheckRollup!.map(c => [c.context ?? c.name, c.state ?? c.conclusion])).toEqual([['Nexgile drift check', 'FAILURE'], ['Build #7', 'PENDING'], ['old', 'CANCELLED']])
    expect(asked()).toEqual(['GET /<pr>', 'GET /<pr>/activities', 'GET /<pr>/merge', 'GET /build-status/latest/commits/<commit>'])
    expect(await t.prInlineComments(cwd, prAt(number))).toMatchObject([{ body: 'Use a constant.', path: 'src/limits.ts', line: 3, user: { login: 'mia', type: 'User' } }, { body: 'I agree.', path: 'src/limits.ts', line: 3 }])
  })

  test('verdicts: one who asked for changes, and one who approved; a public project makes nobody a member', async () => {
    const t = host()
    const { name } = branch()
    const { number } = await t.prCreate(cwd, { head: name, title: 'Limits', body: '' })
    pullRequest(number).reviewers = [{ user: mia, status: 'APPROVED' }]
    expect(await t.prView(cwd, prAt(number))).toMatchObject({ reviewDecision: 'APPROVED', mergeStateStatus: 'CLEAN', mergeable: 'MERGEABLE', reviews: [{ state: 'APPROVED', author: { login: 'mia' } }] })
    pullRequest(number).reviewers = [{ user: mia, status: 'NEEDS_WORK' }]
    expect(await t.prView(cwd, prAt(number))).toMatchObject({ reviewDecision: 'CHANGES_REQUESTED' })
    repository.comment(number, 'Hello', bitbucket.user('stranger'))
    const greeting = async () => (await host().prView(cwd, prAt(number))).comments![0]
    try {
      repository.public = true
      expect(await greeting()).toMatchObject({ body: 'Hello', authorAssociation: 'NONE' })
      repository.public = false
      expect(await greeting()).not.toMatchObject({ authorAssociation: 'NONE' })
      bitbucket.publicProjects.add(repository.project)
      expect(await greeting()).toMatchObject({ body: 'Hello', authorAssociation: 'NONE' })
    } finally {
      repository.public = false
      bitbucket.publicProjects.clear()
    }
  })

  test('a watcher makes three calls a time, and asks for the comments again when there is a new one or after ten minutes', async () => {
    const t = host()
    const { name } = branch()
    const { number } = await t.prCreate(cwd, { head: name, title: 'Limits', body: '' })
    const read = async () => {
      server.forget()
      now += 120_000
      await t.prView(cwd, prAt(number))
      return asked()
    }
    const usual = ['GET /<pr>', 'GET /<pr>/merge', 'GET /build-status/latest/commits/<commit>']
    expect(await read()).toEqual(usual)
    expect(await read()).toEqual(usual)
    repository.comment(number, 'One more thing.', mia)
    expect(await read()).toEqual([...usual, 'GET /<pr>/activities'].sort())
    now += BITBUCKET_FRESH_MS
    expect(await read()).toEqual(['GET', ...usual, 'GET /<pr>/activities', 'GET /settings/pull-requests'].sort())
  })

  test('answers stand in the threads of their comments, one without a comment below the pull request (#2305)', async () => {
    const t = host()
    const { name } = branch()
    const { number } = await t.prCreate(cwd, { head: name, title: 'Limits', body: '' })
    const why = repository.comment(number, 'Why 500?', mia)
    const line = repository.comment(number, 'Use a constant.', mia, { anchor: { path: 'src/limits.ts', line: 3, lineType: 'ADDED' } })
    const or = repository.comment(number, 'Or two.', mia, { answers: line })
    const answers = [{ to: String(why.id), body: 'The memory.' }, { to: String(or.id), body: 'One is enough.' }, { body: 'All is done.' }, { to: '99999', body: 'Nobody' }]
    expect((await t.prAnswer(cwd, prAt(number), answers)).map(w => w.state)).toEqual(['written', 'written', 'written', 'no_such_comment'])
    expect([why.answers, or.answers].map(a => a.map(c => c.text))).toEqual([['The memory.'], ['One is enough.']])
    expect((await t.prAnswer(cwd, prAt(number), answers.slice(0, 3))).map(w => w.state)).toEqual(['was_there', 'was_there', 'was_there'])
    const view = await t.prView(cwd, prAt(number))
    expect(view.comments!.map(c => c.body)).toEqual(['Why 500?', 'The memory.', 'All is done.'])
    expect(new Set((await t.prInlineComments(cwd, prAt(number))).map(c => c.talk)).size).toBe(1)
  })

  test('comments on more than one page, the oldest first', async () => {
    const t = host()
    const { name } = branch()
    const { number } = await t.prCreate(cwd, { head: name, title: 'Limits', body: '' })
    for (let i = 1; i <= 230; i++) repository.comment(number, `comment ${i}`, mia)
    const { comments } = await t.prView(cwd, prAt(number))
    expect([comments!.length, comments![0]!.body, comments!.at(-1)!.body]).toEqual([230, 'comment 1', 'comment 230'])
  })

  test('merge checks and ways to merge that the server refuses to tell leave the rest of the card; a merged one is read without them', async () => {
    const t = host()
    const { name } = branch()
    const { number } = await t.prCreate(cwd, { head: name, title: 'Limits', body: '' })
    now += BITBUCKET_FRESH_MS
    server.fail({ path: '/settings/pull-requests' }, { kind: 'status', status: 404 })
    server.fail({ path: `/${number}/merge` }, { kind: 'status', status: 404 })
    expect(await t.prView(cwd, prAt(number))).toMatchObject({ mergeable: 'UNKNOWN', state: 'OPEN' })
    expect(await t.mergeMethod(cwd, prAt(number))).toBe('merge')
    repository.merge(number)
    server.forget()
    expect((await t.prView(cwd, prAt(number))).state).toBe('MERGED')
    expect(asked()).toEqual(['GET /<pr>', 'GET /<pr>/activities', 'GET /build-status/latest/commits/<commit>'])
  })

  test('who the connection signs in as: a person, or the account of the project', async () => {
    expect(await host().viewerLogin(cwd, prAt(1))).toBe('pat.person')
    token = PROJECT_TOKEN
    expect(await host().viewerLogin(cwd, prAt(1))).toBe(service.name)
  })
})

describe('merging', () => {
  const opened = async (files?: Record<string, string>) => {
    const t = host()
    const { name, head } = branch(files)
    return { t, name, head, ...prAt((await t.prCreate(cwd, { head: name, title: 'Limits', body: '' })).number) }
  }

  test('in the way that the repository offers first, at the version that was read; the source branch stays', async () => {
    const { t, name, head, ...pr } = await opened()
    const before = repository.git.head('main')!
    pullRequest(pr.number).version = 3
    expect(await t.mergeMethod(cwd, pr)).toBe('merge')
    await t.prMerge(cwd, pr, { method: 'merge', head })
    expect(pullRequest(pr.number).state).toBe('MERGED')
    expect(repository.git.commit(repository.git.head('main')!)!.parents).toEqual([before, head])
    expect(repository.git.head(name)).toBe(head)
  })

  test('squashed when the repository takes nothing else; one that is switched off is not offered', async () => {
    repository.mergeStrategies = ['squash']
    now += BITBUCKET_FRESH_MS
    const { t, head, name: _, ...pr } = await opened()
    expect(await t.mergeMethod(cwd, pr)).toBe('squash')
    const before = repository.git.head('main')!
    await t.prMerge(cwd, pr, { method: 'squash', head })
    expect(repository.git.commit(repository.git.head('main')!)!.parents).toEqual([before])
  })

  test('the token of a project may not merge: the card says where to do it', async () => {
    const { t, head, name: _, ...pr } = await opened()
    token = PROJECT_TOKEN
    await expect(t.prMerge(cwd, pr, { method: 'merge', head })).rejects.toThrow(`Pull request #${pr.number} was not merged: ${BITBUCKET_MERGE_ELSEWHERE}`)
    expect(pullRequest(pr.number).state).toBe('OPEN')
  })

  test('a push after the read, a merge check that is not met, a conflict and a closed pull request: nothing is merged, and the card says why', async () => {
    const { t, name, head, ...pr } = await opened({ 'README.md': '# mine\n' })
    const pushed = repository.write(name, { 'src/late.ts': 'export {}\n' })
    const late = 'its branch changed after it was read, so it was left for the next read'
    await expect(t.prMerge(cwd, pr, { method: 'merge', head })).rejects.toThrow(late)
    // changed between the read and the merge: the server refuses the version
    server.fail({ method: 'POST', path: '/merge' }, { kind: 'status', status: 409, body: { errors: [{ message: 'out of date', exceptionName: 'com.atlassian.bitbucket.pull.PullRequestOutOfDateException' }] } })
    await expect(t.prMerge(cwd, pr, { method: 'merge', head: pushed })).rejects.toThrow(late)
    repository.vetoes.push({ summaryMessage: 'Not all required builds are successful yet', detailedMessage: 'You need 1 successful build.' })
    await expect(t.prMerge(cwd, pr, { method: 'merge', head: pushed })).rejects.toThrow(`Pull request #${pr.number} was not merged: The pull request cannot be merged: a merge check is in the way. Not all required builds are successful yet`)
    repository.vetoes.length = 0
    repository.write('main', { 'README.md': '# theirs\n' })
    expect(await t.prView(cwd, pr)).toMatchObject({ mergeable: 'CONFLICTING', mergeStateStatus: 'DIRTY' })
    await expect(t.prMerge(cwd, pr, { method: 'merge', head: pushed })).rejects.toThrow('The pull request has conflicts')
    repository.decline(pr.number)
    await expect(t.prMerge(cwd, pr, { method: 'merge', head: pushed })).rejects.toThrow('it was declined')
  })
})

test('whose commits a person\'s token makes: the one with exactly this user name, with the address that the server shows of them', async () => {
  const rest = new BitbucketRest(async () => PERSON, { fetch: ((url: string, init?: RequestInit) => server.ask(url, init)) as typeof fetch, now: () => now })
  const at = { product: 'data_center', apiBase: `${bitbucket.baseUrl}/rest`, webBase: bitbucket.baseUrl, fullName: FULL_NAME } as const
  // the server finds everybody whose name has these letters
  bitbucket.user('jose.müller', 'José Müller').emailAddress = 'jose.mueller@contoso.test'
  bitbucket.user('jose', 'José Other')
  expect(await serverPerson(rest, at, 'jose.müller')).toEqual({ name: 'José Müller', email: 'jose.mueller@contoso.test' })
  expect(await serverPerson(rest, at, 'jose')).toEqual({ name: 'José Other', email: 'jose@contoso.test' })
  bitbucket.user('hidden', 'Hidden').emailAddress = ''
  expect([await serverPerson(rest, at, 'hidden'), await serverPerson(rest, at, 'nobody')]).toEqual([null, null])
})
