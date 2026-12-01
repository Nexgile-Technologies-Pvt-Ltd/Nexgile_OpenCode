/**
 * WEB-16 on a running runner: the real runner in `platform` mode (`NEXGILE_ENV=test`) with
 * `NEXGILE_SOURCE_OAUTH_CALLBACK_URL`, against the fake platform (`source-sign-ins`, `secrets` with the platform's
 * built-in OAuth clients in `platformEnv`) and the local stack's fake OAuth MCP server (`infra/dev/fake-oauth-mcp.ts`).
 * The browser's part (the provider's page and its redirect) is played with `fetch`, and platform-api's hosted callback
 * by a `source-oauth` platform call acting for the person, as M2's route makes it.
 *
 * Covers: a sign-in starts only with the hosted callback, sent to the provider as it is (no relay envelope), and is
 * recorded with platform-api (the state's hash, never the state) before the tab gets its answer; the hosted completion
 * exchanges the code once, signs the source in, pushes `sources:changed`, and `cloud-workspace:list-sources` shows it
 * connected; another person's completion is `wrong_account` and leaves the flow live; Deny ends it as `denied`; only
 * the `source-oauth` service reaches `oauth:completeHosted`; the platform's built-in Google client reaches the engine
 * (a Google sign-in's address names it) while an agent's `env` and the runner's own environment hold none of the five
 * names. Neither the state, the code nor the access token appears in the runner's output.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { createHash, randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startFakeLlmServer, toolCallsOnPrompt, toolResultTexts, type FakeLlmServer } from '../../../electron/e2e/support/fake-llm-server.ts'
import { FAKE_ACCESS_TOKEN, startFakeOAuthMcp, type FakeOAuthMcp } from '../../../../infra/dev/fake-oauth-mcp.ts'
import { connectRpc, type RpcConn } from './helpers/rpc-client.ts'
import { startFakePlatform, type FakePlatform } from './helpers/fake-platform.ts'
import { canDropRoot, giveToChild, isRoot } from './helpers/run-as.ts'
import { devEndpointEnv, runnerDirs, runnerEvents, spawnRunner, type RunnerProcess } from './helpers/runner-process.ts'

// Platform mode refuses to start where it cannot make itself non-dumpable (prctl): Linux only (the runner image)
const platformModeRunnable = (!isRoot() || canDropRoot()) && process.platform === 'linux'

const HOSTED = 'https://app.nexgile.example/api/v1/oauth/source-callback'
const FAKE_MODEL = 'fake-model'
const BUILT_IN = {
  GOOGLE_OAUTH_CLIENT_ID: 'web16-google-client.apps.googleusercontent.com',
  GOOGLE_OAUTH_CLIENT_SECRET: `web16-google-secret-${randomUUID()}`,
  MICROSOFT_OAUTH_CLIENT_ID: randomUUID(),
  SLACK_OAUTH_CLIENT_ID: '1234567890.0987654321',
  SLACK_OAUTH_CLIENT_SECRET: `web16-slack-secret-${randomUUID()}`,
}
const FAKE_SESSION = { permissionMode: 'allow-all', llmConnection: 'fake-llm', workingDirectory: 'none' } as const

const made: string[] = []
afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true })
})
function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  made.push(dir)
  return dir
}

type Started = { authUrl: string; state: string; flowId: string; expiresInMs: number }
type HostedResult = { ok: true; sourceSlug: string } | { ok: false; reason: string; sourceSlug?: string; providerError?: string }

describe.skipIf(!platformModeRunnable)('source sign-in through the hosted callback on a running runner (WEB-16)', () => {
  let platform: FakePlatform
  let oauth: FakeOAuthMcp
  let llm: FakeLlmServer
  let runner: RunnerProcess
  let wsId: string
  const conns: RpcConn[] = []
  const dirs = runnerDirs()
  made.push(dirs.root)

  const connect = async (sub: string, role: 'owner' | 'editor' | 'viewer' = 'editor') => {
    const conn = await connectRpc(runner.rpcUrl, await platform.mintClientToken({ sub, role }), { workspaceId: wsId })
    await conn.invoke('window:switchWorkspace', wsId)
    conns.push(conn)
    return conn
  }
  const service = async (actSub: string, name = 'source-oauth') => {
    const conn = await connectRpc(runner.rpcUrl, await platform.mintPlatformCall({ service: name, actSub }), { workspaceId: wsId })
    conns.push(conn)
    return conn
  }
  /** The provider's page and its button, as the person's browser follows them: the redirect's query. */
  const decide = async (authUrl: string, decision: 'approve' | 'deny'): Promise<URLSearchParams> => {
    const page = await fetch(authUrl)
    expect(page.status).toBe(200)
    expect(await page.text()).toContain('>Approve</button>')
    const url = new URL(authUrl)
    const res = await fetch(`${oauth.url}/authorize/decide?${url.searchParams}&decision=${decision}`, { redirect: 'manual' })
    expect(res.status).toBe(302)
    const back = new URL(res.headers.get('location')!)
    expect(`${back.origin}${back.pathname}`).toBe(HOSTED)
    return back.searchParams
  }
  /** An MCP source on the fake server, added by the owner (`sources:create` is the owner's; any editor signs it in). */
  let owner: RpcConn | null = null
  const addSource = async (name: string) => {
    owner ??= await connect(randomUUID(), 'owner')
    const created = await owner.invoke<{ slug: string }>('sources:create', wsId, { name, provider: 'fake-docs', type: 'mcp', mcp: { transport: 'http', url: `${oauth.url}/mcp`, authType: 'oauth' } })
    return created.slug
  }
  const signInEvents = () => runnerEvents(runner.output(), 'source.signin')

  beforeAll(async () => {
    oauth = await startFakeOAuthMcp({ port: 0, log: () => {} })
    llm = await startFakeLlmServer({
      reply: 'Done.',
      model: FAKE_MODEL,
      respond: toolCallsOnPrompt({ WEB16_ENV: [{ name: 'bash', arguments: { command: `printf 'NAMES:%s:END\\n' "$(env | cut -d= -f1 | sort | tr '\\n' ' ')"` } }] }),
    })
    platform = await startFakePlatform({ onBootstrapReissued: () => {} })
    platform.setSecrets({}, '1', BUILT_IN)
    const credDir = tempDir('web16-cred-')
    const credentialFile = join(credDir, 'runner-credential')
    platform.writeCredentialFile(credentialFile)
    giveToChild(credDir)
    const runnerTmp = tempDir('web16-tmp-')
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
  }, 120_000)

  afterAll(async () => {
    for (const conn of conns) await conn.close().catch(() => {})
    if (runner && runner.proc.exitCode === null) await runner.stop('SIGKILL')
    await platform?.stop()
    await oauth?.close()
    await llm?.close()
  })

  it('a person signs a source in: hosted callback sent as it is, recorded first, code exchanged once, sources:changed, listed connected', async () => {
    const sub = randomUUID()
    const person = await connect(sub)
    const slug = await addSource('Docs')

    const started = await person.invoke<Started>('oauth:start', { sourceSlug: slug, callbackUrl: HOSTED, joinLive: true })
    const authUrl = new URL(started.authUrl)
    expect(authUrl.searchParams.get('redirect_uri')).toBe(HOSTED)
    expect(authUrl.searchParams.get('state')).toBe(started.state)
    expect(authUrl.searchParams.get('code_challenge_method')).toBe('S256')
    // Recorded with platform-api before the answer: the state's hash, never the state
    const record = platform.sourceSignIns().find(r => r.flowId === started.flowId)
    expect(record).toMatchObject({ sourceSlug: slug, userId: sub, stateHash: createHash('sha256').update(started.state).digest('base64url') })
    expect(JSON.stringify(platform.requests.filter(r => r.path.endsWith('/source-sign-ins')))).not.toContain(started.state)

    const back = await decide(started.authUrl, 'approve')
    expect(back.get('state')).toBe(started.state)
    const code = back.get('code')!

    const from = person.events.length
    const hosted = await service(sub)
    expect(await hosted.invoke<HostedResult>('oauth:completeHosted', { flowId: started.flowId, state: started.state, code })).toEqual({ ok: true, sourceSlug: slug })
    expect(oauth.exchangedCodes).toContain(code)
    const pushed = await person.waitEvent('sources:changed', 10_000)
    expect(person.events.indexOf(pushed)).toBeGreaterThanOrEqual(from)
    expect(await person.invoke('oauth:status', { flowId: started.flowId })).toMatchObject({ live: false, outcome: { success: true } })

    const listed = await person.invoke<{ sources: Array<{ slug: string; connectionStatus?: string }> }>('cloud-workspace:list-sources')
    expect(listed.sources.find(s => s.slug === slug)).toMatchObject({ slug, name: 'Docs', type: 'mcp', enabled: true, connectionStatus: 'connected' })

    // The provider's redirect again (a reload): the flow is gone, the code is not sent twice
    const exchanges = oauth.exchangedCodes.length
    expect(await hosted.invoke<HostedResult>('oauth:completeHosted', { flowId: started.flowId, state: started.state, code })).toEqual({ ok: false, reason: 'expired' })
    expect(oauth.exchangedCodes).toHaveLength(exchanges)

    expect(signInEvents().filter(e => e.flowId === started.flowId).map(e => [e.step, e.result])).toEqual([['start', 'recorded'], ['complete', 'ok'], ['complete', 'expired']])
    const output = runner.output()
    for (const secret of [started.state, code, FAKE_ACCESS_TOKEN]) expect(output).not.toContain(secret)
  }, 60_000)

  it('another person\'s completion is wrong_account and leaves the flow; Deny then ends it as denied', async () => {
    const sub = randomUUID()
    const person = await connect(sub)
    const slug = await addSource('Notes')
    const started = await person.invoke<Started>('oauth:start', { sourceSlug: slug, callbackUrl: HOSTED, joinLive: true })

    const approved = await decide(started.authUrl, 'approve')
    const other = await service(randomUUID())
    expect(await other.invoke<HostedResult>('oauth:completeHosted', { flowId: started.flowId, state: started.state, code: approved.get('code')! })).toEqual({ ok: false, reason: 'wrong_account', sourceSlug: slug })
    expect(oauth.exchangedCodes).not.toContain(approved.get('code'))
    expect(await person.invoke('oauth:status', { flowId: started.flowId })).toMatchObject({ live: true })

    const denied = await decide(started.authUrl, 'deny')
    expect(denied.get('error')).toBe('access_denied')
    const hosted = await service(sub)
    expect(await hosted.invoke<HostedResult>('oauth:completeHosted', { flowId: started.flowId, state: started.state, error: denied.get('error')! })).toEqual({ ok: false, reason: 'denied', sourceSlug: slug, providerError: 'access_denied' })
    expect(await person.invoke('oauth:status', { flowId: started.flowId })).toMatchObject({ live: false, outcome: { success: false } })
    const listed = await person.invoke<{ sources: Array<{ slug: string; connectionStatus?: string }> }>('cloud-workspace:list-sources')
    expect(listed.sources.find(s => s.slug === slug)?.connectionStatus).not.toBe('connected')
    expect(signInEvents().filter(e => e.flowId === started.flowId).map(e => [e.step, e.result, e.reason])).toEqual([
      ['start', 'recorded', undefined], ['complete', 'wrong_account', 'another_person'], ['complete', 'denied', undefined],
    ])
  }, 60_000)

  it('refuses any other callback, a person or another service calling completeHosted, and records nothing for them', async () => {
    const sub = randomUUID()
    const person = await connect(sub)
    const slug = await addSource('Wiki')
    const records = platform.sourceSignIns().length
    const others = ['https://evil.example/cb', 'http://localhost:1/callback', 'https://evil.example/api/v1/oauth/source-callback', `${HOSTED}?x=1`, HOSTED.replace('https:', 'http:')]
    for (const args of [...others.map(callbackUrl => ({ sourceSlug: slug, callbackUrl })), { sourceSlug: slug, callbackPort: 8914 }, { sourceSlug: slug }]) {
      expect((await person.request('oauth:start', args)).error).toMatchObject({ code: 'HANDLER_ERROR', message: 'Unsupported callback URL' })
    }
    expect(platform.sourceSignIns()).toHaveLength(records)

    const started = await person.invoke<Started>('oauth:start', { sourceSlug: slug, callbackUrl: HOSTED, joinLive: true })
    const args = { flowId: started.flowId, state: started.state, code: 'not-used' }
    expect((await person.request('oauth:completeHosted', args)).error?.code).toBe('NOT_OFFERED_IN_CLOUD')
    const test = await service(sub, 'test')
    expect((await test.request('oauth:completeHosted', args)).error?.code).toBe('NOT_OFFERED_IN_CLOUD')
    expect(await person.invoke('oauth:status', { flowId: started.flowId })).toMatchObject({ live: true })
  }, 60_000)

  it('the platform\'s built-in clients reach the engine (a Google sign-in names its client) and no command\'s environment', async () => {
    owner ??= await connect(randomUUID(), 'owner')
    const google = await owner.invoke<{ slug: string }>('sources:create', wsId, { name: 'Gmail', provider: 'google', type: 'api', api: { baseUrl: 'https://gmail.googleapis.com/gmail/v1/', authType: 'oauth', googleService: 'gmail' } })
    const started = await owner.invoke<Started>('oauth:start', { sourceSlug: google.slug, callbackUrl: HOSTED, joinLive: true })
    const authUrl = new URL(started.authUrl)
    expect(authUrl.host).toBe('accounts.google.com')
    expect(authUrl.searchParams.get('client_id')).toBe(BUILT_IN.GOOGLE_OAUTH_CLIENT_ID)
    expect(authUrl.searchParams.get('redirect_uri')).toBe(HOSTED)

    // The runner's own environment (what a command it starts inherits)
    const names = await owner.invoke<string[]>('test:childEnvNames')
    for (const name of Object.keys(BUILT_IN)) expect(names).not.toContain(name)

    // An agent's Bash command
    await owner.invoke('LLM_Connection:save', { slug: 'fake-llm', name: 'Fake model', providerType: 'pi_compat', authType: 'api_key_with_endpoint', createdAt: Date.now() })
    expect(await owner.invoke<unknown>('settings:setupLlmConnection', {
      slug: 'fake-llm', credential: 'sk-web16-fake', baseUrl: llm.baseUrl, customEndpoint: { api: 'openai-completions' }, defaultModel: FAKE_MODEL, models: [FAKE_MODEL],
    })).toEqual({ success: true })
    await owner.invoke('LLM_Connection:setDefault', 'fake-llm')
    const session = await owner.invoke<{ id: string }>('sessions:create', wsId, FAKE_SESSION)
    const from = owner.events.length
    await owner.invoke('sessions:sendMessage', session.id, 'WEB16_ENV please')
    const end = performance.now() + 90_000
    for (;;) {
      const done = owner.events.slice(from).some(e => e.channel === 'session:event' && (e.args?.[0] as { type?: string; sessionId?: string })?.sessionId === session.id && (e.args?.[0] as { type?: string }).type === 'complete')
      if (done) break
      if (performance.now() > end) throw new Error(`the session never completed:\n${runner.output().slice(-3000)}`)
      await Bun.sleep(50)
    }
    const printed = llm.requests.flatMap(r => toolResultTexts(r.body)).flatMap(t => [...t.matchAll(/NAMES:([^:]*):END/g)].map(m => m[1]!.trim().split(/\s+/)))
    expect(printed).toHaveLength(1)
    expect(printed[0]).toContain('PATH')
    for (const name of Object.keys(BUILT_IN)) expect(printed[0]).not.toContain(name)
    // No value of theirs in the runner's output either
    for (const value of [BUILT_IN.GOOGLE_OAUTH_CLIENT_SECRET, BUILT_IN.SLACK_OAUTH_CLIENT_SECRET]) expect(runner.output()).not.toContain(value)
  }, 120_000)
})
