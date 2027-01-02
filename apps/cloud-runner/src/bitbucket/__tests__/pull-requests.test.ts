/**
 * RPO-4 (#973): a thread's pull request through `ThreadPullRequests` and the runner's client, against the made-up Bitbucket
 * Cloud with a real Git repository: read, open, describe, view with the build statuses, merge checks and comments, inline
 * comments from the read just made, who the connection signs in as, how the branch may be merged, merging at the head that
 * was read and never past a merge check, and how few calls a watcher makes of the 1,000 an hour.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { CommandRunner } from '@nexgile/server-core/github-host-hooks'
import { API_HOST, createFakeBitbucketCloud, type FakeAccount, type FakeBitbucketCloud, type FakeBitbucketRepository } from '../../../../platform-api/test/fakes/fake-bitbucket-cloud.ts'
import { serveSources, type SourceServer } from '../../../../platform-api/test/fakes/source-server.ts'
import type { HostToken } from '../../gitlab/host-tokens.ts'
import { bitbucketRepositoryOf } from '../../gitlab/router.ts'
import { READ_FRESH_MS, ThreadPullRequests } from '../../host-pull-requests.ts'
import { HostRequestError } from '../../host-rest.ts'
import { setLogWriters } from '../../log.ts'
import { BITBUCKET_DESCRIPTION_CUT, BITBUCKET_DESCRIPTION_MAX, BitbucketRest } from '../client.ts'
import { BitbucketCloudClient } from '../cloud-client.ts'
import { BITBUCKET_FRESH_MS, BITBUCKET_WRITE_MISSING, BitbucketPullRequests } from '../pull-requests.ts'
import { BitbucketServerClient } from '../server-client.ts'

const FULL_NAME = 'contoso/shop'
const PAGE = `https://bitbucket.org/${FULL_NAME}`
const TOKEN = `bb-thread-${crypto.randomUUID()}`
const READER = `bb-reader-${crypto.randomUUID()}`
const PERSON = `bb-person-${crypto.randomUUID()}`
const cwd = '/data/workspace/x'

let bitbucket: FakeBitbucketCloud
let server: SourceServer
let repository: FakeBitbucketRepository
let restoreLog: () => void
let mia: FakeAccount
let bot: FakeAccount
let token = TOKEN
let now = Date.parse('2026-12-23T10:00:00Z')
const entries: HostToken[] = [{ provider: 'bitbucket', host: 'bitbucket.org', protocol: 'https', pathPrefix: 'contoso', webBase: 'https://bitbucket.org/contoso', webUrl: 'https://bitbucket.org/contoso', apiBase: 'https://api.bitbucket.org/2.0', username: 'x-token-auth', token: TOKEN, authScheme: 'bearer', expiresAt: null, repositories: [FULL_NAME], scopes: null }]

beforeAll(async () => {
  restoreLog = setLogWriters({ info: () => {}, warn: () => {}, error: () => {} })
  bitbucket = createFakeBitbucketCloud({ now: () => now })
  repository = bitbucket.workspace('contoso').repository('shop')
  repository.write('main', { 'README.md': '# shop\n' })
  bot = bitbucket.token(TOKEN, { kind: 'repository', target: FULL_NAME, scopes: ['repository:write', 'pullrequest:write'] })
  bitbucket.token(READER, { kind: 'repository', target: FULL_NAME, scopes: ['pullrequest'] })
  bitbucket.token(PERSON, { kind: 'person', target: 'contoso', scopes: ['repository', 'repository:write', 'pullrequest', 'pullrequest:write', 'account'], name: 'Pat Person' })
  mia = bitbucket.person('Mia Example')
  server = await serveSources([bitbucket], { now: () => now })
})
afterAll(async () => {
  await server?.stop()
  restoreLog?.()
})
beforeEach(() => {
  token = TOKEN
  now += 60 * 60_000
  repository.private = true
  repository.mergeChecks.length = 0
  repository.mergeStrategies = ['merge_commit', 'squash', 'fast_forward']
  repository.mergeLooks = 0
  server.clearFaults()
  server.forget()
})

const prAt = (number: number) => ({ number, url: `${PAGE}/pull-requests/${number}`, repo: FULL_NAME })
const asked = () => server.seen.map(s => `${s.method} ${s.path.split('?')[0]!.replace(`/2.0/repositories/${FULL_NAME}`, '').replace(/[0-9a-f]{12,40}/, '<commit>').replace(/\/pullrequests\/\d+/, '/<pr>')}`.trim()).sort()

function host(o: { origin?: string | null } = {}) {
  const origin = o.origin === undefined ? `${PAGE}.git` : o.origin
  const run: CommandRunner = async (command, args) => {
    if (command === 'git' && args.join(' ') === 'remote get-url origin') return origin === null ? { code: 2, stdout: '', stderr: 'error: No such remote' } : { code: 0, stdout: `${origin}\n`, stderr: '' }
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
    expect(pullRequest(opened.number)).toMatchObject({ source: name, destination: 'main', title: 'Limits', description: 'What changed.', draft: false })
    expect(await t.prCreate(cwd, { head: name, title: 'Another', body: '' })).toMatchObject({ number: opened.number, title: 'Limits' })
    expect((await t.prForBranch(cwd, name))?.number).toBe(opened.number)
    expect(await t.requestsBy()).toBe('bitbucket')
  })

  test('on another branch than the default one', async () => {
    const { name } = branch()
    repository.write('release/2', { 'NOTES.md': 'x\n' }, { from: 'main' })
    const { number } = await host().prCreate(cwd, { head: name, base: 'release/2', title: 'Limits', body: '' })
    expect(pullRequest(number).destination).toBe('release/2')
  })

  test('the newest of a branch when none is open; the pull request of a fork whose branch has the same name is another', async () => {
    const t = host()
    const { name } = branch()
    const first = await t.prCreate(cwd, { head: name, title: 'First', body: '' })
    repository.decline(first.number)
    expect(await t.prForBranch(cwd, name)).toMatchObject({ number: first.number, state: 'closed' })
    const second = await t.prCreate(cwd, { head: name, title: 'Second', body: '' })
    expect(second.number).toBeGreaterThan(first.number)
    repository.pullRequest({ source: name, fork: 'fabrikam/shop', title: 'Of a fork' })
    expect(await t.prForBranch(cwd, name)).toMatchObject({ number: second.number, state: 'open' })
  })

  test('the description can be read and changed; a long one is cut, and the reviewers stay', async () => {
    const t = host()
    const { name } = branch()
    const { number } = await t.prCreate(cwd, { head: name, title: 'Long', body: 'x\n'.repeat(20_000) })
    const body = await t.prBody(cwd, prAt(number))
    expect([body.length <= BITBUCKET_DESCRIPTION_MAX, body.endsWith(BITBUCKET_DESCRIPTION_CUT)]).toEqual([true, true])
    pullRequest(number).reviewers = [mia]
    await t.prEditBody(cwd, prAt(number), 'Short now. 👍')
    expect(await t.prBody(cwd, prAt(number))).toBe('Short now. 👍')
    expect(pullRequest(number)).toMatchObject({ title: 'Long', reviewers: [mia] })
  })

  test('PRQ-10: an open one goes into another branch, with its text and its reviewers; one that was declined stays so', async () => {
    const t = host()
    const [below, above] = [branch().name, branch().name]
    const opened = await t.prCreate(cwd, { head: above, base: below, title: 'Part 2', body: 'Stays.' })
    expect(opened.into).toBe(below)
    await t.prSetBase(cwd, prAt(opened.number), 'main')
    expect(await t.prForBranch(cwd, above)).toMatchObject({ into: 'main', state: 'open', title: 'Part 2' })
    expect(await t.prBody(cwd, prAt(opened.number))).toBe('Stays.')
    await expect(t.prSetBase(cwd, prAt(opened.number), 'never-pushed')).rejects.toThrow(`#${opened.number} could not be changed to go into never-pushed: `)
    Object.assign(pullRequest(opened.number), { state: 'DECLINED' })
    await expect(t.prReopen(cwd, prAt(opened.number))).rejects.toThrow('Bitbucket does not open a declined pull request again')
  })

  test('a name that is no branch, a branch that is not there, and a token that may only read say why', async () => {
    const t = host()
    for (const head of ['', '--upload-pack=x', 'a b']) await expect(t.prCreate(cwd, { head, title: 't', body: '' })).rejects.toThrow('is not a branch name')
    expect(server.requests).toBe(0)
    await expect(t.prCreate(cwd, { head: 'nexgile/never-pushed', title: 't', body: '' })).rejects.toThrow('Could not open a pull request from nexgile/never-pushed: source: branch not found')
    token = READER
    const { name } = branch()
    const error = await host().prCreate(cwd, { head: name, title: 't', body: '' }).catch(e => e)
    expect(error).toBeInstanceOf(HostRequestError)
    expect(error).toMatchObject({ status: 403, message: `Could not open a pull request from ${name}: ${BITBUCKET_WRITE_MISSING}` })
  })

  test('a folder whose origin no connection serves, and an address that is no pull request of a connected repository, before any call', async () => {
    for (const origin of [null, 'https://bitbucket.org/fabrikam/x.git', `${PAGE}-other.git`]) await expect(host({ origin }).prForBranch(cwd, 'main')).rejects.toThrow('Pull requests are not available for this Git host.')
    const t = host()
    for (const pr of [{ ...prAt(1), url: 'https://bitbucket.org/fabrikam/x/pull-requests/1' }, { ...prAt(0) }, { ...prAt(1), url: 'https://bitbucket.org.example.com/contoso/shop/pull-requests/1' }]) await expect(t.prView(cwd, pr)).rejects.toThrow('is not a pull request the runner can read')
    expect(server.requests).toBe(0)
  })
})

describe('reading', () => {
  test('the card: build statuses, merge checks and comments; inline comments from that read for 15 seconds', async () => {
    const t = host()
    const { name, head } = branch()
    const { number } = await t.prCreate(cwd, { head: name, title: 'Limits', body: '' })
    repository.statuses(head)
    ;(repository.statuses(head) as unknown[]).push({ key: 'nexgile-drift-check', state: 'FAILED', name: 'Nexgile drift check', url: 'https://app.example.test/x', description: '', refname: name, updates: 1 }, { key: 'ci', state: 'INPROGRESS', name: 'Build #7', url: 'https://ci.example.test/7', description: '', refname: null, updates: 1 })
    repository.comment(number, 'Why 500?', mia)
    repository.comment(number, 'Use a constant.', mia, { inline: { path: 'src/limits.ts', to: 3 } })
    repository.comment(number, '[//]: # (nexgile-drift-check)\nTwo links moved.', bot)
    repository.mergeChecks.push({ kind: 'minimum_approvals', passed: false })
    server.forget()
    const view = await t.prView(cwd, prAt(number))
    expect(view).toMatchObject({ number, state: 'OPEN', headRefOid: head, mergeStateStatus: 'BLOCKED', reviewDecision: 'REVIEW_REQUIRED', baseRefName: 'main', comments: [{ body: 'Why 500?', author: { login: 'mia' }, authorAssociation: 'MEMBER' }] })
    expect(view.comments).toHaveLength(1)
    expect(view.statusCheckRollup!.map(c => `${c.context} ${c.state}`)).toEqual(['Nexgile drift check FAILURE', 'Build #7 PENDING'])
    expect(asked()).toEqual(['GET /<pr>', 'GET /<pr>/comments', 'GET /<pr>/mergeability/checks', 'GET /commit/<commit>/statuses'])
    expect(server.seen.every(s => s.host === API_HOST && s.signIn === 'bearer')).toBe(true)

    server.forget()
    expect(await t.prInlineComments(cwd, prAt(number))).toMatchObject([{ body: 'Use a constant.', path: 'src/limits.ts', line: 3, user: { login: 'mia', type: 'User' }, author_association: 'MEMBER' }])
    expect(server.requests).toBe(0)
    now += READ_FRESH_MS + 1
    await t.prInlineComments(cwd, prAt(number))
    expect(server.requests).toBeGreaterThan(0)
  })

  test('a watcher that reads every two minutes makes three calls a time, and one more for a comment that is new or after ten minutes', async () => {
    const t = host()
    const { name } = branch()
    const { number } = await t.prCreate(cwd, { head: name, title: 'Limits', body: '' })
    const read = async () => {
      server.forget()
      now += 120_000
      await t.prView(cwd, prAt(number))
      return asked()
    }
    const usual = ['GET /<pr>', 'GET /<pr>/mergeability/checks', 'GET /commit/<commit>/statuses']
    expect(await read()).toEqual(usual)
    expect(await read()).toEqual(usual)
    repository.comment(number, 'One more thing.', mia)
    expect(await read()).toEqual([...usual, 'GET /<pr>/comments'].sort())
    expect(await read()).toEqual(usual)
    now += BITBUCKET_FRESH_MS
    // whether the repository is private is asked again too
    expect(await read()).toEqual(['GET', ...usual, 'GET /<pr>/comments'].sort())
  })

  test('a new push is read with its whole id, once', async () => {
    const t = host()
    const { name } = branch()
    const { number } = await t.prCreate(cwd, { head: name, title: 'Limits', body: '' })
    const pushed = repository.write(name, { 'src/more.ts': 'export {}\n' })
    server.forget()
    expect((await t.prView(cwd, prAt(number))).headRefOid).toBe(pushed)
    expect((await t.prView(cwd, prAt(number))).headRefOid).toBe(pushed)
    expect(asked().filter(a => a === 'GET /commit/<commit>')).toHaveLength(1)
  })

  test('a merged and a declined pull request are read without merge checks', async () => {
    const t = host()
    for (const end of ['merge', 'decline'] as const) {
      const { name } = branch()
      const { number } = await t.prCreate(cwd, { head: name, title: end, body: '' })
      repository[end](number)
      server.forget()
      expect((await t.prView(cwd, prAt(number))).state).toBe(end === 'merge' ? 'MERGED' : 'CLOSED')
      expect(asked()).not.toContain('GET /<pr>/mergeability/checks')
    }
  })

  test('merge checks that Bitbucket refuses to tell leave the rest of the card: nobody knows whether it can be merged', async () => {
    const t = host()
    const { name } = branch()
    const { number } = await t.prCreate(cwd, { head: name, title: 'Limits', body: '' })
    server.fail({ path: '/mergeability/checks' }, { kind: 'status', status: 429 })
    expect(await t.prView(cwd, prAt(number))).toMatchObject({ mergeable: 'UNKNOWN', mergeStateStatus: 'UNKNOWN', state: 'OPEN' })
    // they have a limit of their own: the next call for the pull request goes out
    server.forget()
    expect(await t.prView(cwd, prAt(number))).toMatchObject({ mergeStateStatus: 'UNKNOWN', title: 'Limits' })
    expect(asked()).not.toContain('GET /<pr>/mergeability/checks')
    now += 60_000
    expect(await t.prView(cwd, prAt(number))).toMatchObject({ mergeStateStatus: 'CLEAN' })
  })

  test("a limit of the token: no call for a minute, each says how long, and then it goes on by itself", async () => {
    const t = host()
    const { name } = branch()
    const { number } = await t.prCreate(cwd, { head: name, title: 'Limits', body: '' })
    server.fail({ path: `/pullrequests/${number}` }, { kind: 'status', status: 429 })
    server.forget()
    await expect(t.prView(cwd, prAt(number))).rejects.toThrow(`Could not read pull request #${number}: Bitbucket asks to wait 60 seconds.`)
    await expect(t.prBody(cwd, prAt(number))).rejects.toThrow('Bitbucket asks to wait 60 seconds.')
    expect(server.requests).toBe(1)
    now += 60_000
    expect(await t.prBody(cwd, prAt(number))).toBe('')
  })

  test('answers stand below the comments that they answer, one without a comment below the pull request (#2305)', async () => {
    const t = host()
    const { name } = branch()
    const { number } = await t.prCreate(cwd, { head: name, title: 'Limits', body: '' })
    const why = repository.comment(number, 'Why 500?', mia)
    const line = repository.comment(number, 'Use a constant.', mia, { inline: { path: 'src/limits.ts', to: 3 } })
    const or = repository.comment(number, 'Or two.', mia, { inline: { path: 'src/limits.ts', to: 3 }, parent: line.id })
    const answers = [{ to: String(why.id), body: 'The memory.' }, { to: String(or.id), body: 'One is enough.' }, { body: 'All is done.' }, { to: '99999', body: 'Nobody' }]
    const written = await t.prAnswer(cwd, prAt(number), answers)
    expect(written.map(w => w.state)).toEqual(['written', 'written', 'written', 'no_such_comment'])
    const said = () => pullRequest(number).comments.slice(3).map(c => [c.body, c.parent ?? null, c.user === bot])
    expect(said()).toEqual([['The memory.', why.id, true], ['One is enough.', or.id, true], ['All is done.', null, true]])
    expect(written[0]).toEqual({ state: 'written', url: expect.stringContaining(`/pull-requests/${number}`) })
    expect((await t.prAnswer(cwd, prAt(number), answers.slice(0, 3))).map(w => w.state)).toEqual(['was_there', 'was_there', 'was_there'])
    expect(said()).toHaveLength(3)
    token = READER
    expect((await host().prAnswer(cwd, prAt(number), [{ to: String(why.id), body: 'Again' }]))[0]!.state).toBe('written')
  })

  test('who the connection signs in as: a person by the name of their comments, an access token has none', async () => {
    const t = host()
    expect(await t.viewerLogin(cwd, prAt(1))).toBe('')
    token = PERSON
    expect(await host().viewerLogin(cwd, prAt(1))).toBe('pat')
  })
})

describe('merging', () => {
  test('in the way that the branch offers first; a merge commit of the head that was read, and the source branch stays', async () => {
    const t = host()
    const { name, head } = branch()
    const { number } = await t.prCreate(cwd, { head: name, title: 'Limits', body: '' })
    const before = repository.git.head('main')!
    expect(await t.mergeMethod(cwd, prAt(number))).toBe('merge')
    await t.prMerge(cwd, prAt(number), { method: 'merge', head })
    expect(pullRequest(number).state).toBe('MERGED')
    expect(repository.git.commit(repository.git.head('main')!)!.parents).toEqual([before, head])
    expect(repository.git.head(name)).toBe(head)
  })

  test('squashed when the branch takes nothing else', async () => {
    repository.mergeStrategies = ['squash_fast_forward', 'rebase_merge']
    const t = host()
    const { name, head } = branch()
    const { number } = await t.prCreate(cwd, { head: name, title: 'Limits', body: '' })
    expect(await t.mergeMethod(cwd, prAt(number))).toBe('squash')
    const before = repository.git.head('main')!
    await t.prMerge(cwd, prAt(number), { method: 'squash', head })
    expect(repository.git.commit(repository.git.head('main')!)!.parents).toEqual([before])
    // and a way that it does not take is refused by Bitbucket, not swapped for another one
    const next = branch()
    const pr = await t.prCreate(cwd, { head: next.name, title: 'Next', body: '' })
    await expect(t.prMerge(cwd, prAt(pr.number), { method: 'merge', head: next.head })).rejects.toThrow('"merge_commit" is not enabled')
    expect(pullRequest(pr.number).state).toBe('OPEN')
  })

  test('a merge that takes long is a task: it is looked at until it is done', async () => {
    repository.mergeLooks = 3
    const t = host()
    const { name, head } = branch()
    const { number } = await t.prCreate(cwd, { head: name, title: 'Limits', body: '' })
    server.forget()
    await t.prMerge(cwd, prAt(number), { method: 'merge', head })
    expect(pullRequest(number).state).toBe('MERGED')
    expect(server.seen.filter(s => s.path.includes('/merge/task-status/'))).toHaveLength(3)
    // one that Bitbucket works on for longer is left to it, without an error
    repository.mergeLooks = 1_000
    const next = branch()
    const pr = await t.prCreate(cwd, { head: next.name, title: 'Next', body: '' })
    await t.prMerge(cwd, prAt(pr.number), { method: 'merge', head: next.head })
    expect(pullRequest(pr.number).state).toBe('OPEN')
  })

  test('a push after the read, a merge check that is not met, a conflict and a closed pull request: nothing is merged, and the card says why', async () => {
    const t = host()
    const { name, head } = branch({ 'README.md': '# mine\n' })
    const { number } = await t.prCreate(cwd, { head: name, title: 'Limits', body: '' })
    const pushed = repository.write(name, { 'src/late.ts': 'export {}\n' })
    server.forget()
    await expect(t.prMerge(cwd, prAt(number), { method: 'merge', head })).rejects.toThrow(`Pull request #${number} was not merged: its branch changed after it was read, so it was left for the next read`)
    expect(server.seen.some(s => s.method === 'POST')).toBe(false)
    repository.mergeChecks.push({ kind: 'minimum_successful_builds', passed: false })
    await expect(t.prMerge(cwd, prAt(number), { method: 'merge', head: pushed })).rejects.toThrow(`Pull request #${number} was not merged: You need to meet the merge checks`)
    repository.mergeChecks.length = 0
    repository.write('main', { 'README.md': '# theirs\n' })
    expect(await t.prView(cwd, prAt(number))).toMatchObject({ mergeable: 'CONFLICTING', mergeStateStatus: 'DIRTY' })
    await expect(t.prMerge(cwd, prAt(number), { method: 'merge', head: pushed })).rejects.toThrow('resolve all merge conflicts')
    expect(pullRequest(number).state).toBe('OPEN')
    repository.decline(number)
    await expect(t.prMerge(cwd, prAt(number), { method: 'merge', head: pushed })).rejects.toThrow('it was declined')
    for (const bad of [{ method: 'merge', head: 'main' }, { method: 'octopus' as 'merge', head: pushed }] as const) await expect(t.prMerge(cwd, prAt(number), bad)).rejects.toThrow('cannot be merged at')
  })

  test('a branch that moves while Bitbucket merges is a push after the read too', async () => {
    const t = host()
    const { name, head } = branch()
    const { number } = await t.prCreate(cwd, { head: name, title: 'Limits', body: '' })
    server.fail({ method: 'POST', path: '/merge' }, { kind: 'status', status: 409 })
    await expect(t.prMerge(cwd, prAt(number), { method: 'merge', head })).rejects.toThrow('its branch changed after it was read')
    expect(await t.baseFailingChecks(cwd, prAt(number), 'main')).toEqual({ branch: 'main', sha: '', names: [] })
  })
})
