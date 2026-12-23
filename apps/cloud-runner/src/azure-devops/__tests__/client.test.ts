/**
 * RPO-3.3 (#972): the runner's Azure DevOps client against answers written here: how the token is sent, the addresses of
 * names with spaces, no redirect followed; a refused sign-in in each of its three shapes; `Retry-After`, also with status
 * 200, per organisation; errors with their number; what is read of a pull request, its statuses, policies and comments; and
 * a completed pull request read until Azure DevOps is done. `thread-azure-devops.test.ts` has the same calls against the
 * made-up Azure DevOps.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { clearSecretValues, registerSecretValue, setLogWriters } from '../../log.ts'
import { AZURE_DESCRIPTION_MAX, AZURE_TITLE_MAX, AzureApiError, AzureDevOpsClient, cutDescription, DESCRIPTION_CUT, MERGE_READS, type AzureRepoRef, type AzureToken } from '../client.ts'

const TOKEN = `az-client-token-${'q'.repeat(24)}`
const ORG = 'https://dev.azure.com/contoso'
const REPO: AzureRepoRef = { webBase: ORG, project: 'Rückgaben & Zahlung', repository: 'Web Shop', fullName: 'contoso/Rückgaben & Zahlung/Web Shop' }
const AT = `${ORG}/R%C3%BCckgaben%20%26%20Zahlung/_apis/git/repositories/Web%20Shop`
const HEAD = 'a'.repeat(40)

const lines: string[] = []
let restore: () => void
beforeEach(() => {
  lines.length = 0
  restore = setLogWriters({ info: l => lines.push(l), warn: l => lines.push(l), error: l => lines.push(l) })
})
afterEach(() => {
  restore()
  clearSecretValues()
})

const requestLines = () => lines.flatMap(l => {
  const m = /^\S+ (\w+)\s+azure_devops\.request (\{.*\})$/.exec(l)
  return m ? [JSON.parse(m[2]!) as Record<string, unknown>] : []
})

interface Seen { url: string; method: string; headers: Headers; body: Record<string, unknown> | null; redirect: RequestInit['redirect'] }

/** A client whose fetch answers `respond(n, seen)`; its clock moves with its sleeps, which are not waited. */
function client(respond: (n: number, seen: Seen) => Response | Promise<Response>, token: AzureToken | null = { token: TOKEN, authScheme: 'bearer' }) {
  const seen: Seen[] = []
  const sleeps: number[] = []
  const asked: Array<[string, string | undefined]> = []
  let now = Date.parse('2026-12-22T10:00:00Z')
  let refused = 0
  const c = new AzureDevOpsClient(async (webBase, fullName) => {
    asked.push([webBase, fullName])
    return token
  }, {
    fetch: (async (input: string | URL | Request, init?: RequestInit) => {
      const s: Seen = { url: String(input), method: init?.method ?? 'GET', headers: new Headers(init?.headers), body: init?.body ? (JSON.parse(init.body as string) as Record<string, unknown>) : null, redirect: init?.redirect }
      seen.push(s)
      return respond(seen.length, s)
    }) as typeof fetch,
    sleep: async ms => {
      sleeps.push(ms)
      now += ms
    },
    random: () => 1,
    now: () => now,
    onRefused: () => refused++,
  })
  return { c, seen, sleeps, asked, refusals: () => refused, advance: (ms: number) => { now += ms } }
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })
const list = (...value: unknown[]) => json(200, { count: value.length, value })
const pull = (over: Record<string, unknown> = {}) => ({ pullRequestId: 12, status: 'active', title: 'Limits', sourceRefName: 'refs/heads/nexgile/limits', targetRefName: 'refs/heads/main', mergeStatus: 'succeeded', lastMergeSourceCommit: { commitId: HEAD }, ...over })

describe('a call', () => {
  test('goes to the organisation of the repository, with the names encoded; the access token as Bearer, a personal one as the password', async () => {
    const { c, seen, asked } = client(() => json(200, pull()))
    expect(await c.getPullRequest(REPO, 12)).toMatchObject({ number: 12, title: 'Limits', status: 'active', sourceBranch: 'nexgile/limits', targetBranch: 'main', headSha: HEAD, baseSha: null, votes: [], autoComplete: false })
    expect(seen[0]).toMatchObject({ url: `${AT}/pullrequests/12?api-version=7.1`, method: 'GET', redirect: 'manual', body: null })
    expect(seen[0]!.headers.get('authorization')).toBe(`Bearer ${TOKEN}`)
    expect(seen[0]!.headers.get('user-agent')).toBe('nexgile-runner')
    expect(asked).toEqual([[ORG, REPO.fullName]])

    const basic = client(() => json(200, pull()), { token: TOKEN, authScheme: 'basic' })
    await basic.c.getPullRequest(REPO, 12)
    expect(Buffer.from(basic.seen[0]!.headers.get('authorization')!.replace('Basic ', ''), 'base64').toString()).toBe(`:${TOKEN}`)
  })

  test('without a token nothing is sent, and what is no number of a pull request is refused before it', async () => {
    const { c, seen } = client(() => json(200, pull()), null)
    await expect(c.getPullRequest(REPO, 12)).rejects.toMatchObject({ code: 'no_token', status: null })
    for (const number of [0, -1, 1.5, Number.NaN]) await expect(c.getPullRequest(REPO, number)).rejects.toThrow('is not a pull request')
    expect(seen).toEqual([])
  })

  test('401, the sign-in page with 203 and a redirect to it are a refused sign-in: said to an owner, not tried again, and the tokens are read again', async () => {
    const page = '<!DOCTYPE html><title>Azure DevOps Services | Sign In</title>'
    for (const answer of [() => json(401, { message: 'TF400813: The user is not authorized.' }), () => new Response(page, { status: 203 }), () => new Response('', { status: 302, headers: { location: 'https://spsprodweu1.vssps.visualstudio.com/_signin' } })]) {
      const { c, seen, refusals } = client(answer)
      await expect(c.getPullRequest(REPO, 12)).rejects.toMatchObject({ code: 'sign_in', message: expect.stringContaining('an owner or admin must check the connection') })
      expect([seen.length, refusals()]).toEqual([1, 1])
    }
  })

  test('a refusal has the words of Azure DevOps and their number; what it may not do is no refused sign-in', async () => {
    const { c, refusals } = client(() => json(403, { message: "TF401027: You need the Git 'PullRequestContribute' permission to perform this action." }))
    const error = await c.updateDescription(REPO, 12, 'text').catch(e => e)
    expect(error).toBeInstanceOf(AzureApiError)
    expect(error).toMatchObject({ op: 'pr_update', status: 403, code: 'TF401027', message: "TF401027: You need the Git 'PullRequestContribute' permission to perform this action." })
    expect(refusals()).toBe(0)
    // a page of a proxy, and an answer that is no pull request
    await expect(client(() => new Response('<html>', { status: 404 })).c.getPullRequest(REPO, 12)).rejects.toMatchObject({ status: 404, message: 'Azure DevOps answered 404' })
    await expect(client(() => json(200, { pullRequestId: 'x' })).c.getPullRequest(REPO, 12)).rejects.toThrow('unreadable pull request')
  })

  test('Retry-After with status 200 holds the next call of that organisation back, not those of another', async () => {
    const { c, seen, sleeps, advance } = client(n => json(200, pull(), n === 1 ? { 'retry-after': '12' } : {}))
    await c.getPullRequest(REPO, 12)
    expect(sleeps).toEqual([])
    await c.getPullRequest({ ...REPO, webBase: 'https://dev.azure.com/fabrikam' }, 12)
    expect(sleeps).toEqual([])
    advance(2_000)
    await c.getPullRequest(REPO, 12)
    expect(sleeps).toEqual([10_000])
    await c.getPullRequest(REPO, 12)
    expect([sleeps.length, seen.length]).toEqual([1, 4])
  })

  test('a wait longer than 30 seconds is said instead of waited for, until it is over', async () => {
    const { c, seen, sleeps, advance } = client(n => (n === 1 ? json(429, { message: 'TF400733: The request has been canceled.' }, { 'retry-after': '95' }) : json(200, pull())))
    await expect(c.getPullRequest(REPO, 12)).rejects.toMatchObject({ code: 'busy', message: 'Azure DevOps asks to wait 95 seconds.' })
    await expect(c.getPullRequest(REPO, 12)).rejects.toMatchObject({ code: 'busy' })
    expect([seen.length, sleeps]).toEqual([1, []])
    advance(95_000)
    expect((await c.getPullRequest(REPO, 12)).number).toBe(12)
  })

  test('429 with a short wait and 5xx of a read are tried again; a write only after 429', async () => {
    const read = client(n => (n === 1 ? json(429, {}, { 'retry-after': '3' }) : n === 2 ? json(503, {}) : json(200, pull())))
    await read.c.getPullRequest(REPO, 12)
    expect(read.sleeps).toEqual([3_000, 2_000])
    const write = client(() => json(500, { message: 'Oops' }))
    await expect(write.c.updateDescription(REPO, 12, 'x')).rejects.toMatchObject({ status: 500, message: 'Oops' })
    expect(write.seen).toHaveLength(1)
    const held = client(n => (n === 1 ? json(429, {}, { 'retry-after': '1' }) : json(200, pull())))
    await held.c.updateDescription(REPO, 12, 'x')
    expect(held.seen.map(s => [s.method, s.body])).toEqual([['PATCH', { description: 'x' }], ['PATCH', { description: 'x' }]])
  })

  test('one line per try with the operation, the host and the result; no token, path or name', async () => {
    registerSecretValue(TOKEN)
    const { c } = client(n => (n === 1 ? json(503, { message: `down ${TOKEN}` }) : json(200, pull())))
    await c.getPullRequest(REPO, 12)
    expect(requestLines().map(l => [l.op, l.host, l.status, l.attempt, l.result])).toEqual([
      ['pr_get', 'dev.azure.com', 503, 1, 'server_error'],
      ['pr_get', 'dev.azure.com', 200, 2, 'ok'],
    ])
    for (const word of [TOKEN, 'Zahlung', 'Web Shop', 'contoso', '_apis']) expect(lines.join('\n')).not.toContain(word)
  })
})

describe('what it reads', () => {
  test('who the connection signs in as: an app without an address, a person with one', async () => {
    const answer = (account: string) => () => json(200, { authenticatedUser: { id: 'ABCD-1', providerDisplayName: 'Nexgile', properties: { Account: { $value: account } } } })
    expect(await client(answer('0f1e-app')).c.currentUser(ORG)).toEqual({ id: 'abcd-1', login: '0f1e-app', name: 'Nexgile', email: null })
    expect(await client(answer('bot@contoso.test')).c.currentUser(ORG)).toEqual({ id: 'abcd-1', login: 'bot@contoso.test', name: 'Nexgile', email: 'bot@contoso.test' })
    await expect(client(() => json(200, {})).c.currentUser(ORG)).rejects.toThrow('did not say who')
  })

  test("a branch's pull request: the active one, else the newest; never one whose branch is in another repository", async () => {
    const { c, seen } = client(() => list(pull({ pullRequestId: 3, status: 'abandoned' }), pull({ pullRequestId: 9, forkSource: { repository: { id: 'other' } } }), pull({ pullRequestId: 7, status: 'completed' }), pull({ pullRequestId: 5, sourceRefName: 'refs/heads/nexgile/limits-2' })))
    expect((await c.pullRequestForBranch(REPO, 'nexgile/limits'))?.number).toBe(7)
    expect(new URL(seen[0]!.url).searchParams.get('searchCriteria.sourceRefName')).toBe('refs/heads/nexgile/limits')
    expect((await client(() => list(pull({ pullRequestId: 7, status: 'completed' }), pull({ pullRequestId: 4 }))).c.pullRequestForBranch(REPO, 'nexgile/limits'))?.number).toBe(4)
    expect(await client(() => list()).c.pullRequestForBranch(REPO, 'nexgile/limits')).toBeUndefined()
  })

  test('the newest status of each name; one of an earlier push counts no more', async () => {
    const status = (id: number, name: string, state: string, iterationId?: number, genre = 'Nexgile') => ({ id, state, context: { name, genre }, ...(iterationId ? { iterationId } : {}) })
    const { c } = client((_, s) => (s.url.includes('/iterations') ? list({ id: 1 }, { id: 2 }) : list(status(1, 'drift check', 'failed', 1), status(2, 'tests', 'pending', 2, ''), status(3, 'Tests', 'succeeded', 2, ''), status(4, 'license', 'succeeded'), { id: 5, state: 'failed', context: {} })))
    expect((await c.statuses(REPO, 12)).map(s => [s.context, s.state])).toEqual([['Tests', 'succeeded'], ['Nexgile/license', 'succeeded']])
    // statuses without an iteration need no second call
    const one = client(() => list(status(1, 'tests', 'succeeded')))
    await one.c.statuses(REPO, 12)
    expect(one.seen).toHaveLength(1)
  })

  test('branch policies: not one that is turned off or deleted; none when the connection may not read them', async () => {
    const { c, seen } = client(() => list(
      { status: 'approved', configuration: { isEnabled: true, isBlocking: false, type: { id: 'ABC' }, settings: { displayName: 'CI' } }, context: { buildId: 44 } },
      { status: 'rejected', configuration: { isEnabled: false, type: { id: 'x' } } },
      { status: 'rejected', configuration: { isDeleted: true, type: { id: 'x' } } },
    ))
    expect(await c.policies(REPO, 'project-1', 12)).toEqual([{ type: 'abc', status: 'approved', blocking: false, settings: { displayName: 'CI' }, buildId: 44 }])
    expect(new URL(seen[0]!.url).searchParams.get('artifactId')).toBe('vstfs:///CodeReview/CodeReviewId/project-1/12')
    expect(await client(() => json(403, { message: 'no' })).c.policies(REPO, 'project-1', 12)).toEqual([])
    await expect(client(() => json(404, { message: 'no' })).c.policies(REPO, 'project-1', 12)).rejects.toMatchObject({ status: 404 })
  })

  test('comments of people and programs with their file and line; not what Azure DevOps notes itself, nor what was deleted', async () => {
    const id = '01234567-89ab-4def-8123-456789abcdef'
    const { c } = client(() => list(
      { id: 5, status: 'active', threadContext: { filePath: '/src/pay limit.ts', rightFileStart: { line: 8 } }, comments: [{ id: 1, content: `@<${id}> why 500?`, commentType: 'text', author: { id: 'P-1', uniqueName: 'person@contoso.test' } }, { id: 2, content: 'gone', isDeleted: true, author: {} }] },
      { id: 6, status: null, comments: [{ id: 1, content: 'Build failed', commentType: 'text', author: { id: 'svc-1', displayName: 'Build Service', descriptor: 'svc.abc' } }, { id: 2, content: 'x voted', commentType: 'system', author: {} }] },
      { id: 7, isDeleted: true, comments: [{ id: 1, content: 'gone' }] },
      { id: 8, status: 'active', threadContext: { filePath: '/old.ts', leftFileStart: { line: 3 } }, comments: [{ id: 1, author: {} }] },
    ))
    expect(await c.comments(REPO, 12)).toEqual([
      { id: '5:1', threadId: 5, commentId: 1, author: { id: 'p-1', login: 'person@contoso.test', program: false }, body: '@somebody why 500?', status: 'active', path: 'src/pay limit.ts', line: 8 },
      { id: '6:1', threadId: 6, commentId: 1, author: { id: 'svc-1', login: 'Build Service', program: true }, body: 'Build failed', status: null, path: null, line: null },
      { id: '8:1', threadId: 8, commentId: 1, author: { id: '', login: '', program: false }, body: '', status: 'active', path: 'old.ts', line: 3 },
    ])
  })
})

describe('what it changes', () => {
  test('opens a pull request with a title and a description that fit; one that is open already is answered', async () => {
    const { c, seen } = client(() => json(201, pull()))
    await c.createPullRequest(REPO, { source: 'nexgile/limits', target: 'main', title: `${'t'.repeat(AZURE_TITLE_MAX - 1)}😀`, description: 'd'.repeat(5_000) })
    expect(seen[0]).toMatchObject({ method: 'POST', url: `${AT}/pullrequests?api-version=7.1`, body: { sourceRefName: 'refs/heads/nexgile/limits', targetRefName: 'refs/heads/main', title: 't'.repeat(AZURE_TITLE_MAX - 1) } })
    expect((seen[0]!.body!.description as string).length).toBeLessThanOrEqual(AZURE_DESCRIPTION_MAX)

    const twice = client((_, s) => (s.method === 'POST' ? json(409, { message: 'TF401179: An active pull request for the source and target branch already exists.' }) : list(pull({ pullRequestId: 31 }))))
    expect((await twice.c.createPullRequest(REPO, { source: 'nexgile/limits', target: 'main', title: 't', description: '' })).number).toBe(31)
    // another conflict, with none open, stays an error
    const other = client((_, s) => (s.method === 'POST' ? json(409, { message: 'TF401398: no branch' }) : list(pull({ status: 'completed' }))))
    await expect(other.c.createPullRequest(REPO, { source: 'nexgile/limits', target: 'main', title: 't', description: '' })).rejects.toMatchObject({ status: 409, code: 'TF401398' })
  })

  test('cutDescription keeps whole lines, says that it was cut and splits no character', () => {
    expect(cutDescription('short')).toBe('short')
    expect(cutDescription('x'.repeat(AZURE_DESCRIPTION_MAX))).toHaveLength(AZURE_DESCRIPTION_MAX)
    const lines = cutDescription(Array.from({ length: 400 }, (_, n) => `line ${n} ${'y'.repeat(10)}`).join('\n'))
    expect(lines.length).toBeLessThanOrEqual(AZURE_DESCRIPTION_MAX)
    expect(lines.endsWith(`yyyyyyyyyy\n\n${DESCRIPTION_CUT}`)).toBe(true)
    // one long line with a surrogate pair at the cut
    for (const shift of [0, 1]) {
      const cut = cutDescription(`${'z'.repeat(shift)}${'😀'.repeat(3_000)}`)
      expect([cut.length <= AZURE_DESCRIPTION_MAX, cut.isWellFormed()]).toEqual([true, true])
    }
  })

  test('completes at the commit that was read, keeps the source branch, and reads until Azure DevOps is done', async () => {
    const { c, seen, sleeps } = client(n => json(200, pull(n < 3 ? { mergeStatus: 'queued' } : { status: 'completed' })))
    await c.complete(REPO, 12, { sha: HEAD, strategy: 'squash' })
    expect(seen.map(s => [s.method, s.body])).toEqual([['PATCH', { status: 'completed', lastMergeSourceCommit: { commitId: HEAD }, completionOptions: { mergeStrategy: 'squash', deleteSourceBranch: false } }], ['GET', null], ['GET', null]])
    expect(sleeps).toEqual([1_000, 1_000])
  })

  test('says why it was not merged; a merge that takes longer than the reads is left to the next look', async () => {
    for (const [over, why] of [
      [{ mergeStatus: 'conflicts' }, 'it conflicts with its target branch'],
      [{ mergeStatus: 'rejectedByPolicy' }, "a policy of its target branch isn't met"],
      [{ mergeStatus: 'failure', mergeFailureMessage: 'The file is too large.' }, 'The file is too large.'],
      [{ mergeStatus: 'failure' }, 'Azure DevOps could not merge it'],
      [{ status: 'abandoned' }, 'it was abandoned'],
    ] as const) await expect(client(() => json(200, pull(over))).c.complete(REPO, 12, { sha: HEAD, strategy: 'rebase' })).rejects.toMatchObject({ message: why, status: 409, code: 'not_merged' })
    const slow = client(() => json(200, pull({ mergeStatus: 'queued' })))
    await slow.c.complete(REPO, 12, { sha: HEAD, strategy: 'rebase' })
    expect(slow.seen).toHaveLength(1 + MERGE_READS)
  })
})
