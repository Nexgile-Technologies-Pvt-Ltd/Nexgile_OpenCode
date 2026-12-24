/**
 * WEB-04 step 10: the fake GitHub's install page. Without `installation`, `GET /apps/:slug/installations/new` shows
 * a page (account and repositories); Install makes a new installation with copies of the chosen repositories and
 * redirects exactly as PLT-05's immediate redirect does, which stays unchanged with `installation`.
 */
import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadFixtures } from '../fixtures.ts'
import { accountLoginProblem, escapeHtml, installRedirectUrl, renderInstallPage } from '../install-page.ts'
import { signAppJwt } from '../keys.ts'
import { startFakeGitHub, type FakeGitHub } from '../server.ts'

// The fake GitHub builds its fixture repositories with git, which is slow on Windows: beforeAll passed 5 s there (DSK-06)
setDefaultTimeout(30_000)

const CALLBACK = 'http://localhost:5180/api/v1/git/github/callback'
const hasGit = spawnSync('git', ['--version']).status === 0
let gh: FakeGitHub
let dataDir: string

beforeAll(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'fake-github-install-'))
  gh = await startFakeGitHub({ port: 0, dataDir, callbackUrl: CALLBACK })
})
afterAll(async () => {
  await gh.stop()
  rmSync(dataDir, { recursive: true, force: true })
})

const pageUrl = (g: FakeGitHub, q = '') => `${g.webUrl}/apps/${g.appSlug}/installations/new${q ? `?${q}` : ''}`
const getPage = (g: FakeGitHub, q = '') => fetch(pageUrl(g, q), { redirect: 'manual' })
function install(g: FakeGitHub, fields: { account?: string; repository?: string[]; state?: string; user?: string }) {
  const body = new URLSearchParams()
  if (fields.state !== undefined) body.set('state', fields.state)
  if (fields.user !== undefined) body.set('user', fields.user)
  if (fields.account !== undefined) body.set('account', fields.account)
  for (const r of fields.repository ?? []) body.append('repository', r)
  return fetch(pageUrl(g), { method: 'POST', body, headers: { 'content-type': 'application/x-www-form-urlencoded' }, redirect: 'manual' })
}
const jwt = (g: FakeGitHub) => signAppJwt(g.privateKeyPem, { iss: g.appId })
async function userToken(g: FakeGitHub, code: string): Promise<string> {
  const res = await fetch(`${g.apiUrl}/login/oauth/access_token`, { method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/json' }, body: JSON.stringify({ client_id: g.clientId, client_secret: g.clientSecret, code }) })
  return ((await res.json()) as { access_token: string }).access_token
}
async function installationToken(g: FakeGitHub, id: number): Promise<string> {
  const res = await fetch(`${g.apiUrl}/app/installations/${id}/access_tokens`, { method: 'POST', headers: { authorization: `Bearer ${jwt(g)}` }, body: '{}' })
  expect(res.status).toBe(201)
  return ((await res.json()) as { token: string }).token
}
async function repositoriesOf(g: FakeGitHub, id: number): Promise<string[]> {
  const res = await fetch(`${g.apiUrl}/installation/repositories`, { headers: { authorization: `token ${await installationToken(g, id)}` } })
  return ((await res.json()) as { repositories: Array<{ full_name: string }> }).repositories.map(r => r.full_name).sort()
}
async function lsRemote(g: FakeGitHub, token: string, repo: string): Promise<{ code: number; out: string }> {
  // async: the server answering the clone runs in this process
  const p = Bun.spawn(['git', 'ls-remote', `${g.webUrl.replace('://', `://x-access-token:${token}@`)}/${repo}.git`], { env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' }, stdout: 'pipe', stderr: 'pipe' })
  const [code, out] = await Promise.all([p.exited, new Response(p.stdout).text()])
  return { code, out }
}
const location = (res: Response) => new URL(res.headers.get('location')!)

describe('the page', () => {
  it('without `installation` the answer is the HTML page: account, the fixture repositories, the state kept, no script', async () => {
    const res = await getPage(gh, 'state=abc123&user=acme-admin')
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toStartWith('text/html')
    expect(res.headers.get('content-security-policy')).toContain("default-src 'none'")
    expect(res.headers.get('content-security-policy')).not.toContain('script-src')
    const html = await res.text()
    expect(html).toContain('<title>Install Nexgile Dev (fake GitHub)</title>')
    expect(html).not.toMatch(/<script/i)
    expect(html).not.toMatch(/\son[a-z]+=/i)
    expect(html).toMatch(/name="account" value="e2e-[0-9a-f]{6}"/)
    expect(html).toContain('<input type="hidden" name="state" value="abc123">')
    expect(html).toContain('<input type="hidden" name="user" value="acme-admin">')
    expect(html).toContain(`<form method="post" action="/apps/${gh.appSlug}/installations/new">`)
    // The fixture repositories, one per name; those with content are chosen by default.
    expect(html).toMatch(/value="acme-dev\/hello-world" checked>/)
    expect(html).toMatch(/value="acme-dev\/specs-demo" checked>/)
    expect(html).toMatch(/value="acme-sandbox\/sandbox">/)
  })

  it('suggests a different account each time', async () => {
    const accounts = await Promise.all([1, 2, 3].map(async () => /name="account" value="(e2e-[0-9a-f]{6})"/.exec(await (await getPage(gh)).text())![1]))
    expect(new Set(accounts).size).toBe(3)
  })

  it('`installation=1003` still redirects at once with no page, as PLT-05 expects', async () => {
    const res = await getPage(gh, 'state=s1&installation=1003&user=acme-admin')
    expect(res.status).toBe(302)
    const back = location(res)
    expect(back.origin + back.pathname).toBe(CALLBACK)
    expect([back.searchParams.get('installation_id'), back.searchParams.get('setup_action'), back.searchParams.get('state')]).toEqual(['1003', 'install', 's1'])
    expect(back.searchParams.get('code')).toMatch(/^[0-9a-f]{32}$/)
  })

  it('another App slug is a 404, for the page and for Install', async () => {
    expect((await fetch(`${gh.webUrl}/apps/other-app/installations/new`, { redirect: 'manual' })).status).toBe(404)
    expect((await fetch(`${gh.webUrl}/apps/other-app/installations/new`, { method: 'POST', body: 'account=x&repository=acme-dev/hello-world', redirect: 'manual' })).status).toBe(404)
  })
})

describe('Install', () => {
  it('redirects to the callback with code, installation_id, setup_action=install and the same state; the code is for the person who installed', async () => {
    const res = await install(gh, { account: 'e2e-aaa001', repository: ['acme-dev/hello-world', 'acme-dev/specs-demo'], state: 'st-1', user: 'acme-editor' })
    expect(res.status).toBe(302)
    const back = location(res)
    expect(back.origin + back.pathname).toBe(CALLBACK)
    expect([...back.searchParams.keys()].sort()).toEqual(['code', 'installation_id', 'setup_action', 'state'])
    expect([back.searchParams.get('setup_action'), back.searchParams.get('state')]).toEqual(['install', 'st-1'])
    const id = Number(back.searchParams.get('installation_id'))
    expect(id).toBeGreaterThanOrEqual(2001)

    // The new installation is listed for a user token, with its account
    const token = await userToken(gh, back.searchParams.get('code')!)
    const me = await (await fetch(`${gh.apiUrl}/user`, { headers: { authorization: `token ${token}` } })).json() as { login: string }
    expect(me.login).toBe('acme-editor')
    const list = await (await fetch(`${gh.apiUrl}/user/installations`, { headers: { authorization: `token ${token}` } })).json() as { installations: Array<{ id: number; account: { login: string; type: string } }> }
    expect(list.installations.find(i => i.id === id)?.account).toMatchObject({ login: 'e2e-aaa001', type: 'Organization' })
    // The App sees it, and its repositories are the copies
    const inst = await (await fetch(`${gh.apiUrl}/app/installations/${id}`, { headers: { authorization: `Bearer ${jwt(gh)}` } })).json() as { account: { login: string }; repository_selection: string }
    expect([inst.account.login, inst.repository_selection]).toEqual(['e2e-aaa001', 'selected'])
    expect(await repositoriesOf(gh, id)).toEqual(['e2e-aaa001/hello-world', 'e2e-aaa001/specs-demo'])
    const repo = await (await fetch(`${gh.apiUrl}/repos/e2e-aaa001/hello-world`, { headers: { authorization: `token ${await installationToken(gh, id)}` } })).json() as { default_branch: string; private: boolean; id: number }
    expect([repo.default_branch, repo.private]).toEqual(['main', true])
    expect(repo.id).toBeGreaterThan(5000)
    expect(existsSync(join(gh.gitRoot, 'e2e-aaa001', 'hello-world.git'))).toBe(true)
  })

  it.skipIf(!hasGit)('the copy clones with the new installation\'s token and has the fixture\'s commit; the token does not reach the fixture repository', async () => {
    const res = await install(gh, { account: 'e2e-aaa002', repository: ['acme-dev/hello-world'] })
    const id = Number(location(res).searchParams.get('installation_id'))
    const token = await installationToken(gh, id)
    const copy = await lsRemote(gh, token, 'e2e-aaa002/hello-world')
    expect(copy.code).toBe(0)
    const original = spawnSync('git', ['rev-parse', 'refs/heads/main'], { cwd: gh.state.gitDir('acme-dev/hello-world'), encoding: 'utf8' }).stdout.trim()
    expect(copy.out).toContain(`${original}\trefs/heads/main`)
    expect((await lsRemote(gh, token, 'acme-dev/hello-world')).code).not.toBe(0)
  })

  it('a second install makes a different id; the defaults are the first person and no state', async () => {
    const first = location(await install(gh, { account: 'e2e-bbb001', repository: ['acme-dev/specs-demo'] }))
    const second = location(await install(gh, { account: 'e2e-bbb002', repository: ['acme-dev/specs-demo'] }))
    expect(first.searchParams.get('installation_id')).not.toBe(second.searchParams.get('installation_id'))
    expect(second.searchParams.has('state')).toBe(false)
    const token = await userToken(gh, second.searchParams.get('code')!)
    expect(await (await fetch(`${gh.apiUrl}/user`, { headers: { authorization: `token ${token}` } })).json()).toMatchObject({ login: 'acme-owner' })
  })

  it('installing again on an account the page made keeps its id, answers setup_action=update and changes its repositories', async () => {
    const first = location(await install(gh, { account: 'e2e-ccc001', repository: ['acme-dev/hello-world'] }))
    const id = first.searchParams.get('installation_id')
    const again = location(await install(gh, { account: 'E2E-CCC001', repository: ['acme-dev/specs-demo', 'acme-sandbox/sandbox'] }))
    expect([again.searchParams.get('installation_id'), again.searchParams.get('setup_action')]).toEqual([id, 'update'])
    expect(await repositoriesOf(gh, Number(id))).toEqual(['e2e-ccc001/sandbox', 'e2e-ccc001/specs-demo'])
  })

  it('refuses bad input with the page again (400), the choices kept and every value escaped', async () => {
    const cases: Array<[Parameters<typeof install>[1], string]> = [
      [{ account: '<b>x</b>', repository: ['acme-dev/hello-world'] }, 'only letters, digits and single hyphens'],
      [{ account: '-start', repository: ['acme-dev/hello-world'] }, 'cannot start or end with a hyphen'],
      [{ account: 'a--b', repository: ['acme-dev/hello-world'] }, 'single hyphens'],
      [{ account: '../acme-dev', repository: ['acme-dev/hello-world'] }, 'only letters'],
      [{ account: 'x'.repeat(40), repository: ['acme-dev/hello-world'] }, 'at most 39 characters'],
      [{ account: '', repository: ['acme-dev/hello-world'] }, 'Enter an account name.'],
      [{ account: 'e2e-ddd001', repository: [] }, 'Choose at least one repository.'],
      [{ account: 'e2e-ddd001', repository: ['acme-dev/nope'] }, 'Choose repositories from the list.'],
      [{ account: 'acme-dev', repository: ['acme-dev/hello-world'] }, 'acme-dev is an account of the fixtures'],
      [{ account: 'Acme-Owner', repository: ['acme-dev/hello-world'] }, 'is an account of the fixtures'],
    ]
    const before = (await (await fetch(`${gh.apiUrl}/app/installations?per_page=100`, { headers: { authorization: `Bearer ${jwt(gh)}` } })).json() as unknown[]).length
    for (const [fields, message] of cases) {
      const res = await install(gh, { ...fields, state: '"><script>alert(1)</script>' })
      expect(res.status).toBe(400)
      const html = await res.text()
      expect(html).toContain(escapeHtml(message).slice(0, 20))
      expect(html).toContain('role="alert"')
      expect(html).not.toContain('<script>')
      expect(html).toContain('value="&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;"')
      if (fields.account === '<b>x</b>') {
        expect(html).toContain('value="&lt;b&gt;x&lt;/b&gt;"')
        expect(html).not.toContain('<b>x</b>')
      }
      if (fields.repository?.length === 1 && fields.repository[0] === 'acme-dev/hello-world') {
        expect(html).toMatch(/value="acme-dev\/hello-world" checked>/)
        expect(html).toMatch(/value="acme-dev\/specs-demo">/)
      }
    }
    const after = (await (await fetch(`${gh.apiUrl}/app/installations?per_page=100`, { headers: { authorization: `Bearer ${jwt(gh)}` } })).json() as unknown[]).length
    expect(after).toBe(before)
    // Nothing was written outside the git root for the path-like name
    expect(existsSync(join(gh.gitRoot, '..', 'acme-dev'))).toBe(false)
  })
})

describe('across a restart', () => {
  it('an installation made on the page comes back when the fake starts again on the same data folder', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'fake-github-restart-'))
    try {
      const fixtures = loadFixtures()
      const one = await startFakeGitHub({ port: 0, dataDir: dir, callbackUrl: CALLBACK, fixtures })
      const id = Number(location(await install(one, { account: 'e2e-eee001', repository: ['acme-dev/hello-world', 'acme-dev/specs-demo'] })).searchParams.get('installation_id'))
      await one.stop()
      // the caller's fixtures object is not changed by the install
      expect(fixtures.installations.map(i => i.id)).toEqual([1001, 1002, 1003])
      expect(JSON.parse(readFileSync(join(dir, 'fake-github', 'installs.json'), 'utf8')).installations.map((i: { id: number }) => i.id)).toEqual([id])

      const two = await startFakeGitHub({ port: 0, dataDir: dir, callbackUrl: CALLBACK })
      try {
        expect(await repositoriesOf(two, id)).toEqual(['e2e-eee001/hello-world', 'e2e-eee001/specs-demo'])
        // the next one gets a new id, and the same account is still the page's (an update, not a refusal)
        const next = location(await install(two, { account: 'e2e-eee002', repository: ['acme-dev/hello-world'] }))
        expect(Number(next.searchParams.get('installation_id'))).toBe(id + 1)
        expect(location(await install(two, { account: 'e2e-eee001', repository: ['acme-dev/hello-world'] })).searchParams.get('setup_action')).toBe('update')
      } finally {
        await two.stop()
      }
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('a pull request, the numbers and the token that opened it come back', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'fake-github-restart-'))
    const start = () => startFakeGitHub({ port: 0, dataDir: dir, callbackUrl: CALLBACK })
    try {
      const one = await start()
      const token = one.state.createInstallationToken(1001).token
      const ask = async (gh: typeof one, method: string, path: string, body?: unknown) => {
        const res = await fetch(`${gh.apiUrl}/repos/acme-dev/hello-world/${path}`, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) })
        return { status: res.status, body: await res.json() as { number: number; title: string; sha: string; tree: { sha: string }; commit: { sha: string } } }
      }
      const main = (await ask(one, 'GET', 'branches/main')).body.commit.sha
      const tree = (await ask(one, 'GET', `git/commits/${main}`)).body.tree.sha
      const commit = await ask(one, 'POST', 'git/commits', { message: 'Kept', tree, parents: [main] })
      await ask(one, 'POST', 'git/refs', { ref: 'refs/heads/kept', sha: commit.body.sha })
      const opened = await ask(one, 'POST', 'pulls', { title: 'Kept', head: 'kept', base: 'main' })
      await one.stop()

      const two = await start()
      try {
        expect(await ask(two, 'GET', `pulls/${opened.body.number}`)).toMatchObject({ status: 200, body: { title: 'Kept' } })
        // the same branch has its pull request, and the next one has the next number
        expect((await ask(two, 'POST', 'pulls', { title: 'Again', head: 'kept', base: 'main' })).status).toBe(422)
        await ask(two, 'PATCH', `pulls/${opened.body.number}`, { state: 'closed' })
        expect((await ask(two, 'POST', 'pulls', { title: 'Next', head: 'kept', base: 'main' })).body.number).toBe(opened.body.number + 1)
      } finally {
        await two.stop()
      }
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('helpers', () => {
  it('installRedirectUrl keeps the callback\'s own query and leaves out an empty state', () => {
    const url = new URL(installRedirectUrl('http://localhost:5180/cb?x=1', { code: 'c', installationId: 7, setupAction: 'update', state: null }))
    expect([...url.searchParams.entries()]).toEqual([['x', '1'], ['code', 'c'], ['installation_id', '7'], ['setup_action', 'update']])
  })

  it('accountLoginProblem follows GitHub\'s login rule', () => {
    for (const ok of ['a', 'e2e-0a1b2c', 'A1-b2-C3', 'x'.repeat(39)]) expect(accountLoginProblem(ok)).toBeNull()
    for (const bad of ['', '-a', 'a-', 'a--b', 'a_b', 'a.b', 'a b', 'ä', 'x'.repeat(40)]) expect(accountLoginProblem(bad)).not.toBeNull()
  })

  it('renderInstallPage escapes the App name, descriptions and the action', () => {
    const html = renderInstallPage({ appName: '<i>App</i>', action: '/a"b', state: null, user: null, account: 'e2e', repositories: [{ fullName: 'o/r', name: 'r', description: '<img src=x onerror=alert(1)>', checked: true }] })
    expect(html).not.toContain('<i>App</i>')
    expect(html).not.toContain('<img')
    expect(html).toContain('action="/a&quot;b"')
    expect(html).not.toContain('name="state"')
  })
})
