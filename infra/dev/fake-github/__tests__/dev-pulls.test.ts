/**
 * SPC-12 step 9: the fake's `_dev/pulls` routes change its pull requests and send the matching signed webhook (shaped
 * like GitHub's, with installation 1001 and the repository), and its issue comment routes list, create and edit a pull
 * request's comments with an installation token that has pull requests write.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { signAppJwt } from '../keys.ts'
import { startFakeGitHub, type FakeGitHub } from '../server.ts'
import { verifySignature } from '../webhooks.ts'

setDefaultTimeout(30_000)

const SECRET = 'dev-pulls-webhook-secret'
interface Received { event: string; delivery: string; signed: boolean; body: Record<string, any> }
let received: Received[] = []
let answer = 202
let target: ReturnType<typeof Bun.serve>
let gh: FakeGitHub

beforeAll(async () => {
  target = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(req) {
      const text = await req.text()
      received.push({ event: req.headers.get('x-github-event') ?? '', delivery: req.headers.get('x-github-delivery') ?? '', signed: verifySignature(SECRET, text, req.headers.get('x-hub-signature-256')), body: JSON.parse(text) })
      return new Response('ok', { status: answer })
    },
  })
  gh = await startFakeGitHub({ port: 0, webhookSecret: SECRET, webhookTarget: `http://127.0.0.1:${target.port}/api/v1/webhooks/github` })
})
afterAll(async () => {
  await gh.stop()
  target.stop(true)
})
beforeEach(() => {
  received = []
  answer = 202
})

const dev = async (path: string, body?: unknown, method = 'POST') => {
  const res = await fetch(`${gh.apiUrl}/_dev/pulls/${path}`, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  return { status: res.status, body: (await res.json()) as Record<string, any> }
}
const last = () => received.at(-1)!

async function token(permissions?: Record<string, string>): Promise<string> {
  const jwt = signAppJwt(gh.privateKeyPem, { iss: gh.appId }, Math.floor(Date.now() / 1000))
  const res = await fetch(`${gh.apiUrl}/app/installations/1001/access_tokens`, { method: 'POST', headers: { authorization: `Bearer ${jwt}`, accept: 'application/vnd.github+json' }, body: permissions ? JSON.stringify({ permissions }) : undefined })
  expect(res.status).toBe(201)
  return ((await res.json()) as { token: string }).token
}

describe('_dev/pulls', () => {
  it('tells who moved a branch, the newest first and page by page, to a token that reads contents', async () => {
    const { body: made } = await dev('acme-dev/specs-demo', { title: 'Who pushed', head: 'who-pushed', author: 'versions[bot]', files: { 'a.md': 'a' } })
    for (const [i, more] of [{ login: 'octo-owner' }, {}, { login: 'versions[bot]', force: true }].entries()) await dev(`acme-dev/specs-demo/${made.number}/push`, { files: { 'a.md': `${i}` }, ...more })
    const activity = async (query: string, as: string) => fetch(`${gh.apiUrl}/repos/acme-dev/specs-demo/activity?ref=refs/heads/who-pushed${query}`, { headers: { authorization: `token ${as}` } })
    const reads = await token({ contents: 'read', metadata: 'read' })
    const all = (await (await activity('', reads)).json()) as Array<Record<string, any>>
    expect(all.map((m) => [m.activity_type, m.actor.login, m.actor.type])).toEqual([
      ['force_push', 'versions[bot]', 'Bot'], ['push', all[1]!.actor.login, 'User'], ['push', 'octo-owner', 'User'], ['push', 'versions[bot]', 'Bot'], ['branch_creation', 'versions[bot]', 'Bot'],
    ])
    for (const [i, m] of all.slice(0, -1).entries()) expect(m.before).toBe(all[i + 1]!.after)
    const first = await activity('&per_page=2', reads)
    expect(await first.json()).toEqual(all.slice(0, 2))
    const next = /<([^>]+)>; rel="next"/.exec(first.headers.get('link')!)![1]!
    expect(await (await fetch(next, { headers: { authorization: `token ${reads}` } })).json()).toEqual(all.slice(2, 4))
    expect((await activity('', await token({ metadata: 'read' }))).status).toBe(403)
  })

  it('tells of every branch when none is named, each change with a number of its own that stays', async () => {
    await dev('acme-dev/specs-demo', { title: 'One', head: 'many/one', author: 'versions[bot]', files: { 'a.md': 'a' } })
    const reads = await token({ contents: 'read', metadata: 'read' })
    const activity = async () => (await (await fetch(`${gh.apiUrl}/repos/acme-dev/specs-demo/activity?per_page=100`, { headers: { authorization: `token ${reads}` } })).json()) as Array<{ id: number; ref: string; after: string; timestamp: string }>
    const before = await activity()
    const { body: made } = await dev('acme-dev/specs-demo', { title: 'Two', head: 'many/two', author: 'versions[bot]', files: { 'b.md': 'b' } })
    const after = await activity()
    expect(after.map((m) => m.ref)).toEqual(expect.arrayContaining(['refs/heads/many/one', 'refs/heads/many/two']))
    expect(new Set(after.map((m) => m.id)).size).toBe(after.length)
    expect(after.map((m) => m.timestamp)).toEqual(after.map((m) => m.timestamp).toSorted().toReversed())
    expect(after.filter((m) => m.ref !== 'refs/heads/many/two').map((m) => m.after)).toEqual(before.map((m) => m.after))
    expect(made.number).toBeGreaterThan(0)
  })

  it('opens a pull request, making its head branch, and sends pull_request opened signed, with installation 1001', async () => {
    const res = await dev('acme-dev/specs-demo', { title: 'NEX-2 Implement the data models', head: 'nex-2-models', body: 'Closes NEX-2' })
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ number: expect.any(Number), status: 202 })
    expect(res.body.delivery).toBe(last().delivery)
    expect(last()).toMatchObject({ event: 'pull_request', signed: true })
    expect(last().body).toMatchObject({
      action: 'opened',
      number: res.body.number,
      installation: { id: 1001 },
      repository: { full_name: 'acme-dev/specs-demo' },
      pull_request: { number: res.body.number, title: 'NEX-2 Implement the data models', body: 'Closes NEX-2', state: 'open', draft: false, head: { ref: 'nex-2-models' }, base: { ref: 'main' } },
    })
    // the head branch exists in the bare repository now
    const branch = await fetch(`${gh.apiUrl}/repos/acme-dev/specs-demo/branches/nex-2-models`, { headers: { authorization: `token ${await token()}` } })
    expect(branch.status).toBe(200)
  })

  it('opens a draft, marks it ready, edits it, closes it, and merges another', async () => {
    const { body } = await dev('acme-dev/specs-demo', { title: 'Draft', head: 'nex-3-draft', draft: true })
    expect(last().body.pull_request).toMatchObject({ draft: true })
    await dev(`acme-dev/specs-demo/${body.number}/ready`, {})
    expect(last().body).toMatchObject({ action: 'ready_for_review', pull_request: { draft: false } })
    await dev(`acme-dev/specs-demo/${body.number}/edit`, { body: 'Now NEX-3' })
    expect(last().body).toMatchObject({ action: 'edited', pull_request: { body: 'Now NEX-3' } })
    await dev(`acme-dev/specs-demo/${body.number}/close`, {})
    expect(last().body).toMatchObject({ action: 'closed', pull_request: { state: 'closed', merged: false } })
    expect((await dev(`acme-dev/specs-demo/${body.number}/close`, {})).status).toBe(422)

    const other = await dev('acme-dev/specs-demo', { title: 'To merge', head: 'nex-4-merge' })
    await dev(`acme-dev/specs-demo/${other.body.number}/merge`, {})
    expect(last().body).toMatchObject({ action: 'closed', pull_request: { state: 'closed', merged: true } })
  })

  /** With a Git older than 2.50 it was neither: the fake passed `merge-tree` an option such a Git does not know. */
  it('says that a pull request conflicts with its base once the base changed the same lines', async () => {
    const changing = async (head: string, line: string) => {
      const { body } = await dev('acme-dev/specs-demo', { title: head, head })
      await dev(`acme-dev/specs-demo/${body.number}/push`, { files: { 'docs/regions.md': line } })
      return body.number as number
    }
    const mergeable = async (number: number) => {
      const res = await fetch(`${gh.apiUrl}/repos/acme-dev/specs-demo/pulls/${number}`, { headers: { authorization: `token ${await token()}` } })
      return ((await res.json()) as { mergeable: boolean; mergeable_state: string }).mergeable_state
    }
    const ours = await changing('nex-7-ours', 'eu-north\n')
    const theirs = await changing('nex-7-theirs', 'us-east\n')
    expect(await mergeable(ours)).toBe('clean')
    await dev(`acme-dev/specs-demo/${theirs}/merge`, {})
    expect(await mergeable(ours)).toBe('dirty')
  })

  it('sets the check rollup and sends check_suite naming the pull request', async () => {
    const { body } = await dev('acme-dev/specs-demo', { title: 'Checks', head: 'nex-5-checks' })
    await dev(`acme-dev/specs-demo/${body.number}/checks`, { conclusion: 'pending' })
    expect(last()).toMatchObject({ event: 'check_suite', body: { action: 'requested', installation: { id: 1001 }, check_suite: { conclusion: null, head_branch: 'nex-5-checks', pull_requests: [{ number: body.number }] } } })
    await dev(`acme-dev/specs-demo/${body.number}/checks`, { conclusion: 'failure' })
    expect(last().body).toMatchObject({ action: 'completed', check_suite: { conclusion: 'failure', status: 'completed' } })
    const runs = await fetch(`${gh.apiUrl}/repos/acme-dev/specs-demo/commits/${last().body.check_suite.head_sha}/check-runs`, { headers: { authorization: `token ${await token()}` } })
    expect(((await runs.json()) as { check_runs: { name: string; conclusion: string }[] }).check_runs).toMatchObject([{ name: 'ci', conclusion: 'failure' }])
    await dev(`acme-dev/specs-demo/${body.number}/checks`, { conclusion: 'success' })
    expect(last().body.check_suite.conclusion).toBe('success')
    expect((await dev(`acme-dev/specs-demo/${body.number}/checks`, { conclusion: 'maybe' })).status).toBe(400)
  })

  it('adds a review and sends pull_request_review submitted', async () => {
    const { body } = await dev('acme-dev/specs-demo', { title: 'Review', head: 'nex-6-review' })
    await dev(`acme-dev/specs-demo/${body.number}/reviews`, { state: 'APPROVED' })
    expect(last()).toMatchObject({ event: 'pull_request_review', body: { action: 'submitted', review: { state: 'approved' }, pull_request: { number: body.number }, installation: { id: 1001 } } })
    expect((await dev(`acme-dev/specs-demo/${body.number}/reviews`, { state: 'DISMISSED' })).status).toBe(400)
  })

  it('answers 502 with the change made when the webhook target refuses it', async () => {
    answer = 500
    const res = await dev('acme-dev/specs-demo', { title: 'Refused', head: 'nex-7-refused' })
    expect(res.status).toBe(502)
    expect(res.body).toMatchObject({ number: expect.any(Number), status: 500 })
  })

  it('refuses unknown repositories, numbers and routes, a missing title or head, and methods other than POST', async () => {
    expect((await dev('acme-dev/nope', { title: 'x', head: 'y' })).status).toBe(404)
    expect((await dev('acme-dev/specs-demo', { head: 'y' })).status).toBe(400)
    expect((await dev('acme-dev/specs-demo', { title: 'x' })).status).toBe(400)
    expect((await dev('acme-dev/specs-demo', { title: 'x', head: '../bad' })).status).toBe(422)
    expect((await dev('acme-dev/specs-demo/99999/ready', {})).status).toBe(404)
    expect((await dev('acme-dev/specs-demo/1/rebase', {})).status).toBe(404)
    expect((await dev('acme-dev/specs-demo', undefined, 'GET')).status).toBe(405)
    expect(received).toHaveLength(0)
  })
})

describe('issue comments of a pull request', () => {
  it('creates, lists and edits comments with pull requests write', async () => {
    const { body } = await dev('acme-dev/specs-demo', { title: 'Comments', head: 'nex-8-comments' })
    const t = await token()
    const api = (path: string, init: RequestInit = {}) => fetch(`${gh.apiUrl}/repos/acme-dev/specs-demo/${path}`, { ...init, headers: { authorization: `token ${t}`, accept: 'application/vnd.github+json', 'content-type': 'application/json' } })
    const created = await api(`issues/${body.number}/comments`, { method: 'POST', body: JSON.stringify({ body: '<!-- nexgile-specs-links -->\nNEX-8' }) })
    expect(created.status).toBe(201)
    const comment = (await created.json()) as { id: number; body: string; user: { login: string } }
    expect(comment.body).toContain('nexgile-specs-links')
    expect(comment.user.login).toBe('nexgile-dev[bot]')

    const listed = (await (await api(`issues/${body.number}/comments?per_page=100`)).json()) as { id: number }[]
    expect(listed.map((c) => c.id)).toEqual([comment.id])

    const edited = await api(`issues/comments/${comment.id}`, { method: 'PATCH', body: JSON.stringify({ body: '<!-- nexgile-specs-links -->\nNEX-8, NEX-9' }) })
    expect(edited.status).toBe(200)
    expect(((await edited.json()) as { body: string }).body).toContain('NEX-9')
    expect(((await (await api(`issues/${body.number}/comments`)).json()) as { body: string }[]).map((c) => c.body)).toEqual(['<!-- nexgile-specs-links -->\nNEX-8, NEX-9'])

    expect((await api(`issues/comments/987654321`, { method: 'PATCH', body: JSON.stringify({ body: 'x' }) })).status).toBe(404)
    expect((await api(`issues/${body.number}/comments`, { method: 'POST', body: JSON.stringify({ body: '' }) })).status).toBe(422)
    expect((await api(`issues/99999/comments`)).status).toBe(404)
  })

  it('refuses writes to a token with pull requests read only', async () => {
    const { body } = await dev('acme-dev/specs-demo', { title: 'Read only', head: 'nex-9-read' })
    const t = await token({ pull_requests: 'read', metadata: 'read' })
    const res = await fetch(`${gh.apiUrl}/repos/acme-dev/specs-demo/issues/${body.number}/comments`, { method: 'POST', headers: { authorization: `token ${t}`, 'content-type': 'application/json' }, body: JSON.stringify({ body: 'x' }) })
    expect(res.status).toBe(403)
    const list = await fetch(`${gh.apiUrl}/repos/acme-dev/specs-demo/issues/${body.number}/comments`, { headers: { authorization: `token ${t}` } })
    expect(list.status).toBe(200)
  })
})

describe('a delaying fault (status 0)', () => {
  it('waits delayMs, then answers as usual, for its number of requests', async () => {
    const t = await token()
    const graphql = () => fetch(`${gh.apiUrl}/graphql`, { method: 'POST', headers: { authorization: `token ${t}`, 'content-type': 'application/json' }, body: JSON.stringify({ query: '{ repository(owner: "acme-dev", name: "specs-demo") { nameWithOwner } }' }) })
    const remove = gh.fault({ path: '/graphql', status: 0, delayMs: 300, times: 1 })
    let started = performance.now()
    const slow = await graphql()
    expect(performance.now() - started).toBeGreaterThanOrEqual(290)
    expect(await slow.json()).toEqual({ data: { repository: { nameWithOwner: 'acme-dev/specs-demo' } } })
    started = performance.now()
    expect((await graphql()).status).toBe(200)
    expect(performance.now() - started).toBeLessThan(290)
    remove()
  })
})

describe('pull requests changed through the API', () => {
  const until = async (n: number) => {
    for (let i = 0; i < 100 && received.length < n; i++) await Bun.sleep(20)
    return received.map((r) => [r.event, r.body.action, r.body.pull_request.draft, r.body.pull_request.merged, r.signed])
  }
  const graphql = async (t: string, mutation: string, input: Record<string, unknown>) => {
    const res = await fetch(`${gh.apiUrl}/graphql`, {
      method: 'POST',
      headers: { authorization: `Bearer ${t}`, 'content-type': 'application/json' },
      body: JSON.stringify({ query: `mutation M($input: ${mutation[0]!.toUpperCase()}${mutation.slice(1)}Input!) { ${mutation}(input: $input) { pullRequest { number state } } }`, variables: { input } }),
    })
    const body = (await res.json()) as { data?: unknown; errors?: unknown }
    expect(body.errors).toBeUndefined()
  }

  it('send pull_request as on GitHub: opened, ready for review and merged, each once', async () => {
    const t = await token()
    const head = `api-${crypto.randomUUID().slice(0, 8)}`
    // makes the branch with a commit; its own pull request is closed at once
    const made = await dev('acme-dev/specs-demo', { title: 'Branch', head })
    await dev(`acme-dev/specs-demo/${made.body.number}/close`)
    received = []

    const res = await fetch(`${gh.apiUrl}/repos/acme-dev/specs-demo/pulls`, {
      method: 'POST', headers: { authorization: `Bearer ${t}` }, body: JSON.stringify({ title: 'By the API', head, base: 'main', draft: true }),
    })
    expect(res.status).toBe(201)
    const pull = (await res.json()) as { node_id: string; number: number }
    expect(await until(1)).toEqual([['pull_request', 'opened', true, false, true]])

    await graphql(t, 'markPullRequestReadyForReview', { pullRequestId: pull.node_id })
    await until(2)
    await graphql(t, 'mergePullRequest', { pullRequestId: pull.node_id })
    expect(await until(3)).toEqual([
      ['pull_request', 'opened', true, false, true],
      ['pull_request', 'ready_for_review', false, false, true],
      ['pull_request', 'closed', false, true, true],
    ])
    expect(last().body).toMatchObject({ number: pull.number, installation: { id: 1001 }, sender: { type: 'Bot' } })
  })

  it('sends nothing twice for a change made through _dev/pulls', async () => {
    const made = await dev('acme-dev/specs-demo', { title: 'By hand', head: `hand-${crypto.randomUUID().slice(0, 8)}` })
    await dev(`acme-dev/specs-demo/${made.body.number}/close`)
    const t = await token()
    await fetch(`${gh.apiUrl}/repos/acme-dev/specs-demo/pulls/${made.body.number}`, { method: 'PATCH', headers: { authorization: `Bearer ${t}` }, body: JSON.stringify({ title: 'Renamed' }) })
    await Bun.sleep(100)
    expect(received.map((r) => r.body.action)).toEqual(['opened', 'closed'])
  })
})
