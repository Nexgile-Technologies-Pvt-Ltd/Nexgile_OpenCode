/**
 * WEB-16's replacement checks (#442, Aryan's update of 9 Dec: the real Slack, Microsoft and Google sign-ins moved to
 * #580): the hosted OAuth flow for MCP and API sources against the local fake OAuth server, through the token
 * exchange, a refresh and a revoke, on a running runner.
 *
 * The real runner in `platform` mode (`NEXGILE_ENV=test`) with `NEXGILE_SOURCE_OAUTH_CALLBACK_URL`, against the fake
 * platform and the fake OAuth server (`infra/dev/fake-oauth-mcp.ts`, in process: tokens per sign-in, refresh with
 * rotation, RFC 7009 revocation, `/api/search`). The browser's part is played with `fetch`, and platform-api's hosted
 * callback by a `source-oauth` platform call acting for the person, as in `source-oauth.integration.test.ts`. A chat on
 * the fake model calls each source's tool, so the token the runner sends is the one the fake checks.
 *
 * Three kinds of source: an MCP server, an API source that discovers its server from `baseUrl`, and an API source with
 * an `api.oauth` block naming `revocationUrl`. For each: signed in by an editor through the hosted completion; a
 * token that is about to run out is refreshed before the chat's call, with a new access token and the refresh token
 * rotated (the old one refused); an expired token is never sent; editors and viewers cannot revoke; the owner's
 * `oauth:revoke` reaches the server's revocation endpoint with the refresh token, the grant's tokens are refused after,
 * and the source needs a new sign-in. A grant revoked at the server behind the runner's back makes the next refresh
 * fail: that source needs a new sign-in, another source of the same server goes on, and the chat ends normally.
 * Neither a token, a code nor a state appears in the runner's output.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { lastMessageRole, lastUserText, messageText, offeredToolName, startFakeLlmServer, type FakeLlmServer, type FakeTurn } from '../../../electron/e2e/support/fake-llm-server.ts'
import { FAKE_ACCESS_TOKEN, FAKE_REFRESH_TOKEN, startFakeOAuthMcp, type FakeOAuthMcp } from '../../../../infra/dev/fake-oauth-mcp.ts'
import { connectRpc, type RpcConn } from './helpers/rpc-client.ts'
import { startFakePlatform, type FakePlatform } from './helpers/fake-platform.ts'
import { canDropRoot, giveToChild, isRoot } from './helpers/run-as.ts'
import { devEndpointEnv, runnerDirs, runnerEvents, spawnRunner, type RunnerProcess } from './helpers/runner-process.ts'

// Platform mode refuses to start where it cannot make itself non-dumpable (prctl): Linux only (the runner image)
const platformModeRunnable = (!isRoot() || canDropRoot()) && process.platform === 'linux'

const HOSTED = 'https://app.nexgile.example/api/v1/oauth/source-callback'
const FAKE_MODEL = 'fake-model'
const FAKE_SESSION = { permissionMode: 'allow-all', llmConnection: 'fake-llm', workingDirectory: 'none' } as const
/** Under the 5 minutes before expiry in which the runner refreshes, so every use of the token refreshes it first. */
const NEAR_EXPIRY_SECONDS = 60

type Kind = 'mcp' | 'api'
type Started = { authUrl: string; state: string; flowId: string; expiresInMs: number }
type HostedResult = { ok: true; sourceSlug: string } | { ok: false; reason: string; sourceSlug?: string; providerError?: string }

const made: string[] = []
afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true })
})
function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  made.push(dir)
  return dir
}

/** The chat's tool call for a source: its MCP `search`, or its API tool on `/search`. */
function toolCall(body: unknown, slug: string, kind: Kind): FakeTurn['toolCalls'] {
  const name = kind === 'mcp' ? offeredToolName(body, new RegExp(`${slug}.*search$`, 'i')) : offeredToolName(body, new RegExp(`api_${slug}$`, 'i'))
  if (!name) return undefined
  return [kind === 'mcp'
    ? { name, arguments: { query: 'hosted sign-in' } }
    : { name, arguments: { path: '/search', method: 'GET', params: { query: 'hosted sign-in' }, _intent: 'Search the documents for the hosted sign-in.' } }]
}

/**
 * The fake model: "CALL <slug> <kind>" calls that source's tool; the app's "Read <guide> first" is followed as a model
 * does; otherwise it repeats the tool's answer. A source whose tool is not offered gets "NO TOOL".
 */
function respond(body: any): FakeTurn | undefined {
  if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
  const asked = /CALL (\S+) (mcp|api)/.exec(lastUserText(body))
  if (!asked) return undefined
  const [, slug, kind] = asked as unknown as [string, string, Kind]
  const calls = toolCall(body, slug, kind)
  const last = lastMessageRole(body)
  if (last === 'user') return calls ? { toolCalls: calls } : { content: `NO TOOL for ${slug}` }
  if (last !== 'tool') return undefined
  const answer = messageText(body.messages.at(-1))
  const guide = /Read (\S+) first/.exec(answer)?.[1]
  if (guide && calls) return { toolCalls: [{ name: offeredToolName(body, /^read$/i) ?? 'read', arguments: { path: guide } }, ...calls] }
  return { content: `The tool answered: ${answer.slice(0, 300)}` }
}

describe.skipIf(!platformModeRunnable)('a hosted sign-in\'s tokens on a running runner: exchange, refresh and revoke for MCP and API sources (WEB-16)', () => {
  let platform: FakePlatform
  let oauth: FakeOAuthMcp
  let llm: FakeLlmServer
  let runner: RunnerProcess
  let wsId: string
  let owner: RpcConn
  const conns: RpcConn[] = []
  const states: string[] = []
  const dirs = runnerDirs()
  made.push(dirs.root)

  const connect = async (sub: string, role: 'owner' | 'editor' | 'viewer' = 'editor') => {
    const conn = await connectRpc(runner.rpcUrl, await platform.mintClientToken({ sub, role }), { workspaceId: wsId })
    await conn.invoke('window:switchWorkspace', wsId)
    conns.push(conn)
    return conn
  }
  const service = async (actSub: string) => {
    const conn = await connectRpc(runner.rpcUrl, await platform.mintPlatformCall({ service: 'source-oauth', actSub }), { workspaceId: wsId })
    conns.push(conn)
    return conn
  }
  const connectionOf = async (slug: string) => {
    const { sources } = await owner.invoke<{ sources: Array<{ slug: string; connectionStatus?: string }> }>('cloud-workspace:list-sources')
    return sources.find(s => s.slug === slug)?.connectionStatus
  }

  /** The source's sign-in by an editor through the hosted completion, its tokens given `lifetime` seconds. */
  const signIn = async (slug: string, lifetime?: number) => {
    const sub = randomUUID()
    const person = await connect(sub)
    const started = await person.invoke<Started>('oauth:start', { sourceSlug: slug, callbackUrl: HOSTED, joinLive: true })
    states.push(started.state)
    expect(new URL(started.authUrl).searchParams.get('redirect_uri')).toBe(HOSTED)
    if (lifetime) {
      const set = await fetch(`${oauth.url}/_dev/sign-in?state=${encodeURIComponent(started.state)}`, { method: 'POST', body: JSON.stringify({ tokenLifetimeSeconds: lifetime }) })
      expect(set.status).toBe(204)
    }
    // The person's browser: the provider's page, Approve, and its redirect to the hosted callback
    const authUrl = new URL(started.authUrl)
    expect(await (await fetch(authUrl)).text()).toContain('>Approve</button>')
    const decided = await fetch(`${oauth.url}/authorize/decide?${authUrl.searchParams}&decision=approve`, { redirect: 'manual' })
    const back = new URL(decided.headers.get('location')!)
    expect(`${back.origin}${back.pathname}`).toBe(HOSTED)
    const code = back.searchParams.get('code')!
    const hosted = await service(sub)
    expect(await hosted.invoke<HostedResult>('oauth:completeHosted', { flowId: started.flowId, state: started.state, code })).toEqual({ ok: true, sourceSlug: slug })
    expect(oauth.signIn(started.state)).toMatchObject({ status: 'active', exchanges: 1, refreshes: 0 })
    expect(await connectionOf(slug)).toBe('connected')
    return { state: started.state, person }
  }

  /** One chat turn that asks for the source's tool; resolves to the chat's last answer. */
  const chat = async (slug: string, kind: Kind): Promise<string> => {
    const session = await owner.invoke<{ id: string }>('sessions:create', wsId, { ...FAKE_SESSION, enabledSourceSlugs: [slug] })
    const from = owner.events.length
    await owner.invoke('sessions:sendMessage', session.id, `CALL ${slug} ${kind}`)
    const end = performance.now() + 90_000
    for (;;) {
      const done = owner.events.slice(from).some(e => e.channel === 'session:event' && (e.args?.[0] as { type?: string; sessionId?: string })?.sessionId === session.id && (e.args?.[0] as { type?: string }).type === 'complete')
      if (done) break
      if (performance.now() > end) throw new Error(`the chat never completed:\n${runner.output().slice(-3000)}`)
      await Bun.sleep(50)
    }
    const { messages = [] } = await owner.invoke<{ messages?: Array<{ role?: string; type?: string; content?: string }> }>('sessions:getMessages', session.id)
    return messages.filter(m => (m.role ?? m.type) === 'assistant').map(m => String(m.content ?? '')).at(-1) ?? ''
  }

  /** What the fake saw of the source's calls: the token of the latest MCP or API call. */
  const lastToken = (kind: Kind) => (kind === 'mcp' ? oauth.authorizations.at(-1) : oauth.apiCalls.at(-1)?.authorization) ?? ''
  const callsOf = (state: string, kind: Kind) => (kind === 'mcp' ? oauth.signIn(state)!.toolCalls : oauth.signIn(state)!.apiCalls)
  const tokenAnswer = (refreshToken: string) => fetch(`${oauth.url}/token`, { method: 'POST', body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken }) })
  const apiWith = (accessToken: string) => fetch(`${oauth.url}/api/search?query=x`, { headers: { authorization: `Bearer ${accessToken}` } })

  beforeAll(async () => {
    oauth = await startFakeOAuthMcp({ port: 0, log: () => {} })
    llm = await startFakeLlmServer({ reply: 'Done.', model: FAKE_MODEL, respond })
    platform = await startFakePlatform({ onBootstrapReissued: () => {} })
    platform.setSecrets({}, '1', {})
    const credDir = tempDir('web16-tokens-cred-')
    const credentialFile = join(credDir, 'runner-credential')
    platform.writeCredentialFile(credentialFile)
    giveToChild(credDir)
    const runnerTmp = tempDir('web16-tokens-tmp-')
    giveToChild(runnerTmp)
    runner = await spawnRunner({
      mode: 'platform',
      dirs,
      unprivileged: true,
      env: {
        NEXGILE_WORKSPACE_ID: platform.workspaceId,
        NEXGILE_RUNNER_ID: platform.runnerId,
        NEXGILE_PLATFORM_URL: platform.url,
        NEXGILE_RUNNER_TOKEN_ISSUER: platform.issuer,
        NEXGILE_RUNNER_JWKS_URL: platform.jwksUrl,
        NEXGILE_RUNNER_CREDENTIAL_FILE: credentialFile,
        NEXGILE_SOURCE_OAUTH_CALLBACK_URL: HOSTED,
        TMPDIR: runnerTmp,
        ...devEndpointEnv(llm.baseUrl),
      },
    })
    await runner.waitReady(60_000)
    wsId = String(runnerEvents(runner.output(), 'runner.engine_workspace').at(-1)?.id)
    await runner.waitForEvent('secrets.fetch', f => f.result === 'ok', 20_000)
    owner = await connect(randomUUID(), 'owner')
    await owner.invoke('LLM_Connection:save', { slug: 'fake-llm', name: 'Fake model', providerType: 'pi_compat', authType: 'api_key_with_endpoint', createdAt: Date.now() })
    expect(await owner.invoke<unknown>('settings:setupLlmConnection', {
      slug: 'fake-llm', credential: 'sk-web16-fake', baseUrl: llm.baseUrl, customEndpoint: { api: 'openai-completions' }, defaultModel: FAKE_MODEL, models: [FAKE_MODEL],
    })).toEqual({ success: true })
    await owner.invoke('LLM_Connection:setDefault', 'fake-llm')
  }, 120_000)

  afterAll(async () => {
    for (const conn of conns) await conn.close().catch(() => {})
    if (runner && runner.proc.exitCode === null) await runner.stop('SIGKILL')
    await platform?.stop()
    await oauth?.close()
    await llm?.close()
  })

  const sources: Record<string, { kind: Kind; config: (url: string) => Record<string, unknown> }> = {
    'an MCP server': { kind: 'mcp', config: url => ({ type: 'mcp', mcp: { transport: 'http', url: `${url}/mcp`, authType: 'oauth' } }) },
    'an API source discovered from baseUrl': { kind: 'api', config: url => ({ type: 'api', api: { baseUrl: `${url}/api/`, authType: 'oauth' } }) },
    'an API source with an oauth block naming revocationUrl': {
      kind: 'api',
      config: url => ({
        type: 'api',
        api: {
          baseUrl: `${url}/api/`,
          authType: 'oauth',
          oauth: { authorizationUrl: `${url}/authorize`, tokenUrl: `${url}/token`, clientId: 'web16-explicit-client', revocationUrl: `${url}/revoke` },
        },
      }),
    },
  }

  for (const [label, { kind, config }] of Object.entries(sources)) {
    it(`${label}: exchanged once, refreshed before each use near expiry (rotating), revoked at the server by the owner only`, async () => {
      const name = `Handbook ${kind} ${randomUUID().slice(0, 6)}`
      const { slug } = await owner.invoke<{ slug: string }>('sources:create', wsId, { name, provider: 'fake-handbook', ...config(oauth.url) })
      const { state, person } = await signIn(slug, NEAR_EXPIRY_SECONDS)
      const first = oauth.signIn(state)!.tokens

      // A chat calls the tool: the token, a minute from expiry, is refreshed first; the call carries the new one
      expect(await chat(slug, kind)).toContain(kind === 'mcp' ? 'No documents match in the fake MCP server.' : 'No documents match in the fake API.')
      const afterOne = oauth.signIn(state)!
      expect(afterOne.refreshes).toBeGreaterThanOrEqual(1)
      expect(callsOf(state, kind)).toBe(1)
      expect(afterOne.refusedCalls).toBe(0)
      const used = lastToken(kind)
      expect(used).toStartWith(`Bearer ${FAKE_ACCESS_TOKEN}-`)
      expect(used).not.toBe(`Bearer ${first.access[0]}`)
      expect(afterOne.tokens.access.map(t => `Bearer ${t}`)).toContain(used)
      // Rotation: the refresh token the sign-in gave is spent
      expect(await (await tokenAnswer(first.refresh[0]!)).json()).toMatchObject({ error: 'invalid_grant' })

      // A second chat refreshes again on the rotated refresh token
      await chat(slug, kind)
      const afterTwo = oauth.signIn(state)!
      expect(afterTwo.refreshes).toBeGreaterThan(afterOne.refreshes)
      expect(callsOf(state, kind)).toBe(2)
      expect(afterTwo.refusedCalls).toBe(0)

      // Revoking is the owner's: an editor and a viewer are refused, nothing reaches the server
      expect((await person.request('oauth:revoke', { sourceSlug: slug })).error?.code).toBe('FORBIDDEN_ROLE')
      const viewer = await connect(randomUUID(), 'viewer')
      expect((await viewer.request('oauth:revoke', { sourceSlug: slug })).error?.code).toBe('FORBIDDEN_ROLE')
      expect(oauth.signIn(state)!.revocations).toBe(0)
      expect(await connectionOf(slug)).toBe('connected')

      // The owner's Sign out: the refresh token goes to the revocation endpoint, the whole grant ends there
      const revocations = oauth.revocations.length
      expect(await owner.invoke<{ success: boolean }>('oauth:revoke', { sourceSlug: slug })).toEqual({ success: true })
      expect(oauth.revocations.slice(revocations)).toEqual([{ tokenTypeHint: 'refresh_token', kind: 'refresh_token' }])
      const ended = oauth.signIn(state)!
      expect(ended).toMatchObject({ status: 'revoked', revocations: 1 })
      expect((await apiWith(ended.tokens.access.at(-1)!)).status).toBe(401)
      expect(await (await tokenAnswer(ended.tokens.refresh.at(-1)!)).json()).toMatchObject({ error: 'invalid_grant' })
      expect(await connectionOf(slug)).toBe('needs_auth')
      // (the check above is the one refused call so far: the test's own)
      expect(oauth.signIn(state)!.refusedCalls).toBe(1)

      // A chat after the sign-out has no tool of that source, and nothing reaches the server with an old token
      expect(await chat(slug, kind)).toContain(`NO TOOL for ${slug}`)
      expect(callsOf(state, kind)).toBe(2)
      expect(oauth.signIn(state)!.refusedCalls).toBe(1)
    }, 240_000)
  }

  it('an API source whose token has already expired is refreshed before the call; an expired token is never sent', async () => {
    const { slug } = await owner.invoke<{ slug: string }>('sources:create', wsId, { name: `Expired ${randomUUID().slice(0, 6)}`, provider: 'fake-handbook', type: 'api', api: { baseUrl: `${oauth.url}/api/`, authType: 'oauth' } })
    const { state } = await signIn(slug, 2)
    const signedIn = oauth.signIn(state)!.tokens.access[0]!
    await Bun.sleep(2_500)
    expect((await apiWith(signedIn)).status).toBe(401)
    const refused = oauth.signIn(state)!.refusedCalls

    expect(await chat(slug, 'api')).toContain('No documents match in the fake API.')
    const after = oauth.signIn(state)!
    expect(after.refreshes).toBeGreaterThanOrEqual(1)
    expect(after.apiCalls).toBe(1)
    expect(after.refusedCalls).toBe(refused)
    expect(oauth.apiCalls.at(-1)?.authorization).not.toBe(`Bearer ${signedIn}`)
  }, 120_000)

  it('a grant revoked at the server behind the runner\'s back: the next refresh fails, that source needs a new sign-in, another source of the server goes on', async () => {
    const make = async (name: string) => (await owner.invoke<{ slug: string }>('sources:create', wsId, { name: `${name} ${randomUUID().slice(0, 6)}`, provider: 'fake-handbook', type: 'api', api: { baseUrl: `${oauth.url}/api/`, authType: 'oauth' } })).slug
    const gone = await make('Gone')
    const kept = await make('Kept')
    const goneSignIn = await signIn(gone, NEAR_EXPIRY_SECONDS)
    const keptSignIn = await signIn(kept, NEAR_EXPIRY_SECONDS)

    // Someone revokes the first grant at the provider (RFC 7009), not through the app
    const tokens = oauth.signIn(goneSignIn.state)!.tokens
    expect((await fetch(`${oauth.url}/revoke`, { method: 'POST', body: new URLSearchParams({ token: tokens.refresh.at(-1)! }) })).status).toBe(200)

    const answer = await chat(gone, 'api')
    expect(answer).not.toContain('No documents match')
    expect(oauth.signIn(goneSignIn.state)).toMatchObject({ status: 'revoked', refreshes: 0, apiCalls: 0 })
    expect(await connectionOf(gone)).toBe('needs_auth')

    // The other sign-in to the same server is untouched
    expect(await chat(kept, 'api')).toContain('No documents match in the fake API.')
    expect(oauth.signIn(keptSignIn.state)).toMatchObject({ status: 'active', apiCalls: 1 })
    expect(await connectionOf(kept)).toBe('connected')
  }, 180_000)

  it('no access token, refresh token, code or state in the runner\'s output', () => {
    const output = runner.output()
    expect(states.length).toBeGreaterThanOrEqual(6)
    for (const secret of [FAKE_ACCESS_TOKEN, FAKE_REFRESH_TOKEN, 'fake-auth-code', ...states]) expect(output).not.toContain(secret)
  })
})
