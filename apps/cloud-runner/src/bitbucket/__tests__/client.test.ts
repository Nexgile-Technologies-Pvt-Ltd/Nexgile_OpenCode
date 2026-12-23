/**
 * RPO-4 (#973): the runner's client of Bitbucket Cloud against answers written here: how the token is sent, no redirect
 * followed; a refused sign-in and a missing permission; the wait after a 429 that names no time, per token; what is sent for a
 * pull request and what is read of one, of its build statuses, merge checks and comments; and the task of a merge.
 * `pull-requests.test.ts` has the same calls against the made-up Bitbucket.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { clearSecretValues, registerSecretValue, setLogWriters } from '../../log.ts'
import { BITBUCKET_DESCRIPTION_MAX, BITBUCKET_MERGE_READS, BITBUCKET_PAUSE_MS, BITBUCKET_TITLE_MAX, BitbucketApiError, BitbucketRest, type BitbucketRepoRef } from '../client.ts'
import { BitbucketCloudClient } from '../cloud-client.ts'

const TOKEN = `bb-client-token-${'q'.repeat(24)}`
const API = 'https://api.bitbucket.org/2.0'
const REPO: BitbucketRepoRef = { product: 'cloud', apiBase: API, webBase: 'https://bitbucket.org/contoso', fullName: 'contoso/web-shop' }
const AT = `${API}/repositories/contoso/web-shop`
const HEAD = 'a'.repeat(40)
const MIA = { type: 'user', uuid: '{11111111-1111-4111-8111-111111111111}', nickname: 'mia', display_name: 'Mia Example' }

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
  const m = /^\S+ (\w+)\s+bitbucket\.request (\{.*\})$/.exec(l)
  return m ? [JSON.parse(m[2]!) as Record<string, unknown>] : []
})

interface Seen { url: string; method: string; headers: Headers; body: Record<string, unknown> | null; redirect: RequestInit['redirect'] }

/** A client whose fetch answers `respond(n, seen)`; its clock moves with its sleeps, which are not waited. */
function client(respond: (n: number, seen: Seen) => Response | Promise<Response>, tokenOf: (r: BitbucketRepoRef) => string | null = () => TOKEN) {
  const seen: Seen[] = []
  const sleeps: number[] = []
  let now = Date.parse('2026-12-23T10:00:00Z')
  let refused = 0
  const rest = new BitbucketRest(async r => tokenOf(r), {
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
  return { c: new BitbucketCloudClient(rest), seen, sleeps, refusals: () => refused, advance: (ms: number) => { now += ms } }
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })
const list = (...values: unknown[]) => json(200, { pagelen: 100, values })
const wrong = (message: string, detail?: unknown) => ({ type: 'error', error: { message, ...(detail === undefined ? {} : { detail }) } })
const pull = (over: Record<string, unknown> = {}) => ({
  id: 12, state: 'OPEN', title: 'Limits', description: 'What changed.', draft: false, updated_on: '2026-12-23T09:00:00Z', comment_count: 1, task_count: 0,
  source: { branch: { name: 'nexgile/limits' }, commit: { hash: HEAD }, repository: { full_name: 'contoso/web-shop' } },
  destination: { branch: { name: 'main', merge_strategies: ['merge_commit', 'squash'], default_merge_strategy: 'squash' }, commit: { hash: 'b'.repeat(12) } },
  participants: [], reviewers: [], ...over,
})

describe('a call', () => {
  test('goes to the repository with the token as Bearer, and follows no redirect', async () => {
    const { c, seen } = client(() => json(200, pull()))
    expect(await c.pullRequest(REPO, 12)).toEqual({
      number: 12, title: 'Limits', description: 'What changed.', state: 'open', draft: false, url: 'https://bitbucket.org/contoso/web-shop/pull-requests/12', sourceBranch: 'nexgile/limits', targetBranch: 'main',
      headSha: HEAD, baseSha: 'b'.repeat(12), strategies: ['merge_commit', 'squash'], defaultStrategy: 'squash', verdicts: [], reviewers: [], commentsAt: '2026-12-23T09:00:00Z 1 0',
    })
    expect(seen).toHaveLength(1)
    expect(seen[0]).toMatchObject({ url: `${AT}/pullrequests/12`, method: 'GET', redirect: 'manual', body: null })
    expect(seen[0]!.headers.get('authorization')).toBe(`Bearer ${TOKEN}`)
    expect(seen[0]!.headers.get('user-agent')).toBe('nexgile-runner')
  })

  test('without a token nothing is sent, and what is no number of a pull request is refused before it', async () => {
    const { c, seen } = client(() => json(200, pull()), () => null)
    await expect(c.pullRequest(REPO, 12)).rejects.toMatchObject({ code: 'no_token', status: null })
    for (const number of [0, -1, 1.5, Number.NaN]) await expect(c.pullRequest(REPO, number)).rejects.toThrow('is not a pull request')
    expect(seen).toEqual([])
  })

  test('a refused token and a redirect are said to an owner, not tried again, and the tokens are read again', async () => {
    for (const answer of [() => json(401, wrong('Access token expired.')), () => new Response('Unauthorized', { status: 401 }), () => new Response('', { status: 302, headers: { location: 'https://id.atlassian.com/login' } })]) {
      const { c, seen, refusals } = client(answer)
      await expect(c.pullRequest(REPO, 12)).rejects.toMatchObject({ code: 'sign_in', message: expect.stringContaining('an owner or admin must check the connection') })
      expect([seen.length, refusals()]).toEqual([1, 1])
    }
  })

  test("a missing permission is named, also with 401; other refusals have Bitbucket's words; neither is a refused sign-in", async () => {
    const lacks = wrong('Your credentials lack one or more required privilege scopes.', { granted: ['repository'], required: ['repository', 'pullrequest:write'] })
    for (const status of [401, 403]) {
      const { c, refusals } = client(() => json(status, lacks))
      const error = await c.createPullRequest(REPO, { source: 'x', title: 't', description: '' }).catch(e => e)
      expect(error).toBeInstanceOf(BitbucketApiError)
      expect(error).toMatchObject({ op: 'pr_create', status, code: 'scope', message: 'The connection\'s token lacks the permission "pullrequest:write".' })
      expect(refusals()).toBe(0)
    }
    await expect(client(() => json(400, wrong('source: branch not found', 'There is no branch "x".'))).c.pullRequest(REPO, 12)).rejects.toMatchObject({ status: 400, message: 'source: branch not found There is no branch "x".' })
    await expect(client(() => json(409, wrong('Changed'))).c.pullRequest(REPO, 12)).rejects.toMatchObject({ status: 409, code: 'moved' })
    // a page of a proxy, and answers that are no pull request
    await expect(client(() => new Response('<html>', { status: 404 })).c.pullRequest(REPO, 12)).rejects.toMatchObject({ status: 404, message: 'Bitbucket answered 404' })
    for (const answer of [{}, [], pull({ id: '12' }), pull({ state: 'NEW' }), pull({ source: {} })]) await expect(client(() => json(200, answer)).c.pullRequest(REPO, 12)).rejects.toThrow('unreadable pull request')
  })

  test('a 429 without a time: one call, then none with that token for a minute; another token goes on', async () => {
    let token = TOKEN
    const { c, seen, sleeps, advance } = client(n => (n === 1 ? json(429, wrong('Rate limit for this resource has been exceeded')) : json(200, pull())), () => token)
    await expect(c.pullRequest(REPO, 12)).rejects.toMatchObject({ code: 'busy', message: 'Bitbucket asks to wait 60 seconds.' })
    advance(20_000)
    await expect(c.pullRequest(REPO, 12)).rejects.toMatchObject({ code: 'busy', message: 'Bitbucket asks to wait 40 seconds.' })
    expect([seen.length, sleeps]).toEqual([1, []])
    token = 'another'
    expect((await c.pullRequest(REPO, 12)).number).toBe(12)
    token = TOKEN
    advance(BITBUCKET_PAUSE_MS - 20_000)
    expect((await c.pullRequest(REPO, 12)).number).toBe(12)
  })

  test('a short Retry-After is waited for, 5xx of a read tried again, a write not', async () => {
    const read = client(n => (n === 1 ? json(429, {}, { 'retry-after': '3' }) : n === 2 ? json(503, {}) : json(200, pull())))
    await read.c.pullRequest(REPO, 12)
    expect(read.sleeps).toEqual([3_000, 2_000])
    const write = client(() => json(500, wrong('Oops')))
    await expect(write.c.createPullRequest(REPO, { source: 'x', title: 't', description: '' })).rejects.toMatchObject({ status: 500, message: 'Oops' })
    expect(write.seen).toHaveLength(1)
  })

  test('one line per try with the operation, the host and the result; no token, path or name', async () => {
    registerSecretValue(TOKEN)
    const { c } = client(n => (n === 1 ? json(503, wrong(`down ${TOKEN}`)) : json(200, pull())))
    await c.pullRequest(REPO, 12)
    expect(requestLines().map(l => [l.op, l.host, l.status, l.attempt, l.result])).toEqual([['pr_get', 'api.bitbucket.org', 503, 1, 'server_error'], ['pr_get', 'api.bitbucket.org', 200, 2, 'ok']])
    for (const word of [TOKEN, 'web-shop', 'contoso', 'pullrequests']) expect(lines.join('\n')).not.toContain(word)
  })
})

describe('a pull request', () => {
  test('of a branch: the open one, else the newest, of this repository only; a name with quotes stays one text of the query', async () => {
    const row = (id: number, state: string, repository = 'contoso/web-shop', name = 'a"b\\c') => ({ id, state, source: { branch: { name }, repository: { full_name: repository } } })
    const ask = async (...rows: unknown[]) => {
      const { c, seen } = client((_n, s) => (s.url.includes('?q=') ? list(...rows) : json(200, pull({ id: Number(/\d+$/.exec(s.url)![0]) }))))
      return { number: (await c.pullRequestForBranch(REPO, 'a"b\\c'))?.number, seen }
    }
    const { number, seen } = await ask(row(9, 'DECLINED'), row(8, 'OPEN', 'fabrikam/web-shop'), row(7, 'OPEN', 'Contoso/Web-Shop'), row(6, 'MERGED'))
    expect(number).toBe(7)
    const query = new URL(seen[0]!.url).searchParams
    expect(query.get('q')).toBe('source.branch.name="a\\"b\\\\c" AND (state="OPEN" OR state="MERGED" OR state="DECLINED" OR state="SUPERSEDED")')
    expect((await ask(row(6, 'MERGED'), row(9, 'DECLINED'), row(10, 'OPEN', 'contoso/web-shop', 'other'))).number).toBe(9)
    // the repository of a fork may be gone
    const none = await ask(row(8, 'OPEN', 'fabrikam/web-shop'), { id: 9, state: 'OPEN', source: { branch: { name: 'a"b\\c' }, repository: null } })
    expect([none.number, none.seen.length]).toEqual([undefined, 1])
  })

  test('opened with the title and the description that Bitbucket takes, the source branch kept; into the default branch when none is said', async () => {
    const { c, seen } = client(() => json(201, pull()))
    await c.createPullRequest(REPO, { source: 'nexgile/limits', title: `${'t'.repeat(BITBUCKET_TITLE_MAX - 1)}😀`, description: 'x'.repeat(40_000) })
    await c.createPullRequest(REPO, { source: 'nexgile/limits', target: 'release/2', title: 't', description: '' })
    expect(seen[0]!.body).toMatchObject({ title: 't'.repeat(BITBUCKET_TITLE_MAX - 1), source: { branch: { name: 'nexgile/limits' } }, close_source_branch: false })
    expect(seen[0]!.body).not.toHaveProperty('destination')
    expect((seen[0]!.body!.description as string).length).toBeLessThanOrEqual(BITBUCKET_DESCRIPTION_MAX)
    expect(seen[1]!.body).toMatchObject({ destination: { branch: { name: 'release/2' } } })
  })

  test('its description is written with the title and the reviewers of now, which Bitbucket would take away', async () => {
    const { c, seen } = client(() => json(200, pull({ title: 'Changed by a person', reviewers: [MIA, { type: 'user' }] })))
    await c.updateDescription(REPO, 12, 'New.')
    expect(seen.map(s => [s.method, s.body])).toEqual([['GET', null], ['PUT', { title: 'Changed by a person', description: 'New.', reviewers: [{ uuid: MIA.uuid }] }]])
  })

  test('the whole id of its commit is asked for once; a commit that the repository does not have is none', async () => {
    const short = pull({ source: { branch: { name: 'x' }, commit: { hash: 'a'.repeat(12) } } })
    const { c, seen } = client((_n, s) => json(200, s.url.includes('/commit/') ? { hash: HEAD } : short))
    expect([(await c.pullRequest(REPO, 12)).headSha, (await c.pullRequest(REPO, 12)).headSha]).toEqual([HEAD, HEAD])
    expect(seen.map(s => s.url.slice(AT.length))).toEqual(['/pullrequests/12', `/commit/${'a'.repeat(12)}?fields=hash`, '/pullrequests/12'])
    const gone = client((_n, s) => (s.url.includes('/commit/') ? json(404, wrong('Commit not found')) : json(200, short)))
    expect((await gone.c.pullRequest(REPO, 12)).headSha).toBeNull()
    expect((await client(() => json(200, pull({ source: { branch: { name: 'x' }, commit: null } }))).c.pullRequest(REPO, 12)).headSha).toBeNull()
  })

  test('who approved it, who asked for changes and who was asked to review; each state', async () => {
    const { c } = client(() => json(200, pull({ draft: true, participants: [
      { role: 'REVIEWER', approved: true, state: 'approved', user: MIA },
      { role: 'PARTICIPANT', approved: false, state: 'changes_requested', user: { type: 'app_user', uuid: '{2}', display_name: 'CI' } },
      { role: 'REVIEWER', approved: false, state: null, user: { type: 'user', uuid: '{3}' } },
    ] })))
    expect(await c.pullRequest(REPO, 12)).toMatchObject({
      draft: true, reviewers: [MIA.uuid, '{3}'],
      verdicts: [{ person: { id: MIA.uuid, login: 'mia', program: false }, approved: true }, { person: { id: '{2}', login: 'CI', program: true }, approved: false }],
    })
    for (const [state, is] of [['OPEN', 'open'], ['MERGED', 'merged'], ['DECLINED', 'closed'], ['SUPERSEDED', 'closed']] as const) expect((await client(() => json(200, pull({ state }))).c.pullRequest(REPO, 12)).state).toBe(is)
  })
})

describe('what belongs to it', () => {
  test('the build statuses, by name, else by key', async () => {
    const { c, seen } = client(() => list({ key: 'ci', name: 'Build #7', state: 'SUCCESSFUL', url: 'https://ci.example.test/7' }, { key: 'lint', state: 'FAILED' }, { state: 'FAILED' }))
    expect(await c.builds(REPO, HEAD)).toEqual([{ name: 'Build #7', state: 'SUCCESSFUL', url: 'https://ci.example.test/7' }, { name: 'lint', state: 'FAILED', url: null }])
    expect(seen[0]!.url).toBe(`${AT}/commit/${HEAD}/statuses?pagelen=100`)
  })

  test('the merge checks: conflicts, what is in the way, missing approvals; not told is null, a refused token is an error', async () => {
    const git = (over: Record<string, unknown> = {}) => ({ type: 'git_mergeability_check', status: 'PASSED', blocking: false, ...over })
    const check = (kind: string, blocking = true) => ({ type: 'standard_merge_check', status: 'FAILED', blocking, check: { kind } })
    const read = (...checks: unknown[]) => client(() => list(...checks)).c.mergeChecks(REPO, 12)
    expect(await read(git())).toEqual({ conflicts: false, blocked: false, approvalsMissing: false })
    expect(await read(git({ status: 'FAILED', blocking: true, reason: 'conflicts' }))).toEqual({ conflicts: true, blocked: false, approvalsMissing: false })
    expect(await read(git({ status: 'FAILED', blocking: true, reason: 'permissions' }))).toEqual({ conflicts: null, blocked: true, approvalsMissing: false })
    expect(await read(git(), check('minimum_successful_builds'))).toEqual({ conflicts: false, blocked: true, approvalsMissing: false })
    expect(await read(git(), check('minimum_default_reviewer_approvals'))).toEqual({ conflicts: false, blocked: true, approvalsMissing: true })
    // a check that only warns
    expect(await read(git(), check('minimum_approvals', false))).toEqual({ conflicts: false, blocked: false, approvalsMissing: false })
    expect(await read()).toEqual({ conflicts: null, blocked: false, approvalsMissing: false })
    for (const status of [400, 403, 404, 429]) expect(await client(() => json(status, wrong('No'))).c.mergeChecks(REPO, 12)).toBeNull()
    await expect(client(() => json(401, wrong('Token expired'))).c.mergeChecks(REPO, 12)).rejects.toMatchObject({ code: 'sign_in' })
  })

  test('the comments, oldest first, each with the thread it is in; no deleted, unsent or empty one, and nobody named by an id', async () => {
    const comment = (id: number, raw: string, over: Record<string, unknown> = {}) => ({ id, content: { raw }, user: MIA, links: { html: { href: `https://bitbucket.org/c/${id}` } }, ...over })
    const { c, seen } = client((n, s) => (n === 1
      ? json(200, { values: [comment(9, 'And here?', { parent: { id: 5 } }), comment(8, 'draft', { pending: true }), comment(7, '', {}), comment(6, 'gone', { deleted: true })], next: `${s.url}&page=2` })
      : list(comment(5, `@{${MIA.uuid.slice(1, -1)}} use a constant.`, { inline: { path: 'src/limits.ts', from: 4, to: null }, resolution: { user: MIA } }), comment(4, 'Why 500?'))))
    expect(await c.comments(REPO, 12)).toEqual([
      { id: 4, author: { id: MIA.uuid, login: 'mia', program: false }, body: 'Why 500?', threadId: 4, resolved: false, path: null, line: null, url: 'https://bitbucket.org/c/4' },
      { id: 5, author: { id: MIA.uuid, login: 'mia', program: false }, body: '@somebody use a constant.', threadId: 5, resolved: true, path: 'src/limits.ts', line: 4, url: 'https://bitbucket.org/c/5' },
      { id: 9, author: { id: MIA.uuid, login: 'mia', program: false }, body: 'And here?', threadId: 5, resolved: true, path: 'src/limits.ts', line: 4, url: 'https://bitbucket.org/c/9' },
    ])
    expect(seen).toHaveLength(2)
    // three pages at most, and never a page of another address, which would get the token
    const long = client((n, s) => json(200, { values: [comment(n, 'x')], next: `${s.url.split('&page')[0]}&page=${n + 1}` }))
    expect((await long.c.comments(REPO, 12)).map(x => x.id)).toEqual([3, 2, 1])
    const other = client(() => json(200, { values: [comment(1, 'x')], next: 'https://api.bitbucket.org.example.test/2.0/x' }))
    expect([(await other.c.comments(REPO, 12)).length, other.seen.length]).toEqual([1, 1])
  })

  test('whose token it is; an access token may not ask', async () => {
    expect(await client(() => json(200, MIA)).c.viewer(REPO)).toEqual({ id: MIA.uuid, login: 'mia', program: false })
    expect(await client(() => json(403, wrong('No', { required: ['account'], granted: ['repository'] }))).c.viewer(REPO)).toBeNull()
    await expect(client(() => json(401, wrong('No'))).c.viewer(REPO)).rejects.toMatchObject({ code: 'sign_in' })
  })
})

describe('a merge', () => {
  const merged = async (respond: Parameters<typeof client>[0]) => {
    const t = client(respond)
    const pr = await t.c.pullRequest(REPO, 12)
    t.seen.length = 0
    return { ...t, done: t.c.merge(REPO, pr, 'squash') }
  }
  const TASK = `${AT}/pullrequests/12/merge/task-status/7`

  test('names the way of merging and keeps the source branch', async () => {
    const { seen, done, sleeps } = await merged(() => json(200, pull()))
    await done
    expect(seen.map(s => [s.method, s.url, s.body])).toEqual([['POST', `${AT}/pullrequests/12/merge`, { type: 'pullrequest_merge_parameters', close_source_branch: false, merge_strategy: 'squash' }]])
    expect(sleeps).toEqual([])
  })

  test('that takes long is read every second until it ends, at most 20 times; how it failed is said', async () => {
    const task = (ends: (reads: number) => Response) => {
      let reads = 0
      return (_n: number, s: Seen) => (s.method === 'POST' ? new Response(null, { status: 202, headers: { location: TASK } }) : s.url === TASK ? ends(++reads) : json(200, pull()))
    }
    const quick = await merged(task(n => json(200, { task_status: n < 3 ? 'PENDING' : 'SUCCESS' })))
    await quick.done
    expect([quick.seen.length, quick.sleeps]).toEqual([4, [1_000, 1_000, 1_000]])
    const queue = await merged(task(() => json(200, { task_status: 'PENDING' })))
    await queue.done
    expect(queue.seen).toHaveLength(1 + BITBUCKET_MERGE_READS)
    const failed = await merged(task(() => json(400, wrong('You must resolve all merge conflicts.'))))
    await expect(failed.done).rejects.toMatchObject({ op: 'pr_merge_task', message: 'You must resolve all merge conflicts.' })
  })

  test('whose task is at another address is not asked there', async () => {
    const { seen, done } = await merged((_n, s) => (s.method === 'POST' ? new Response(null, { status: 202, headers: { location: 'https://example.test/task' } }) : json(200, pull())))
    await done
    expect(seen).toHaveLength(1)
  })
})
