/**
 * WEB-17's runner side on the real runner (platform mode, as uid 65534 when the tests run as root) against RUN-01's
 * fake platform, whose default `GET /internal/v1/runner/ai-settings` answers `setAiSettings()` and whose heartbeat
 * answer carries its version, and the fake OpenAI-compatible model:
 *
 * - the organisation's connection, key and policies are applied before `/ready`: `LLM_Connection:list` shows the
 *   `org-` connection as the default, `managedSettings:get` the managed values from the runner's policy file (0600),
 *   `cloud-workspace:get-provider-policy` the slugs and version; the key is masked for every reader and in no file
 *   under the volume in any form;
 * - a chat on it reaches the model with the organisation's key; a model outside the allowed list is refused;
 * - an owner cannot delete, change, set up or duplicate it, or add a connection while workspace connections are off;
 * - a new key and a new policy reach the runner at the next heartbeat (`managedSettings:changed` pushed, the old key
 *   gone from the decrypted `credentials.enc`, a new chat on the new key); with allowed MCP servers set, the engine
 *   refuses to contact any other server;
 * - with the platform down the runner keeps what it applied, and applies the newer version once it is back;
 * - a connection the organisation stops sharing is removed with its key, even the workspace's only one;
 * - a restart with the platform down writes the kept policy again, with no warning; a new runner that never reached
 *   the platform starts with no organisation connection and sends `runner.warning`, then applies once it can;
 * - a shared connection whose provider refuses the key (a second fake model answering 401): the chat's error reaches the
 *   platform as one `runner.warning` `org_ai_connection_error` with the slug, `invalid_api_key` and the version applied,
 *   accepted by PLT-15's schema, without the provider's words; a second failing chat sends nothing more (10 minutes);
 *   a chat on the connection that works sends nothing.
 *
 * About a minute and a half (four runner starts).
 */
import { afterAll, beforeAll, describe, expect } from 'bun:test'
import { randomInt, randomUUID } from 'node:crypto'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import type { RunnerAiConnection, RunnerAiSettingsResponse } from '@nexgile/platform-client/internal'
import { startFakeLlmServer, type FakeLlmServer } from '../../electron/e2e/support/fake-llm-server.ts'
import { DataKeySet } from '../src/data-key.ts'
import { AI_CONNECTION_ERROR_WARNING } from '@nexgile/platform-client/internal'
import { APPLIED_STATE_FILE_NAME, MANAGED_CONNECTION_MESSAGE, UNAVAILABLE_WARNING, WORKSPACE_CONNECTIONS_OFF_MESSAGE } from '../src/providers/org-ai-settings.ts'
import { CloudSecretProtector, CREDENTIAL_FILE_HEADER_BYTES } from '../src/secret-protector.ts'
import { connectRpc, type RpcConn } from '../src/__tests__/helpers/rpc-client.ts'
import { startFakePlatform, TEST_DATA_KEY, type FakePlatform } from '../src/__tests__/helpers/fake-platform.ts'
import { canDropRoot, giveToChild, isRoot } from '../src/__tests__/helpers/run-as.ts'
import { runnerDirs as newRunnerDirs, runnerEvents, spawnRunner, type RunnerDirs, type RunnerProcess } from '../src/__tests__/helpers/runner-process.ts'
import { storySteps } from '../src/__tests__/helpers/story.ts'

// Platform mode refuses to start where it cannot make itself non-dumpable (prctl): Linux only (the runner image)
const platformModeRunnable = (!isRoot() || canDropRoot()) && process.platform === 'linux'

const FAKE_MODEL = 'fake-model'
const REPLY = 'WEB17_REPLY_FROM_THE_FAKE_MODEL'
const ROUTE = '/internal/v1/runner/ai-settings'
/** Letters that are not hex digits, so no 5-character piece of a key can match an id or a time by chance. */
const KEY_LETTERS = 'ghijklmnopqrstuvwxyz'
const newKey = (tag: string) => `sk-${tag}-${Array.from({ length: 36 }, () => KEY_LETTERS[randomInt(KEY_LETTERS.length)]).join('')}`
const KEY_1 = newKey('orgone')
const KEY_2 = newKey('orgtwo')
const SLUG = 'org-acme-fake'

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

/** The error a call is refused with (`<channel>: <code> <message>`), or 'ok'. */
const refusal = (call: Promise<unknown>): Promise<{ code: string; message: string } | 'ok'> =>
  call.then(() => 'ok' as const, (error: Error & { code?: string }) => ({ code: error.code ?? 'error', message: error.message }))

function walk(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    const st = statSync(path, { throwIfNoEntry: false })
    if (!st) continue
    if (st.isDirectory()) walk(path, out)
    else if (st.isFile()) out.push(path)
  }
  return out
}

/** The forms a key could be kept in: as written, hex, UTF-16LE, base64 (both alphabets, three alignments). */
function keyForms(key: string): Buffer[] {
  const forms = [Buffer.from(key), Buffer.from(Buffer.from(key).toString('hex')), Buffer.from(key, 'utf16le')]
  for (let shift = 0; shift < 3; shift++) {
    const shifted = Buffer.concat([Buffer.alloc(shift, 0x20), Buffer.from(key)])
    for (const encoding of ['base64', 'base64url'] as const) {
      const text = shifted.toString(encoding).replace(/=+$/, '')
      forms.push(Buffer.from(text.slice(shift === 0 ? 0 : 4, text.length - 4)))
    }
  }
  return forms
}

/** The files under `root` holding the key in any form (a file gone since the listing is skipped). */
function filesHolding(root: string, key: string): string[] {
  const forms = keyForms(key)
  return walk(root).filter(file => {
    try {
      const bytes = readFileSync(file)
      return forms.some(form => bytes.includes(form))
    } catch {
      return false
    }
  }).map(file => relative(root, file))
}

/** Every piece of `secret` longer than 4 characters that `text` contains. */
function piecesOf(secret: string, text: string): string[] {
  const out: string[] = []
  for (let i = 0; i + 5 <= secret.length; i++) if (text.includes(secret.slice(i, i + 5))) out.push(secret.slice(i, i + 5))
  return out
}

describe.skipIf(!platformModeRunnable)('organisation AI settings on a running runner (WEB-17)', () => {
  let platform: FakePlatform
  let llm: FakeLlmServer
  const dirs = runnerDirs()
  let runner: RunnerProcess | null = null
  let wsId = ''
  const ownerSub = randomUUID()
  const conns: RpcConn[] = []

  const connection = (over: Partial<RunnerAiConnection> = {}): RunnerAiConnection => ({
    slug: SLUG, name: 'Acme fake model', providerType: 'pi_compat', presetId: 'custom', baseUrl: llm.baseUrl, models: [FAKE_MODEL], defaultModel: FAKE_MODEL, apiKey: KEY_1, ...over,
  })
  const settings = (version: number, over: Partial<RunnerAiSettingsResponse> = {}): RunnerAiSettingsResponse => ({
    version,
    connections: [connection()],
    policy: { allowedModels: ['fake-*'], defaultPermissionMode: 'ask', allowWorkspaceConnections: false, defaultConnectionSlug: SLUG },
    ...over,
  })

  function credentialFile(p: FakePlatform): string {
    const dir = tempDir('runner-cred-')
    const file = join(dir, 'runner-credential')
    p.writeCredentialFile(file)
    giveToChild(dir)
    return file
  }

  async function start(p: FakePlatform, d: RunnerDirs): Promise<RunnerProcess> {
    const next = await spawnRunner({
      mode: 'platform',
      dirs: d,
      unprivileged: true,
      env: {
        NEXGILE_WORKSPACE_ID: p.workspaceId,
        NEXGILE_RUNNER_ID: p.runnerId,
        NEXGILE_PLATFORM_URL: p.url,
        NEXGILE_RUNNER_TOKEN_ISSUER: p.issuer,
        NEXGILE_RUNNER_JWKS_URL: p.jwksUrl,
        NEXGILE_RUNNER_CREDENTIAL_FILE: credentialFile(p),
        // The heartbeat every 1.5 s (30 s scaled), the retry from 50 ms to 3 s
        NEXGILE_RUNNER_TEST_TIME_SCALE: '0.05',
        TMPDIR: RUNNER_TMP,
      },
    })
    await next.waitReady(60_000)
    return next
  }

  async function connect(r: RunnerProcess, p: FakePlatform, role: 'owner' | 'editor' | 'viewer' = 'owner'): Promise<RpcConn> {
    const id = String(runnerEvents(r.output(), 'runner.engine_workspace').at(-1)?.id)
    const conn = await connectRpc(r.rpcUrl, await p.mintClientToken({ sub: role === 'owner' ? ownerSub : randomUUID(), role }), { workspaceId: id })
    await conn.invoke('window:switchWorkspace', id)
    conns.push(conn)
    return conn
  }

  async function closeAll(): Promise<void> {
    for (const conn of conns.splice(0)) await conn.close().catch(() => {})
  }

  const listed = async (conn: RpcConn) => (await conn.invoke<Array<{ slug: string; name: string; providerType: string; isDefault: boolean; isAuthenticated: boolean }>>('LLM_Connection:listWithStatus'))
    .map(c => ({ slug: c.slug, name: c.name, providerType: c.providerType, isDefault: c.isDefault, isAuthenticated: c.isAuthenticated }))
  const providerPolicy = (conn: RpcConn) => conn.invoke<{ allowWorkspaceConnections: boolean; orgConnectionSlugs: string[]; aiSettingsVersion: number }>('cloud-workspace:get-provider-policy')
  const policyFile = (d: RunnerDirs) => join(d.config, 'managed-settings.json')
  /** The runner's decrypted credential store (RUN-04's protector with the fake platform's test data key). */
  const decryptedStore = (d: RunnerDirs, p: FakePlatform) => {
    const protector = new CloudSecretProtector(new DataKeySet({ keyId: TEST_DATA_KEY.keyId, key: Buffer.from(TEST_DATA_KEY.key, 'base64') }, []), p.workspaceId)
    return protector.decrypt(readFileSync(join(d.config, 'credentials.enc')).subarray(CREDENTIAL_FILE_HEADER_BYTES))
  }
  const applies = (r: RunnerProcess) => runnerEvents(r.output(), 'org_ai_settings.apply')
  const down = (p: FakePlatform) => p.route('GET', ROUTE, () => Response.json({ error: { code: 'unavailable', message: 'down for the test' } }, { status: 503 }))

  /** A chat's turn on the session, done. */
  async function turn(conn: RpcConn, sessionId: string, text: string): Promise<void> {
    const from = conn.events.length
    await conn.invoke('sessions:sendMessage', sessionId, text)
    await until('the turn', () => conn.events.slice(from).some(e => e.channel === 'session:event' && (e.args?.[0] as { type?: string; sessionId?: string })?.type === 'complete' && (e.args?.[0] as { sessionId?: string }).sessionId === sessionId), 90_000)
  }
  const bearer = (key: string) => llm.requests.filter(r => r.headers.authorization === `Bearer ${key}`).length

  beforeAll(async () => {
    platform = await startFakePlatform({ onBootstrapReissued: () => {} })
    llm = await startFakeLlmServer({ reply: REPLY, model: FAKE_MODEL })
    platform.setAiSettings(settings(1))
    runner = await start(platform, dirs)
    wsId = String(runnerEvents(runner.output(), 'runner.engine_workspace').at(-1)?.id)
  }, 90_000)

  afterAll(async () => {
    await closeAll()
    if (runner && runner.proc.exitCode === null) await runner.stop('SIGKILL')
    await platform?.stop()
    await llm?.close()
  })

  const step = storySteps()

  step('applied before /ready: the org- connection as the default, its key masked and in no file, the policy file and the managed settings', async () => {
    // Applied before the runner answered /ready (waitReady returned only then)
    expect(applies(runner!).map(f => [f.result, f.settings_version])).toEqual([['ok', 1]])
    expect(platform.requests.filter(r => r.path === ROUTE).length).toBeGreaterThanOrEqual(1)

    const owner = await connect(runner!, platform)
    expect(await listed(owner)).toEqual([{ slug: SLUG, name: 'Acme fake model', providerType: 'pi_compat', isDefault: true, isAuthenticated: true }])
    expect(await providerPolicy(owner)).toEqual({ enabledSignIns: [], allowWorkspaceConnections: false, orgConnectionSlugs: [SLUG], aiSettingsVersion: 1 } as never)

    // The runner's policy file: the managed keys only, 0600, the engine's only managed source
    expect(JSON.parse(readFileSync(policyFile(dirs), 'utf8'))).toEqual({ allowedModels: ['fake-*'], defaultPermissionMode: 'ask' })
    expect(statSync(policyFile(dirs)).mode & 0o777).toBe(0o600)
    const managed = await owner.invoke<{ active: boolean; settings: Record<string, unknown>; origins: Record<string, string> }>('managedSettings:get')
    expect([managed.active, managed.settings]).toEqual([true, { allowedModels: ['fake-*'], defaultPermissionMode: 'ask' }])
    expect(managed.origins.allowedModels).toContain(policyFile(dirs))

    // The key: masked for the owner (the prefix, bullets, the last four), in no file in any form, in no output line
    const masked = await owner.invoke<string | null>('LLM_Connection:getApiKey', SLUG)
    expect(masked).toEndWith(KEY_1.slice(-4))
    expect(masked).toContain('••')
    expect(piecesOf(KEY_1.slice(10, -4), String(masked))).toEqual([])
    expect(filesHolding(dirs.root, KEY_1)).toEqual([])
    expect(decryptedStore(dirs, platform)).toContain(KEY_1)
    expect(readFileSync(join(dirs.config, APPLIED_STATE_FILE_NAME), 'utf8')).not.toContain(KEY_1.slice(10, 20))
    expect(piecesOf(KEY_1.slice(7), runner!.output())).toEqual([])
    console.log(`[web-17] key at rest: 0 matches for the organisation key in ${keyForms(KEY_1).length} forms across ${walk(dirs.root).length} files of the volume`)
  }, 60_000)

  step('a chat on the organisation\'s connection reaches the model with its key; a model outside the allowed list is refused', async () => {
    const owner = await connect(runner!, platform)
    // No connection named: the workspace's default, the organisation's
    const sessionId = (await owner.invoke<{ id: string }>('sessions:create', wsId, { workingDirectory: 'none' })).id
    await turn(owner, sessionId, 'WEB17 say hello')
    expect(bearer(KEY_1)).toBeGreaterThanOrEqual(1)
    const refused = await refusal(owner.invoke('sessions:create', wsId, { workingDirectory: 'none', llmConnection: SLUG, model: 'other-model' }))
    expect(refused).not.toBe('ok')
    expect((refused as { message: string }).message).toContain('does not allow the model "other-model"')
  }, 120_000)

  step('an owner cannot delete, change, set up or duplicate it, nor add a connection while workspace connections are off', async () => {
    const owner = await connect(runner!, platform)
    const managedRefusals = await Promise.all([
      refusal(owner.invoke('LLM_Connection:delete', SLUG)),
      refusal(owner.invoke('LLM_Connection:save', { slug: SLUG, name: 'Mine now', providerType: 'pi_compat', authType: 'api_key_with_endpoint', baseUrl: llm.baseUrl, createdAt: Date.now() })),
      refusal(owner.invoke('settings:setupLlmConnection', { slug: SLUG, credential: 'sk-replaced-by-a-member', baseUrl: llm.baseUrl })),
      refusal(owner.invoke('LLM_Connection:duplicate', SLUG, 'My copy')),
      // A name that would give an org- slug
      refusal(owner.invoke('LLM_Connection:duplicate', SLUG, 'Org Acme')),
    ])
    for (const r of managedRefusals) expect(r).toEqual({ code: 'FORBIDDEN_ROLE', message: expect.stringContaining(MANAGED_CONNECTION_MESSAGE) })
    const policyRefusals = await Promise.all([
      refusal(owner.invoke('LLM_Connection:save', { slug: 'mine', name: 'Mine', providerType: 'pi_compat', authType: 'api_key_with_endpoint', baseUrl: llm.baseUrl, createdAt: Date.now() })),
      refusal(owner.invoke('settings:setupLlmConnection', { slug: 'mine', credential: 'sk-a-member-key-000', baseUrl: llm.baseUrl, customEndpoint: { api: 'openai-completions' }, models: [FAKE_MODEL] })),
    ])
    for (const r of policyRefusals) expect(r).toEqual({ code: 'FORBIDDEN_ROLE', message: expect.stringContaining(WORKSPACE_CONNECTIONS_OFF_MESSAGE) })
    expect((await listed(owner)).map(c => c.slug)).toEqual([SLUG])
    expect(await owner.invoke<string | null>('LLM_Connection:getApiKey', SLUG)).toEndWith(KEY_1.slice(-4))
    const refusedLines = runnerEvents(runner!.output(), 'provider.setup').filter(f => f.result === 'refused')
    expect(refusedLines.map(f => f.reason).sort()).toEqual(['org_managed', 'org_managed', 'org_managed', 'org_managed', 'org_policy', 'org_policy'])
  }, 30_000)

  step('a new key and policy arrive at the next heartbeat: managedSettings:changed is pushed, the old key leaves the store, a new chat uses the new key, another MCP server is refused', async () => {
    const owner = await connect(runner!, platform)
    const from = owner.events.length
    // A chat that runs with Bypass permissions, which the new policy forbids
    const bypass = (await owner.invoke<{ id: string }>('sessions:create', wsId, { workingDirectory: 'none', permissionMode: 'allow-all' })).id
    const levelOf = async (id: string) => (await owner.invoke<{ permissionMode: string }>('sessions:getPermissionModeState', id)).permissionMode
    expect(await levelOf(bypass)).toBe('allow-all')
    const at = performance.now()
    platform.setAiSettings(settings(2, { connections: [connection({ apiKey: KEY_2 })], policy: { allowedModels: ['fake-*', 'gpt-4.1*'], allowedMcpServers: ['url:https://mcp.example.com/*'], defaultPermissionMode: 'ask', allowBypassPermissions: false, allowWorkspaceConnections: false, defaultConnectionSlug: SLUG } }))
    await until('version 2', async () => (await providerPolicy(owner)).aiSettingsVersion === 2)
    const ms = Math.round(performance.now() - at)
    console.log(`[web-17] a new key and policy applied ${ms} ms after the platform changed them (heartbeat every 1.5 s at this time scale; 30 s in production)`)
    expect(ms).toBeLessThan(10_000)
    const changed = await until('managedSettings:changed', () => owner.events.slice(from).find(e => e.channel === 'managedSettings:changed' && JSON.stringify(e.args).includes('gpt-4.1*')))
    expect((changed.args?.[0] as { settings: Record<string, unknown> }).settings).toEqual({ allowedModels: ['fake-*', 'gpt-4.1*'], allowedMcpServers: ['url:https://mcp.example.com/*'], defaultPermissionMode: 'ask', allowBypassPermissions: false })
    // Bypass permissions: the open chat went on in Auto, a new one that asks for it gets Auto, and choosing it is refused
    await until('the open chat in Auto', async () => (await levelOf(bypass)) === 'guarded')
    const asked = (await owner.invoke<{ id: string }>('sessions:create', wsId, { workingDirectory: 'none', permissionMode: 'allow-all' })).id
    expect(await levelOf(asked)).toBe('guarded')
    expect(await refusal(owner.invoke('sessions:command', asked, { type: 'setPermissionMode', mode: 'allow-all' })))
      .toMatchObject({ message: expect.stringContaining('Your organisation does not allow Bypass permissions') })
    // The engine's own check: an MCP server outside the list is not contacted. The source is marked tested on disk,
    // since only a tested one is ever reached.
    const other = await owner.invoke<{ slug: string }>('sources:create', wsId, { name: 'Other MCP', type: 'mcp', mcp: { transport: 'http', url: 'https://mcp.other.example.org/mcp', authType: 'none' } })
    const sourceFile = walk(dirs.root).find(file => file.endsWith(`/sources/${other.slug}/config.json`))!
    writeFileSync(sourceFile, JSON.stringify({ ...JSON.parse(readFileSync(sourceFile, 'utf8')), connectionStatus: 'connected' }))
    const tools = await owner.invoke<{ success: boolean; error?: string }>('sources:getMcpTools', wsId, other.slug)
    expect(tools.success).toBe(false)
    expect(tools.error).toMatch(/^Your organisation does not allow the MCP server ".+" \(managed settings: allowedMcpServers\)\.$/)
    expect(await owner.invoke<string | null>('LLM_Connection:getApiKey', SLUG)).toEndWith(KEY_2.slice(-4))
    const store = decryptedStore(dirs, platform)
    expect([store.includes(KEY_2), store.includes(KEY_1)]).toEqual([true, false])
    for (const key of [KEY_1, KEY_2]) expect(filesHolding(dirs.root, key)).toEqual([])

    // A new chat uses the new key at once. (A chat whose Pi process is already running keeps the key it started with
    // until that process restarts, as when an owner replaces a key in Settings > AI: the engine's restart signature
    // holds no credential.)
    const before = bearer(KEY_2)
    const next = (await owner.invoke<{ id: string }>('sessions:create', wsId, { workingDirectory: 'none' })).id
    await turn(owner, next, 'WEB17 after the rotation')
    expect(bearer(KEY_2)).toBeGreaterThan(before)
  }, 120_000)

  step('with the platform down the runner keeps what it applied, then applies the newer version once it is back', async () => {
    const owner = await connect(runner!, platform)
    down(platform)
    const failedBefore = runnerEvents(runner!.output(), 'org_ai_settings.fetch').length
    platform.setAiSettings(settings(3, { connections: [], policy: { allowWorkspaceConnections: true } }))
    const failed = await until('a failed fetch', () => runnerEvents(runner!.output(), 'org_ai_settings.fetch').slice(failedBefore).find(f => f.result === 'failed'))
    expect(failed).toMatchObject({ status: 503, settings_version: 2 })
    // A few retries later: still version 2, its connection and its policy
    await Bun.sleep(1_500)
    expect(await providerPolicy(owner)).toMatchObject({ aiSettingsVersion: 2, orgConnectionSlugs: [SLUG], allowWorkspaceConnections: false })
    expect((await listed(owner)).map(c => c.slug)).toEqual([SLUG])
    expect(JSON.parse(readFileSync(policyFile(dirs), 'utf8')).allowedModels).toEqual(['fake-*', 'gpt-4.1*'])
    // A runner that applied before sends no warning
    expect(platform.runnerEvents().filter(e => e.type === 'runner.warning')).toEqual([])

    const at = performance.now()
    platform.unroute('GET', ROUTE)
    await until('version 3', async () => (await providerPolicy(owner)).aiSettingsVersion === 3)
    console.log(`[web-17] the platform back: version 3 applied after ${Math.round(performance.now() - at)} ms`)
  }, 60_000)

  step('a connection the organisation stops sharing is removed with its key, even the workspace\'s only one; the policy file empties', async () => {
    const owner = await connect(runner!, platform)
    expect(await listed(owner)).toEqual([])
    expect(await owner.invoke<string | null>('LLM_Connection:getApiKey', SLUG)).toBeNull()
    expect(decryptedStore(dirs, platform)).not.toContain(KEY_2)
    expect(JSON.parse(readFileSync(policyFile(dirs), 'utf8'))).toEqual({})
    expect((await owner.invoke<{ active: boolean }>('managedSettings:get')).active).toBe(false)
    expect(await providerPolicy(owner)).toMatchObject({ allowWorkspaceConnections: true, orgConnectionSlugs: [] })
    // Workspace connections are allowed again
    expect(await owner.invoke<unknown>('LLM_Connection:save', { slug: 'mine', name: 'Mine', providerType: 'anthropic', authType: 'api_key', createdAt: Date.now() })).toMatchObject({ success: true })
    expect((await listed(owner)).map(c => c.slug)).toEqual(['mine'])
    expect(applies(runner!).map(f => f.settings_version)).toEqual([1, 2, 3])
  }, 30_000)

  step('a restart with the platform down writes the kept policy again and keeps the connection, with no warning', async () => {
    let owner = await connect(runner!, platform)
    platform.setAiSettings(settings(4, { connections: [connection({ apiKey: KEY_2 })] }))
    await until('version 4', async () => (await providerPolicy(owner)).aiSettingsVersion === 4)
    // The workspace's own connection was its default before: the organisation's default does not replace it
    expect((await listed(owner)).map(c => [c.slug, c.isDefault])).toEqual([['mine', true], [SLUG, false]])

    await closeAll()
    await runner!.stop()
    down(platform)
    runner = await start(platform, dirs)
    expect(runnerEvents(runner.output(), 'org_ai_settings.restore')).toEqual([expect.objectContaining({ settings_version: 4, connections: 1 })])
    owner = await connect(runner, platform)
    expect(JSON.parse(readFileSync(policyFile(dirs), 'utf8'))).toEqual({ allowedModels: ['fake-*'], defaultPermissionMode: 'ask' })
    expect((await owner.invoke<{ settings: Record<string, unknown> }>('managedSettings:get')).settings).toEqual({ allowedModels: ['fake-*'], defaultPermissionMode: 'ask' })
    expect(await providerPolicy(owner)).toMatchObject({ aiSettingsVersion: 4, orgConnectionSlugs: [SLUG], allowWorkspaceConnections: false })
    expect(await owner.invoke<string | null>('LLM_Connection:getApiKey', SLUG)).toEndWith(KEY_2.slice(-4))
    await Bun.sleep(2_000)
    expect(platform.runnerEvents().filter(e => e.type === 'runner.warning')).toEqual([])
    platform.unroute('GET', ROUTE)
    await closeAll()
    await runner.stop()
  }, 120_000)

  step('a new runner that never reached the platform starts with no organisation connection and sends runner.warning, then applies once it can', async () => {
    const fresh = await startFakePlatform({ onBootstrapReissued: () => {} })
    const freshDirs = runnerDirs()
    let second: RunnerProcess | null = null
    try {
      fresh.setAiSettings(settings(5))
      down(fresh)
      second = await start(fresh, freshDirs)
      const owner = await connect(second, fresh)
      expect(await listed(owner)).toEqual([])
      expect(await providerPolicy(owner)).toMatchObject({ allowWorkspaceConnections: true, orgConnectionSlugs: [], aiSettingsVersion: 0 })
      expect(JSON.parse(readFileSync(policyFile(freshDirs), 'utf8'))).toEqual({})
      const warnings = await until('runner.warning', () => {
        const found = fresh.runnerEvents().filter(e => e.type === 'runner.warning')
        return found.length > 0 ? found : null
      })
      expect(warnings.map(e => e.data)).toEqual([{ code: UNAVAILABLE_WARNING }])

      fresh.unroute('GET', ROUTE)
      await until('version 5', async () => (await providerPolicy(owner)).aiSettingsVersion === 5)
      expect((await listed(owner)).map(c => [c.slug, c.isDefault])).toEqual([[SLUG, true]])
      // Still one warning: it is sent once
      expect(fresh.runnerEvents().filter(e => e.type === 'runner.warning')).toHaveLength(1)
    } finally {
      await closeAll()
      if (second && second.proc.exitCode === null) await second.stop('SIGKILL')
      await fresh.stop()
    }
  }, 120_000)
  step('a shared connection whose provider refuses the key: one runner.warning with its slug, the code and the version, no provider words; held back for 10 minutes; nothing for a connection that works', async () => {
    const fresh = await startFakePlatform({ onBootstrapReissued: () => {} })
    const providerWords = `Incorrect API key provided: web17-${randomUUID().slice(0, 8)}`
    const refusing = await startFakeLlmServer({ reply: REPLY, model: FAKE_MODEL, respond: () => ({ error: { status: 401, message: providerWords } }) })
    const freshDirs = runnerDirs()
    const REFUSED = 'org-acme-refused'
    let third: RunnerProcess | null = null
    try {
      fresh.setAiSettings(settings(6, {
        connections: [connection({ slug: REFUSED, name: 'Acme refused', baseUrl: refusing.baseUrl }), connection()],
        policy: { allowedModels: ['fake-*'], allowWorkspaceConnections: false, defaultConnectionSlug: REFUSED },
      }))
      third = await start(fresh, freshDirs)
      const owner = await connect(third, fresh)
      // Both applied (in either order), the refused one the default
      expect((await listed(owner)).map(c => [c.slug, c.isDefault]).sort()).toEqual([[SLUG, false], [REFUSED, true]])
      const ws = String(runnerEvents(third.output(), 'runner.engine_workspace').at(-1)?.id)
      const reports = () => fresh.runnerEvents().filter(e => e.type === 'runner.warning' && e.data.code === AI_CONNECTION_ERROR_WARNING)
      /**
       * A chat whose provider refuses the key, to its end. The engine takes the first 401 for an expired token and sends
       * the message once more, so a `complete` can come before any error: wait for the `typed_error` the person sees,
       * then for the `complete` after it.
       */
      const failedTurn = async (sessionId: string, text: string) => {
        const from = owner.events.length
        const seen = () => owner.events.slice(from)
          .filter(e => e.channel === 'session:event')
          .map(e => e.args?.[0] as { type?: string; sessionId?: string; error?: { code?: string } })
          .filter(e => e?.sessionId === sessionId)
        await owner.invoke('sessions:sendMessage', sessionId, text)
        const error = await until('the chat\'s typed_error', () => seen().find(e => e.type === 'typed_error'), 90_000)
        await until('the end of the turn', () => seen().slice(seen().indexOf(error) + 1).some(e => e.type === 'complete'), 90_000)
        return error
      }

      // A chat on the workspace's default, the refused connection: the person sees the error, the platform gets the code
      const failing = (await owner.invoke<{ id: string }>('sessions:create', ws, { workingDirectory: 'none' })).id
      expect((await failedTurn(failing, 'WEB17 is the shared key good?')).error?.code).toBe('invalid_api_key')
      expect(refusing.requests.length).toBeGreaterThan(0)
      const sent = await until('the report', () => (reports().some(e => e.data.errorCode === 'invalid_api_key') ? reports() : null))
      // The chat's title, made beside it, may report the general code first; the precise one is the last
      expect(sent.at(-1)!.data).toEqual({ code: AI_CONNECTION_ERROR_WARNING, connectionSlug: REFUSED, errorCode: 'invalid_api_key', settingsVersion: 6 })
      expect(sent.filter(e => e.data.errorCode === 'invalid_api_key')).toHaveLength(1)
      for (const e of sent) expect([e.data.connectionSlug, ['invalid_api_key', 'provider_error'].includes(String(e.data.errorCode))]).toEqual([REFUSED, true])
      // Accepted as PLT-15 checks it (the fake platform judges each event the same way), with none of the provider's words
      const answered = fresh.requests.filter(r => r.path === '/internal/v1/runner/events')
      expect(answered.length).toBeGreaterThan(0)
      expect(JSON.stringify(fresh.runnerEvents())).not.toContain(providerWords)
      expect(JSON.stringify(fresh.runnerEvents())).not.toContain('Incorrect API key')
      expect(runnerEvents(third.output(), 'org_ai_settings.connection_error').filter(f => f.sent === true && f.code === 'invalid_api_key')).toEqual([expect.objectContaining({ slug: REFUSED })])

      // A second failing chat: nothing more within 10 minutes
      const count = reports().length
      const again = (await owner.invoke<{ id: string }>('sessions:create', ws, { workingDirectory: 'none' })).id
      expect((await failedTurn(again, 'WEB17 and now?')).error?.code).toBe('invalid_api_key')
      await Bun.sleep(1_500)
      expect(reports()).toHaveLength(count)
      expect(runnerEvents(third.output(), 'org_ai_settings.connection_error').some(f => f.sent === false && f.slug === REFUSED)).toBe(true)

      // A chat on the connection that works: answered, nothing reported
      const working = (await owner.invoke<{ id: string }>('sessions:create', ws, { workingDirectory: 'none', llmConnection: SLUG, model: FAKE_MODEL })).id
      const before = llm.requests.length
      await turn(owner, working, 'WEB17 on the working connection')
      expect(llm.requests.length).toBeGreaterThan(before)
      await Bun.sleep(1_500)
      expect(reports()).toHaveLength(count)
      expect(reports().every(e => e.data.connectionSlug === REFUSED)).toBe(true)
    } finally {
      await closeAll()
      if (third && third.proc.exitCode === null) await third.stop('SIGKILL')
      await fresh.stop()
      await refusing.close()
    }
  }, 180_000)
})
