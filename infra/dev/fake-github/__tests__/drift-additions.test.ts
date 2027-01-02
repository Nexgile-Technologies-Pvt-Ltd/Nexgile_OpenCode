/**
 * SAG-06 step 9: the fake's additions for drift checks. `refs/pull/<n>/head` follows the pull request's head (opened,
 * pushed to through `_dev/pulls/…/push`, pushed to through Git and then read); `GET …/pulls/:number` answers the
 * fields the drift job reads; `_dev/repos/…/visibility` sets `repository.private` of the webhooks; `_dev/pulls/…/rerequest`
 * sends `check_run.rerequested` for a check run on the head, naming the pull request.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { join } from 'node:path'
import { signAppJwt } from '../keys.ts'
import { git } from '../repos.ts'
import { startFakeGitHub, type FakeGitHub } from '../server.ts'

setDefaultTimeout(30_000)

interface Received {
  event: string
  body: Record<string, any>
}
let received: Received[] = []
let target: ReturnType<typeof Bun.serve>
let gh: FakeGitHub

beforeAll(async () => {
  target = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(req) {
      received.push({ event: req.headers.get('x-github-event') ?? '', body: JSON.parse(await req.text()) })
      return new Response('ok', { status: 202 })
    },
  })
  gh = await startFakeGitHub({ port: 0, webhookSecret: 'drift-additions-secret', webhookTarget: `http://127.0.0.1:${target.port}/api/v1/webhooks/github` })
})
afterAll(async () => {
  await gh.stop()
  target.stop(true)
})
beforeEach(() => {
  received = []
})

const post = async (path: string, body?: unknown) => {
  const res = await fetch(`${gh.apiUrl}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  return { status: res.status, body: (await res.json()) as Record<string, any> }
}
const last = () => received.at(-1)!
const bare = (fullName: string) => join(gh.gitRoot, `${fullName}.git`)
const revParse = (fullName: string, ref: string) => {
  const r = git(['rev-parse', '--verify', '--quiet', ref], { cwd: bare(fullName) })
  return r.code === 0 ? r.stdout.trim() : null
}

async function token(): Promise<string> {
  const jwt = signAppJwt(gh.privateKeyPem, { iss: gh.appId }, Math.floor(Date.now() / 1000))
  const res = await fetch(`${gh.apiUrl}/app/installations/1001/access_tokens`, { method: 'POST', headers: { authorization: `Bearer ${jwt}`, accept: 'application/vnd.github+json' } })
  expect(res.status).toBe(201)
  return ((await res.json()) as { token: string }).token
}

describe('refs/pull/<n>/head', () => {
  it('is written when a pull request is opened, at the head branch commit', async () => {
    const res = await post('/_dev/pulls/acme-dev/specs-demo', { title: 'NEX-4 Drift ref', head: 'nex-4-drift-ref' })
    expect(res.status).toBe(200)
    const n = res.body.number as number
    const head = revParse('acme-dev/specs-demo', 'refs/heads/nex-4-drift-ref')
    expect(head).toMatch(/^[0-9a-f]{40}$/)
    expect(revParse('acme-dev/specs-demo', `refs/pull/${n}/head`)).toBe(head)
  })

  it('follows a push through _dev/pulls/…/push, which commits the files and sends pull_request synchronize', async () => {
    const opened = await post('/_dev/pulls/acme-dev/specs-demo', { title: 'NEX-5 Drift push', head: 'nex-5-drift-push' })
    const n = opened.body.number as number
    const before = revParse('acme-dev/specs-demo', `refs/pull/${n}/head`)
    const pushed = await post(`/_dev/pulls/acme-dev/specs-demo/${n}/push`, { files: { 'src/drift.ts': 'export const drift = 1\n', 'README.md': null }, message: 'Add drift' })
    expect(pushed.status).toBe(200)
    const after = revParse('acme-dev/specs-demo', `refs/pull/${n}/head`)
    expect(after).not.toBe(before)
    expect(after).toBe(revParse('acme-dev/specs-demo', 'refs/heads/nex-5-drift-push'))
    expect(git(['show', `${after}:src/drift.ts`], { cwd: bare('acme-dev/specs-demo') }).stdout).toBe('export const drift = 1\n')
    expect(git(['cat-file', '-e', `${after}:README.md`], { cwd: bare('acme-dev/specs-demo') }).code).not.toBe(0)
    expect(git(['rev-parse', `${after}^`], { cwd: bare('acme-dev/specs-demo') }).stdout.trim()).toBe(before!)
    expect(last()).toMatchObject({ event: 'pull_request', body: { action: 'synchronize', number: n, pull_request: { head: { sha: after } } } })
  })

  it('says what GitHub says after a push with git, when it is told to, and commits nothing for it', async () => {
    const opened = await post('/_dev/pulls/acme-dev/specs-demo', { title: 'NEX-7 Pushed with git', head: 'nex-7-pushed' })
    const n = opened.body.number as number
    const head = revParse('acme-dev/specs-demo', 'refs/heads/nex-7-pushed')
    expect((await post(`/_dev/pulls/acme-dev/specs-demo/${n}/synchronize`, {})).status).toBe(200)
    expect(revParse('acme-dev/specs-demo', 'refs/heads/nex-7-pushed')).toBe(head)
    expect(last()).toMatchObject({ event: 'pull_request', body: { action: 'synchronize', number: n, pull_request: { head: { sha: head } } } })
    await post(`/_dev/pulls/acme-dev/specs-demo/${n}/close`, {})
    expect((await post(`/_dev/pulls/acme-dev/specs-demo/${n}/synchronize`, {})).status).toBe(422)
  })

  it('refuses a push that writes outside the repository, or to a closed pull request', async () => {
    const opened = await post('/_dev/pulls/acme-dev/specs-demo', { title: 'NEX-6 Drift bad push', head: 'nex-6-drift-bad' })
    const n = opened.body.number as number
    for (const path of ['../escape.txt', '.git/config', '/abs.txt', 'a//b.txt']) {
      const res = await post(`/_dev/pulls/acme-dev/specs-demo/${n}/push`, { files: { [path]: 'x' } })
      expect({ path, status: res.status }).toEqual({ path, status: 400 })
    }
    await post(`/_dev/pulls/acme-dev/specs-demo/${n}/close`)
    expect((await post(`/_dev/pulls/acme-dev/specs-demo/${n}/push`, { files: { 'a.txt': 'x' } })).status).toBe(422)
  })

  it('follows a push made through Git once the pull request is read', async () => {
    const opened = await post('/_dev/pulls/acme-dev/specs-demo', { title: 'NEX-7 Drift git push', head: 'nex-7-drift-git' })
    const n = opened.body.number as number
    const dir = bare('acme-dev/specs-demo')
    const parent = revParse('acme-dev/specs-demo', 'refs/heads/nex-7-drift-git')!
    const tree = git(['rev-parse', `${parent}^{tree}`], { cwd: dir }).stdout.trim()
    const env = { ...(process.env as Record<string, string>), GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@example.test', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@example.test' }
    const sha = git(['commit-tree', tree, '-p', parent, '-m', 'Moved by Git'], { cwd: dir, env }).stdout.trim()
    expect(git(['update-ref', 'refs/heads/nex-7-drift-git', sha], { cwd: dir }).code).toBe(0)
    const res = await fetch(`${gh.apiUrl}/repos/acme-dev/specs-demo/pulls/${n}`, { headers: { authorization: `token ${await token()}` } })
    expect(res.status).toBe(200)
    const pr = (await res.json()) as Record<string, any>
    expect(pr).toMatchObject({ number: n, draft: false, state: 'open', head: { ref: 'nex-7-drift-git', sha, repo: { full_name: 'acme-dev/specs-demo', private: true } }, base: { ref: 'main' } })
    expect(revParse('acme-dev/specs-demo', `refs/pull/${n}/head`)).toBe(sha)
  })
})

describe('_dev/repos/:owner/:repo/visibility', () => {
  it('makes a repository public and private again; webhooks carry repository.private', async () => {
    expect((await post('/_dev/repos/acme-dev/hello-world/visibility', { private: false })).body).toEqual({ repository: 'acme-dev/hello-world', private: false })
    await post('/_dev/pulls/acme-dev/hello-world', { title: 'NEX-8 Public', head: 'nex-8-public' })
    expect(last().body.repository).toMatchObject({ full_name: 'acme-dev/hello-world', private: false, visibility: 'public' })
    expect((await post('/_dev/repos/acme-dev/hello-world/visibility', { private: true })).body.private).toBe(true)
    await post('/_dev/pulls/acme-dev/hello-world', { title: 'NEX-9 Private', head: 'nex-9-private' })
    expect(last().body.repository).toMatchObject({ private: true, visibility: 'private' })
  })

  it('answers 400 without a boolean and 404 for an unknown repository', async () => {
    expect((await post('/_dev/repos/acme-dev/hello-world/visibility', { private: 'no' })).status).toBe(400)
    expect((await post('/_dev/repos/acme-dev/nope/visibility', { private: true })).status).toBe(404)
  })
})

describe('_dev/pulls/…/rerequest', () => {
  it("sends check_run rerequested for the head's Nexgile drift check, naming the pull request", async () => {
    const opened = await post('/_dev/pulls/acme-dev/specs-demo', { title: 'NEX-10 Rerequest', head: 'nex-10-rerequest' })
    const n = opened.body.number as number
    expect((await post(`/_dev/pulls/acme-dev/specs-demo/${n}/rerequest`)).status).toBe(404)
    const head = revParse('acme-dev/specs-demo', `refs/pull/${n}/head`)!
    const res = await fetch(`${gh.apiUrl}/repos/acme-dev/specs-demo/check-runs`, {
      method: 'POST',
      headers: { authorization: `token ${await token()}`, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Nexgile drift check', head_sha: head, status: 'completed', conclusion: 'neutral', external_id: '01a2273d-97a2-7000-9e62-0000000000e1' }),
    })
    expect(res.status).toBe(201)
    const run = (await res.json()) as { id: number }
    const sent = await post(`/_dev/pulls/acme-dev/specs-demo/${n}/rerequest`)
    expect(sent.status).toBe(200)
    expect(received.find((r) => r.body.action === 'rerequested')).toMatchObject({
      event: 'check_run',
      body: { action: 'rerequested', check_run: { id: run.id, name: 'Nexgile drift check', head_sha: head, external_id: '01a2273d-97a2-7000-9e62-0000000000e1', pull_requests: [{ number: n, base: { repo: { id: 4002 } } }] }, repository: { id: 4002 } },
    })
  })
})

describe('a check run that an App writes through the REST API', () => {
  const api = async (method: string, path: string, body: object) => {
    const res = await fetch(`${gh.apiUrl}/repos/acme-dev/specs-demo/${path}`, { method, headers: { authorization: `token ${await token()}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })
    return { status: res.status, body: (await res.json()) as { id: number } }
  }
  // news of the test before this one can arrive late
  const told = () => received.filter((r) => r.event === 'check_run' && r.body.check_run.name !== 'Nexgile drift check').map((r) => [r.body.action, r.body.check_run.name, r.body.check_run.pull_requests.map((p: { number: number }) => p.number)])
  const until = async (n: number) => {
    for (const end = Date.now() + 5_000; told().length < n && Date.now() < end; ) await Bun.sleep(5)
    await Bun.sleep(50)
  }

  it('is told to the App itself when it is made and when it ends, with the open pull request of its commit', async () => {
    const opened = await post('/_dev/pulls/acme-dev/specs-demo', { title: 'NEX-11 Told', head: 'nex-11-told' })
    const n = opened.body.number as number
    const head_sha = revParse('acme-dev/specs-demo', `refs/pull/${n}/head`)!
    const run = await api('POST', 'check-runs', { name: 'Slow check', head_sha, status: 'in_progress' })
    expect(run.status).toBe(201)
    await until(1)
    expect(told()).toEqual([['created', 'Slow check', [n]]])
    // new words on the page of a run that goes on are no news
    await api('PATCH', `check-runs/${run.body.id}`, { output: { title: 'Half', summary: 'Half of it' } })
    await api('PATCH', `check-runs/${run.body.id}`, { status: 'completed', conclusion: 'success' })
    await until(2)
    expect(told()).toEqual([['created', 'Slow check', [n]], ['completed', 'Slow check', [n]]])
    expect(last().body).toMatchObject({ check_run: { id: run.body.id, status: 'completed', conclusion: 'success', head_sha }, repository: { full_name: 'acme-dev/specs-demo' }, installation: { id: 1001 } })
    // over is over: what is written on it later is told to nobody
    await api('PATCH', `check-runs/${run.body.id}`, { conclusion: 'failure' })
    await api('POST', 'check-runs', { name: 'Quick check', head_sha, conclusion: 'neutral' })
    await until(4)
    expect(told().slice(2)).toEqual([['created', 'Quick check', [n]], ['completed', 'Quick check', [n]]])
  })

  it('of a pull request that is closed is told to nobody', async () => {
    const opened = await post('/_dev/pulls/acme-dev/specs-demo', { title: 'NEX-12 Closed', head: 'nex-12-closed' })
    const n = opened.body.number as number
    const head_sha = revParse('acme-dev/specs-demo', `refs/pull/${n}/head`)!
    await post(`/_dev/pulls/acme-dev/specs-demo/${n}/close`)
    expect((await api('POST', 'check-runs', { name: 'Late check', head_sha, conclusion: 'success' })).status).toBe(201)
    await until(1)
    expect(told()).toEqual([])
  })
})

describe('SYNC-6: a comment on a pull request and the commenter permission', () => {
  it('sends issue_comment created with the pull request, the commenter (a [bot] login as a bot), or as on an issue', async () => {
    const opened = await post('/_dev/pulls/acme-dev/hello-world', { title: 'Comment me', head: 'sync6-comment' })
    const n = opened.body.number as number
    const sent = await post(`/_dev/pulls/acme-dev/hello-world/${n}/comment`, { body: '/nexgile drift', login: 'acme-admin' })
    expect(sent.status).toBe(200)
    expect(last().event).toBe('issue_comment')
    expect(last().body).toMatchObject({ action: 'created', issue: { number: n, state: 'open', pull_request: { url: expect.stringContaining(`/pulls/${n}`) } }, comment: { body: '/nexgile drift', user: { login: 'acme-admin', type: 'User' } }, repository: { full_name: 'acme-dev/hello-world' } })
    expect(last().body.installation?.id).toBeGreaterThan(0)
    await post(`/_dev/pulls/acme-dev/hello-world/${n}/comment`, { body: 'hi', login: 'other-app[bot]' })
    expect(last().body.comment.user).toEqual({ login: 'other-app[bot]', id: 0, type: 'Bot' })
    await post(`/_dev/pulls/acme-dev/hello-world/${n}/comment`, { body: 'hi', onIssue: true })
    expect(last().body.issue.pull_request).toBeUndefined()
    expect((await post(`/_dev/pulls/acme-dev/hello-world/${n}/comment`, {})).status).toBe(400)
  })

  it('answers a role set by hand, none on a private repository otherwise, and 404 for an unknown login', async () => {
    const t = await token()
    const ask = async (login: string) => {
      const res = await fetch(`${gh.apiUrl}/repos/acme-dev/hello-world/collaborators/${login}/permission`, { headers: { authorization: `token ${t}` } })
      return { status: res.status, body: (await res.json()) as Record<string, any> }
    }
    expect(await ask('acme-editor')).toMatchObject({ status: 200, body: { permission: 'none', role_name: 'none', user: { login: 'acme-editor' } } })
    expect((await ask('nobody-here')).status).toBe(404)
    for (const [role, permission] of [['maintain', 'write'], ['triage', 'read'], ['admin', 'admin'], ['write', 'write'], ['read', 'read']] as const) {
      expect((await post('/_dev/repos/acme-dev/hello-world/collaborators', { login: 'acme-editor', role })).status).toBe(200)
      expect((await ask('acme-editor')).body).toMatchObject({ permission, role_name: role })
    }
    await post('/_dev/repos/acme-dev/hello-world/collaborators', { login: 'acme-editor', role: 'none' })
    expect((await ask('acme-editor')).body.permission).toBe('none')
    expect((await post('/_dev/repos/acme-dev/hello-world/collaborators', { login: 'acme-editor', role: 'owner' })).status).toBe(400)
  })
})
