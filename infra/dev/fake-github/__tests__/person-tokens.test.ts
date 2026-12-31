/**
 * PRQ-6: a person's access at the made-up GitHub is as strict as at the real one: a code with PKCE works once and for who has the
 * verifier, a refresh ends the pair before it, a token reaches only what the App and the person both reach, one that was narrowed
 * reaches its repository only, an organisation with SAML SSO refuses it, and what the person takes back works nowhere.
 */
import { afterEach, beforeEach, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { git, gitEnv } from '../repos.ts'
import { startFakeGitHub, type FakeGitHub } from '../server.ts'

setDefaultTimeout(30_000)

const REPO = 'acme-dev/specs-demo'
const VERIFIER = 'v'.repeat(43)
const CHALLENGE = createHash('sha256').update(VERIFIER).digest('base64url')
let gh: FakeGitHub

beforeEach(async () => void (gh = await startFakeGitHub({ port: 0 })))
afterEach(() => gh.stop())

type Pair = { access_token: string; refresh_token: string; expires_in: number; refresh_token_expires_in: number; error?: string }
const send = (path: string, method: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(`${gh.apiUrl}${path}`, { method, headers: { accept: 'application/json', 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) })
const trade = async (body: Record<string, string>) => (await (await send('/login/oauth/access_token', 'POST', { client_id: gh.clientId, client_secret: gh.clientSecret, ...body })).json()) as Pair
const asApp = { authorization: `Basic ${btoa('')}` }
const appSays = (what: string, method: string, body: unknown) => send(`/applications/${gh.clientId}/${what}`, method, body, { authorization: `Basic ${btoa(`${gh.clientId}:${gh.clientSecret}`)}` })
const get = (path: string, token: string) => fetch(`${gh.apiUrl}${path}`, { headers: { authorization: `Bearer ${token}` } })

async function codeOf(login: string): Promise<string> {
  const q = new URLSearchParams({ client_id: gh.clientId, state: 's', login, redirect_uri: 'http://localhost:5180/cb', code_challenge: CHALLENGE, code_challenge_method: 'S256' })
  const res = await fetch(`${gh.apiUrl}/login/oauth/authorize?${q}`, { redirect: 'manual' })
  return new URL(res.headers.get('location')!).searchParams.get('code')!
}
const signIn = async (login: string) => trade({ code: await codeOf(login), code_verifier: VERIFIER })

/** What `git push` says: its exit code. The server is in this process, so nothing may block it. */
async function push(token: string, branch: string): Promise<number> {
  const dir = mkdtempSync(join(tmpdir(), 'person-push-'))
  try {
    const url = `${gh.webUrl.replace('://', `://x-access-token:${token}@`)}/${REPO}.git`
    git(['init', '-q', dir])
    git(['-c', 'user.name=T', '-c', 'user.email=t@acme.test', 'commit', '-q', '--allow-empty', '-m', 'one'], { cwd: dir })
    return await Bun.spawn(['git', 'push', '-q', url, `HEAD:refs/heads/${branch}`], { cwd: dir, env: gitEnv(), stdout: 'ignore', stderr: 'ignore' }).exited
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

describe("a person's access", () => {
  it('a code with PKCE is for who has the verifier, and works once', async () => {
    expect(await trade({ code: await codeOf('acme-editor') })).toMatchObject({ error: 'bad_verification_code' })
    expect(await trade({ code: await codeOf('acme-editor'), code_verifier: 'w'.repeat(43) })).toMatchObject({ error: 'bad_verification_code' })
    const code = await codeOf('acme-editor')
    expect(await trade({ code, code_verifier: VERIFIER })).toMatchObject({ expires_in: 28_800, refresh_token_expires_in: 15_897_600 })
    expect(await trade({ code, code_verifier: VERIFIER })).toMatchObject({ error: 'bad_verification_code' })
  })

  it('a refresh ends both tokens of the pair before it', async () => {
    const first = await signIn('acme-editor')
    const second = await trade({ grant_type: 'refresh_token', refresh_token: first.refresh_token })
    expect((await get('/user', first.access_token)).status).toBe(401)
    expect((await get('/user', second.access_token)).status).toBe(200)
    expect(await trade({ grant_type: 'refresh_token', refresh_token: first.refresh_token })).toMatchObject({ error: 'bad_refresh_token' })
  })

  it('pushes only where the person may write; a narrowed one reaches its repository, and only with what it was given', async () => {
    const { access_token: token } = await signIn('acme-editor')
    expect(await push(token, 'may')).toBe(0)
    await send(`/_dev/repos/${REPO}/collaborators`, 'POST', { login: 'acme-editor', role: 'read' })
    expect(await push(token, 'may-not')).not.toBe(0)
    await send(`/_dev/repos/${REPO}/collaborators`, 'POST', { login: 'acme-editor', role: 'write' })

    const narrowed = (await (await appSays('token/scoped', 'POST', { access_token: token, target: 'acme-dev', repositories: ['specs-demo'], permissions: { contents: 'read', metadata: 'read' } })).json()) as { token: string }
    expect(await push(narrowed.token, 'only-reads')).not.toBe(0)
    expect((await get(`/repos/${REPO}`, narrowed.token)).status).toBe(200)
    expect((await appSays('token/scoped', 'POST', { access_token: narrowed.token, target: 'acme-dev' })).status).toBe(422)
    expect((await appSays('token/scoped', 'POST', { access_token: token, target: 'acme-dev', repositories: ['no-such'] })).status).toBe(422)
    expect((await appSays('token/scoped', 'POST', { access_token: token, target: 'acme-dev', permissions: { organization_administration: 'write' } })).status).toBe(422)
  })

  it('an organisation that wants SAML SSO refuses it and says where to sign in, until the person allowed it again', async () => {
    const before = await signIn('acme-editor')
    await Bun.sleep(5)
    await send('/_dev/accounts/acme-dev/saml', 'POST', { enforced: true })
    const refused = await get(`/repos/${REPO}`, before.access_token)
    expect(refused.status).toBe(403)
    expect(refused.headers.get('x-github-sso')).toStartWith('required; url=')
    expect(await push(before.access_token, 'sso')).not.toBe(0)
    await Bun.sleep(5)
    expect((await get(`/repos/${REPO}`, (await signIn('acme-editor')).access_token)).status).toBe(200)
  })

  it('what the App gives back, or the person takes back, works nowhere; and only the App may', async () => {
    const one = await signIn('acme-editor')
    const two = await signIn('acme-editor')
    expect((await send(`/applications/${gh.clientId}/token`, 'DELETE', { access_token: one.access_token }, asApp)).status).toBe(401)
    expect((await appSays('token', 'DELETE', { access_token: one.access_token })).status).toBe(204)
    expect((await get('/user', one.access_token)).status).toBe(401)
    expect((await get('/user', two.access_token)).status).toBe(200)
    await send('/_dev/people/acme-editor', 'POST', { revoked: true })
    expect((await get('/user', two.access_token)).status).toBe(401)
    expect(await trade({ grant_type: 'refresh_token', refresh_token: two.refresh_token })).toMatchObject({ error: 'bad_refresh_token' })
  })

  it('a private address is null, and a renamed account keeps its number', async () => {
    const { access_token: token } = await signIn('acme-editor')
    const before = (await (await get('/user', token)).json()) as { id: number }
    await send('/_dev/people/acme-editor', 'POST', { emailIsPrivate: true, login: 'acme-renamed', name: 'Jürgen Müller-Ødegård' })
    expect(await (await get('/user', token)).json()).toMatchObject({ id: before.id, login: 'acme-renamed', name: 'Jürgen Müller-Ødegård', email: null })
  })
})
