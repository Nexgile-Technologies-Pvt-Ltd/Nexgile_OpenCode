/**
 * WEB-17 step 4: the organisation's AI settings in a workspace, without a runner. A shared connection is built as the
 * setup screen would save its preset; an apply adds, replaces and removes `org-*` connections through the store (a
 * removal through `remove`, the runner's `removeManagedLlmConnection`, never a profile delete), stores a key only when
 * it changed, sets the organisation's default where the workspace has none of its own, writes the policy file (0600,
 * the managed keys only) before anything else and refreshes the managed settings; a failure keeps what was applied and
 * retries after 1 s doubling to 60 s, with one `runner.warning` when nothing was ever applied. The running-runner cases
 * are in `test/org-ai-settings.integration.test.ts`.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { RunnerAiSettingsResponse, type RunnerAiConnection } from '@nexgile/platform-client/internal'
import type { LlmConnection } from '@nexgile/shared/config'
import type { RunnerEventEntry } from '../../events-outbox.ts'
import { onLogEvent, setLogWriters } from '../../log.ts'
import { PlatformApiError, type PlatformApi, type PlatformRequest } from '../../platform-api.ts'
import { MetricsRegistry, setMetricsRegistry } from '../../telemetry/metrics.ts'
import {
  createOrgAiSettings,
  KEY_REFUSED_GAP_MS,
  managedPolicyFile,
  orgLlmConnection,
  policyFilePath,
  POLICY_FILE,
  RETRY_MAX_MS,
  UNAVAILABLE_WARNING,
  type OrgAiSettingsOptions,
  type OrgConnectionStore,
} from '../org-ai-settings.ts'
import { engineOrgConnectionSetup } from '../org-ai-settings-engine.ts'

// Key-shaped values built from parts, so the repo holds none
const KEY_A = ['sk', 'orgA', 'Q7mZ2xV9pL4kT8wR1nB6cY3hJ5'].join('-')
const KEY_B = ['sk', 'orgB', 'W2eR4tY6uI8oP0aS1dF3gH5jK7'].join('-')

const engine = engineOrgConnectionSetup()
const dirs: string[] = []
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
})

let lines: string[] = []
let logged: Array<{ event: string; fields: Record<string, unknown>; level: string }> = []
let restoreLog: () => void
let stopListening: () => void
beforeAll(() => {
  restoreLog = setLogWriters({ info: l => lines.push(l), warn: l => lines.push(l), error: l => lines.push(l) })
  stopListening = onLogEvent((event, fields, level) => logged.push({ event, fields, level }))
})
afterAll(() => {
  restoreLog()
  stopListening()
})
beforeEach(() => {
  lines = []
  logged = []
})
afterEach(() => setMetricsRegistry(null))

const deepseek = (over: Partial<RunnerAiConnection> = {}): RunnerAiConnection => ({ slug: 'org-acme-deepseek', name: 'Acme DeepSeek', providerType: 'pi', presetId: 'deepseek', models: ['deepseek-chat', 'deepseek-reasoner'], defaultModel: 'deepseek-chat', apiKey: KEY_A, ...over })
const custom = (over: Partial<RunnerAiConnection> = {}): RunnerAiConnection => ({ slug: 'org-acme-gateway', name: 'Acme gateway', providerType: 'pi_compat', presetId: 'custom', baseUrl: 'https://llm.acme.example/v1', models: ['acme-large'], apiKey: KEY_B, ...over })

describe('orgLlmConnection: a shared connection as the setup screen saves its preset', () => {
  it("a Pi provider's preset: its Pi provider, pi/ model ids, the organisation's models", () => {
    expect(orgLlmConnection(deepseek(), engine, 1)).toEqual({
      slug: 'org-acme-deepseek', name: 'Acme DeepSeek', createdAt: 1,
      providerType: 'pi', authType: 'api_key', piAuthProvider: 'deepseek',
      models: ['pi/deepseek-chat', 'pi/deepseek-reasoner'], defaultModel: 'pi/deepseek-chat', modelSelectionMode: 'userDefined3Tier',
      midStreamBehavior: engine.midStreamBehavior('pi'),
    })
    // A default model not among the listed ones (the platform refuses it) falls back to the first; repeats go
    expect(orgLlmConnection(deepseek({ models: ['deepseek-chat', 'deepseek-chat'], defaultModel: 'other' }), engine, 1)).toMatchObject({ models: ['pi/deepseek-chat'], defaultModel: 'pi/deepseek-chat' })
    // "Minimax Global" is the Pi SDK's `minimax`, as the setup screen sends it
    expect(orgLlmConnection(deepseek({ presetId: 'minimax-global', models: ['MiniMax-M2'], defaultModel: undefined }), engine, 1)).toMatchObject({ piAuthProvider: 'minimax', defaultModel: 'pi/MiniMax-M2' })
  })

  it("without listed models a Pi provider's connection follows the provider's list", () => {
    const connection = orgLlmConnection(deepseek({ models: [], defaultModel: undefined }), engine, 1)
    expect(connection).toMatchObject({ providerType: 'pi', piAuthProvider: 'deepseek', modelSelectionMode: 'automaticallySyncedFromProvider' })
    expect(connection.models).toEqual(engine.defaultModels('pi', 'deepseek'))
  })

  it('Anthropic at its own address, and at another one as an Anthropic-compatible endpoint', () => {
    const own = orgLlmConnection({ slug: 'org-claude', name: 'Claude', providerType: 'anthropic', presetId: 'anthropic', models: [], apiKey: KEY_A }, engine, 1)
    expect(own).toMatchObject({ providerType: 'anthropic', authType: 'api_key', models: engine.defaultModels('anthropic') })
    expect(own.defaultModel).toBeString()
    expect(orgLlmConnection({ slug: 'org-claude', name: 'Claude', providerType: 'anthropic', presetId: 'anthropic', models: ['claude-sonnet-5'], apiKey: KEY_A }, engine, 1)).toMatchObject({ providerType: 'anthropic', models: ['claude-sonnet-5'], defaultModel: 'claude-sonnet-5', modelSelectionMode: 'userDefined3Tier' })
    expect(orgLlmConnection({ slug: 'org-gw', name: 'Gateway', providerType: 'anthropic', presetId: 'anthropic', baseUrl: 'https://gw.acme.example', models: ['claude-sonnet-5'], apiKey: KEY_A }, engine, 1)).toMatchObject({
      providerType: 'pi_compat', authType: 'api_key_with_endpoint', piAuthProvider: 'anthropic', baseUrl: 'https://gw.acme.example', customEndpoint: { api: 'anthropic-messages' }, defaultModel: 'claude-sonnet-5',
    })
  })

  it('a custom address keeps its protocol; Manifest and OpenCode Go are OpenAI-compatible at their own address', () => {
    expect(orgLlmConnection(custom(), engine, 1)).toEqual({
      slug: 'org-acme-gateway', name: 'Acme gateway', createdAt: 1,
      providerType: 'pi_compat', authType: 'api_key_with_endpoint', piAuthProvider: 'openai',
      baseUrl: 'https://llm.acme.example/v1', customEndpoint: { api: 'openai-completions' },
      models: ['acme-large'], defaultModel: 'acme-large', modelSelectionMode: 'userDefined3Tier',
      midStreamBehavior: engine.midStreamBehavior('pi_compat'),
    })
    expect(orgLlmConnection(custom({ providerType: 'anthropic' }), engine, 1)).toMatchObject({ piAuthProvider: 'anthropic', customEndpoint: { api: 'anthropic-messages' } })
    expect(orgLlmConnection(custom({ presetId: 'manifest', baseUrl: undefined, models: ['auto'] }), engine, 1)).toMatchObject({ providerType: 'pi_compat', baseUrl: 'https://app.manifest.build/v1', customEndpoint: { api: 'openai-completions' } })
    expect(() => orgLlmConnection(custom({ models: [] }), engine, 1)).toThrow('custom needs a model')
  })

  it("what the organisation says about its own server's models reaches the engine: limits, pictures and prices (#1174)", () => {
    const connection = orgLlmConnection(custom({
      models: ['acme-large', 'acme-small', 'acme-free'],
      modelDetails: {
        'acme-large': { contextWindow: 1_000_000, maxOutputTokens: 64_000, readsImages: true, inputPrice: 0.3, cachedInputPrice: 0.006, outputPrice: 1.2 },
        'acme-small': { inputPrice: 0.1 },
      },
    }), engine, 1)
    expect(connection.defaultModel).toBe('acme-large')
    expect(connection.models).toEqual([
      expect.objectContaining({ id: 'acme-large', contextWindow: 1_000_000, maxOutputTokens: 64_000, supportsImages: true, pricing: { input: 0.3, output: 1.2, cacheRead: 0.006, cacheWrite: 0.3 } }),
      // Nothing said about its cache: that input costs what other input costs
      expect.objectContaining({ id: 'acme-small', contextWindow: 131_072, pricing: { input: 0.1, output: 0, cacheRead: 0.1, cacheWrite: 0.1 } }),
      'acme-free',
    ])
    expect(connection.models![1]).not.toHaveProperty('maxOutputTokens')
    expect(connection.models![1]).not.toHaveProperty('supportsImages')
  })

  it("a catalog provider through the catalog's own routing, named as the organisation named it", () => {
    const requesty = orgLlmConnection({ slug: 'org-router', name: 'Our router', providerType: 'pi_compat', presetId: 'requesty', models: ['anthropic/claude-sonnet-5'], apiKey: KEY_A }, engine, 1)
    expect(requesty).toMatchObject({ name: 'Our router', providerType: 'pi_compat', authType: 'api_key_with_endpoint', providerPreset: 'requesty', baseUrl: 'https://router.requesty.ai/v1', defaultModel: 'anthropic/claude-sonnet-5' })
    const fireworks = orgLlmConnection({ slug: 'org-fw', name: 'Fireworks', providerType: 'pi', presetId: 'fireworks', models: ['accounts/fireworks/models/kimi-k2'], apiKey: KEY_A }, engine, 1)
    expect(fireworks).toMatchObject({ providerType: 'pi', piAuthProvider: 'fireworks', providerPreset: 'fireworks', models: ['pi/accounts/fireworks/models/kimi-k2'], defaultModel: 'pi/accounts/fireworks/models/kimi-k2' })
    // No undefined keys from the catalog's "clear this" fields
    expect(Object.values(requesty).includes(undefined)).toBe(false)
  })
})

describe('managedPolicyFile', () => {
  it('holds only the managed keys; an empty list stays a list (nothing allowed)', () => {
    expect(managedPolicyFile({ allowWorkspaceConnections: false, defaultConnectionSlug: 'org-a' })).toEqual({})
    expect(managedPolicyFile({ allowedModels: ['gpt-4.1*'], allowedMcpServers: [], defaultPermissionMode: 'safe', allowWorkspaceConnections: true })).toEqual({ allowedModels: ['gpt-4.1*'], allowedMcpServers: [], defaultPermissionMode: 'safe' })
    // Bypass permissions: only that they are forbidden is a rule
    expect(managedPolicyFile({ allowBypassPermissions: false, allowWorkspaceConnections: true })).toEqual({ allowBypassPermissions: false })
    expect(managedPolicyFile({ allowBypassPermissions: true, allowWorkspaceConnections: true })).toEqual({})
  })

  it("is on the runner's tmpfs where it can be written, else beside the config", () => {
    expect(policyFilePath('/data/config', () => true)).toBe(POLICY_FILE)
    expect(policyFilePath('/data/config', () => false)).toBe(join('/data/config', 'managed-settings.json'))
  })
})

/** An in-memory store that records every call. */
function memoryStore(initial: LlmConnection[] = [], keys: Record<string, string> = {}, defaultSlug: string | null = initial[0]?.slug ?? null) {
  const connections = initial.map(c => structuredClone(c))
  const stored = new Map(Object.entries(keys))
  let def = defaultSlug
  const calls: string[] = []
  const store: OrgConnectionStore = {
    list: () => connections.map(c => structuredClone(c)),
    upsert: c => {
      calls.push(`upsert ${c.slug}`)
      const i = connections.findIndex(x => x.slug === c.slug)
      if (i === -1) connections.push(structuredClone(c))
      else connections[i] = structuredClone(c)
      if (def === null || !connections.some(x => x.slug === def)) def = connections[0]!.slug
      return i === -1 ? 'added' : 'updated'
    },
    remove: async slug => {
      calls.push(`remove ${slug}`)
      const i = connections.findIndex(x => x.slug === slug)
      stored.delete(slug)
      if (i === -1) return false
      connections.splice(i, 1)
      if (def === slug) def = connections[0]?.slug ?? null
      return true
    },
    getKey: async slug => stored.get(slug) ?? null,
    setKey: async (slug, key) => {
      calls.push(`setKey ${slug}`)
      stored.set(slug, key)
    },
    getDefault: () => def,
    setDefault: slug => {
      calls.push(`setDefault ${slug}`)
      def = slug
      return true
    },
  }
  return { store, calls, connections, keys: stored, get default() { return def } }
}

/** A platform whose `ai-settings` answers `next()` (parsed as the real client does) or throws. */
function fakeApi(next: () => unknown) {
  const requests: Array<PlatformRequest<unknown>> = []
  const api: PlatformApi = {
    baseUrl: 'http://platform.test',
    async call<T>(req: PlatformRequest<T>): Promise<T> {
      requests.push(req as PlatformRequest<unknown>)
      const answer = next()
      if (answer instanceof Error) throw answer
      return req.schema ? req.schema.parse(answer) : answer as T
    },
  }
  return { api, requests }
}

function settingsFor(store: OrgConnectionStore, api: PlatformApi, over: Partial<OrgAiSettingsOptions> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'org-ai-'))
  dirs.push(dir)
  const timers: Array<{ fn: () => void; ms: number; cleared: boolean }> = []
  const emitted: RunnerEventEntry[] = []
  const applied: Array<{ changed: string[]; removed: string[]; defaultChanged: boolean }> = []
  let refreshes = 0
  const settings = createOrgAiSettings({
    api,
    token: () => 'nrs_test',
    store,
    engine,
    policyFile: join(dir, 'run', 'managed-settings.json'),
    stateFile: join(dir, 'config', 'org-ai-settings.json'),
    refreshManagedSettings: () => { refreshes++ },
    onApplied: change => applied.push(change),
    emit: events => emitted.push(...events),
    setTimer: (fn, ms) => {
      const timer = { fn, ms, cleared: false }
      timers.push(timer)
      return timer as unknown as number
    },
    clearTimer: handle => { (handle as { cleared: boolean }).cleared = true },
    ...over,
  })
  const policy = () => JSON.parse(readFileSync(join(dir, 'run', 'managed-settings.json'), 'utf8'))
  const state = () => readFileSync(join(dir, 'config', 'org-ai-settings.json'), 'utf8')
  /** Runs the waiting retry. */
  const fire = async () => {
    const timer = timers.filter(t => !t.cleared).at(-1)
    if (!timer) throw new Error('no retry waiting')
    timer.cleared = true
    timer.fn()
    await new Promise(r => setTimeout(r, 5))
  }
  return { settings, dir, timers, emitted, applied, refreshes: () => refreshes, policy, state, fire }
}

const answer = (over: Partial<RunnerAiSettingsResponse> = {}): RunnerAiSettingsResponse => ({
  version: 3,
  connections: [deepseek(), custom()],
  policy: { allowedModels: ['deepseek-*', 'acme-*'], defaultPermissionMode: 'ask', allowWorkspaceConnections: false, defaultConnectionSlug: 'org-acme-gateway' },
  ...over,
})

const OWN: LlmConnection = { slug: 'anthropic-api', name: 'Our own key', providerType: 'anthropic', authType: 'api_key', models: ['claude-sonnet-5'], defaultModel: 'claude-sonnet-5', createdAt: 5 }

describe('an apply', () => {
  it('adds the connections and their keys, writes the policy file first (0600, managed keys only) and the state without a key', async () => {
    const metrics = new MetricsRegistry()
    setMetricsRegistry(metrics)
    const m = memoryStore()
    let current: unknown = answer()
    const { api, requests } = fakeApi(() => current)
    const t = settingsFor(m.store, api)
    expect(t.settings.version).toBeNull()
    expect(await t.settings.start()).toBe(true)

    expect(requests.map(r => [r.method, r.route, r.token])).toEqual([['GET', 'ai-settings', 'nrs_test']])
    expect(m.calls).toEqual(['upsert org-acme-deepseek', 'setKey org-acme-deepseek', 'upsert org-acme-gateway', 'setKey org-acme-gateway', 'setDefault org-acme-gateway'])
    expect(m.connections.map(c => [c.slug, c.providerType, c.defaultModel])).toEqual([['org-acme-deepseek', 'pi', 'pi/deepseek-chat'], ['org-acme-gateway', 'pi_compat', 'acme-large']])
    expect([m.keys.get('org-acme-deepseek'), m.keys.get('org-acme-gateway'), m.default]).toEqual([KEY_A, KEY_B, 'org-acme-gateway'])
    expect(t.policy()).toEqual({ allowedModels: ['deepseek-*', 'acme-*'], defaultPermissionMode: 'ask' })
    if (process.platform !== 'win32') expect(statSync(join(t.dir, 'run', 'managed-settings.json')).mode & 0o777).toBe(0o600)
    expect(t.refreshes()).toBe(1)
    expect(JSON.parse(t.state())).toEqual({ version: 3, policy: answer().policy, slugs: ['org-acme-deepseek', 'org-acme-gateway'] })
    expect(t.state()).not.toContain(KEY_A)
    expect(t.settings.version).toBe(3)
    expect(t.settings.providerPolicy()).toEqual({ allowWorkspaceConnections: false, orgConnectionSlugs: ['org-acme-deepseek', 'org-acme-gateway'], aiSettingsVersion: 3 })
    expect(t.applied).toEqual([{ changed: ['org-acme-deepseek', 'org-acme-gateway'], removed: [], defaultChanged: true }])
    expect(logged.find(l => l.event === 'org_ai_settings.apply')?.fields).toEqual({
      result: 'ok', settings_version: 3, previous: null, connections: 2, added: 2, updated: 0, removed: 0, keys: 2, defaultChanged: true, managed: ['allowedModels', 'defaultPermissionMode'], allowWorkspaceConnections: false,
    })
    expect(metrics.value('runner_org_ai_settings_apply_total', { result: 'ok' })).toBe(1)
    expect(metrics.value('runner_org_ai_settings_version')).toBe(3)
    // No line of the log holds a key
    expect(lines.join('\n')).not.toContain(KEY_A)
    expect(lines.join('\n')).not.toContain(KEY_B)

    // The same answer again changes nothing but the policy file, which is written again
    m.calls.length = 0
    await t.settings.refresh()
    expect([m.calls, t.applied.length, t.refreshes()]).toEqual([[], 1, 2])
    current = answer({ version: 4 })
    await t.settings.refresh()
    expect([m.calls, t.applied.length, t.settings.version]).toEqual([[], 1, 4])
  })

  it('a new key is stored, a changed connection replaced, an unlisted one removed (never a workspace one)', async () => {
    const m = memoryStore([OWN], { 'anthropic-api': 'sk-own-0001' })
    let current: unknown = answer()
    const { api } = fakeApi(() => current)
    const t = settingsFor(m.store, api)
    await t.settings.refresh()
    m.calls.length = 0

    // Rotated key, renamed and re-addressed gateway, DeepSeek unshared
    current = answer({ version: 5, connections: [custom({ name: 'Acme gateway EU', baseUrl: 'https://eu.llm.acme.example/v1', apiKey: KEY_A })] })
    await t.settings.refresh()
    expect(m.calls).toEqual(['remove org-acme-deepseek', 'upsert org-acme-gateway', 'setKey org-acme-gateway'])
    expect(m.connections.map(c => c.slug)).toEqual(['anthropic-api', 'org-acme-gateway'])
    expect(m.connections[1]).toMatchObject({ name: 'Acme gateway EU', baseUrl: 'https://eu.llm.acme.example/v1' })
    expect([m.keys.get('org-acme-gateway'), m.keys.has('org-acme-deepseek'), m.keys.get('anthropic-api')]).toEqual([KEY_A, false, 'sk-own-0001'])
    expect(t.applied.at(-1)).toEqual({ changed: ['org-acme-gateway'], removed: ['org-acme-deepseek'], defaultChanged: false })

    // Only the key changes: no replace
    m.calls.length = 0
    current = answer({ version: 6, connections: [custom({ name: 'Acme gateway EU', baseUrl: 'https://eu.llm.acme.example/v1', apiKey: KEY_B })] })
    await t.settings.refresh()
    expect(m.calls).toEqual(['setKey org-acme-gateway'])

    // Everything unshared: only the workspace's own connection is left
    m.calls.length = 0
    current = answer({ version: 7, connections: [], policy: { allowWorkspaceConnections: true } })
    await t.settings.refresh()
    expect([m.calls, m.connections.map(c => c.slug), t.policy()]).toEqual([['remove org-acme-gateway'], ['anthropic-api'], {}])
    expect(t.settings.providerPolicy()).toEqual({ allowWorkspaceConnections: true, orgConnectionSlugs: [], aiSettingsVersion: 7 })
  })

  it('says where speech may be turned into text (EVR-3), also after a restart and while the platform is away', async () => {
    const m = memoryStore()
    let current = answer()
    const t = settingsFor(m.store, fakeApi(() => current).api)
    await t.settings.refresh()
    expect(t.settings.dictationPlace()).toEqual({ kind: 'any' })
    for (const dictation of [{ kind: 'connection', connection: 'org-acme-gateway' }, { kind: 'browser' }] as const) {
      current = answer({ version: 9, policy: { allowWorkspaceConnections: true, dictation } })
      await t.settings.refresh()
      expect(t.settings.dictationPlace()).toEqual(dictation)
    }
    // It is no key of the engine's policy file
    expect(t.policy()).toEqual({})
    const again = settingsFor(m.store, fakeApi(() => { throw new Error('away') }).api, { stateFile: join(t.dir, 'config', 'org-ai-settings.json') })
    again.settings.restore()
    expect(again.settings.dictationPlace()).toEqual({ kind: 'browser' })
  })

  it("leaves a workspace's own default, and moves one the organisation set", async () => {
    // The workspace chose its own default: kept
    const own = memoryStore([OWN], {}, 'anthropic-api')
    const ownSettings = settingsFor(own.store, fakeApi(() => answer()).api)
    await ownSettings.settings.refresh()
    expect(own.default).toBe('anthropic-api')

    // The default is an org- connection: it follows the organisation's, even when the old one goes
    const m = memoryStore([OWN], {}, 'anthropic-api')
    let current: unknown = answer({ policy: { allowWorkspaceConnections: true } })
    const t = settingsFor(m.store, fakeApi(() => current).api)
    await t.settings.refresh()
    m.store.setDefault('org-acme-deepseek')
    current = answer({ version: 4, connections: [custom()], policy: { allowWorkspaceConnections: true, defaultConnectionSlug: 'org-acme-gateway' } })
    await t.settings.refresh()
    expect(m.default).toBe('org-acme-gateway')

    // A default that names a connection the answer does not hold is never set
    const n = memoryStore([], {}, null)
    await settingsFor(n.store, fakeApi(() => answer({ connections: [deepseek()], policy: { allowWorkspaceConnections: true } })).api).settings.refresh()
    expect(n.default).toBe('org-acme-deepseek')
  })
})

describe('failures', () => {
  it('keeps what was applied and retries after 1 s doubling to 60 s; runner.warning only when nothing was ever applied', async () => {
    const metrics = new MetricsRegistry()
    setMetricsRegistry(metrics)
    const m = memoryStore()
    let current: unknown = new PlatformApiError('ai-settings', 503, 'unavailable', 'down')
    const t = settingsFor(m.store, fakeApi(() => current).api, { timeScale: 1 })
    expect(await t.settings.start()).toBe(false)
    expect(t.emitted.map(e => [e.type, e.data])).toEqual([['runner.warning', { code: UNAVAILABLE_WARNING }]])
    expect(t.settings.version).toBeNull()
    expect(t.settings.providerPolicy()).toEqual({ allowWorkspaceConnections: true, orgConnectionSlugs: [], aiSettingsVersion: 0 })
    const delays: number[] = [t.timers.at(-1)!.ms]
    for (let i = 0; i < 8; i++) {
      await t.fire()
      delays.push(t.timers.at(-1)!.ms)
    }
    expect(delays).toEqual([1_000, 2_000, 4_000, 8_000, 16_000, 32_000, 60_000, 60_000, 60_000])
    expect(t.emitted).toHaveLength(1)
    expect(logged.filter(l => l.event === 'org_ai_settings.fetch').at(-1)?.fields).toEqual({ result: 'failed', status: 503, code: 'unavailable', settings_version: null })

    // Back: applied, the retry stops and the delay starts again from 1 s next time
    current = answer()
    await t.fire()
    expect([t.settings.version, t.settings.retryDelayMs(), m.connections.length]).toEqual([3, 0, 2])
    current = new PlatformApiError('ai-settings', 502, 'unavailable', 'down')
    await t.settings.onHeartbeat(4)
    expect([t.settings.version, t.settings.retryDelayMs(), t.timers.at(-1)!.ms, m.connections.length, t.policy().allowedModels]).toEqual([3, 1_000, 1_000, 2, ['deepseek-*', 'acme-*']])
    expect(t.emitted).toHaveLength(1)
    // A heartbeat while a retry waits leaves it to the retry
    await t.settings.onHeartbeat(4)
    expect(t.timers.filter(x => !x.cleared)).toHaveLength(1)
    expect(metrics.value('runner_org_ai_settings_version')).toBe(3)
    t.settings.stop()
    expect(t.timers.filter(x => !x.cleared)).toHaveLength(0)
  })

  it('an apply that fails half way is counted, keeps the version applied before and is tried again', async () => {
    const metrics = new MetricsRegistry()
    setMetricsRegistry(metrics)
    const m = memoryStore()
    let current: unknown = answer()
    const t = settingsFor(m.store, fakeApi(() => current).api)
    await t.settings.refresh()
    const upsert = m.store.upsert
    m.store.upsert = () => { throw new Error('the config cannot be read') }
    current = answer({ version: 4, connections: [custom({ name: 'Renamed' })] })
    await expect(t.settings.refresh()).rejects.toThrow('the config cannot be read')
    expect([t.settings.version, JSON.parse(t.state()).version, t.settings.retryDelayMs()]).toEqual([3, 3, 1_000])
    expect(metrics.value('runner_org_ai_settings_apply_total', { result: 'ok' })).toBe(1)
    expect(metrics.value('runner_org_ai_settings_apply_total', { result: 'failed' })).toBe(1)
    m.store.upsert = upsert
    await t.fire()
    expect([t.settings.version, m.connections.map(c => c.name)]).toEqual([4, ['Renamed']])
    // An answer off PLT-15's schema is a failed fetch: a slug without org-
    current = { ...answer({ version: 5 }), connections: [{ ...custom(), slug: 'acme-gateway' }] }
    await expect(t.settings.refresh()).rejects.toThrow()
    expect(t.settings.version).toBe(4)
  })
})

describe('restore and the heartbeat', () => {
  it('a restart writes the kept policy before any fetch; without one the policy file is empty', async () => {
    const m = memoryStore()
    const t = settingsFor(m.store, fakeApi(() => answer()).api)
    t.settings.restore()
    expect([t.policy(), t.refreshes(), t.settings.version]).toEqual([{}, 1, null])
    await t.settings.refresh()

    // A new process on the same config folder and tmpfs: the policy comes back from the kept state
    const emitted: RunnerEventEntry[] = []
    const again = createOrgAiSettings({
      api: fakeApi(() => new PlatformApiError('ai-settings', 503, 'unavailable', 'down')).api,
      token: () => 'nrs_test',
      store: m.store,
      engine,
      policyFile: join(t.dir, 'run2', 'managed-settings.json'),
      stateFile: join(t.dir, 'config', 'org-ai-settings.json'),
      refreshManagedSettings: () => {},
      emit: events => emitted.push(...events),
      setTimer: () => 0,
      clearTimer: () => {},
    })
    again.restore()
    expect(JSON.parse(readFileSync(join(t.dir, 'run2', 'managed-settings.json'), 'utf8'))).toEqual({ allowedModels: ['deepseek-*', 'acme-*'], defaultPermissionMode: 'ask' })
    expect([again.version, again.providerPolicy().allowWorkspaceConnections]).toEqual([3, false])
    // It cannot reach the platform: what was applied stays, and no warning (something was applied before)
    expect(await again.start()).toBe(false)
    expect([again.version, emitted]).toEqual([3, []])
    expect(existsSync(join(t.dir, 'config', 'org-ai-settings.json'))).toBe(true)
  })

  it('fetches when the heartbeat names another version (none: 0), never for the one applied', async () => {
    const m = memoryStore()
    let current: unknown = answer({ version: 0, connections: [], policy: { allowWorkspaceConnections: true } })
    const { api, requests } = fakeApi(() => current)
    const t = settingsFor(m.store, api)
    await t.settings.onHeartbeat(undefined)
    expect([requests.length, t.settings.version]).toEqual([1, 0])
    await t.settings.onHeartbeat(undefined)
    await t.settings.onHeartbeat(0)
    expect(requests).toHaveLength(1)
    current = answer({ version: 2 })
    await t.settings.onHeartbeat(2)
    expect([requests.length, t.settings.version, m.connections.length]).toEqual([2, 2, 2])
    // Two beats at once fetch once
    current = answer({ version: 3 })
    await Promise.all([t.settings.onHeartbeat(3), t.settings.onHeartbeat(3)])
    expect(requests).toHaveLength(3)
  })

  it('a shared key that the provider refuses: the settings are fetched at once, and not again at each refusal (LST, #2305)', async () => {
    const m = memoryStore()
    let current: unknown = answer()
    let clock = 1_800_000_000_000
    const { api, requests } = fakeApi(() => current)
    const t = settingsFor(m.store, api, { now: () => new Date(clock) })
    await t.settings.start()
    const slug = 'org-acme-deepseek'
    expect(m.keys.has(slug)).toBe(true)
    current = answer({ version: 4, connections: [deepseek({ apiKey: 'sk-replaced-a-moment-ago' }), custom()] })
    await t.settings.keyRefused('anthropic-api')
    expect(requests).toHaveLength(1)
    await Promise.all([t.settings.keyRefused(slug), t.settings.keyRefused(slug)])
    expect([requests.length, m.keys.get(slug), t.settings.version]).toEqual([2, 'sk-replaced-a-moment-ago', 4])
    await t.settings.keyRefused(slug)
    expect(requests).toHaveLength(2)
    clock += KEY_REFUSED_GAP_MS
    await t.settings.keyRefused(slug)
    expect(requests).toHaveLength(3)
    // the platform is away: nothing is thrown, and its own next try is waited for
    current = new Error('away')
    clock += KEY_REFUSED_GAP_MS
    await t.settings.keyRefused(slug)
    expect([requests.length, t.timers.filter(timer => !timer.cleared).length]).toEqual([4, 1])
    clock += KEY_REFUSED_GAP_MS
    await t.settings.keyRefused(slug)
    expect(requests).toHaveLength(4)
    expect(m.keys.get(slug)).toBe('sk-replaced-a-moment-ago')
  })
})
