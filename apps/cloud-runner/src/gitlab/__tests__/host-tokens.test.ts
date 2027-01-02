/**
 * RUN-19 step 1: the GitLab and generic tokens the runner keeps from `git-credentials`. Matching by host, protocol,
 * sub-path and repository (GitLab's names case-insensitive, a generic server's exact); two connections on one host;
 * an expired token and a connection PLT-06 marked invalid; when the entries are read again (15 minutes, a token about
 * to expire, a new connected repository, `invalidate()`), one request at a time, the backoff and what a failure keeps;
 * the hosts change hook; no token in a log line. RPO-3.3, RPO-4: Azure DevOps' and Bitbucket's names and addresses, and a sign-in that Microsoft
 * did not answer.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { GitCredentialsResponse, GitTokenCredential } from '@nexgile/platform-client/internal'
import type { PlainHttp } from '../../github/plain-http.ts'
import { clearSecretValues, setLogWriters } from '../../log.ts'
import { PlatformApiError, type PlatformApi } from '../../platform-api.ts'
import { GitHostTokens, HOST_TOKENS_UNAVAILABLE_MESSAGE, hostTokenOf, isHostTokenCredential, MAX_BACKOFF_MS, pathSegments, REFUSED_AGAIN_MS, webPortsOf, type HostToken } from '../host-tokens.ts'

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

const MIN = 60_000

/** The `git.host_tokens` lines written (`<time> <LEVEL> <event> <json>`), parsed, with their level. */
function hostTokenLines(): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = []
  for (const l of lines) {
    const m = /^\S+ (\w+)\s+git\.host_tokens (\{.*\})$/.exec(l)
    if (m) out.push({ ...(JSON.parse(m[2]!) as Record<string, unknown>), level: m[1]!.toLowerCase() })
  }
  return out
}
const GL_TOKEN = `gl-test-token-${'a'.repeat(24)}`
const GL_TOKEN_2 = `gl-test-token-${'b'.repeat(24)}`
const GENERIC_TOKEN = `generic-test-token-${'c'.repeat(16)}`

function gitlab(extra: Partial<GitTokenCredential> = {}): GitTokenCredential {
  return {
    provider: 'gitlab',
    host: 'gitlab.example.com',
    username: 'nexgile',
    token: GL_TOKEN,
    expiresAt: null,
    repositories: ['Acme/Platform/API'],
    baseUrl: 'https://gitlab.example.com',
    scopes: ['api', 'read_repository', 'write_repository'],
    ...extra,
  }
}

/** A fake platform API whose `git-credentials` answers `answer(n)`; counts the calls. */
function fakeApi(answer: (n: number) => Promise<GitCredentialsResponse> | GitCredentialsResponse) {
  let calls = 0
  const api: PlatformApi = {
    baseUrl: 'http://platform.test',
    async call(req) {
      calls++
      expect(req.route).toBe('git-credentials')
      const value = await answer(calls)
      return (req.schema ? req.schema.parse(value) : value) as never
    },
  }
  return { api, calls: () => calls }
}

function tokens(answer: (n: number) => Promise<GitCredentialsResponse> | GitCredentialsResponse, opts: { allowHttp?: PlainHttp; onHostsChanged?: (e: readonly HostToken[]) => void } = {}) {
  let now = Date.parse('2026-12-04T10:00:00Z')
  const fake = fakeApi(answer)
  const t = new GitHostTokens({ api: fake.api, sessionToken: () => 'nrs_session', allowHttp: opts.allowHttp ?? false, now: () => now, random: () => 1, onHostsChanged: opts.onHostsChanged })
  return { t, calls: fake.calls, advance: (ms: number) => { now += ms }, now: () => now }
}

const AZ_TOKEN = `az-test-token-${'d'.repeat(24)}`
const AZ_TOKEN_2 = `az-test-token-${'e'.repeat(24)}`

function azure(extra: Partial<GitTokenCredential> = {}): GitTokenCredential {
  return {
    provider: 'azure_devops',
    host: 'dev.azure.com',
    username: 'nexgile',
    token: AZ_TOKEN,
    expiresAt: null,
    repositories: ['contoso/Rückgaben & Zahlung/Web Shop', 'contoso/Tools/Tools'],
    baseUrl: 'https://dev.azure.com/contoso',
    authScheme: 'bearer',
    ...extra,
  }
}

const BB_TOKEN = `bb-test-token-${'f'.repeat(24)}`
const BB_TOKEN_2 = `bb-test-token-${'g'.repeat(24)}`

function bitbucket(extra: Partial<GitTokenCredential> = {}): GitTokenCredential {
  return {
    provider: 'bitbucket',
    host: 'bitbucket.org',
    username: 'x-token-auth',
    token: BB_TOKEN,
    expiresAt: null,
    repositories: ['contoso/Shop'],
    baseUrl: 'https://bitbucket.org/contoso',
    authScheme: 'bearer',
    ...extra,
  }
}
const bitbucketServer = (extra: Partial<GitTokenCredential> = {}) => bitbucket({ host: 'code.example.com:8443', baseUrl: 'https://code.example.com:8443/bitbucket', repositories: ['PAY/shop', '~ada/notes'], ...extra })

describe('webPortsOf (#1839)', () => {
  test('the ports a remote of the connection can have: its own, and the one of the address people use', () => {
    // the local stack's made-up GitLab, beside a made-up GitHub on the same host name and port 4110
    expect(webPortsOf(hostTokenOf(gitlab({ host: 'host.docker.internal:4111', baseUrl: 'http://host.docker.internal:4111' }), true)!)).toEqual(['4111'])
    expect(webPortsOf(hostTokenOf(gitlab(), false)!)).toEqual([''])
    expect(webPortsOf(hostTokenOf(gitlab({ host: 'git.example.com', baseUrl: 'https://git.example.com:443/gitlab' }), false)!)).toEqual([''])
    // a server behind a relay: people's address has another port than the one the runner calls
    expect(webPortsOf(hostTokenOf(gitlab({ host: 'relay.example.com:8443', baseUrl: 'https://relay.example.com:8443', webUrl: 'https://git.corp.example' }), false)!).sort()).toEqual(['', '8443'])
  })
})

describe('pathSegments and hostTokenOf', () => {
  test('a plain path is split and loses .git; anything else is refused', () => {
    expect(pathSegments('/acme/platform/api.git')).toEqual(['acme', 'platform', 'api'])
    expect(pathSegments('gitlab/acme/x.GIT/')).toEqual(['gitlab', 'acme', 'x'])
    for (const bad of ['', 'a/../b', 'a/./b', 'a//b', 'a%2Fb', 'a\\b', 'a b', 'a?x', 'a#x', 'x'.repeat(1025)]) expect(pathSegments(bad)).toBeNull()
  })

  test('the entry keeps the sub-path, the API base and the expiry; a URL it cannot use is refused', () => {
    const e = hostTokenOf(gitlab({ host: 'Git.Example.com:8443', baseUrl: 'https://git.example.com:8443/gitlab/', expiresAt: '2026-12-31T00:00:00Z' }), false)
    expect(e).toMatchObject({ host: 'git.example.com:8443', protocol: 'https', pathPrefix: 'gitlab', webBase: 'https://git.example.com:8443/gitlab', apiBase: 'https://git.example.com:8443/gitlab/api/v4', expiresAt: Date.parse('2026-12-31T00:00:00Z'), scopes: ['api', 'read_repository', 'write_repository'] })
    expect(hostTokenOf(gitlab({ baseUrl: undefined, scopes: undefined }), false)).toMatchObject({ webBase: 'https://gitlab.example.com', pathPrefix: '', scopes: null })
    expect(hostTokenOf({ ...gitlab(), provider: 'generic', baseUrl: 'https://gitlab.example.com' }, false)?.apiBase).toBeNull()
    // Plain HTTP only when allowed (development and test)
    expect(hostTokenOf(gitlab({ host: '127.0.0.1:4111', baseUrl: 'http://127.0.0.1:4111' }), false)).toBeNull()
    expect(hostTokenOf(gitlab({ host: '127.0.0.1:4111', baseUrl: 'http://127.0.0.1:4111' }), true)?.protocol).toBe('http')
    // A URL with credentials, a query, another host or an odd sub-path
    expect(hostTokenOf(gitlab({ baseUrl: 'https://u:p@gitlab.example.com' }), false)).toBeNull()
    expect(hostTokenOf(gitlab({ baseUrl: 'https://gitlab.example.com/?x=1' }), false)).toBeNull()
    expect(hostTokenOf(gitlab({ baseUrl: 'https://elsewhere.example.com' }), false)).toBeNull()
    expect(hostTokenOf(gitlab({ baseUrl: 'https://gitlab.example.com/a%2Fb' }), false)).toBeNull()
    expect(isHostTokenCredential(gitlab())).toBe(true)
  })

  test("RPO-3.3: a path with names as people write them, for Azure DevOps alone; its entry's API is the organisation's address", () => {
    expect(pathSegments('contoso/Rückgaben & Zahlung/_git/50% #1.git', true)).toEqual(['contoso', 'Rückgaben & Zahlung', '_git', '50% #1.git'])
    for (const bad of ['', 'a/../b', 'a/./b', 'a//b', 'a\\b', 'a\u0000b', 'a\nb', 'x'.repeat(1025)]) expect(pathSegments(bad, true)).toBeNull()
    expect(hostTokenOf(azure(), false)).toMatchObject({ webBase: 'https://dev.azure.com/contoso', apiBase: 'https://dev.azure.com/contoso', pathPrefix: 'contoso', authScheme: 'bearer', scopes: null })
    // a platform from before says nothing of the scheme, and a personal token is a password
    expect(hostTokenOf(azure({ authScheme: undefined }), false)?.authScheme).toBe('basic')
  })

  test("RPO-4: Bitbucket Cloud's API has a host of its own, and a server's is below its address", () => {
    expect(hostTokenOf(bitbucket(), false)).toMatchObject({ webBase: 'https://bitbucket.org/contoso', pathPrefix: 'contoso', apiBase: 'https://api.bitbucket.org/2.0', authScheme: 'bearer' })
    expect(hostTokenOf(bitbucketServer(), false)).toMatchObject({ webBase: 'https://code.example.com:8443/bitbucket', pathPrefix: 'bitbucket', apiBase: 'https://code.example.com:8443/bitbucket/rest' })
  })
})

describe('a token that its host refused (LST)', () => {
  test('is asked for again once, when it is still the one in use; another token is not ours to ask about', async () => {
    const { t, calls, advance } = tokens(n => ({ credentials: [gitlab({ token: n < 3 ? GL_TOKEN : GL_TOKEN_2, repositories: ['acme/one'] })] }))
    const given = async () => { const at = await t.forGit('https', 'gitlab.example.com', 'acme/one.git'); return at.kind === 'ok' ? at.entry.token : at.kind }
    expect([await given(), calls()]).toEqual([GL_TOKEN, 1])
    expect(t.refused('somebody-elses')).toBe(false)
    expect([await given(), calls()]).toEqual([GL_TOKEN, 1])
    // nobody has replaced it yet
    expect(t.refused(GL_TOKEN)).toBe(true)
    expect([await given(), calls()]).toEqual([GL_TOKEN, 2])
    expect(t.refused(GL_TOKEN)).toBe(false)
    expect([await given(), calls()]).toEqual([GL_TOKEN, 2])
    advance(REFUSED_AGAIN_MS)
    expect(t.refused(GL_TOKEN)).toBe(true)
    expect([await given(), calls()]).toEqual([GL_TOKEN_2, 3])
    expect(t.refused(GL_TOKEN)).toBe(false)
    expect(lines.join('\n')).not.toContain(GL_TOKEN)
  })
})

describe('GitHostTokens.forGit', () => {
  test('a GitLab project in a subgroup, by any case of its name; the sub-path, protocol, host and list must match', async () => {
    const { t, calls } = tokens(() => ({ credentials: [gitlab({ host: 'git.example.com', baseUrl: 'https://git.example.com/gitlab' })] }))
    const ok = await t.forGit('https', 'GIT.example.com', 'gitlab/acme/platform/api.git')
    expect(ok).toMatchObject({ kind: 'ok', repository: 'acme/platform/api', entry: { token: GL_TOKEN, username: 'nexgile' } })
    expect(await t.forGit('https', 'git.example.com', 'gitlab/ACME/Platform/Api')).toMatchObject({ kind: 'ok' })
    // The sub-path is the server's own path: compared exactly
    expect(await t.forGit('https', 'git.example.com', 'GitLab/acme/platform/api.git')).toEqual({ kind: 'not_connected', reason: 'path', repository: null })
    expect(await t.forGit('https', 'git.example.com', 'acme/platform/api.git')).toEqual({ kind: 'not_connected', reason: 'path', repository: null })
    expect(await t.forGit('https', 'git.example.com', 'gitlab/acme/platform/other.git')).toEqual({ kind: 'not_connected', reason: 'repository', repository: 'acme/platform/other' })
    expect(await t.forGit('https', 'git.example.com', 'gitlab/acme/platform/../api.git')).toEqual({ kind: 'not_connected', reason: 'path', repository: null })
    expect(await t.forGit('https', 'git.example.com', undefined)).toEqual({ kind: 'not_connected', reason: 'path', repository: null })
    expect(await t.forGit('http', 'git.example.com', 'gitlab/acme/platform/api.git')).toEqual({ kind: 'not_connected', reason: 'protocol', repository: null })
    expect(await t.forGit('https', 'git.example.com:8443', 'gitlab/acme/platform/api.git')).toEqual({ kind: 'not_connected', reason: 'host', repository: null })
    expect(await t.forGit('https', 'github.com', 'acme/platform/api.git')).toEqual({ kind: 'not_connected', reason: 'host', repository: null })
    expect(calls()).toBe(1)
  })

  test("plain HTTP at the platform's own address only: its code gets the token, another server's does not, and not the same server at another port", async () => {
    const here = 'http://platform.machine.internal:4101'
    const of = (baseUrl: string): GitTokenCredential => ({ provider: 'generic', host: new URL(baseUrl).host, username: 'nexgile-runner', token: GENERIC_TOKEN, expiresAt: null, repositories: ['database/shop'], baseUrl })
    const { t } = tokens(() => ({ credentials: [of(`${here}/api/v1/git`), of('http://git.example.org/scm'), of('http://platform.machine.internal:4102')] }), { allowHttp: here })
    expect(await t.forGit('http', 'platform.machine.internal:4101', 'api/v1/git/database/shop.git')).toMatchObject({ kind: 'ok', repository: 'database/shop', entry: { webBase: `${here}/api/v1/git`, protocol: 'http' } })
    expect(t.current().map(e => e.webBase)).toEqual([`${here}/api/v1/git`])
    expect(await t.forGit('http', 'git.example.org', 'scm/database/shop.git')).toMatchObject({ kind: 'not_connected', reason: 'host' })
    for (const protocol of ['', 'ssh', 'ftp', 'x y']) expect(await t.forGit(protocol, 'platform.machine.internal:4101', 'api/v1/git/database/shop.git')).toMatchObject({ kind: 'not_connected', reason: 'protocol' })
  })

  test("a generic server's repository is its whole path, compared exactly", async () => {
    const { t } = tokens(() => ({ credentials: [{ provider: 'generic', host: 'git.example.org', username: 'svc', token: GENERIC_TOKEN, expiresAt: null, repositories: ['scm/Tools'], baseUrl: 'https://git.example.org/scm' }] }))
    expect(await t.forGit('https', 'git.example.org', 'scm/Tools.git')).toMatchObject({ kind: 'ok', repository: 'scm/Tools', entry: { username: 'svc', token: GENERIC_TOKEN, apiBase: null } })
    expect(await t.forGit('https', 'git.example.org', 'scm/tools.git')).toEqual({ kind: 'not_connected', reason: 'repository', repository: 'scm/tools' })
  })

  test('DBR-1.2: a repository of the platform is what follows the path of its connection, compared exactly, and only there', async () => {
    const { t } = tokens(() => ({ credentials: [{ provider: 'generic', host: 'app.example.com', username: 'nexgile-runner', token: GENERIC_TOKEN, expiresAt: null, repositories: ['database/shop'], baseUrl: 'https://app.example.com/api/v1/git' }] }))
    expect(await t.forGit('https', 'app.example.com', 'api/v1/git/database/shop.git')).toMatchObject({ kind: 'ok', repository: 'database/shop', entry: { token: GENERIC_TOKEN } })
    for (const path of ['api/v1/git/database/Shop.git', 'api/v1/git/database/other.git', 'database/shop.git', 'api/v2/git/database/shop.git', 'api/v1/git/x/database/shop.git']) expect({ path, kind: (await t.forGit('https', 'app.example.com', path)).kind }).toEqual({ path, kind: 'not_connected' })
  })

  test('two connections on one host (two project tokens) are told apart by their repositories', async () => {
    const { t } = tokens(() => ({ credentials: [gitlab({ repositories: ['acme/one'] }), gitlab({ token: GL_TOKEN_2, repositories: ['acme/two'] })] }))
    expect(await t.forGit('https', 'gitlab.example.com', 'acme/one.git')).toMatchObject({ kind: 'ok', entry: { token: GL_TOKEN } })
    expect(await t.forGit('https', 'gitlab.example.com', 'acme/two.git')).toMatchObject({ kind: 'ok', entry: { token: GL_TOKEN_2 } })
    expect((await t.forApi('gitlab', 'https://gitlab.example.com/api/v4', 'ACME/two'))?.token).toBe(GL_TOKEN_2)
    expect((await t.forApi('gitlab', 'https://gitlab.example.com/api/v4'))?.token).toBe(GL_TOKEN)
    expect(await t.forApi('gitlab', 'https://gitlab.example.com/api/v4', 'acme/three')).toBeNull()
  })

  test("RPO-3.3: a repository of Azure DevOps by its clone address, in any case; no other page, project or organisation", async () => {
    const { t, calls } = tokens(() => ({ credentials: [azure(), azure({ token: AZ_TOKEN_2, authScheme: 'basic', repositories: ['fabrikam/Shop/api'], baseUrl: 'https://dev.azure.com/fabrikam' })] }))
    // Git sends the path decoded
    const ok = await t.forGit('https', 'dev.azure.com', 'contoso/Rückgaben & Zahlung/_git/Web Shop')
    expect(ok).toMatchObject({ kind: 'ok', repository: 'contoso/Rückgaben & Zahlung/Web Shop', entry: { token: AZ_TOKEN, username: 'nexgile' } })
    expect(await t.forGit('https', 'DEV.azure.com', 'Contoso/RÜCKGABEN & zahlung/_GIT/web shop/')).toMatchObject({ kind: 'ok', entry: { token: AZ_TOKEN } })
    // the short address, where the project has the repository's name
    expect(await t.forGit('https', 'dev.azure.com', 'contoso/_git/Tools')).toMatchObject({ kind: 'ok', repository: 'contoso/Tools/Tools' })
    // two organisations on the one host
    expect(await t.forGit('https', 'dev.azure.com', 'fabrikam/Shop/_git/api')).toMatchObject({ kind: 'ok', entry: { token: AZ_TOKEN_2 } })
    for (const [path, reason] of [
      ['contoso/Shop/_git/api', 'repository'],
      ['fabrikam/Rückgaben & Zahlung/_git/Web Shop', 'repository'],
      ['contoso/Tools/_git/Tools.git', 'repository'],
      ['contoso/Tools/_git/Tools/pullrequest/12', 'path'],
      ['contoso/Tools/_apis/git/repositories', 'path'],
      ['contoso/Tools/Tools', 'path'],
      ['contoso/../fabrikam/Shop/_git/api', 'path'],
      ['contoso', 'path'],
    ] as const) expect({ path, ...(await t.forGit('https', 'dev.azure.com', path)) }).toMatchObject({ path, kind: 'not_connected', reason })
    expect(await t.forGit('https', 'dev.azure.com', undefined)).toMatchObject({ kind: 'not_connected', reason: 'path' })
    expect(await t.forGit('http', 'dev.azure.com', 'contoso/_git/Tools')).toMatchObject({ kind: 'not_connected', reason: 'protocol' })
    for (const host of ['ssh.dev.azure.com', 'contoso.visualstudio.com', 'vsaex.dev.azure.com']) expect(await t.forGit('https', host, 'contoso/_git/Tools')).toMatchObject({ kind: 'not_connected', reason: 'host' })
    expect(calls()).toBe(1)
  })

  test("RPO-3.3: the runner's own calls get the token of the organisation they go to, or of the repository's connection there", async () => {
    const { t } = tokens(() => ({ credentials: [azure({ repositories: ['contoso/Shop/api'] }), azure({ token: AZ_TOKEN_2, repositories: ['contoso/Shop/Web Shop'] })] }))
    expect((await t.forApi('azure_devops', 'https://dev.azure.com/Contoso', 'contoso/shop/web shop'))?.token).toBe(AZ_TOKEN_2)
    expect((await t.forApi('azure_devops', 'https://dev.azure.com/contoso'))?.token).toBe(AZ_TOKEN)
    expect(await t.forApi('azure_devops', 'https://dev.azure.com/contoso', 'contoso/Shop/other')).toBeNull()
    expect(await t.forApi('azure_devops', 'https://dev.azure.com/fabrikam')).toBeNull()
    expect(await t.forApi('gitlab', 'https://dev.azure.com/contoso')).toBeNull()
  })

  test("RPO-4: a repository of Bitbucket Cloud by its clone address, in any case; no other page or workspace", async () => {
    const { t, calls } = tokens(() => ({ credentials: [bitbucket(), bitbucket({ token: BB_TOKEN_2, repositories: ['fabrikam/api'], baseUrl: 'https://bitbucket.org/fabrikam' }), bitbucket({ token: BB_TOKEN_2, repositories: ['contoso/alone'] })] }))
    expect(await t.forGit('https', 'bitbucket.org', 'contoso/Shop.git')).toMatchObject({ kind: 'ok', repository: 'contoso/Shop', entry: { token: BB_TOKEN, username: 'x-token-auth' } })
    expect(await t.forGit('https', 'Bitbucket.org', 'Contoso/shop/')).toMatchObject({ kind: 'ok', entry: { token: BB_TOKEN } })
    // two connections of one workspace, and two workspaces on the one host
    expect(await t.forGit('https', 'bitbucket.org', 'contoso/alone.git')).toMatchObject({ kind: 'ok', entry: { token: BB_TOKEN_2 } })
    expect(await t.forGit('https', 'bitbucket.org', 'fabrikam/api.git')).toMatchObject({ kind: 'ok', entry: { token: BB_TOKEN_2 } })
    for (const [path, reason] of [
      ['contoso/api.git', 'repository'],
      ['fabrikam/Shop.git', 'repository'],
      ['contoso/Shop/pull-requests/12', 'path'],
      ['contoso/Shop/src/main/a.ts', 'path'],
      ['contoso/../fabrikam/api.git', 'path'],
      ['contoso', 'path'],
    ] as const) expect({ path, ...(await t.forGit('https', 'bitbucket.org', path)) }).toMatchObject({ path, kind: 'not_connected', reason })
    expect(await t.forGit('http', 'bitbucket.org', 'contoso/Shop.git')).toMatchObject({ kind: 'not_connected', reason: 'protocol' })
    for (const host of ['api.bitbucket.org', 'altssh.bitbucket.org', 'bitbucket.org:8443']) expect(await t.forGit('https', host, 'contoso/Shop.git')).toMatchObject({ kind: 'not_connected', reason: 'host' })
    expect(calls()).toBe(1)
  })

  test('RPO-4: a repository of a Bitbucket server by its clone address below the path of the server', async () => {
    const { t } = tokens(() => ({ credentials: [bitbucketServer()] }))
    expect(await t.forGit('https', 'code.example.com:8443', 'bitbucket/scm/pay/shop.git')).toMatchObject({ kind: 'ok', repository: 'pay/shop', entry: { token: BB_TOKEN } })
    expect(await t.forGit('https', 'code.example.com:8443', 'bitbucket/scm/~ada/notes.git')).toMatchObject({ kind: 'ok', repository: '~ada/notes' })
    for (const [path, reason] of [
      ['bitbucket/scm/pay/other.git', 'repository'],
      ['scm/pay/shop.git', 'path'],
      ['other/scm/pay/shop.git', 'path'],
      ['bitbucket/pay/shop.git', 'path'],
      ['bitbucket/rest/api/latest/projects', 'path'],
    ] as const) expect({ path, ...(await t.forGit('https', 'code.example.com:8443', path)) }).toMatchObject({ path, kind: 'not_connected', reason })
    expect(await t.forGit('https', 'code.example.com', 'bitbucket/scm/pay/shop.git')).toMatchObject({ kind: 'not_connected', reason: 'host' })
  })

  test("RPO-4: the runner's own calls get the token of the repository's connection; Bitbucket that is turned off passes by itself", async () => {
    const off = 'Bitbucket is turned off for now.'
    const answers: GitCredentialsResponse[] = [
      { credentials: [bitbucket(), bitbucket({ token: BB_TOKEN_2, repositories: ['fabrikam/api'], baseUrl: 'https://bitbucket.org/fabrikam' })] },
      { credentials: [], unavailable: [{ provider: 'bitbucket', host: 'bitbucket.org', repositories: ['contoso/Shop'], reason: 'turned_off', message: off }] },
    ]
    const { t } = tokens(n => answers[Math.min(n, 2) - 1]!)
    expect((await t.forApi('bitbucket', 'https://api.bitbucket.org/2.0', 'Fabrikam/API'))?.token).toBe(BB_TOKEN_2)
    expect((await t.forApi('bitbucket', 'https://api.bitbucket.org/2.0', 'contoso/shop'))?.token).toBe(BB_TOKEN)
    expect(await t.forApi('bitbucket', 'https://api.bitbucket.org/2.0', 'contoso/other')).toBeNull()
    expect(await t.forApi('azure_devops', 'https://api.bitbucket.org/2.0', 'contoso/shop')).toBeNull()
    t.invalidate()
    expect(await t.forGit('https', 'bitbucket.org', 'contoso/Shop.git')).toEqual({ kind: 'unavailable', message: off, repository: 'contoso/Shop' })
    expect(await t.forRepository('bitbucket.org', 'contoso/Shop')).toEqual({ ok: false, code: 'platform_unavailable', message: off })
    // of a server too, whose clone address has more in front of the name
    const server = tokens(() => ({ credentials: [], unavailable: [{ provider: 'bitbucket', host: 'code.example.com:8443', repositories: ['PAY/shop'], reason: 'turned_off', message: off }] }))
    expect(await server.t.forGit('https', 'code.example.com:8443', 'bitbucket/scm/pay/shop.git')).toEqual({ kind: 'unavailable', message: off, repository: 'PAY/shop' })
  })

  test("RPO-3.3: a sign-in that Microsoft did not answer passes: it is asked for again after a minute, and no owner is told to replace anything", async () => {
    const NAME = 'contoso/Rückgaben & Zahlung/Web Shop'
    const passing = 'Microsoft Entra ID did not answer. Try again in a minute.'
    const answers: GitCredentialsResponse[] = [
      { credentials: [], unavailable: [{ provider: 'azure_devops', host: 'dev.azure.com', repositories: [NAME], reason: 'sign_in_unavailable', message: passing }] },
      { credentials: [azure()] },
    ]
    const { t, calls, advance } = tokens(n => answers[Math.min(n, 2) - 1]!)
    expect(await t.forGit('https', 'dev.azure.com', 'contoso/Rückgaben & Zahlung/_git/Web Shop')).toEqual({ kind: 'unavailable', message: passing, repository: NAME })
    expect(await t.forRepository('dev.azure.com', NAME)).toEqual({ ok: false, code: 'platform_unavailable', message: passing })
    advance(MIN - 1)
    expect((await t.forRepository('dev.azure.com', NAME)).ok).toBe(false)
    expect(calls()).toBe(1)
    advance(1)
    expect(await t.forRepository('dev.azure.com', NAME)).toMatchObject({ ok: true, entry: { token: AZ_TOKEN } })
    expect(calls()).toBe(2)

    // one that a person must replace is not asked for every minute
    const message = 'Azure DevOps did not take the sign-in of the Git connection "contoso": an owner or admin must check it.'
    const invalid = tokens(() => ({ credentials: [], unavailable: [{ provider: 'azure_devops', host: 'dev.azure.com', repositories: [NAME], reason: 'credential_invalid', message }] }))
    expect(await invalid.t.forRepository('dev.azure.com', NAME)).toEqual({ ok: false, code: 'auth_failed', message })
    invalid.advance(5 * MIN)
    await invalid.t.forRepository('dev.azure.com', NAME)
    expect(invalid.calls()).toBe(1)
  })

  test('an expired token is never handed out; a connection PLT-06 marked invalid answers its message', async () => {
    const message = 'The access token of the Git connection to gitlab.example.com is not valid: an owner or admin must replace it.'
    const { t, advance } = tokens(() => ({
      credentials: [gitlab({ repositories: ['acme/live'], expiresAt: '2026-12-04T10:30:00Z' })],
      unavailable: [{ provider: 'gitlab', host: 'gitlab.example.com', repositories: ['acme/broken'], reason: 'credential_invalid', message }],
    }))
    expect(await t.forGit('https', 'gitlab.example.com', 'acme/live.git')).toMatchObject({ kind: 'ok' })
    expect(await t.forGit('https', 'gitlab.example.com', 'acme/broken.git')).toEqual({ kind: 'unavailable', message, repository: 'acme/broken' })
    expect(await t.forRepository('gitlab.example.com', 'ACME/broken')).toEqual({ ok: false, code: 'auth_failed', message })
    expect(t.problemFor('gitlab.example.com', 'acme/broken')).toBe(message)
    advance(31 * MIN)
    const expired = await t.forGit('https', 'gitlab.example.com', 'acme/live.git')
    expect(expired).toEqual({ kind: 'unavailable', message: 'The access token of the Git connection to gitlab.example.com has expired: an owner or admin must replace it.', repository: 'acme/live' })
    expect(await t.forRepository('gitlab.example.com', 'acme/live')).toMatchObject({ ok: false, code: 'auth_failed' })
    expect(await t.forApi('gitlab', 'https://gitlab.example.com/api/v4')).toBeNull()
  })
})

describe('RPO-9: servers behind relays, for which the platform stands at one host', () => {
  const RELAYED = 'https://app.nexgile.test/api/v1/git-relay'
  const [ONE, TWO, THREE] = ['one', 'two', 'three'].map(id => `${RELAYED}/${id}`) as [string, string, string]
  const behind = (id: string, webUrl: string, extra: Partial<GitTokenCredential> = {}) => gitlab({ host: 'app.nexgile.test', baseUrl: `${RELAYED}/${id}`, webUrl, token: `${GL_TOKEN}-${id}`, repositories: ['plant/control'], ...extra })
  const three = () => ({
    credentials: [behind('one', 'https://git.plant.internal'), behind('two', 'https://git.office.internal/gitlab/'), behind('three', 'https://code.plant.internal', { provider: 'bitbucket', repositories: ['PLANT/control'] })],
  }) as GitCredentialsResponse

  test('Git gets the token of the server that the path is of', async () => {
    const { t } = tokens(three)
    for (const [id, path] of [['one', 'api/v1/git-relay/one/plant/control.git'], ['two', 'api/v1/git-relay/two/Plant/Control.git'], ['three', 'api/v1/git-relay/three/scm/plant/control.git']]) {
      expect([id, await t.forGit('https', 'app.nexgile.test', path)]).toEqual([id, expect.objectContaining({ kind: 'ok', entry: expect.objectContaining({ token: `${GL_TOKEN}-${id}` }) })])
    }
    for (const path of ['api/v1/git-relay/four/plant/control.git', 'api/v1/git-relay/one/plant/other.git', 'plant/control.git', 'api/v1/orgs']) expect([path, (await t.forGit('https', 'app.nexgile.test', path)).kind]).toEqual([path, 'not_connected'])
  })

  test('the same name on two servers: the clone address says which', async () => {
    const { t } = tokens(three)
    for (const [address, id] of [[`${ONE}/plant/control.git`, 'one'], [`${TWO}/plant/control.git`, 'two'], [`${THREE}/scm/plant/control.git`, 'three']] as const) {
      const found = await t.forRepository('app.nexgile.test', 'plant/control', address)
      expect([address, found.ok && found.entry.token]).toEqual([address, `${GL_TOKEN}-${id}`])
    }
    // whoever names no address gets one that has the name
    expect((await t.forRepository('app.nexgile.test', 'plant/control')).ok).toBe(true)
  })

  test("the address for people is the server's own; without one it is the address that is called", async () => {
    const { t } = tokens(() => ({ credentials: [...three().credentials, gitlab()] }) as GitCredentialsResponse)
    await t.refreshIfDue()
    expect(t.current().map(e => [e.webBase, e.webUrl, e.apiBase])).toEqual([
      [ONE, 'https://git.plant.internal', `${ONE}/api/v4`], [TWO, 'https://git.office.internal/gitlab', `${TWO}/api/v4`], [THREE, 'https://code.plant.internal', `${THREE}/rest`], ['https://gitlab.example.com', 'https://gitlab.example.com', 'https://gitlab.example.com/api/v4'],
    ])
  })

  test('a server that gets another address of its own changes what Git is told', async () => {
    let own = 'https://git.plant.internal'
    const heard: string[] = []
    const { t, advance } = tokens(() => ({ credentials: [behind('one', own)] }) as GitCredentialsResponse, { onHostsChanged: e => heard.push(e[0]!.webUrl) })
    await t.refreshIfDue()
    own = 'https://gitlab.plant.internal'
    advance(16 * MIN)
    await t.refreshIfDue()
    expect(heard).toEqual(['https://git.plant.internal', 'https://gitlab.plant.internal'])
  })
})

describe('GitHostTokens: when the entries are read again', () => {
  test('after 15 minutes; a token expiring within 5 minutes at most once a minute; a new connected repository; invalidate()', async () => {
    let expiresAt: string | null = null
    const { t, calls, advance } = tokens(() => ({ credentials: [gitlab({ expiresAt })] }))
    await t.forGit('https', 'gitlab.example.com', 'acme/platform/api.git')
    expect(calls()).toBe(1)
    advance(14 * MIN)
    await t.forGit('https', 'gitlab.example.com', 'acme/platform/api.git')
    expect(calls()).toBe(1)
    advance(MIN)
    await t.forGit('https', 'gitlab.example.com', 'acme/platform/api.git')
    expect(calls()).toBe(2)
    // A token about to expire: asked for again, but not on every lookup
    expiresAt = new Date(Date.parse('2026-12-04T10:15:00Z') + 4 * MIN).toISOString()
    t.invalidate()
    await t.forGit('https', 'gitlab.example.com', 'acme/platform/api.git')
    expect(calls()).toBe(3)
    advance(30_000)
    await t.forGit('https', 'gitlab.example.com', 'acme/platform/api.git')
    expect(calls()).toBe(3)
    advance(30_000)
    await t.forGit('https', 'gitlab.example.com', 'acme/platform/api.git')
    expect(calls()).toBe(4)
    expiresAt = null
    // A newly connected repository is read at once; the same list again is not
    t.setConnected([{ host: 'gitlab.example.com', fullName: 'acme/platform/api' }])
    await t.refreshIfDue()
    expect(calls()).toBe(5)
    t.setConnected([{ host: 'gitlab.example.com', fullName: 'Acme/Platform/API' }])
    await t.refreshIfDue()
    expect(calls()).toBe(5)
    t.setConnected([])
    await t.refreshIfDue()
    expect(calls()).toBe(5)
  })

  test('one request at a time: lookups made while it runs share it', async () => {
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    const { t, calls } = tokens(async () => {
      await gate
      return { credentials: [gitlab()] }
    })
    const all = Promise.all([0, 1, 2, 3].map(() => t.forGit('https', 'gitlab.example.com', 'acme/platform/api.git')))
    release()
    expect((await all).map(r => r.kind)).toEqual(['ok', 'ok', 'ok', 'ok'])
    expect(calls()).toBe(1)
  })

  test('a repository that is opened while the entries are on their way: they are read once more, also when the GitHub broker asked (WIS-1)', async () => {
    const gates: Array<() => void> = []
    const { t, calls } = tokens(async () => {
      await new Promise<void>(resolve => { gates.push(resolve) })
      return { credentials: [gitlab({ repositories: gates.length === 1 ? ['acme/one'] : ['acme/one', 'acme/two'] })] }
    })
    const [one, two] = ['acme/one', 'acme/two'].map(fullName => ({ host: 'gitlab.example.com', fullName })) as [{ host: string; fullName: string }, { host: string; fullName: string }]
    t.setConnected([one], ['1'])
    const first = t.forGit('https', 'gitlab.example.com', 'acme/one.git')
    t.setConnected([one, two], ['1', '2'])
    const second = t.forGit('https', 'gitlab.example.com', 'acme/two.git')
    gates[0]!()
    while (gates.length < 2) await new Promise(r => setTimeout(r, 1))
    gates[1]!()
    expect((await Promise.all([first, second])).map(r => r.kind)).toEqual(['ok', 'ok'])
    expect(calls()).toBe(2)
    // The answer to a question of before: not what is connected now
    const asked = t.asking()
    t.setConnected([one, two, { ...one, fullName: 'acme/three' }], ['1', '2', '3'])
    t.accept({ credentials: [gitlab()] }, asked)
    const third = t.refreshIfDue()
    while (gates.length < 3) await new Promise(r => setTimeout(r, 1))
    gates[2]!()
    await third
    await t.refreshIfDue()
    expect(calls()).toBe(3)
  })

  test('a failure keeps the entries still valid, drops expired ones, waits a backoff from 1 s to 60 s and says why', async () => {
    let fail = false
    const { t, calls, advance } = tokens(() => {
      if (fail) throw new PlatformApiError('git-credentials', 503, 'unavailable', 'down')
      return { credentials: [gitlab({ repositories: ['acme/kept'] }), gitlab({ token: GL_TOKEN_2, repositories: ['acme/short'], expiresAt: '2026-12-04T10:20:00Z' })] }
    })
    expect(await t.forGit('https', 'gitlab.example.com', 'acme/kept.git')).toMatchObject({ kind: 'ok' })
    fail = true
    advance(21 * MIN)
    // The platform is down: the token that has not expired is still answered; the expired one is gone
    expect(await t.forGit('https', 'gitlab.example.com', 'acme/kept.git')).toMatchObject({ kind: 'ok', entry: { token: GL_TOKEN } })
    expect(calls()).toBe(2)
    expect(await t.forGit('https', 'gitlab.example.com', 'acme/short.git')).toEqual({ kind: 'not_connected', reason: 'repository', repository: 'acme/short' })
    expect(calls()).toBe(2) // inside the backoff
    expect(await t.forRepository('gitlab.example.com', 'acme/short')).toEqual({ ok: false, code: 'platform_unavailable', message: HOST_TOKENS_UNAVAILABLE_MESSAGE })
    expect(await t.forGit('https', 'other.example.com', 'x/y.git')).toEqual({ kind: 'unavailable', message: HOST_TOKENS_UNAVAILABLE_MESSAGE, repository: null })
    // The backoff doubles (random() is 1 here: the whole step) and stops at 60 s
    const waits: number[] = []
    for (let i = 0; i < 9; i++) {
      advance(MAX_BACKOFF_MS)
      await t.refreshIfDue()
      const last = hostTokenLines().filter(l => l.result === 'error').at(-1)
      waits.push(Number(last?.retryInMs))
    }
    expect(waits).toEqual([2_000, 4_000, 8_000, 16_000, 32_000, 60_000, 60_000, 60_000, 60_000])
    const firstError = hostTokenLines().find(l => l.result === 'error')
    expect(firstError).toMatchObject({ reason: '503', failures: 1, retryInMs: 1_000, keptEntries: 1 })
    // Back again: one answer clears the failure
    fail = false
    advance(MAX_BACKOFF_MS)
    expect(await t.forGit('https', 'gitlab.example.com', 'acme/short.git')).toMatchObject({ kind: 'unavailable' })
    expect(await t.forRepository('gitlab.example.com', 'acme/kept')).toMatchObject({ ok: true })
  })

  test('before any answer, a repository is platform_unavailable, not not_connected', async () => {
    const { t } = tokens(() => { throw new PlatformApiError('git-credentials', null, undefined, 'unreachable') })
    expect(await t.forRepository('gitlab.example.com', 'acme/platform/api')).toEqual({ ok: false, code: 'platform_unavailable', message: HOST_TOKENS_UNAVAILABLE_MESSAGE })
  })
})

describe('GitHostTokens: the answer itself', () => {
  test('accept() takes an answer the GitHub broker read; hosts that change call onHostsChanged once; a URL it cannot use is refused with a warning', async () => {
    const changed: string[][] = []
    const { t, calls } = tokens(() => ({ credentials: [] }), { onHostsChanged: e => changed.push(e.map(x => x.webBase)) })
    t.accept({ credentials: [gitlab(), gitlab({ token: GL_TOKEN_2, repositories: ['acme/two'] })] })
    t.accept({ credentials: [gitlab({ token: GL_TOKEN_2 })] })
    t.accept({ credentials: [gitlab(), gitlab({ host: 'git.example.org', baseUrl: 'http://git.example.org' })] })
    expect(changed).toEqual([['https://gitlab.example.com', 'https://gitlab.example.com']])
    expect(await t.forGit('https', 'gitlab.example.com', 'acme/platform/api.git')).toMatchObject({ kind: 'ok' })
    expect(calls()).toBe(0)
    expect(hostTokenLines().at(-1)).toMatchObject({ result: 'ok', hosts: ['gitlab.example.com'], entries: 1, refused: 1, level: 'warn' })
  })

  test('a GitHub entry is left to the broker; tokens are redacted wherever a log line would carry one', async () => {
    const { t } = tokens(() => ({ credentials: [gitlab()] }))
    t.accept({
      credentials: [{ provider: 'github', host: 'github.com', apiUrl: 'https://api.github.com', username: 'x-access-token', token: `ghs_${'z'.repeat(36)}`, expiresAt: '2026-12-04T11:00:00Z', repositories: ['o/r'], botLogin: 'b[bot]', commitIdentity: { name: 'b[bot]', email: '1+b[bot]@users.noreply.github.com' } }, gitlab()],
    })
    expect(t.current().map(e => e.provider)).toEqual(['gitlab'])
    // Something else logging the token later: the redaction has it
    const { logEvent } = await import('../../log.ts')
    logEvent('git.host_tokens', { result: 'ok', note: `leak ${GL_TOKEN}` })
    const text = lines.join('\n')
    expect(text).not.toContain(GL_TOKEN)
    expect(text).not.toContain('z'.repeat(36))
  })
})
