/**
 * OPS-01 step 5: the fake GitHub, started the way every test starts it,
 * `startFakeGitHub({ port: 0, fixtures })`. The App JWT (App id and client id as `iss`, a key
 * that is not the App's, expiry), installation tokens and their expiry, pagination, the webhook
 * signature and the `push` payload, the user authorization, check runs, and Git over HTTP with
 * Basic auth (clone and push need `git`, present wherever the repository is checked out).
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { generateKeyPairSync } from 'node:crypto'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { signAppJwt } from '../keys.ts'
import { loadFixtures, type FakeGitHubFixtures } from '../fixtures.ts'
import { gitEnv } from '../repos.ts'
import { startFakeGitHub, type FakeGitHub } from '../server.ts'
import { verifySignature } from '../webhooks.ts'

// A fake started with fixtures builds their repositories with git, slow on Windows (DSK-06): the stateless-token test,
// 1.5 s there once, took over 5 s the next time
setDefaultTimeout(30_000)

let clock = Date.now()
let gh: FakeGitHub
const temps: string[] = []

beforeAll(async () => {
  gh = await startFakeGitHub({ port: 0, now: () => clock, webhookSecret: 'test-webhook-secret' })
})
afterAll(async () => {
  await gh.stop()
  for (const dir of temps) rmSync(dir, { recursive: true, force: true })
})
afterEach(() => { clock = Date.now() })

const nowSeconds = () => Math.floor(clock / 1000)
const jwt = (iss: string | number = gh.appId, claims: { iat?: number; exp?: number } = {}) => signAppJwt(gh.privateKeyPem, { iss, ...claims }, nowSeconds())
const api = (path: string, init: RequestInit & { token?: string; bearer?: string } = {}) => fetch(`${gh.apiUrl}${path}`, {
  ...init,
  headers: { accept: 'application/vnd.github+json', ...(init.token ? { authorization: `token ${init.token}` } : {}), ...(init.bearer ? { authorization: `Bearer ${init.bearer}` } : {}), ...(init.headers as Record<string, string> ?? {}) },
})
async function installationToken(id = 1001, body?: unknown): Promise<{ token: string; expires_at: string; permissions: Record<string, string>; repository_selection: string }> {
  const res = await api(`/app/installations/${id}/access_tokens`, { method: 'POST', bearer: jwt(), body: body ? JSON.stringify(body) : undefined })
  expect(res.status).toBe(201)
  return res.json() as never
}

const hasGit = spawnSync('git', ['--version']).status === 0

/** Git talking to the fake runs asynchronously: the fake answers on this process's event loop. */
function gitAsync(args: string[], opts: { cwd?: string; env?: Record<string, string> } = {}): Promise<{ status: number | null; stderr: string }> {
  return new Promise((done) => {
    const child = spawn('git', args, { cwd: opts.cwd, env: opts.env ?? gitEnv(), stdio: ['ignore', 'ignore', 'pipe'] })
    let stderr = ''
    child.stderr.on('data', (d: Buffer) => { stderr += d.toString() })
    child.on('close', status => done({ status, stderr }))
  })
}

describe('the App JWT', () => {
  it('is accepted with the App id or the client id as iss', async () => {
    for (const iss of [gh.appId, Number(gh.appId), gh.clientId]) {
      const res = await api('/app', { bearer: jwt(iss) })
      expect(res.status).toBe(200)
      expect(await res.json()).toMatchObject({ id: 100001, slug: 'nexgile-dev', client_id: 'Iv1.nexgiledev0001' })
    }
  })

  it('is refused when signed by another key, for another App, expired or too far ahead', async () => {
    const other = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs1', format: 'pem' }).toString()
    const cases: Array<[string, string]> = [
      [signAppJwt(other, { iss: gh.appId }, nowSeconds()), 'A JSON web token could not be decoded'],
      [jwt(999999), "'Issuer' claim ('iss') must be an Integer"],
      [jwt(gh.appId, { iat: nowSeconds() - 1200, exp: nowSeconds() - 600 }), "'Expiration time' claim ('exp') must be a numeric value"],
      [jwt(gh.appId, { exp: nowSeconds() + 3600 }), "'Expiration time' claim ('exp') is too far in the future"],
      ['not.a.jwt', 'A JSON web token could not be decoded'],
    ]
    for (const [token, message] of cases) {
      const res = await api('/app/installations/1001/access_tokens', { method: 'POST', bearer: token })
      expect(res.status).toBe(401)
      expect(((await res.json()) as { message: string }).message).toContain(message)
    }
    expect((await api('/app/installations/1001/access_tokens', { method: 'POST' })).status).toBe(401)
  })

  it('lists and reads installations; an unknown one is 404', async () => {
    const list = await (await api('/app/installations', { bearer: jwt() })).json() as Array<{ id: number; account: { login: string } }>
    expect(list.map(i => [i.id, i.account.login])).toEqual([[1001, 'acme-dev'], [1002, 'globex-dev'], [1003, 'acme-sandbox']])
    expect((await api('/app/installations/1001', { bearer: jwt() })).status).toBe(200)
    expect((await api('/app/installations/4242/access_tokens', { method: 'POST', bearer: jwt() })).status).toBe(404)
  })
})

describe('installation tokens', () => {
  it('returns a ghs_fake_ token that expires 60 minutes later', async () => {
    const t = await installationToken()
    expect(t.token).toMatch(/^ghs_fake_[0-9a-f]{36}$/)
    expect(Date.parse(t.expires_at) - clock).toBeGreaterThan(59 * 60_000)
    expect(Date.parse(t.expires_at) - clock).toBeLessThanOrEqual(60 * 60_000)
    expect(t.permissions).toMatchObject({ contents: 'write', pull_requests: 'write', checks: 'write', metadata: 'read' })
    expect(t.repository_selection).toBe('selected')
  })

  it('reads the installation repositories, paginated with a Link header', async () => {
    const { token } = await installationToken()
    const page1 = await api('/installation/repositories?per_page=1', { token })
    const body1 = await page1.json() as { total_count: number; repositories: Array<{ full_name: string; default_branch: string }> }
    expect(body1.total_count).toBe(3)
    expect(body1.repositories.map(r => r.full_name)).toEqual(['acme-dev/hello-world'])
    expect(page1.headers.get('link')).toContain('rel="next"')
    const next = /<([^>]+)>; rel="next"/.exec(page1.headers.get('link')!)![1]!
    const page2 = await (await fetch(next, { headers: { authorization: `token ${token}` } })).json() as typeof body1
    expect(page2.repositories.map(r => r.full_name)).toEqual(['acme-dev/specs-demo'])
    expect((await api('/installation/repositories?per_page=100', { token })).headers.get('link')).toBeNull()
  })

  it('can be limited to some repositories, and refuses one the installation cannot reach', async () => {
    const t = await installationToken(1001, { repositories: ['hello-world'] })
    const repos = await (await api('/installation/repositories', { token: t.token })).json() as { repositories: Array<{ full_name: string }> }
    expect(repos.repositories.map(r => r.full_name)).toEqual(['acme-dev/hello-world'])
    expect((await api('/repos/acme-dev/specs-demo', { token: t.token })).status).toBe(404)
    const refused = await api('/app/installations/1001/access_tokens', { method: 'POST', bearer: jwt(), body: JSON.stringify({ repositories: ['secret-repo'] }) })
    expect(refused.status).toBe(422)
  })

  it('gets 401 Bad credentials once expired, and for a wrong token', async () => {
    const { token } = await installationToken()
    expect((await api('/repos/acme-dev/hello-world', { token })).status).toBe(200)
    clock += 61 * 60_000
    const expired = await api('/repos/acme-dev/hello-world', { token })
    expect(expired.status).toBe(401)
    expect(await expired.json()).toMatchObject({ message: 'Bad credentials' })
    expect((await api('/repos/acme-dev/hello-world', { token: 'ghs_fake_wrong' })).status).toBe(401)
    expect((await api('/repos/acme-dev/hello-world')).status).toBe(401)
  })
})

describe('REST', () => {
  it('reads a repository with its default branch, its branches and the bot user', async () => {
    const { token } = await installationToken()
    expect(await (await api('/repos/acme-dev/hello-world', { token })).json()).toMatchObject({ full_name: 'acme-dev/hello-world', default_branch: 'main', private: true, permissions: { push: true, pull: true } })
    const branches = await (await api('/repos/acme-dev/hello-world/branches', { token })).json() as Array<{ name: string; commit: { sha: string } }>
    expect(branches.map(br => br.name)).toEqual(['main'])
    expect(branches[0]!.commit.sha).toMatch(/^[0-9a-f]{40}$/)
    expect(await (await api('/users/nexgile-dev%5Bbot%5D')).json()).toMatchObject({ login: 'nexgile-dev[bot]', id: 100001001, type: 'Bot' })
    expect(await (await api('/user', { token })).json()).toMatchObject({ login: 'nexgile-dev[bot]' })
    expect((await api('/users/nobody-here')).status).toBe(404)
  })

  it('opens pull requests in memory, numbered from 1, and refuses a second open one for the same head', async () => {
    const own = await startFakeGitHub({ port: 0 })
    try {
      const t = await (await fetch(`${own.apiUrl}/app/installations/1001/access_tokens`, { method: 'POST', headers: { authorization: `Bearer ${signAppJwt(own.privateKeyPem, { iss: own.appId })}` } })).json() as { token: string }
      const post = (body: unknown) => fetch(`${own.apiUrl}/repos/acme-dev/hello-world/pulls`, { method: 'POST', headers: { authorization: `token ${t.token}` }, body: JSON.stringify(body) })
      expect((await post({ title: 'x', head: 'no-such-branch', base: 'main' })).status).toBe(422)
      // A branch is needed: make one in the bare repository directly.
      spawnSync('git', ['branch', 'feature', 'main'], { cwd: join(own.gitRoot, 'acme-dev/hello-world.git'), env: gitEnv() })
      const created = await post({ title: 'Fix greet', body: 'Greets the world', head: 'feature', base: 'main' })
      expect(created.status).toBe(201)
      expect(await created.json()).toMatchObject({ number: 1, state: 'open', title: 'Fix greet', head: { ref: 'feature' }, base: { ref: 'main' }, user: { login: 'nexgile-dev[bot]' } })
      const again = await post({ title: 'Fix greet', head: 'feature', base: 'main' })
      expect(again.status).toBe(422)
      expect(JSON.stringify(await again.json())).toContain('A pull request already exists for acme-dev:feature.')
      const list = await (await fetch(`${own.apiUrl}/repos/acme-dev/hello-world/pulls?state=all&head=acme-dev:feature`, { headers: { authorization: `token ${t.token}` } })).json() as Array<{ number: number }>
      expect(list.map(p => p.number)).toEqual([1])
      // One pull request by number, as GitHub's single-PR read, with what the list leaves to it
      const one = await fetch(`${own.apiUrl}/repos/acme-dev/hello-world/pulls/1`, { headers: { authorization: `token ${t.token}` } })
      expect(one.status).toBe(200)
      expect(await one.json()).toMatchObject({ number: 1, state: 'open', title: 'Fix greet', body: 'Greets the world', merged: false, mergeable: true, mergeable_state: 'clean', comments: 0, review_comments: 0, url: `${own.apiUrl}/repos/acme-dev/hello-world/pulls/1` })
      const v3 = await (await fetch(`${own.apiUrl}/api/v3/repos/acme-dev/hello-world/pulls/1`, { headers: { authorization: `token ${t.token}` } })).json() as { url: string }
      expect(v3.url).toBe(`${own.apiUrl}/api/v3/repos/acme-dev/hello-world/pulls/1`)
      for (const n of ['2', '0', '01', 'abc', '1.5']) {
        expect({ n, status: (await fetch(`${own.apiUrl}/repos/acme-dev/hello-world/pulls/${n}`, { headers: { authorization: `token ${t.token}` } })).status }).toEqual({ n, status: 404 })
      }
      // the event of one pull request: the one `number` names, else the newest
      expect(own.webhookPayload('pull_request.closed', { number: 1 })).toMatchObject({ action: 'closed', number: 1 })
      expect(() => own.webhookPayload('pull_request.closed', { number: 99 })).toThrow('acme-dev/hello-world has no pull request 99')
      expect((await fetch(`${own.apiUrl}/repos/acme-dev/hello-world/pulls/1`)).status).toBe(401)
      expect((await fetch(`${own.apiUrl}/repos/acme-dev/no-such-repo/pulls/1`, { headers: { authorization: `token ${t.token}` } })).status).toBe(404)
    } finally {
      await own.stop()
    }
  })

  it('answers the API root with its URL templates, at / and at /api/v3/ (with a token there), and refuses a wrong token', async () => {
    const { token } = await installationToken()
    const root = await api('/', { token })
    expect(root.status).toBe(200)
    expect(root.headers.get('x-oauth-scopes')).toBeNull()
    expect(await root.json()).toEqual({ current_user_url: `${gh.apiUrl}/user`, repository_url: `${gh.apiUrl}/repos/{owner}/{repo}`, user_url: `${gh.apiUrl}/users/{user}` })
    expect((await api('/')).status).toBe(200)
    const v3 = await api('/api/v3/', { token })
    expect(v3.status).toBe(200)
    expect(await v3.json()).toMatchObject({ current_user_url: `${gh.apiUrl}/api/v3/user` })
    expect((await api('/api/v3')).status).toBe(401)
    expect((await api('/api/v3/', { token: 'ghs_fake_wrong' })).status).toBe(401)
    expect((await api('/', { token: 'ghs_fake_wrong' })).status).toBe(401)
    expect((await api('/', { method: 'POST', token })).status).toBe(404)
  })

  it('keeps check runs, and reads them and the combined status by ref', async () => {
    const { token } = await installationToken()
    const created = await api('/repos/acme-dev/hello-world/check-runs', { method: 'POST', token, body: JSON.stringify({ name: 'Nexgile review', head_sha: 'main', status: 'in_progress' }) })
    expect(created.status).toBe(201)
    const run = await created.json() as { id: number; head_sha: string; status: string }
    expect(run.status).toBe('in_progress')
    const done = await (await api(`/repos/acme-dev/hello-world/check-runs/${run.id}`, { method: 'PATCH', token, body: JSON.stringify({ conclusion: 'failure', output: { title: 'Two findings', summary: 's' } }) })).json()
    expect(done).toMatchObject({ status: 'completed', conclusion: 'failure', output: { title: 'Two findings' } })
    const byRef = await (await api('/repos/acme-dev/hello-world/commits/main/check-runs', { token })).json() as { total_count: number; check_runs: Array<{ name: string; conclusion: string }> }
    expect(byRef.check_runs.find(c => c.name === 'Nexgile review')?.conclusion).toBe('failure')
    expect(await (await api('/repos/acme-dev/hello-world/commits/main/status', { token })).json()).toMatchObject({ state: 'pending', total_count: 0, sha: run.head_sha })
    expect(gh.state.checkRuns.some(c => c.id === run.id)).toBe(true)
    // The App has statuses read only (PLT-05 step 1), so its token cannot post one, as on GitHub.
    const status = await api(`/repos/acme-dev/hello-world/statuses/${run.head_sha}`, { method: 'POST', token, body: JSON.stringify({ state: 'success', context: 'ci' }) })
    expect(status.status).toBe(403)
  })
})

describe('user authorization', () => {
  it('trades a code from the authorize page for a ghu_fake_ token that lists installations 1001 and 1003', async () => {
    const authorize = await fetch(`${gh.apiUrl}/login/oauth/authorize?client_id=${gh.clientId}&state=s1&login=acme-editor&redirect_uri=${encodeURIComponent('http://localhost:5180/cb')}`, { redirect: 'manual' })
    expect(authorize.status).toBe(302)
    const back = new URL(authorize.headers.get('location')!)
    expect(back.origin + back.pathname).toBe('http://localhost:5180/cb')
    expect(back.searchParams.get('state')).toBe('s1')
    const code = back.searchParams.get('code')!
    const trade = (c: string, secret = gh.clientSecret) => fetch(`${gh.apiUrl}/login/oauth/access_token`, { method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/json' }, body: JSON.stringify({ client_id: gh.clientId, client_secret: secret, code: c }) })
    expect(await (await trade(code, 'wrong')).json()).toMatchObject({ error: 'incorrect_client_credentials' })
    const token = (await (await trade(code)).json() as { access_token: string }).access_token
    expect(token).toMatch(/^ghu_fake_/)
    expect(await (await trade(code)).json()).toMatchObject({ error: 'bad_verification_code' })
    expect(await (await api('/user', { token })).json()).toMatchObject({ login: 'acme-editor', email: 'editor@acme.test' })
    const inst = await (await api('/user/installations', { token })).json() as { total_count: number; installations: Array<{ id: number }> }
    expect(inst.installations.map(i => i.id)).toEqual([1001, 1003])
  })

  it('the install page sends the person back at once with a code, the installation, setup_action and the state (PLT-05)', async () => {
    const own = await startFakeGitHub({ port: 0, callbackUrl: 'http://localhost:5180/api/v1/git/github/callback' })
    try {
      const page = (q: string) => fetch(`${own.webUrl}/apps/${own.appSlug}/installations/new?${q}`, { redirect: 'manual' })
      const res = await page('state=abc&installation=1003&user=acme-admin')
      expect(res.status).toBe(302)
      const back = new URL(res.headers.get('location')!)
      expect(back.origin + back.pathname).toBe('http://localhost:5180/api/v1/git/github/callback')
      expect([back.searchParams.get('installation_id'), back.searchParams.get('setup_action'), back.searchParams.get('state')]).toEqual(['1003', 'install', 'abc'])
      const trade = await (await fetch(`${own.apiUrl}/login/oauth/access_token`, { method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/json' }, body: JSON.stringify({ client_id: own.clientId, client_secret: own.clientSecret, code: back.searchParams.get('code') }) })).json() as { access_token: string }
      expect(await (await fetch(`${own.apiUrl}/user`, { headers: { authorization: `token ${trade.access_token}` } })).json()).toMatchObject({ login: 'acme-admin' })
      // Defaults: the first person; no state when none was given. Without `installation` the answer is WEB-04's
      // install page (install-page.test.ts).
      const plain = new URL((await page('installation=1001')).headers.get('location')!)
      expect([plain.searchParams.get('installation_id'), plain.searchParams.has('state')]).toEqual(['1001', false])
      expect((await page('')).status).toBe(200)
      expect((await page('installation=999')).status).toBe(400)
      expect((await page('user=nobody')).status).toBe(400)
      expect((await fetch(`${own.webUrl}/apps/other-app/installations/new`, { redirect: 'manual' })).status).toBe(404)
    } finally {
      await own.stop()
    }
  })
})

describe('PLT-05 additions', () => {
  it('narrows a token to the requested permissions (plus metadata read) and refuses more than the installation has', async () => {
    const t = await installationToken(1001, { repositories: ['hello-world'], permissions: { checks: 'write', contents: 'read' } })
    expect(t.permissions).toEqual({ checks: 'write', contents: 'read', metadata: 'read' })
    const tooMuch = await api('/app/installations/1001/access_tokens', { method: 'POST', bearer: jwt(), body: JSON.stringify({ permissions: { workflows: 'write' } }) })
    expect(tooMuch.status).toBe(422)
    const writeOnRead = await api('/app/installations/1001/access_tokens', { method: 'POST', bearer: jwt(), body: JSON.stringify({ permissions: { statuses: 'write' } }) })
    expect(writeOnRead.status).toBe(422)
    // A read-only checks token cannot post a check run.
    const read = await installationToken(1001, { permissions: { checks: 'read' } })
    expect((await api('/repos/acme-dev/hello-world/check-runs', { method: 'POST', token: read.token, body: JSON.stringify({ name: 'x', head_sha: 'main' }) })).status).toBe(403)
  })

  it('hands out stateless ghs_<app id>_<JWT-like> tokens with statelessTokens: true', async () => {
    const own = await startFakeGitHub({ port: 0, fixtures: { ...loadFixtures(), statelessTokens: true } })
    try {
      const res = await fetch(`${own.apiUrl}/app/installations/1001/access_tokens`, { method: 'POST', headers: { authorization: `Bearer ${signAppJwt(own.privateKeyPem, { iss: own.clientId })}` } })
      const { token } = await res.json() as { token: string }
      expect(token).toMatch(new RegExp(`^ghs_${own.appId}_[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+$`))
      expect((await fetch(`${own.apiUrl}/installation/repositories`, { headers: { authorization: `token ${token}` } })).status).toBe(200)
    } finally {
      await own.stop()
    }
  })

  it('answers with a planned fault the given number of times, then normally', async () => {
    const remove = gh.fault({ method: 'GET', path: '/app/installations/1001', status: 403, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1999999999' }, body: { message: 'API rate limit exceeded' }, times: 2 })
    for (let i = 0; i < 2; i++) {
      const res = await api('/app/installations/1001', { bearer: jwt() })
      expect([res.status, res.headers.get('x-ratelimit-remaining')]).toEqual([403, '0'])
    }
    expect((await api('/app/installations/1001', { bearer: jwt() })).status).toBe(200)
    remove()
    const always = gh.fault({ method: 'POST', path: /^\/login\/oauth\/access_token$/, status: 500 })
    expect((await fetch(`${gh.apiUrl}/login/oauth/access_token`, { method: 'POST' })).status).toBe(500)
    expect((await fetch(`${gh.apiUrl}/login/oauth/access_token`, { method: 'POST' })).status).toBe(500)
    always()
    expect((await fetch(`${gh.apiUrl}/login/oauth/access_token`, { method: 'POST' })).status).toBe(200)
  })

  it('with lazyRepos builds a fixture repository on its first Git use only', async () => {
    const fixtures = loadFixtures()
    const own = await startFakeGitHub({ port: 0, lazyRepos: true, fixtures })
    try {
      const dir = join(own.gitRoot, 'acme-dev/hello-world.git')
      expect(spawnSync('test', ['-d', dir]).status).not.toBe(0)
      const t = await (await fetch(`${own.apiUrl}/app/installations/1001/access_tokens`, { method: 'POST', headers: { authorization: `Bearer ${signAppJwt(own.privateKeyPem, { iss: own.appId })}` } })).json() as { token: string }
      const branches = await (await fetch(`${own.apiUrl}/repos/acme-dev/hello-world/branches`, { headers: { authorization: `token ${t.token}` } })).json() as Array<{ name: string }>
      expect(branches.map(b => b.name)).toEqual(['main'])
      expect(spawnSync('test', ['-d', dir]).status).toBe(0)
      // Git over HTTP builds one too, when it is the first use (the dev token script's ls-remote)
      const specs = join(own.gitRoot, 'acme-dev/specs-demo.git')
      expect(spawnSync('test', ['-d', specs]).status).not.toBe(0)
      const p = Bun.spawn(['git', 'ls-remote', `${own.webUrl.replace('://', `://x-access-token:${t.token}@`)}/acme-dev/specs-demo.git`], { env: { ...process.env, GIT_TERMINAL_PROMPT: '0' }, stdout: 'pipe', stderr: 'pipe' })
      const [code, out] = await Promise.all([p.exited, new Response(p.stdout).text()])
      expect(code).toBe(0)
      expect(out).toContain('refs/heads/main')
      expect(spawnSync('test', ['-d', specs]).status).toBe(0)
    } finally {
      await own.stop()
    }
  })
})

describe('webhooks', () => {
  it('signs the body with the webhook secret (X-Hub-Signature-256) and sends GitHub headers', async () => {
    const received: Array<{ headers: Headers; body: string }> = []
    const target = Bun.serve({ port: 0, hostname: '127.0.0.1', async fetch(req) { received.push({ headers: req.headers, body: await req.text() }); return new Response('ok') } })
    const own = await startFakeGitHub({ port: 0, webhookTarget: `http://127.0.0.1:${target.port}/hook`, webhookSecret: 'shh' })
    try {
      const res = await fetch(`${own.apiUrl}/_dev/webhooks/installation.created`, { method: 'POST' })
      expect(res.status).toBe(200)
      const [delivery] = received
      expect(delivery!.headers.get('x-github-event')).toBe('installation')
      expect(delivery!.headers.get('x-github-delivery')).toMatch(/^[0-9a-f-]{36}$/)
      expect(verifySignature('shh', delivery!.body, delivery!.headers.get('x-hub-signature-256'))).toBe(true)
      expect(verifySignature('other', delivery!.body, delivery!.headers.get('x-hub-signature-256'))).toBe(false)
      expect(JSON.parse(delivery!.body)).toMatchObject({ action: 'created', installation: { id: 1001, account: { login: 'acme-dev' } }, repositories: [{ full_name: 'acme-dev/hello-world' }, { full_name: 'acme-dev/specs-demo' }, { full_name: 'acme-dev/poisoned' }] })
      expect(own.deliveries.at(-1)).toMatchObject({ event: 'installation', status: 200 })
    } finally {
      await own.stop()
      target.stop(true)
    }
  })

  it('builds the push payload from the newest commit of the default branch', () => {
    const push = gh.webhookPayload('push') as { ref: string; before: string; after: string; repository: { full_name: string }; commits: Array<{ id: string; message: string }>; installation: { id: number } }
    const sha = gh.state.sha('acme-dev/hello-world', 'main')
    expect(push).toMatchObject({ ref: 'refs/heads/main', after: sha, repository: { full_name: 'acme-dev/hello-world' }, installation: { id: 1001 } })
    expect(push.before).toBe('0000000000000000000000000000000000000000')
    expect(push.commits.map(c => c.id)).toEqual([sha!])
    expect((gh.webhookPayload('push', { repo: 'acme-dev/specs-demo' }) as { repository: { full_name: string } }).repository.full_name).toBe('acme-dev/specs-demo')
    expect(() => gh.webhookPayload('push', { repo: 'acme-dev/none' })).toThrow('unknown repository acme-dev/none')
    // RPO-14: a push to another branch, the one that makes it, and the one that deletes it
    const sha7 = 'a'.repeat(40)
    expect(gh.webhookPayload('push', { branch: 'main', before: '0'.repeat(40) })).toMatchObject({ ref: 'refs/heads/main', created: true, deleted: false, after: sha })
    expect(gh.webhookPayload('push', { branch: 'release/5', before: sha7 })).toMatchObject({ ref: 'refs/heads/release/5', before: sha7, after: '0'.repeat(40), created: false, deleted: true, commits: [], head_commit: null })
    expect(() => gh.webhookPayload('push', { branch: 'release/5' })).toThrow('acme-dev/hello-world has no commit on release/5')
    expect(() => gh.webhookPayload('check_suite.requested')).toThrow('no default payload for check_suite.requested')
  })

  it('answers 502 naming the target when it cannot be reached', async () => {
    const port = await freePort()
    const own = await startFakeGitHub({ port: 0, webhookTarget: `http://127.0.0.1:${port}/hook` })
    try {
      const res = await fetch(`${own.apiUrl}/_dev/webhooks/ping`, { method: 'POST' })
      expect(res.status).toBe(502)
      expect(((await res.json()) as { error: string }).error).toBeTruthy()
    } finally {
      await own.stop()
    }
  })

  // browser tests that run beside each other send theirs at the same time
  it('two at once: each sender reads what became of its own', async () => {
    const arrived = Promise.withResolvers<void>()
    const second = Promise.withResolvers<void>()
    const target = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      async fetch(req) {
        if (req.headers.get('x-github-event') === 'push') {
          arrived.resolve()
          await second.promise
          return new Response('the push', { status: 202 })
        }
        // answered after the push is
        second.resolve()
        await Bun.sleep(200)
        return new Response('the ping')
      },
    })
    const own = await startFakeGitHub({ port: 0, webhookTarget: `http://127.0.0.1:${target.port}/hook` })
    try {
      const send = async (event: string) => (await fetch(`${own.apiUrl}/_dev/webhooks/${event}`, { method: 'POST' })).json() as Promise<{ event: string; delivery: string; status: number | null; response: string }>
      const push = send('push')
      await arrived.promise
      const ping = send('ping')
      const both = await Promise.all([push, ping])
      expect(both.map(({ event, status, response }) => ({ event, status, response }))).toEqual([{ event: 'push', status: 202, response: 'the push' }, { event: 'ping', status: 200, response: 'the ping' }])
      expect(both[0]!.delivery).not.toBe(both[1]!.delivery)
    } finally {
      await own.stop()
      target.stop(true)
    }
  })
})

describe.skipIf(!hasGit)('Git over HTTP', () => {
  const clone = (url: string, dir: string) => gitAsync(['clone', '-q', url, dir])
  // The pushed branch goes again: the REST test lists the repository's branches, and a random order
  // (`bun test --randomize`) can put it after this one (DSK-13)
  afterEach(() => {
    spawnSync('git', ['update-ref', '-d', 'refs/heads/agent/fix-greet'], { cwd: gh.state.gitDir('acme-dev/hello-world') })
  })

  it('clones with x-access-token and pushes a new branch; 401 without, with a wrong or an expired token', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'fake-github-clone-'))
    temps.push(dir)
    const { token } = await installationToken()
    const host = gh.apiUrl.replace('http://', '')
    const ok = await clone(`http://x-access-token:${token}@${host}/git/acme-dev/hello-world.git`, join(dir, 'a'))
    expect(ok.stderr).toBe('')
    expect(ok.status).toBe(0)
    // GitHub's own path works too.
    expect((await clone(`http://x-access-token:${token}@${host}/acme-dev/specs-demo.git`, join(dir, 'b'))).status).toBe(0)
    const work = join(dir, 'a')
    const env = gitEnv({ GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@acme.test', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@acme.test' })
    spawnSync('git', ['checkout', '-q', '-b', 'agent/fix-greet'], { cwd: work, env })
    writeFileSync(join(work, 'NOTE.md'), 'pushed from the test\n')
    spawnSync('git', ['add', 'NOTE.md'], { cwd: work, env })
    spawnSync('git', ['commit', '-q', '-m', 'Add a note'], { cwd: work, env })
    const push = await gitAsync(['push', '-q', 'origin', 'agent/fix-greet'], { cwd: work, env })
    expect(push.stderr).toBe('')
    expect(push.status).toBe(0)
    expect(gh.state.branches('acme-dev/hello-world').map(b => b.name)).toContain('agent/fix-greet')

    const refused = (url: string) => fetch(url)
    expect((await refused(`${gh.apiUrl}/git/acme-dev/hello-world.git/info/refs?service=git-upload-pack`)).status).toBe(401)
    const basic = (t: string) => ({ authorization: `Basic ${Buffer.from(`x-access-token:${t}`).toString('base64')}` })
    expect((await fetch(`${gh.apiUrl}/git/acme-dev/hello-world.git/info/refs?service=git-upload-pack`, { headers: basic('ghs_fake_wrong') })).status).toBe(401)
    expect((await fetch(`${gh.apiUrl}/git/acme-dev/hello-world.git/info/refs?service=git-upload-pack`, { headers: basic(token) })).status).toBe(200)
    clock += 61 * 60_000
    expect((await fetch(`${gh.apiUrl}/git/acme-dev/hello-world.git/info/refs?service=git-upload-pack`, { headers: basic(token) })).status).toBe(401)
    const expired = await clone(`http://x-access-token:${token}@${host}/git/acme-dev/hello-world.git`, join(dir, 'c'))
    expect(expired.status).not.toBe(0)
    expect(expired.stderr).toContain('Invalid username or token')
  })

  it('refuses a push with a token that may only read', async () => {
    const readOnly: FakeGitHubFixtures = { ...loadFixtures(), installations: [{ ...loadFixtures().installations[0]!, permissions: { contents: 'read', metadata: 'read' } }] }
    const own = await startFakeGitHub({ port: 0, fixtures: readOnly })
    try {
      const t = await (await fetch(`${own.apiUrl}/app/installations/1001/access_tokens`, { method: 'POST', headers: { authorization: `Bearer ${signAppJwt(own.privateKeyPem, { iss: own.appId })}` } })).json() as { token: string }
      const basic = { authorization: `Basic ${Buffer.from(`x-access-token:${t.token}`).toString('base64')}` }
      expect((await fetch(`${own.apiUrl}/git/acme-dev/hello-world.git/info/refs?service=git-upload-pack`, { headers: basic })).status).toBe(200)
      expect((await fetch(`${own.apiUrl}/git/acme-dev/hello-world.git/info/refs?service=git-receive-pack`, { headers: basic })).status).toBe(403)
    } finally {
      await own.stop()
    }
  })
})

describe('without openssl', () => {
  it('keeps the HTTPS listener off, and /healthz says why', async () => {
    // A PATH with git and bun but no openssl. Off Windows: links to the two in a folder of their own (the folders
    // they are in usually hold openssl too). On Windows: Git's cmd folder and Bun's own, which hold no openssl.exe.
    // The git.exe found on the runner's PATH is in Git's ucrt64\bin, which has openssl.exe beside it, and Git's
    // cmd\git.exe is a launcher that does not work as a copy.
    let pathDirs: string[]
    let bun = process.execPath
    if (process.platform === 'win32') {
      const git = Bun.which('git') ?? ''
      const gitRoot = /^(.*?[\\/]Git)[\\/]/i.exec(git)?.[1] ?? join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Git')
      const gitDir = [join(gitRoot, 'cmd'), dirname(git)].find(dir => existsSync(join(dir, 'git.exe')) && !existsSync(join(dir, 'openssl.exe')))
      expect(gitDir, `a folder with git.exe and no openssl.exe, next to ${git}`).toBeDefined()
      pathDirs = [gitDir!, dirname(process.execPath)]
      expect(pathDirs.filter(dir => existsSync(join(dir, 'openssl.exe')))).toEqual([])
    } else {
      const bin = mkdtempSync(join(tmpdir(), 'fake-github-noopenssl-'))
      temps.push(bin)
      for (const tool of ['git', 'bun']) {
        const found = spawnSync('sh', ['-c', `command -v ${tool}`], { encoding: 'utf8' }).stdout.trim()
        if (found) symlinkSync(found, join(bin, tool))
      }
      pathDirs = [bin]
      bun = join(bin, 'bun')
    }
    const env: Record<string, string | undefined> = Object.fromEntries(Object.entries(gitEnv()).filter(([name]) => name.toUpperCase() !== 'PATH'))
    env.PATH = pathDirs.join(delimiter)
    const script = `import { startFakeGitHub } from ${JSON.stringify(join(import.meta.dir, '..', 'server.ts'))}
const g = await startFakeGitHub({ port: 0, tlsPort: 0 })
const health = await (await fetch(g.apiUrl + '/healthz')).json()
console.log(JSON.stringify({ ghHost: g.ghHost ?? null, caFile: g.caFile ?? null, tlsError: g.tlsError, health }))
await g.stop()`
    const out = await new Promise<string>((done) => {
      const child = spawn(bun, ['-e', script], { env, stdio: ['ignore', 'pipe', 'pipe'] })
      let text = ''
      child.stdout.on('data', (d: Buffer) => { text += d.toString() })
      child.stderr.on('data', (d: Buffer) => { text += d.toString() })
      child.on('close', () => done(text))
    })
    expect(JSON.parse(out.trim().split('\n').at(-1)!)).toEqual({ ghHost: null, caFile: null, tlsError: 'openssl is not installed', health: { ok: true, tls: false, tlsError: 'openssl is not installed' } })
  }, 30_000)
})

describe('a test in another package', () => {
  it('gets its own server on a free port with its own fixtures, and stop() frees the port', async () => {
    const fixtures: FakeGitHubFixtures = {
      app: { ...loadFixtures().app, id: 555, slug: 'other-app', clientId: 'Iv1.other' },
      users: [{ login: 'pat', id: 9, name: 'Pat', email: 'pat@example.test' }],
      accounts: [{ login: 'pat-org', id: 10, type: 'Organization' }],
      installations: [{ id: 77, account: 'pat-org', repositorySelection: 'all', repositories: [] }],
      repositories: [{ fullName: 'pat-org/empty', id: 11, private: false, defaultBranch: 'trunk' }],
    }
    const own = await startFakeGitHub({ port: 0, fixtures })
    expect(own.port).not.toBe(gh.port)
    expect(own.appSlug).toBe('other-app')
    const t = await (await fetch(`${own.apiUrl}/app/installations/77/access_tokens`, { method: 'POST', headers: { authorization: `Bearer ${signAppJwt(own.privateKeyPem, { iss: 555 })}` } })).json() as { token: string }
    const repos = await (await fetch(`${own.apiUrl}/installation/repositories`, { headers: { authorization: `token ${t.token}` } })).json() as { repositories: Array<{ full_name: string; default_branch: string }> }
    expect(repos.repositories).toMatchObject([{ full_name: 'pat-org/empty', default_branch: 'trunk' }])
    const port = own.port
    await own.stop()
    expect(await canListen(port)).toBe(true)
  })
})

function freePort(): Promise<number> {
  return new Promise((resolvePromise) => {
    const s = createServer()
    s.listen(0, '127.0.0.1', () => { const p = (s.address() as { port: number }).port; s.close(() => resolvePromise(p)) })
  })
}

function canListen(port: number): Promise<boolean> {
  return new Promise((resolvePromise) => {
    const s = createServer()
    s.once('error', () => resolvePromise(false))
    s.listen(port, '127.0.0.1', () => s.close(() => resolvePromise(true)))
  })
}
