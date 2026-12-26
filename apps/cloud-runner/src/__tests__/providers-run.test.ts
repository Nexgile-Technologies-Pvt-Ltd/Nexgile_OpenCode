/**
 * RUN-11 on the real runner (platform mode, as uid 65534 when the tests run as root) and RUN-10's guard, against
 * RUN-01's fake platform, the fake OpenAI-compatible model and a few local stubs (all listed in
 * `NEXGILE_DEV_ENDPOINT_HOSTS`, so only the runner's own checks stand between a call and them):
 *
 * - roles: an editor cannot add a connection, read a key or list a provider's models; a viewer or editor cannot test
 *   a setup with a stored connection's masked key against a capture server, which receives nothing;
 * - the four address channels refuse the metadata address, a private address, a user name in the address and a
 *   2,049 character address, store nothing and send nothing (the proxy, standing for the gateway, sees no request
 *   for them); a server key file and oversized values are refused;
 * - a wrong key answers the provider's parsed error; a model that never answers ends the test with `success: false`
 *   within 50 seconds while `/health` keeps answering; a third test while two run is refused and starts nothing
 *   (`runner_connection_tests_running` never above 2);
 * - the sign-ins are refused while the policy offers none; in a test build that offers them, a Claude or ChatGPT
 *   sign-in belongs to the client that started it and ends with a restart; OPS-16's `cloud.signin` switch turns them
 *   off at the next heartbeat while an existing connection keeps answering;
 * - saving and deleting a connection send `llm_connection.saved` and `llm_connection.deleted` with no part of the
 *   key, and the key is in no file under the volume as text;
 * - `NEXGILE_DEV_ENDPOINT_HOSTS` stops a production runner at start (exit 78).
 *
 * About 2 minutes (one connection test waits out its 45 second limit).
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { randomBytes, randomInt, randomUUID } from 'node:crypto'
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { startFakeLlmServer, type FakeLlmServer } from '../../../electron/e2e/support/fake-llm-server.ts'
import { askAdminMessage, INVALID_ADDRESS_MESSAGE, NOT_REACHABLE_MESSAGE } from '../providers/endpoint-check.ts'
import { DEV_ENDPOINT_HOSTS_ONLY } from '../providers/runner-settings.ts'
import { KEY_FILE_MESSAGE, TOO_LONG_MESSAGE } from '../providers/setup-checks.ts'
import { SIGNIN_NOT_OFFERED_MESSAGE } from '../providers/signin-policy.ts'
import { TOO_MANY_TESTS_MESSAGE } from '../providers/test-limiter.ts'
import { connectRpc, type RpcConn } from './helpers/rpc-client.ts'
import { startFakePlatform, type FakePlatform } from './helpers/fake-platform.ts'
import { canDropRoot, giveToChild, isRoot } from './helpers/run-as.ts'
import { devEndpointEnv, runnerDirs as newRunnerDirs, runnerEvents, runnerMustExit, spawnRunner, type RunnerDirs, type RunnerProcess } from './helpers/runner-process.ts'
import { storySteps } from './helpers/story.ts'

// Platform mode refuses to start where it cannot make itself non-dumpable (prctl): Linux only (the runner image)
const platformModeRunnable = (!isRoot() || canDropRoot()) && process.platform === 'linux'

const FAKE_MODEL = 'fake-model'
const REPLY = 'RUN11_REPLY_FROM_THE_FAKE_MODEL'
/** Letters that are not hex digits, so no 5-character piece of the key can match an id or a time by chance. */
const KEY_LETTERS = 'ghijklmnopqrstuvwxyz'
const CONNECTION_KEY = `sk-${Array.from({ length: 40 }, () => KEY_LETTERS[randomInt(KEY_LETTERS.length)]).join('')}`
const SIGNINS = 'claude,chatgpt,copilot'

const made: string[] = []
const tempDir = (prefix: string) => {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  made.push(dir)
  return dir
}
function runnerDirs(): RunnerDirs {
  const dirs = newRunnerDirs()
  made.push(dirs.root)
  return dirs
}
const RUNNER_TMP = tempDir('runner-tmp-')
giveToChild(RUNNER_TMP)

afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true })
})

async function until<T>(what: string, check: () => T | undefined | null | false | Promise<T | undefined | null | false>, timeoutMs = 20_000): Promise<T> {
  const end = performance.now() + timeoutMs
  for (;;) {
    const value = await check()
    if (value) return value
    if (performance.now() > end) throw new Error(`timed out waiting for ${what}`)
    await Bun.sleep(50)
  }
}

/** The error code a call is refused with, or 'ok'. */
const codeOf = (call: Promise<unknown>): Promise<string> => call.then(() => 'ok', (error: { code?: string }) => error.code ?? 'error')
/** The error message a call throws (a handler's own error), or 'ok'. */
const thrown = (call: Promise<unknown>): Promise<string> => call.then(() => 'ok', (error: Error) => error.message)

/** A TCP listener that counts connections and the bytes' first line, and never answers (a capture or a model that hangs). */
function silentServer() {
  const sockets = new Set<net.Socket>()
  const firstLines: string[] = []
  const server = net.createServer(socket => {
    sockets.add(socket)
    socket.once('data', chunk => firstLines.push(chunk.toString('latin1').split('\r\n')[0] ?? ''))
    socket.on('error', () => {})
    socket.on('close', () => sockets.delete(socket))
  })
  let port = 0
  return {
    get port() { return port },
    get url() { return `http://127.0.0.1:${port}/v1` },
    connections: () => firstLines.length,
    firstLines,
    listen: () => new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => { port = (server.address() as net.AddressInfo).port; resolve() })),
    close: () => new Promise<void>(resolve => { for (const s of sockets) s.destroy(); server.close(() => resolve()) }),
  }
}

/**
 * An HTTP proxy that refuses everything and records each request's target (`CONNECT host:port` or the absolute URL):
 * the runner's gateway here, so a request the checks let through shows up in `targets`.
 */
function refusingProxy() {
  const targets: string[] = []
  const sockets = new Set<net.Socket>()
  const server = net.createServer(socket => {
    sockets.add(socket)
    socket.once('data', chunk => {
      const [, target = ''] = (chunk.toString('latin1').split('\r\n')[0] ?? '').split(' ')
      targets.push(target)
      socket.end('HTTP/1.1 502 Bad Gateway\r\ncontent-length: 0\r\nconnection: close\r\n\r\n')
    })
    socket.on('error', () => {})
    socket.on('close', () => sockets.delete(socket))
  })
  let port = 0
  return {
    get url() { return `http://127.0.0.1:${port}` },
    targets,
    listen: () => new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => { port = (server.address() as net.AddressInfo).port; resolve() })),
    close: () => new Promise<void>(resolve => { for (const s of sockets) s.destroy(); server.close(() => resolve()) }),
  }
}

/** The OTLP/HTTP JSON collector: the gauge's values as they were exported. */
function gaugeReceiver(name: string) {
  const values: number[] = []
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(req) {
      if (new URL(req.url).pathname === '/v1/metrics') {
        try {
          const body = await req.json() as any
          for (const rm of body.resourceMetrics ?? []) for (const sm of rm.scopeMetrics ?? []) for (const m of sm.metrics ?? []) {
            if (m.name !== name) continue
            for (const p of m.gauge?.dataPoints ?? m.sum?.dataPoints ?? []) values.push(Number(p.asInt ?? p.asDouble ?? 0))
          }
        } catch {}
      }
      return Response.json({})
    },
  })
  return { url: `http://127.0.0.1:${server.port}`, values, stop: () => server.stop(true) }
}

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    const st = statSync(path, { throwIfNoEntry: false })
    if (!st) continue
    if (st.isDirectory()) walk(path, out)
    else if (st.isFile()) out.push(path)
  }
  return out
}
/**
 * The files under `dir` whose bytes contain `text` (`grep -rl`). The runner goes on writing meanwhile (a `.tmp` that is
 * renamed into its place): when a file is gone before it was read, the whole search begins again.
 */
function filesHolding(dir: string, text: string): string[] {
  for (let left = 20; ; left--) {
    try {
      return walk(dir).filter(f => readFileSync(f).includes(Buffer.from(text))).map(f => relative(dir, f))
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT' || left === 0) throw err
    }
  }
}

/** Every piece of `secret` longer than 4 characters that `text` contains. */
function piecesOf(secret: string, text: string): string[] {
  const out: string[] = []
  for (let i = 0; i + 5 <= secret.length; i++) if (text.includes(secret.slice(i, i + 5))) out.push(secret.slice(i, i + 5))
  return out
}

describe.skipIf(!platformModeRunnable)('AI providers on a running runner (RUN-11)', () => {
  let platform: FakePlatform
  let llm: FakeLlmServer
  const capture = silentServer()
  const hanging = silentServer()
  const proxy = refusingProxy()
  let wrongKey: ReturnType<typeof Bun.serve>
  let wrongKeyUrl = ''
  let gauge: ReturnType<typeof gaugeReceiver>
  const dirs = runnerDirs()
  let runner: RunnerProcess | null = null
  let wsId = ''
  const ownerSub = randomUUID()
  const conns: RpcConn[] = []

  function credentialFile(): string {
    const dir = tempDir('runner-cred-')
    const file = join(dir, 'runner-credential')
    platform.writeCredentialFile(file)
    giveToChild(dir)
    return file
  }

  async function start(env: Record<string, string> = {}): Promise<RunnerProcess> {
    const next = await spawnRunner({
      mode: 'platform',
      dirs,
      unprivileged: true,
      env: {
        NEXGILE_WORKSPACE_ID: platform.workspaceId,
        NEXGILE_RUNNER_ID: platform.runnerId,
        NEXGILE_PLATFORM_URL: platform.url,
        NEXGILE_RUNNER_TOKEN_ISSUER: platform.issuer,
        NEXGILE_RUNNER_JWKS_URL: platform.jwksUrl,
        NEXGILE_RUNNER_CREDENTIAL_FILE: credentialFile(),
        NEXGILE_RUNNER_TEST_TIME_SCALE: '0.05',
        NEXGILE_RUNNER_OTLP_ENDPOINT: gauge.url,
        NEXGILE_RUNNER_OTLP_PROTOCOL: 'http/json',
        NEXGILE_RUNNER_OTLP_INTERVAL_MS: '1000',
        // The proxy stands for the egress gateway: a request for a public or private address goes to it
        HTTP_PROXY: proxy.url,
        HTTPS_PROXY: proxy.url,
        http_proxy: proxy.url,
        https_proxy: proxy.url,
        NO_PROXY: 'localhost,127.0.0.1,::1',
        no_proxy: 'localhost,127.0.0.1,::1',
        TMPDIR: RUNNER_TMP,
        // Every local stub is allowed: only the runner's own checks stand between a call and them
        ...devEndpointEnv(llm.baseUrl, capture.url, hanging.url, wrongKeyUrl),
        ...env,
      },
    })
    await next.waitReady(60_000)
    wsId = String(runnerEvents(next.output(), 'runner.engine_workspace').at(-1)?.id)
    return next
  }

  async function connect(role: 'owner' | 'editor' | 'viewer', sub = role === 'owner' ? ownerSub : randomUUID()): Promise<RpcConn> {
    const conn = await connectRpc(runner!.rpcUrl, await platform.mintClientToken({ sub, role }), { workspaceId: wsId })
    await conn.invoke('window:switchWorkspace', wsId)
    conns.push(conn)
    return conn
  }

  async function closeAll(): Promise<void> {
    for (const conn of conns.splice(0)) await conn.close().catch(() => {})
  }

  async function restart(env: Record<string, string> = {}): Promise<void> {
    await closeAll()
    if (runner && runner.proc.exitCode === null) await runner.stop()
    runner = await start(env)
  }

  const list = async (conn: RpcConn) => (await conn.invoke<Array<{ slug: string }>>('LLM_Connection:list')).map(c => c.slug).sort()

  beforeAll(async () => {
    platform = await startFakePlatform({ onBootstrapReissued: () => {} })
    llm = await startFakeLlmServer({ reply: REPLY, model: FAKE_MODEL })
    await Promise.all([capture.listen(), hanging.listen(), proxy.listen()])
    wrongKey = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch: () => Response.json({ error: { message: 'Incorrect API key provided.', type: 'invalid_request_error', code: 'invalid_api_key' } }, { status: 401 }),
    })
    wrongKeyUrl = `http://127.0.0.1:${wrongKey.port}/v1`
    gauge = gaugeReceiver('runner_connection_tests_running')
    runner = await start()
  }, 90_000)

  afterAll(async () => {
    await closeAll()
    if (runner && runner.proc.exitCode === null) await runner.stop('SIGKILL')
    await platform?.stop()
    await llm?.close()
    await Promise.all([capture.close(), hanging.close(), proxy.close()])
    wrongKey?.stop(true)
    gauge?.stop()
  })

  /**
   * One story on one runner: the first step's connection is the one the later steps read and test, the sign-ins
   * are refused before the restart that offers them, and the heartbeat switch turns off what that restart offered.
   * Each step runs the steps before it first (`bun test --randomize`, DSK-13).
   */
  const step = storySteps()

  step('the owner adds a connection on the fake model; its key is in no file as text; saving and deleting send audit events without it', async () => {
    const owner = await connect('owner')
    await owner.invoke('LLM_Connection:save', { slug: 'fake-llm', name: 'Fake model', providerType: 'pi_compat', authType: 'api_key_with_endpoint', createdAt: Date.now() })
    expect(await owner.invoke<unknown>('settings:setupLlmConnection', {
      slug: 'fake-llm', credential: CONNECTION_KEY, baseUrl: llm.baseUrl, customEndpoint: { api: 'openai-completions' }, defaultModel: FAKE_MODEL, models: [FAKE_MODEL],
    })).toEqual({ success: true })
    await owner.invoke('LLM_Connection:setDefault', 'fake-llm')

    // A session on it answers, with the key from RUN-04's store
    const sessionId = (await owner.invoke<{ id: string }>('sessions:create', wsId, { permissionMode: 'allow-all', llmConnection: 'fake-llm', workingDirectory: 'none' })).id
    const from = owner.events.length
    await owner.invoke('sessions:sendMessage', sessionId, 'RUN11 say hello')
    await until('the turn', () => owner.events.slice(from).some(e => e.channel === 'session:event' && (e.args?.[0] as { type?: string; sessionId?: string })?.type === 'complete' && (e.args?.[0] as { sessionId?: string }).sessionId === sessionId), 90_000)
    expect(llm.requests.some(r => r.headers.authorization === `Bearer ${CONNECTION_KEY}`)).toBe(true)

    // The key, and its middle 16 characters, are in no file under the volume (credentials.enc holds it encrypted)
    const middle = CONNECTION_KEY.slice((CONNECTION_KEY.length - 16) / 2, (CONNECTION_KEY.length + 16) / 2)
    expect(filesHolding(dirs.root, CONNECTION_KEY)).toEqual([])
    expect(filesHolding(dirs.root, middle)).toEqual([])
    expect(walk(dirs.config).map(f => relative(dirs.config, f))).toContain('credentials.enc')
    expect(runner!.output()).not.toContain(middle)

    // A second connection, saved then deleted
    await owner.invoke('LLM_Connection:save', { slug: 'audit-temp', name: 'Audit temp', providerType: 'pi_compat', authType: 'api_key_with_endpoint', baseUrl: llm.baseUrl, createdAt: Date.now() })
    expect(await owner.invoke<{ success: boolean }>('LLM_Connection:delete', 'audit-temp')).toMatchObject({ success: true })

    const audit = () => platform.runnerEvents().filter(e => e.type === 'llm_connection.saved' || e.type === 'llm_connection.deleted')
    await until('the audit events', () => audit().some(e => e.type === 'llm_connection.deleted'), 30_000)
    // The save (no address yet) and the setup (its address and key)
    const saved = audit().filter(e => e.type === 'llm_connection.saved' && e.data.slug === 'fake-llm')
    expect(saved.map(e => e.userId)).toEqual([ownerSub, ownerSub])
    expect(saved[0]!.data).toEqual({ slug: 'fake-llm', providerType: 'pi_compat', authType: 'api_key_with_endpoint' })
    expect(saved[1]!.data).toEqual({ slug: 'fake-llm', providerType: 'pi_compat', authType: 'api_key_with_endpoint', host: '127.0.0.1' })
    const deleted = audit().filter(e => e.type === 'llm_connection.deleted')
    expect(deleted).toHaveLength(1)
    expect(deleted[0]!.userId).toBe(ownerSub)
    expect(deleted[0]!.data).toEqual({ slug: 'audit-temp', providerType: 'pi_compat', authType: 'api_key_with_endpoint', host: '127.0.0.1' })
    expect(piecesOf(CONNECTION_KEY, JSON.stringify(audit()))).toEqual([])
    expect(piecesOf(CONNECTION_KEY, JSON.stringify(platform.runnerEvents()))).toEqual([])
  }, 150_000)

  step('an editor or viewer cannot add a connection, read its key, list models or test a stored key against another address', async () => {
    const owner = await connect('owner')
    const editor = await connect('editor')
    const viewer = await connect('viewer')
    const before = await list(owner)
    const masked = await owner.invoke<string | null>('LLM_Connection:getApiKey', 'fake-llm')
    expect(typeof masked).toBe('string')
    expect(masked).not.toContain(CONNECTION_KEY)

    expect(await codeOf(editor.invoke('LLM_Connection:save', { slug: 'editor-added', name: 'Editor', providerType: 'pi_compat', authType: 'api_key_with_endpoint', baseUrl: llm.baseUrl, createdAt: Date.now() }))).toBe('FORBIDDEN_ROLE')
    expect(await codeOf(editor.invoke('settings:setupLlmConnection', { slug: 'editor-added', credential: 'sk-editor', baseUrl: llm.baseUrl, customEndpoint: { api: 'openai-completions' }, defaultModel: FAKE_MODEL, models: [FAKE_MODEL] }))).toBe('FORBIDDEN_ROLE')
    const testWithStoredKey = { provider: 'pi', apiKey: masked, connectionSlug: 'fake-llm', baseUrl: capture.url, piAuthProvider: 'openai', customEndpoint: { api: 'openai-completions' }, model: FAKE_MODEL }
    expect(await codeOf(viewer.invoke('settings:testLlmConnectionSetup', testWithStoredKey))).toBe('FORBIDDEN_ROLE')
    expect(await codeOf(editor.invoke('settings:testLlmConnectionSetup', testWithStoredKey))).toBe('FORBIDDEN_ROLE')
    expect(await codeOf(editor.invoke('LLM_Connection:getApiKey', 'fake-llm'))).toBe('FORBIDDEN_ROLE')
    expect(await codeOf(editor.invoke('LLM_Connection:listProviderModels', { providerPreset: 'litellm', baseUrl: capture.url, apiKey: masked, connectionSlug: 'fake-llm' }))).toBe('FORBIDDEN_ROLE')
    await Bun.sleep(500)
    expect(capture.connections()).toBe(0)
    expect(await list(owner)).toEqual(before)
  }, 60_000)

  step('the four address channels refuse the metadata, private and local addresses, a user name, an overlong address and a host off the allow-list, store nothing and send nothing', async () => {
    const owner = await connect('owner')
    const before = await list(owner)
    const proxied = proxy.targets.length
    const overlong = `https://api.example.com/v1/${'a'.repeat(2049 - 'https://api.example.com/v1/'.length)}`
    expect(overlong).toHaveLength(2049)
    const cases: Array<[string, string, string]> = [
      ['http://169.254.169.254/', NOT_REACHABLE_MESSAGE, 'cloud.ai.url.'],
      ['http://10.0.0.5:8000/v1', NOT_REACHABLE_MESSAGE, 'cloud.ai.url.privateAddress'],
      ['https://user:pass@api.example.com/v1', INVALID_ADDRESS_MESSAGE, 'cloud.ai.url.invalid'],
      [overlong, INVALID_ADDRESS_MESSAGE, 'cloud.ai.url.invalid'],
      ['http://localhost:11434/v1', NOT_REACHABLE_MESSAGE, 'cloud.ai.url.localAddress'],
      // A public name that is not on the workspace's allow-list (it does not resolve here, so the gateway's list decides)
      ['https://llm.not-allowed.example/v1', askAdminMessage('llm.not-allowed.example'), ''],
    ]
    for (const [url, message, key] of cases) {
      const answers = {
        setup: await owner.invoke<{ success: boolean; error?: string; reasonKey?: string }>('settings:setupLlmConnection', { slug: 'refused-setup', credential: 'sk-refused', baseUrl: url, customEndpoint: { api: 'openai-completions' }, defaultModel: FAKE_MODEL, models: [FAKE_MODEL] }),
        test: await owner.invoke<{ success: boolean; error?: string; reasonKey?: string }>('settings:testLlmConnectionSetup', { provider: 'pi', apiKey: 'sk-refused', baseUrl: url, piAuthProvider: 'openai', customEndpoint: { api: 'openai-completions' }, model: FAKE_MODEL }),
        save: await owner.invoke<{ success: boolean; error?: string; reasonKey?: string }>('LLM_Connection:save', { slug: 'refused-save', name: 'Refused', providerType: 'pi_compat', authType: 'api_key_with_endpoint', baseUrl: url, createdAt: Date.now() }),
        models: await owner.invoke<{ success: boolean; error?: string; reasonKey?: string }>('LLM_Connection:listProviderModels', { providerPreset: 'litellm', baseUrl: url, apiKey: 'sk-refused' }),
      }
      for (const [channel, answer] of Object.entries(answers)) {
        expect(answer.success, `${channel} ${url.slice(0, 40)}`).toBe(false)
        expect(answer.error, `${channel} ${url.slice(0, 40)}`).toBe(message)
        expect(answer.reasonKey ?? '', `${channel} ${url.slice(0, 40)}`).toStartWith(key)
      }
    }
    // A key file on the server, and values over their limits
    expect(await owner.invoke<unknown>('settings:setupLlmConnection', { slug: 'vertex', providerPreset: 'vertex', vertex: { projectId: 'p', region: 'us-central1', keyFile: '/data/config/credentials.enc' } })).toEqual({ success: false, error: KEY_FILE_MESSAGE })
    expect(await owner.invoke<unknown>('settings:setupLlmConnection', { slug: 'big-key', credential: 'k'.repeat(4 * 1024 + 1), baseUrl: llm.baseUrl, customEndpoint: { api: 'openai-completions' }, defaultModel: FAKE_MODEL, models: [FAKE_MODEL] })).toEqual({ success: false, error: TOO_LONG_MESSAGE })
    expect(await owner.invoke<unknown>('settings:setupLlmConnection', { slug: 'vertex', providerPreset: 'vertex', vertexCredentialsJson: 'j'.repeat(64 * 1024 + 1), vertex: { projectId: 'p', region: 'us-central1' } })).toEqual({ success: false, error: TOO_LONG_MESSAGE })

    await Bun.sleep(500)
    expect(await list(owner)).toEqual(before)
    const refusedHosts = ['169.254.169.254', '10.0.0.5', 'api.example.com', 'localhost', 'not-allowed.example']
    expect(proxy.targets.slice(proxied).filter(t => refusedHosts.some(h => t.includes(h)))).toEqual([])
    const refusals = runnerEvents(runner!.output(), 'provider.endpoint_refused')
    expect(refusals.length).toBeGreaterThanOrEqual(24)
    expect(JSON.stringify(refusals)).not.toContain('user:pass')
  }, 60_000)

  step('a wrong key answers the provider\'s error; a model that never answers ends within 50 s with /health up; a third test is refused', async () => {
    const owner = await connect('owner')
    expect(await owner.invoke<unknown>('settings:testLlmConnectionSetup', { provider: 'pi', apiKey: 'sk-wrong-key', baseUrl: wrongKeyUrl, piAuthProvider: 'openai', customEndpoint: { api: 'openai-completions' }, model: FAKE_MODEL })).toEqual({ success: false, error: 'Invalid API key' })

    const other = await connect('owner', randomUUID())
    const hang = { provider: 'pi', apiKey: 'sk-hanging', baseUrl: hanging.url, piAuthProvider: 'openai', customEndpoint: { api: 'openai-completions' }, model: FAKE_MODEL }
    const startedAt = performance.now()
    const first = owner.invoke<{ success: boolean; error?: string }>('settings:testLlmConnectionSetup', hang)
    const second = other.invoke<{ success: boolean; error?: string }>('settings:testLlmConnectionSetup', hang)
    await until('both tests at the model', () => hanging.connections() >= 2, 40_000)
    expect(await owner.invoke<unknown>('settings:testLlmConnectionSetup', hang)).toEqual({ success: false, error: TOO_MANY_TESTS_MESSAGE })
    expect(await other.invoke<unknown>('LLM_Connection:test', 'fake-llm')).toEqual({ success: false, error: TOO_MANY_TESTS_MESSAGE })
    expect(hanging.connections()).toBe(2)

    // /health answers 200 the whole time
    let settled = false
    const done = Promise.all([first, second]).finally(() => { settled = true })
    const health: number[] = []
    while (!settled) {
      health.push((await fetch(`${runner!.healthUrl}/health`).catch(() => null))?.status ?? 0)
      await Promise.race([done.catch(() => {}), Bun.sleep(1_000)])
    }
    const [a, b] = await done
    const seconds = (performance.now() - startedAt) / 1000
    expect(seconds).toBeLessThan(50)
    expect(a.success).toBe(false)
    expect(b.success).toBe(false)
    expect(health.length).toBeGreaterThan(10)
    expect(health.every(status => status === 200)).toBe(true)
    expect(hanging.connections()).toBe(2)

    const limited = runnerEvents(runner!.output(), 'provider.test').filter(e => e.result === 'limited')
    expect(limited.map(e => e.limit)).toEqual(['running', 'running'])
    await until('the gauge back at 0', () => gauge.values.at(-1) === 0, 10_000)
    expect(Math.max(...gauge.values)).toBe(2)
  }, 120_000)

  step('the sign-ins are refused while none is offered; the policy reports none', async () => {
    const owner = await connect('owner')
    expect(await owner.invoke<unknown>('cloud-workspace:get-provider-policy')).toEqual({ enabledSignIns: [], allowWorkspaceConnections: true, orgConnectionSlugs: [], aiSettingsVersion: 0 })
    for (const [channel, args] of [['onboarding:startClaudeOAuth', []], ['chatgpt:startOAuth', ['chatgpt-plus']], ['copilot:startOAuth', ['github-copilot']]] as const) {
      const error = await owner.invoke(channel, ...args).then(() => null, (e: Error & { code?: string }) => e)
      expect(error?.code, channel).toBe('NOT_OFFERED_IN_CLOUD')
      expect(error?.message, channel).toContain(SIGNIN_NOT_OFFERED_MESSAGE)
    }
  }, 30_000)

  step('in a test build that offers them, a sign-in belongs to the client that started it and ends with a restart', async () => {
    await restart({ NEXGILE_TEST_ENABLED_SIGNINS: SIGNINS })
    const a = await connect('owner')
    const b = await connect('owner')
    expect((await a.invoke<{ enabledSignIns: string[] }>('cloud-workspace:get-provider-policy')).enabledSignIns).toEqual(['chatgpt', 'claude', 'copilot'])

    // Claude: started by A, the code pasted by B finds no sign-in
    expect(await a.invoke<{ success: boolean; authUrl?: string }>('onboarding:startClaudeOAuth')).toMatchObject({ success: true, authUrl: expect.stringContaining('state=') })
    expect(await b.invoke<unknown>('onboarding:exchangeClaudeCode', 'code#state', 'claude-max')).toEqual({ success: false, error: 'OAuth session expired. Please start again.' })
    expect(await a.invoke<boolean>('onboarding:hasClaudeOAuthState')).toBe(true)
    expect(await b.invoke<boolean>('onboarding:hasClaudeOAuthState')).toBe(false)

    // ChatGPT: started by A, B's pasted address is refused, and so is A's with another state
    const flow = await a.invoke<{ flowId: string; state: string; authUrl: string }>('chatgpt:startOAuth', 'chatgpt-plus')
    expect(typeof flow.flowId).toBe('string')
    const pasted = (state: string) => `http://localhost:1455/auth/callback?code=run11-code&state=${state}`
    expect(await thrown(b.invoke('chatgpt:completeOAuthFromUrl', flow.flowId, pasted(flow.state)))).toContain('OAuth flow owned by different client')
    expect(await thrown(a.invoke('chatgpt:completeOAuthFromUrl', flow.flowId, pasted('another-state')))).toContain('state mismatch')
    expect(await a.invoke<unknown>('chatgpt:completeOAuthFromUrl', flow.flowId, 'https://example.com/?code=x&state=y')).toMatchObject({ success: false })

    // A restart ends both
    await restart({ NEXGILE_TEST_ENABLED_SIGNINS: SIGNINS })
    const again = await connect('owner')
    expect(await again.invoke<unknown>('onboarding:exchangeClaudeCode', 'code#state', 'claude-max')).toEqual({ success: false, error: 'OAuth session expired. Please start again.' })
    expect(await thrown(again.invoke('chatgpt:completeOAuthFromUrl', flow.flowId, pasted(flow.state)))).toContain('Unknown or expired ChatGPT OAuth flow')
    expect(JSON.stringify(runnerEvents(runner!.output(), 'provider.signin'))).not.toContain('run11-code')
  }, 150_000)

  step('cloud.signin in the heartbeat answer turns every sign-in off at the next heartbeat; a connection keeps answering', async () => {
    const owner = await connect('owner')
    expect(await owner.invoke<{ success: boolean }>('onboarding:startClaudeOAuth')).toMatchObject({ success: true })
    platform.setHeartbeatAnswer({ disabledFeatures: ['cloud.signin'] })
    try {
      await until('the switch read', () => runnerEvents(runner!.output(), 'runner.features').some(e => (e.disabled as string[] | undefined)?.includes('cloud.signin')), 20_000)
      expect(await codeOf(owner.invoke('onboarding:startClaudeOAuth'))).toBe('NOT_OFFERED_IN_CLOUD')
      expect(await codeOf(owner.invoke('chatgpt:startOAuth', 'chatgpt-plus'))).toBe('NOT_OFFERED_IN_CLOUD')
      expect(await codeOf(owner.invoke('copilot:startOAuth', 'github-copilot'))).toBe('NOT_OFFERED_IN_CLOUD')
      expect(await codeOf(owner.invoke('onboarding:exchangeClaudeCode', 'code#state', 'claude-max'))).toBe('NOT_OFFERED_IN_CLOUD')
      expect((await owner.invoke<{ enabledSignIns: string[] }>('cloud-workspace:get-provider-policy')).enabledSignIns).toEqual([])
      expect(runnerEvents(runner!.output(), 'provider.signin').filter(e => e.reason === 'switched_off').length).toBeGreaterThanOrEqual(4)

      // The fake model's connection still answers
      const requests = llm.requests.length
      const sessionId = (await owner.invoke<{ id: string }>('sessions:create', wsId, { permissionMode: 'allow-all', llmConnection: 'fake-llm', workingDirectory: 'none' })).id
      const from = owner.events.length
      await owner.invoke('sessions:sendMessage', sessionId, 'RUN11 still there?')
      await until('the turn', () => owner.events.slice(from).some(e => e.channel === 'session:event' && (e.args?.[0] as { type?: string; sessionId?: string })?.type === 'complete' && (e.args?.[0] as { sessionId?: string }).sessionId === sessionId), 90_000)
      expect(llm.requests.length).toBeGreaterThan(requests)
      const messages = (await owner.invoke<{ messages?: Array<{ role: string; content?: string }> }>('sessions:getMessages', sessionId))?.messages ?? []
      expect(JSON.stringify(messages)).toContain(REPLY)
    } finally {
      platform.setHeartbeatAnswer(null)
    }
    await until('the switch back on', () => (runnerEvents(runner!.output(), 'runner.features').at(-1)?.disabled as string[] | undefined)?.length === 0, 20_000)
    await until('the sign-ins back', async () => (await owner.invoke<{ enabledSignIns: string[] }>('cloud-workspace:get-provider-policy')).enabledSignIns.length === 3, 20_000)
  }, 150_000)

  it('NEXGILE_DEV_ENDPOINT_HOSTS stops a production runner at start (exit 78)', async () => {
    const d = runnerDirs()
    const { code, output } = await runnerMustExit({
      NEXGILE_RUNNER_MODE: 'dev',
      NEXGILE_ENV: 'production',
      NEXGILE_CONFIG_DIR: d.config,
      NEXGILE_WORKSPACE_ROOT: d.workspace,
      HOME: d.home,
      NEXGILE_RUNNER_DEV_TOKEN_FILE: d.devTokenFile,
      NEXGILE_DEV_ENDPOINT_HOSTS: '127.0.0.1:4120',
    })
    expect(code).toBe(78)
    expect(output).toContain(DEV_ENDPOINT_HOSTS_ONLY)
  }, 30_000)
})
