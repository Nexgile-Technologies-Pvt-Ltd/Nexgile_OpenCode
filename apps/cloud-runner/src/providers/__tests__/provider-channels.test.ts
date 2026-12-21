/**
 * RUN-11 step 4 and 7: the runner's provider overrides without a runner. The four address channels and
 * `LLM_Connection:duplicate` refuse before core runs (sizes, files on the server, regions, environment auth,
 * sign-ins the cloud does not offer, addresses), connection tests are limited, the sign-ins' start and complete
 * channels answer `NOT_OFFERED_IN_CLOUD`, and a saved or deleted connection sends `llm_connection.*` without a key.
 * WEB-17: an `org-` connection is the organisation's (save, setup, delete and duplicate refuse it), and with the
 * organisation's `allowWorkspaceConnections` off no new connection is added. The running-runner cases are in
 * `providers-run.test.ts` and `test/org-ai-settings.integration.test.ts`.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import type { HandlerFn, RequestContext, RpcServer } from '@nexgile/server-core/transport'
import { CodedError, RPC_CHANNELS } from '@nexgile/shared/protocol'
import { CLOUD_CHANNELS } from '@nexgile/shared/protocol/cloud-availability'
import { CLOUD_PROVIDER_RULES, providerAvailabilityOfSetup, type CloudSignInKind } from '@nexgile/shared/config/provider-availability'
import { PROVIDER_CATALOG } from '@nexgile/shared/config/provider-catalog'
import { resetDisabledFeatures, setDisabledFeatures } from '../../disabled-features.ts'
import type { RunnerEventEntry } from '../../events-outbox.ts'
import { onLogEvent, setLogWriters } from '../../log.ts'
import { MetricsRegistry, setMetricsRegistry } from '../../telemetry/metrics.ts'
import { parseAllowEntry, type AllowEntry } from '../../egress-allow-list.ts'
import { INVALID_ADDRESS_MESSAGE, NOT_HTTPS_MESSAGE, NOT_REACHABLE_MESSAGE } from '../endpoint-check.ts'
import { connectionHost, providerOverrides, providerPolicy, registerProviderPolicyHandler, SIGNIN_CHANNELS, signInFailureCode } from '../channels.ts'
import {
  setupRefusal,
  AWS_REGION_MESSAGE,
  ENVIRONMENT_AUTH_MESSAGE,
  FOUNDRY_RESOURCE_MESSAGE,
  KEY_FILE_MESSAGE,
  LOCAL_CREDENTIAL_FILE_MESSAGE,
  LOCAL_DEFAULT_MESSAGE,
  PROVIDER_LIMITS,
  TOO_LONG_MESSAGE,
  TOO_MANY_CONNECTIONS_MESSAGE,
  UNKNOWN_PROVIDER_MESSAGE,
  VERTEX_REGION_MESSAGE,
} from '../setup-checks.ts'
import { setTestEnabledSignIns, SIGNIN_FEATURE, SIGNIN_NOT_OFFERED_MESSAGE } from '../signin-policy.ts'
import { MANAGED_CONNECTION_MESSAGE, setOrgAiSettings, WORKSPACE_CONNECTIONS_OFF_MESSAGE, type OrgAiSettings } from '../org-ai-settings.ts'
import { ConnectionTestLimiter, TOO_MANY_TESTS_MESSAGE } from '../test-limiter.ts'

// A key-shaped value built from parts, so the repo holds none
const KEY = ['sk', 'ant', 'api03', 'Zq9VbX2mT7rLkP4wN8sD1fH6jC3yE5gA'].join('-') // gitleaks:allow: a test value, not a secret (OPS-05)

let lines: string[] = []
let events: Array<{ event: string; fields: Record<string, unknown>; level: string }> = []
let restoreLog: () => void
let stopListening: () => void
beforeAll(() => {
  restoreLog = setLogWriters({ info: l => lines.push(l), warn: l => lines.push(l), error: l => lines.push(l) })
  stopListening = onLogEvent((event, fields, level) => events.push({ event, fields, level }))
})
afterAll(() => {
  restoreLog()
  stopListening()
})
beforeEach(() => {
  lines = []
  events = []
})
afterEach(() => {
  resetDisabledFeatures()
  setTestEnabledSignIns([])
  setMetricsRegistry(null)
  setOrgAiSettings(null)
})

const ctx = (sub: string | null = 'person-1', clientId = 'c1'): RequestContext => ({
  clientId,
  workspaceId: 'ws-1',
  webContentsId: null,
  ...(sub ? { principal: { sub, orgId: 'o', workspaceId: 'w', role: 'owner', name: 'P', kind: 'person', tokenId: 't' } } : {}),
}) as RequestContext

const allow = (...texts: string[]): AllowEntry[] => texts.map(text => {
  const entry = parseAllowEntry(text)
  if ('problem' in entry) throw new Error(entry.problem)
  return entry
})

/** The workspace's connections and a provider setup with no network. */
function harness(opts: { count?: number; dns?: Record<string, string[]>; limiter?: ConnectionTestLimiter; allowWorkspaceConnections?: () => boolean } = {}) {
  const stored = new Map<string, Record<string, unknown>>()
  const emitted: RunnerEventEntry[] = []
  const overrides = providerOverrides({
    devEndpointHosts: ['127.0.0.1:4120'],
    endpoint: {
      allowList: () => allow('api.anthropic.com', 'api.deepseek.com', 'llm.acme.example', '*.services.ai.azure.com'),
      directHosts: () => ['platform.example.com'],
      lookup: async host => opts.dns?.[host] ?? ['93.184.216.34'],
    },
    emit: entries => { emitted.push(...entries) },
    tests: opts.limiter ?? new ConnectionTestLimiter(),
    connections: {
      connection: slug => stored.get(slug) ?? null,
      connectionCount: () => opts.count ?? stored.size,
    },
    connectionSlugs: () => [...stored.keys()],
    ...(opts.allowWorkspaceConnections ? { allowWorkspaceConnections: opts.allowWorkspaceConnections } : {}),
    now: () => new Date('2026-11-30T12:00:00Z'),
  })
  const calls: Array<{ channel: string; args: unknown[] }> = []
  /** The channel's handler over a core that records its call and answers `answer`. */
  const handler = (channel: string, answer: (args: unknown[]) => unknown = () => ({ success: true })): HandlerFn => {
    const override = overrides[channel]
    if (!override) throw new Error(`no override for ${channel}`)
    return override(async (_ctx, ...args) => {
      calls.push({ channel, args })
      return answer(args)
    })
  }
  return { stored, emitted, overrides, calls, handler }
}

const SETUP = RPC_CHANNELS.settings.SETUP_LLM_CONNECTION
const SETUP_TEST = RPC_CHANNELS.settings.TEST_LLM_CONNECTION_SETUP
const SAVE = RPC_CHANNELS.llmConnections.SAVE
const TEST = RPC_CHANNELS.llmConnections.TEST
const LIST_MODELS = RPC_CHANNELS.llmConnections.LIST_PROVIDER_MODELS
const DUPLICATE = RPC_CHANNELS.llmConnections.DUPLICATE
const DELETE = RPC_CHANNELS.llmConnections.DELETE

describe('providerOverrides: what it covers', () => {
  it('overrides the address channels, connection tests, duplicate, delete and every sign-in start and complete', () => {
    const { overrides } = harness()
    expect(Object.keys(overrides).sort()).toEqual([
      SETUP, SETUP_TEST, TEST, LIST_MODELS, SAVE, DUPLICATE, DELETE,
      RPC_CHANNELS.onboarding.START_CLAUDE_OAUTH, RPC_CHANNELS.onboarding.EXCHANGE_CLAUDE_CODE,
      RPC_CHANNELS.chatgpt.START_OAUTH, RPC_CHANNELS.chatgpt.COMPLETE_OAUTH, RPC_CHANNELS.chatgpt.COMPLETE_OAUTH_FROM_URL, RPC_CHANNELS.copilot.START_OAUTH,
    ].sort())
    // Every one is a runner channel the cloud offers, owner-only where it changes something
    for (const channel of Object.keys(overrides)) {
      const entry = CLOUD_CHANNELS[channel]
      expect(entry?.status, channel).toBe('available')
      expect(entry?.host, channel).toBe('runner')
      if (channel !== TEST) expect(entry?.minRole, channel).toBe('owner')
    }
  })
})

describe(SETUP, () => {
  it('passes an API-key setup to core and sends llm_connection.saved with no key', async () => {
    const h = harness()
    const setup = h.handler(SETUP, ([input]) => {
      const slug = (input as { slug: string }).slug
      h.stored.set(slug, { slug, name: 'Anthropic', providerType: 'anthropic', authType: 'api_key' })
      return { success: true }
    })
    expect(await setup(ctx(), { slug: 'anthropic-api', credential: KEY })).toEqual({ success: true })
    expect(h.calls).toHaveLength(1)
    expect(h.emitted).toHaveLength(1)
    expect(h.emitted[0]).toMatchObject({
      type: 'llm_connection.saved',
      at: '2026-11-30T12:00:00.000Z',
      userId: 'person-1',
      data: { slug: 'anthropic-api', providerType: 'anthropic', authType: 'api_key', host: 'api.anthropic.com' },
    })
    expect(JSON.stringify(h.emitted)).not.toContain(KEY)
    expect(lines.join('\n')).not.toContain(KEY)
    expect(events.find(e => e.event === 'provider.setup')?.fields).toMatchObject({ channel: SETUP, slug: 'anthropic-api', provider: 'anthropic', result: 'ok', host: 'api.anthropic.com' })
  })

  it('sends nothing when core fails, and logs the failure', async () => {
    const h = harness()
    const setup = h.handler(SETUP, () => ({ success: false, error: 'Invalid API key' }))
    expect(await setup(ctx(), { slug: 'anthropic-api', credential: KEY })).toEqual({ success: false, error: 'Invalid API key' })
    expect(h.emitted).toEqual([])
    expect(events.find(e => e.event === 'provider.setup')).toMatchObject({ level: 'warn', fields: { result: 'failed', reason: 'core' } })
  })

  it('refuses sizes over the limits before core runs (bytes, not characters)', async () => {
    const h = harness()
    const setup = h.handler(SETUP)
    const over = 'é'.repeat(PROVIDER_LIMITS.credentialBytes / 2 + 1) // 4,098 bytes in 2,049 characters
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ slug: 'anthropic-api', credential: over }, 'credential'],
      [{ slug: 'anthropic-api', credential: 'x'.repeat(4097) }, 'credential'],
      [{ slug: 'bedrock', piAuthProvider: 'amazon-bedrock', iamCredentials: { accessKeyId: 'AKIA', secretAccessKey: 'x'.repeat(5000) } }, 'iamCredentials.secretAccessKey'],
      [{ slug: 'bedrock', piAuthProvider: 'amazon-bedrock', iamCredentials: { accessKeyId: 'AKIA', secretAccessKey: 's', sessionToken: 'x'.repeat(4097) } }, 'iamCredentials.sessionToken'],
      [{ slug: 'vertex', providerPreset: 'vertex', vertexCredentialsJson: `{"k":"${'x'.repeat(64 * 1024)}"}` }, 'vertexCredentialsJson'],
      [{ slug: 'anthropic-api', credential: { not: 'a string' } }, 'credential'],
    ]
    for (const [input, field] of cases) {
      expect(await setup(ctx(), input), field).toEqual({ success: false, error: TOO_LONG_MESSAGE })
      expect(events.at(-1)).toMatchObject({ event: 'provider.setup', fields: { result: 'refused', reason: 'too_long', field } })
    }
    // At the limit is fine
    expect(await setup(ctx(), { slug: 'anthropic-api', credential: 'x'.repeat(4096) })).toEqual({ success: true })
    expect(await setup(ctx(), { slug: 'vertex', providerPreset: 'vertex', vertexCredentialsJson: 'x'.repeat(64 * 1024) })).toEqual({ success: true })
    expect(h.calls).toHaveLength(2)
  })

  it('refuses a key file on the server before its path is read, and a local credential file', async () => {
    const h = harness()
    const setup = h.handler(SETUP)
    expect(await setup(ctx(), { slug: 'vertex', providerPreset: 'vertex', vertex: { projectId: 'p', region: 'us-central1', keyFile: '/home/runner/.config/gcloud/key.json' } })).toEqual({ success: false, error: KEY_FILE_MESSAGE })
    expect(await setup(ctx(), { slug: 'vertex', providerPreset: 'vertex', vertexCredentialsJson: '{}', vertex: { keyFile: '/etc/passwd' } })).toEqual({ success: false, error: KEY_FILE_MESSAGE })
    expect(await setup(ctx(), { slug: 'qwen', credentialsPath: '~/.qwen/oauth_creds.json' })).toEqual({ success: false, error: LOCAL_CREDENTIAL_FILE_MESSAGE, reasonKey: 'cloud.ai.localCredentialFile' })
    expect(await setup(ctx(), { slug: 'qwen', providerPreset: 'qwen-code' })).toEqual({ success: false, error: LOCAL_CREDENTIAL_FILE_MESSAGE, reasonKey: 'cloud.ai.localCredentialFile' })
    expect(h.calls).toEqual([])
    expect(lines.join('\n')).not.toContain('/etc/passwd')
  })

  it('checks region names and Foundry resource names that become part of a host', async () => {
    const h = harness()
    const setup = h.handler(SETUP)
    for (const region of ['us-east-1', 'us-gov-west-1', 'ap-southeast-4', 'eu-central-2']) {
      expect(await setup(ctx(), { slug: 'bedrock', piAuthProvider: 'amazon-bedrock', credential: 'k', awsRegion: region }), region).toEqual({ success: true })
    }
    for (const region of ['us-east-1.evil.example', 'evil.example/', 'US_EAST_1', 'us-east-1#', '169.254.169.254']) {
      expect(await setup(ctx(), { slug: 'bedrock', piAuthProvider: 'amazon-bedrock', credential: 'k', awsRegion: region }), region).toEqual({ success: false, error: AWS_REGION_MESSAGE })
    }
    expect(await setup(ctx(), { slug: 'bedrock', piAuthProvider: 'amazon-bedrock', credential: 'k', providerOptions: { bedrock: { region: 'x.evil' } } })).toEqual({ success: false, error: AWS_REGION_MESSAGE })
    for (const region of ['us-central1', 'global', 'us', 'eu', 'northamerica-northeast2', 'europe-west4']) {
      expect(await setup(ctx(), { slug: 'vertex', providerPreset: 'vertex', vertexCredentialsJson: '{}', vertex: { projectId: 'p', region } }), region).toEqual({ success: true })
    }
    for (const region of ['us-central1.attacker.example', 'us-central1/', 'localhost']) {
      expect(await setup(ctx(), { slug: 'vertex', providerPreset: 'vertex', vertexCredentialsJson: '{}', vertex: { projectId: 'p', region } }), region).toEqual({ success: false, error: VERTEX_REGION_MESSAGE })
    }
    expect(await setup(ctx(), { slug: 'foundry', providerPreset: 'microsoft-foundry', credential: 'k', foundry: { resource: 'my-res', auth: 'api_key' } })).toEqual({ success: true })
    for (const resource of ['a.b', 'evil.example/x', '-start', 'x'.repeat(65)]) {
      expect(await setup(ctx(), { slug: 'foundry', providerPreset: 'microsoft-foundry', credential: 'k', foundry: { resource, auth: 'api_key' } }), resource).toEqual({ success: false, error: FOUNDRY_RESOURCE_MESSAGE })
    }
  })

  it('refuses credentials from the runner\'s environment (AWS profile, environment, Entra ID)', async () => {
    const h = harness()
    const setup = h.handler(SETUP)
    for (const method of ['profile', 'environment']) {
      expect(await setup(ctx(), { slug: 'bedrock', piAuthProvider: 'amazon-bedrock', bedrockAuthMethod: method, awsRegion: 'us-east-1' }), method).toEqual({ success: false, error: ENVIRONMENT_AUTH_MESSAGE, reasonKey: 'cloud.ai.environmentAuth' })
    }
    expect(await setup(ctx(), { slug: 'foundry', providerPreset: 'microsoft-foundry', foundry: { resource: 'my-res', auth: 'entra_id' } })).toEqual({ success: false, error: ENVIRONMENT_AUTH_MESSAGE, reasonKey: 'cloud.ai.environmentAuth' })
    expect(h.calls).toEqual([])
  })

  it('refuses a provider whose default address is local, and an unknown provider', async () => {
    const h = harness()
    const setup = h.handler(SETUP)
    expect(await setup(ctx(), { slug: 'lmstudio', providerPreset: 'lmstudio' })).toEqual({ success: false, error: LOCAL_DEFAULT_MESSAGE, reasonKey: 'cloud.ai.localAddress' })
    expect(await setup(ctx(), { slug: 'x', providerPreset: 'no-such-provider', credential: 'k' })).toEqual({ success: false, error: UNKNOWN_PROVIDER_MESSAGE, reasonKey: 'cloud.ai.unknownProvider' })
    expect(await setup(ctx(), { slug: 'lmstudio', providerPreset: 'lmstudio', baseUrl: 'https://llm.acme.example/v1' })).toEqual({ success: true })
  })

  it('refuses each address field that is local, private, reached directly or not on the allow-list, naming the host in the log only', async () => {
    const h = harness({ dns: { 'rebind.acme.example': ['169.254.169.254'] } })
    const setup = h.handler(SETUP)
    const cases: Array<[Record<string, unknown>, string, string, string]> = [
      [{ slug: 'custom-1', baseUrl: 'http://localhost:11434/v1', customEndpoint: { api: 'openai-completions' } }, 'baseUrl', 'local_address', 'cloud.ai.url.localAddress'],
      [{ slug: 'custom-1', baseUrl: 'https://10.1.2.3/v1', customEndpoint: { api: 'openai-completions' } }, 'baseUrl', 'private_address', 'cloud.ai.url.privateAddress'],
      [{ slug: 'custom-1', baseUrl: 'https://rebind.acme.example/v1' }, 'baseUrl', 'private_address', 'cloud.ai.url.privateAddress'],
      [{ slug: 'custom-1', baseUrl: 'https://platform.example.com/v1' }, 'baseUrl', 'direct_host', 'cloud.ai.url.privateAddress'],
      [{ slug: 'custom-1', baseUrl: 'http://llm.acme.example/v1' }, 'baseUrl', 'not_https', 'cloud.ai.url.notHttps'],
      [{ slug: 'custom-1', baseUrl: 'https://key:secret@llm.acme.example/v1' }, 'baseUrl', 'invalid', 'cloud.ai.url.invalid'],
      [{ slug: 'anthropic-api', credential: 'k', providerOptions: { anthropic: { baseUrl: 'https://169.254.169.254' } } }, 'providerOptions.anthropic.baseUrl', 'private_address', 'cloud.ai.url.privateAddress'],
      [{ slug: 'mistral', piAuthProvider: 'mistral', credential: 'k', providerOptions: { mistral: { codestralBaseUrl: 'https://[::1]' } } }, 'providerOptions.mistral.codestralBaseUrl', 'local_address', 'cloud.ai.url.localAddress'],
      [{ slug: 'bedrock', piAuthProvider: 'amazon-bedrock', credential: 'k', awsRegion: 'us-east-1', providerOptions: { bedrock: { vpcEndpoint: 'https://vpce.internal' } } }, 'providerOptions.bedrock.vpcEndpoint', 'private_address', 'cloud.ai.url.privateAddress'],
      [{ slug: 'foundry', providerPreset: 'microsoft-foundry', credential: 'k', foundry: { baseUrl: 'https://192.168.0.10/anthropic', auth: 'api_key' } }, 'foundry.baseUrl', 'private_address', 'cloud.ai.url.privateAddress'],
    ]
    const words: Record<string, string> = { not_https: NOT_HTTPS_MESSAGE, invalid: INVALID_ADDRESS_MESSAGE }
    for (const [input, field, reason, reasonKey] of cases) {
      expect(await setup(ctx(), input), `${field} ${reason}`).toEqual({ success: false, error: words[reason] ?? NOT_REACHABLE_MESSAGE, reasonKey })
    }
    expect(h.calls).toEqual([])
    const refusals = events.filter(e => e.event === 'provider.endpoint_refused')
    expect(refusals.map(e => [e.fields.field, e.fields.reason])).toEqual(cases.map(([, field, reason]) => [field, reason]))
    expect(refusals.every(e => e.level === 'warn' && e.fields.sub === 'person-1')).toBe(true)
    expect(lines.join('\n')).not.toContain('secret@')
  })

  it('asks an admin for a public host off the allow-list, and lets an allowed one through', async () => {
    const h = harness()
    const setup = h.handler(SETUP)
    expect(await setup(ctx(), { slug: 'custom-1', baseUrl: 'https://llm.other.example/v1', customEndpoint: { api: 'openai-completions' } })).toEqual({
      success: false,
      error: 'Ask an organisation admin to allow llm.other.example in Settings > Network access.',
      reasonKey: 'cloud.ai.url.notAllowed',
    })
    expect(await setup(ctx(), { slug: 'custom-1', baseUrl: 'https://llm.acme.example/v1', customEndpoint: { api: 'openai-completions' } })).toEqual({ success: true })
    // The local stack's fake model, on its exact host:port only
    expect(await setup(ctx(), { slug: 'custom-2', baseUrl: 'http://127.0.0.1:4120/v1', customEndpoint: { api: 'openai-completions' } })).toEqual({ success: true })
  })

  it('refuses a new connection past 100, but changes an existing one', async () => {
    const h = harness({ count: PROVIDER_LIMITS.connections })
    h.stored.set('anthropic-api', { slug: 'anthropic-api', providerType: 'anthropic', authType: 'api_key' })
    const setup = h.handler(SETUP)
    expect(await setup(ctx(), { slug: 'deepseek', piAuthProvider: 'deepseek', credential: 'k' })).toEqual({ success: false, error: TOO_MANY_CONNECTIONS_MESSAGE })
    expect(await setup(ctx(), { slug: 'anthropic-api', credential: 'k' })).toEqual({ success: true })
  })

  it('refuses a sign-in token the cloud does not offer, and keeps an existing sign-in connection working', async () => {
    const h = harness()
    const setup = h.handler(SETUP)
    expect(await setup(ctx(), { slug: 'claude-max', credential: 'oauth-token' })).toEqual({ success: false, error: SIGNIN_NOT_OFFERED_MESSAGE, reasonKey: 'cloud.ai.signInNotOffered' })
    expect(await setup(ctx(), { slug: 'chatgpt-plus' })).toEqual({ success: false, error: SIGNIN_NOT_OFFERED_MESSAGE, reasonKey: 'cloud.ai.signInNotOffered' })
    h.stored.set('chatgpt-plus', { slug: 'chatgpt-plus', providerType: 'pi', authType: 'oauth' })
    expect(await setup(ctx(), { slug: 'chatgpt-plus', defaultModel: 'gpt-5' })).toEqual({ success: true })
    expect(await setup(ctx(), { slug: 'chatgpt-plus', credential: 'new-token' })).toEqual({ success: false, error: SIGNIN_NOT_OFFERED_MESSAGE, reasonKey: 'cloud.ai.signInNotOffered' })
    setTestEnabledSignIns(['claude'])
    expect(await setup(ctx(), { slug: 'claude-max', credential: 'oauth-token' })).toEqual({ success: true })
    setDisabledFeatures([SIGNIN_FEATURE])
    expect(await setup(ctx(), { slug: 'claude-max', credential: 'oauth-token' })).toMatchObject({ success: false, error: SIGNIN_NOT_OFFERED_MESSAGE })
  })
})

describe(SETUP_TEST, () => {
  it('refuses before a test starts, without taking a place, and runs an allowed one in the limiter', async () => {
    const limiter = new ConnectionTestLimiter({ maxRunning: 1, perCaller: 20, windowMs: 600_000 })
    const h = harness({ limiter })
    let release: () => void = () => {}
    const test = h.handler(SETUP_TEST, () => new Promise(resolve => { release = () => resolve({ success: true }) }))
    expect(await test(ctx(), { provider: 'openai', apiKey: 'x'.repeat(4097) })).toEqual({ success: false, error: TOO_LONG_MESSAGE })
    expect(await test(ctx(), { provider: 'anthropic', apiKey: 'k', baseUrl: 'https://169.254.169.254' })).toEqual({ success: false, error: 'This address is not reachable from the cloud.', reasonKey: 'cloud.ai.url.privateAddress' })
    expect(await test(ctx(), { provider: 'pi', piAuthProvider: 'amazon-bedrock', bedrockAuthMethod: 'profile' })).toMatchObject({ success: false, reasonKey: 'cloud.ai.environmentAuth' })
    expect(await test(ctx(), { provider: 'pi', providerPreset: 'vertex', vertex: { keyFile: '/k.json' } })).toEqual({ success: false, error: KEY_FILE_MESSAGE })
    expect(limiter.running()).toBe(0)
    expect(h.calls).toEqual([])
    expect(events.filter(e => e.event === 'provider.test').map(e => e.fields.result)).toEqual(['refused', 'refused', 'refused', 'refused'])

    const first = test(ctx(), { provider: 'anthropic', apiKey: KEY })
    for (let i = 0; i < 100 && h.calls.length === 0; i++) await new Promise(resolve => setTimeout(resolve, 1))
    expect(limiter.running()).toBe(1)
    expect(await test(ctx('person-2'), { provider: 'anthropic', apiKey: KEY })).toEqual({ success: false, error: TOO_MANY_TESTS_MESSAGE })
    release()
    expect(await first).toEqual({ success: true })
    expect(limiter.running()).toBe(0)
    const logged = events.filter(e => e.event === 'provider.test').slice(4)
    expect(logged.map(e => e.fields.result)).toEqual(['limited', 'ok'])
    expect(logged[0]!.fields.limit).toBe('running')
    expect(lines.join('\n')).not.toContain(KEY)
  })

  it('a stored sign-in connection may be tested while sign-ins are off', async () => {
    const h = harness()
    h.stored.set('github-copilot', { slug: 'github-copilot', providerType: 'pi', authType: 'oauth', piAuthProvider: 'github-copilot' })
    const test = h.handler(SETUP_TEST)
    expect(await test(ctx(), { provider: 'pi', connectionSlug: 'github-copilot' })).toEqual({ success: true })
    expect(await test(ctx(), { provider: 'pi', connectionSlug: 'chatgpt-plus' })).toMatchObject({ success: false, reasonKey: 'cloud.ai.signInNotOffered' })
  })
})

describe(TEST, () => {
  it('limits tests per person (20 in 10 minutes) across connections, and frees the place when core throws', async () => {
    const h = harness()
    h.stored.set('deepseek', { slug: 'deepseek', providerType: 'pi', authType: 'api_key', piAuthProvider: 'deepseek' })
    let fail = false
    const test = h.handler(TEST, () => {
      if (fail) throw new Error('boom')
      return { success: true }
    })
    for (let i = 0; i < 20; i++) expect(await test(ctx(), 'deepseek')).toEqual({ success: true })
    expect(await test(ctx(), 'deepseek')).toEqual({ success: false, error: TOO_MANY_TESTS_MESSAGE })
    expect(events.at(-1)?.fields).toMatchObject({ result: 'limited', limit: 'caller', host: 'api.deepseek.com' })
    // Another person, and a caller without a principal (counted by its client id)
    fail = true
    await expect(test(ctx('person-2'), 'deepseek')).rejects.toThrow('boom')
    expect(events.at(-1)).toMatchObject({ event: 'provider.test', level: 'warn', fields: { result: 'error' } })
    fail = false
    expect(await test(ctx(null, 'client-9'), 'deepseek')).toEqual({ success: true })
  })

  it('sets the running gauge through the default limiter', async () => {
    const registry = new MetricsRegistry()
    setMetricsRegistry(registry)
    const overrides = providerOverrides({ connections: { connection: () => null, connectionCount: () => 0 }, emit: () => {} })
    let seen: number | undefined
    const test = overrides[TEST]!(async () => {
      seen = registry.value('runner_connection_tests_running')
      return { success: true }
    })
    await test(ctx(), 'x')
    expect(seen).toBe(1)
    expect(registry.value('runner_connection_tests_running')).toBe(0)
  })
})

describe(LIST_MODELS, () => {
  it('checks the key size and the address before core lists models', async () => {
    const h = harness()
    const list = h.handler(LIST_MODELS, () => ({ success: true, models: [] }))
    expect(await list(ctx(), { providerPreset: 'litellm', baseUrl: 'https://10.0.0.8:4000', apiKey: 'k' })).toMatchObject({ success: false, reasonKey: 'cloud.ai.url.privateAddress' })
    expect(await list(ctx(), { providerPreset: 'litellm', apiKey: 'k' })).toMatchObject({ success: false, reasonKey: 'cloud.ai.localAddress' })
    expect(await list(ctx(), { providerPreset: 'requesty', apiKey: 'x'.repeat(5000) })).toEqual({ success: false, error: TOO_LONG_MESSAGE })
    expect(await list(ctx(), { providerPreset: 'litellm', baseUrl: 'https://llm.acme.example', apiKey: 'k' })).toEqual({ success: true, models: [] })
    expect(h.calls).toHaveLength(1)
  })
})

describe(SAVE, () => {
  it('checks a whole connection, and sends llm_connection.saved after core saves it', async () => {
    const h = harness()
    const save = h.handler(SAVE, ([connection]) => {
      const c = connection as Record<string, unknown>
      h.stored.set(String(c.slug), c)
      return { success: true }
    })
    expect(await save(ctx(), { slug: 'mine', name: 'x'.repeat(101), providerType: 'anthropic', authType: 'api_key' })).toEqual({ success: false, error: TOO_LONG_MESSAGE })
    expect(await save(ctx(), { slug: 'mine', name: 'Mine', providerType: 'pi', authType: 'environment', piAuthProvider: 'amazon-bedrock' })).toMatchObject({ success: false, reasonKey: 'cloud.ai.environmentAuth' })
    expect(await save(ctx(), { slug: 'mine', name: 'Mine', providerType: 'anthropic_compat', authType: 'api_key', baseUrl: 'https://169.254.169.254' })).toMatchObject({ success: false, reasonKey: 'cloud.ai.url.privateAddress' })
    expect(await save(ctx(), { slug: 'chatgpt-plus-2', name: 'ChatGPT', providerType: 'pi', authType: 'oauth' })).toMatchObject({ success: false, reasonKey: 'cloud.ai.signInNotOffered' })
    expect(h.calls).toEqual([])
    expect(await save(ctx(), { slug: 'mine', name: 'Mine', providerType: 'anthropic_compat', authType: 'api_key', baseUrl: 'https://llm.acme.example/v1' })).toEqual({ success: true })
    expect(h.emitted.map(e => [e.type, e.data])).toEqual([['llm_connection.saved', { slug: 'mine', providerType: 'anthropic_compat', authType: 'api_key', host: 'llm.acme.example' }]])
  })

  it('logs a saved connection with no provider or address yet by its type, not as Anthropic', async () => {
    const h = harness()
    const save = h.handler(SAVE, ([connection]) => {
      const c = connection as Record<string, unknown>
      h.stored.set(String(c.slug), c)
      return { success: true }
    })
    expect(await save(ctx(), { slug: 'deepseek', name: 'DeepSeek', providerType: 'pi', authType: 'api_key' })).toEqual({ success: true })
    expect(await save(ctx(), { slug: 'anthropic-api', name: 'Anthropic', providerType: 'anthropic', authType: 'api_key' })).toEqual({ success: true })
    const logged = events.filter(e => e.event === 'provider.setup').map(e => e.fields?.provider)
    expect(logged).toEqual(['pi', 'anthropic'])
  })

  it('saves an existing sign-in connection while sign-ins are off', async () => {
    const h = harness()
    h.stored.set('chatgpt-plus', { slug: 'chatgpt-plus', providerType: 'pi', authType: 'oauth' })
    const save = h.handler(SAVE)
    expect(await save(ctx(), { slug: 'chatgpt-plus', name: 'ChatGPT', providerType: 'pi', authType: 'oauth' })).toEqual({ success: true })
  })
})

describe(`${DUPLICATE} and ${DELETE}`, () => {
  it('duplicate checks the name and room, and sends llm_connection.saved for the copy', async () => {
    const h = harness()
    h.stored.set('deepseek', { slug: 'deepseek', providerType: 'pi', authType: 'api_key', piAuthProvider: 'deepseek' })
    const duplicate = h.handler(DUPLICATE, () => {
      h.stored.set('deepseek-2', { slug: 'deepseek-2', providerType: 'pi', authType: 'api_key', piAuthProvider: 'deepseek' })
      return { success: true, slug: 'deepseek-2' }
    })
    expect(await duplicate(ctx(), 'deepseek', 'n'.repeat(101))).toEqual({ success: false, error: TOO_LONG_MESSAGE })
    expect(await duplicate(ctx(), 'deepseek', 'Copy')).toEqual({ success: true, slug: 'deepseek-2' })
    expect(h.emitted.map(e => [e.type, e.data])).toEqual([['llm_connection.saved', { slug: 'deepseek-2', providerType: 'pi', authType: 'api_key', host: 'api.deepseek.com' }]])
    const full = harness({ count: 100 })
    expect(await full.handler(DUPLICATE)(ctx(), 'deepseek', 'Copy')).toEqual({ success: false, error: TOO_MANY_CONNECTIONS_MESSAGE })
  })

  it('delete reads the connection before core removes it, and sends llm_connection.deleted only on success', async () => {
    const h = harness()
    h.stored.set('foundry', { slug: 'foundry', providerType: 'anthropic', authType: 'api_key', foundry: { resource: 'My-Res', auth: 'api_key' } })
    let ok = false
    const remove = h.handler(DELETE, ([slug]) => {
      if (!ok) return { success: false, error: 'in use' }
      h.stored.delete(String(slug))
      return { success: true }
    })
    expect(await remove(ctx(), 'foundry')).toEqual({ success: false, error: 'in use' })
    expect(h.emitted).toEqual([])
    ok = true
    expect(await remove(ctx(), 'foundry')).toEqual({ success: true })
    expect(h.emitted.map(e => [e.type, e.userId, e.data])).toEqual([['llm_connection.deleted', 'person-1', { slug: 'foundry', providerType: 'anthropic', authType: 'api_key', host: 'my-res.services.ai.azure.com' }]])
    // A slug that does not exist sends nothing
    expect(await remove(ctx(), 'nothing')).toEqual({ success: true })
    expect(h.emitted).toHaveLength(1)
  })

  it('an outbox that throws never fails the call', async () => {
    const overrides = providerOverrides({
      emit: () => { throw new Error('outbox full') },
      connections: { connection: () => ({ slug: 's', providerType: 'anthropic', authType: 'api_key' }), connectionCount: () => 1 },
    })
    expect(await overrides[DELETE]!(async () => ({ success: true }))(ctx(), 's')).toEqual({ success: true })
    expect(events.find(e => e.event === 'runner.events_outbox')).toMatchObject({ level: 'error', fields: { result: 'enqueue_failed', type: 'llm_connection.deleted' } })
  })
})

describe('WEB-17: organisation connections and the workspace-connections policy', () => {
  /** The call's CodedError, or null when it answered. */
  const refusal = (call: Promise<unknown>) => call.then(() => null, (e: unknown) => e)
  const ORG = { slug: 'org-acme-openai', name: 'Acme OpenAI', providerType: 'pi_compat', authType: 'api_key_with_endpoint', baseUrl: 'https://llm.acme.example/v1', models: ['gpt-4.1'] }

  it('save, setup and delete refuse an org- slug with FORBIDDEN_ROLE and the managed text, before core and with nothing sent', async () => {
    const h = harness()
    h.stored.set(ORG.slug, ORG)
    const cases: Array<[string, () => Promise<unknown>]> = [
      [SAVE, () => h.handler(SAVE)(ctx(), { ...ORG, name: 'Renamed' })],
      [SETUP, () => h.handler(SETUP)(ctx(), { slug: ORG.slug, apiKey: KEY, baseUrl: ORG.baseUrl, customEndpoint: { api: 'openai-completions' } })],
      [DELETE, () => h.handler(DELETE)(ctx(), ORG.slug)],
      // A new org- slug too: a workspace connection never takes the prefix
      [SAVE, () => h.handler(SAVE)(ctx(), { ...ORG, slug: 'org-mine' })],
      [SETUP, () => h.handler(SETUP)(ctx(), { slug: 'org-mine', apiKey: KEY })],
    ]
    for (const [channel, call] of cases) {
      const error = await refusal(call())
      expect(error, channel).toBeInstanceOf(CodedError)
      expect([(error as CodedError).code, (error as CodedError).message], channel).toEqual(['FORBIDDEN_ROLE', MANAGED_CONNECTION_MESSAGE])
    }
    expect([h.calls, h.emitted, h.stored.get(ORG.slug)]).toEqual([[], [], ORG])
    // Logged as refused without the key; a delete logs no setup line
    const logged = events.filter(e => e.event === 'provider.setup')
    expect(logged.map(e => [e.fields.channel, e.fields.slug, e.fields.result, e.fields.reason, e.fields.sub, e.level])).toEqual([
      [SAVE, ORG.slug, 'refused', 'org_managed', 'person-1', 'warn'],
      [SETUP, ORG.slug, 'refused', 'org_managed', 'person-1', 'warn'],
      [SAVE, 'org-mine', 'refused', 'org_managed', 'person-1', 'warn'],
      [SETUP, 'org-mine', 'refused', 'org_managed', 'person-1', 'warn'],
    ])
    expect(lines.join('\n')).not.toContain(KEY)
  })

  it('duplicate refuses an org- source, and a name that would give an org- slug under uniqueProfileSlug\'s rule', async () => {
    const h = harness()
    h.stored.set(ORG.slug, ORG)
    h.stored.set('org', { slug: 'org', name: 'Org', providerType: 'anthropic', authType: 'api_key' })
    h.stored.set('deepseek', { slug: 'deepseek', name: 'DeepSeek', providerType: 'pi', authType: 'api_key', piAuthProvider: 'deepseek' })
    const duplicate = h.handler(DUPLICATE, () => ({ success: true, slug: 'copy' }))
    for (const [source, name] of [[ORG.slug, 'My copy'], ['deepseek', 'Org Acme'], ['deepseek', '  ORG!! acme  '], ['deepseek', 'Org'], ['deepseek', 'org-']] as const) {
      const error = await refusal(duplicate(ctx(), source, name))
      expect([(error as CodedError)?.code, (error as CodedError)?.message], `${source} as ${name}`).toEqual(['FORBIDDEN_ROLE', MANAGED_CONNECTION_MESSAGE])
    }
    expect(h.calls).toEqual([])
    // "org-" alone slugs to "org", which exists: "org-2" is refused above. "Organic" and "my org" do not start with org-
    expect(await duplicate(ctx(), 'deepseek', 'Organic')).toEqual({ success: true, slug: 'copy' })
    expect(await duplicate(ctx(), 'deepseek', 'My org')).toEqual({ success: true, slug: 'copy' })
    expect(h.calls).toHaveLength(2)
  })

  it('with workspace connections off: a new connection is refused with the policy text, an existing one is still changed and deleted', async () => {
    let allowed = false
    const h = harness({ allowWorkspaceConnections: () => allowed })
    h.stored.set('mine', { slug: 'mine', name: 'Mine', providerType: 'anthropic', authType: 'api_key' })
    const save = h.handler(SAVE, ([connection]) => {
      const c = connection as Record<string, unknown>
      h.stored.set(String(c.slug), c)
      return { success: true }
    })
    const setup = h.handler(SETUP, ([input]) => {
      const slug = String((input as { slug: string }).slug)
      h.stored.set(slug, { slug, providerType: 'anthropic', authType: 'api_key' })
      return { success: true }
    })
    const duplicate = h.handler(DUPLICATE, () => ({ success: true, slug: 'mine-2' }))
    const remove = h.handler(DELETE, ([slug]) => {
      h.stored.delete(String(slug))
      return { success: true }
    })
    for (const [channel, call] of [
      [SAVE, () => save(ctx(), { slug: 'new-one', name: 'New', providerType: 'anthropic', authType: 'api_key' })],
      [SETUP, () => setup(ctx(), { slug: 'new-one', apiKey: KEY })],
      [SETUP, () => setup(ctx(), { apiKey: KEY })],
      [DUPLICATE, () => duplicate(ctx(), 'mine', 'Copy')],
    ] as Array<[string, () => Promise<unknown>]>) {
      const error = await refusal(call())
      expect([(error as CodedError)?.code, (error as CodedError)?.message], channel).toEqual(['FORBIDDEN_ROLE', WORKSPACE_CONNECTIONS_OFF_MESSAGE])
    }
    expect(h.calls).toEqual([])
    expect(events.filter(e => e.event === 'provider.setup').map(e => e.fields.reason)).toEqual(['org_policy', 'org_policy', 'org_policy', 'org_policy'])
    // The workspace's own connection stays usable: changed, its key replaced, and deleted
    expect(await save(ctx(), { slug: 'mine', name: 'Renamed', providerType: 'anthropic', authType: 'api_key' })).toEqual({ success: true })
    expect(await setup(ctx(), { slug: 'mine', apiKey: KEY })).toEqual({ success: true })
    expect(await remove(ctx(), 'mine')).toEqual({ success: true })
    expect(h.stored.has('mine')).toBe(false)
    // The organisation turns it on again: new ones are allowed at once
    allowed = true
    expect(await save(ctx(), { slug: 'new-one', name: 'New', providerType: 'anthropic', authType: 'api_key' })).toEqual({ success: true })
    // The org- rule does not depend on the policy
    expect((await refusal(save(ctx(), { ...ORG })) as CodedError).message).toBe(MANAGED_CONNECTION_MESSAGE)
  })

  it('reads the policy and the organisation\'s slugs from the applied settings, and answers them in get-provider-policy', async () => {
    const policy = { allowWorkspaceConnections: false, orgConnectionSlugs: ['org-acme-deepseek', 'org-acme-openai'], aiSettingsVersion: 7 }
    setOrgAiSettings({ providerPolicy: () => policy } as unknown as OrgAiSettings)
    expect(providerPolicy()).toEqual({ enabledSignIns: [], ...policy })
    // providerOverrides without the option reads the same holder
    const overrides = providerOverrides({ connections: { connection: () => null, connectionCount: () => 0 }, connectionSlugs: () => [] })
    const error = await refusal(overrides[SAVE]!(async () => ({ success: true }))(ctx(), { slug: 'new-one', name: 'New', providerType: 'anthropic', authType: 'api_key' }))
    expect((error as CodedError).message).toBe(WORKSPACE_CONNECTIONS_OFF_MESSAGE)
    // The answer is a copy: the caller cannot change the applied list
    providerPolicy().orgConnectionSlugs.push('org-x')
    expect(providerPolicy().orgConnectionSlugs).toEqual(policy.orgConnectionSlugs)
    setOrgAiSettings(null)
    expect(providerPolicy()).toEqual({ enabledSignIns: [], allowWorkspaceConnections: true, orgConnectionSlugs: [], aiSettingsVersion: 0 })
  })
})

describe('sign-ins', () => {
  it('refuses every start and complete channel with NOT_OFFERED_IN_CLOUD until the sign-in is offered', async () => {
    const h = harness()
    for (const [channel, { kind, step }] of Object.entries(SIGNIN_CHANNELS)) {
      const call = h.handler(channel)
      const error = await call(ctx(), 'arg').then(() => null, (e: CodedError) => e)
      expect(error, channel).toBeInstanceOf(CodedError)
      expect(error.code).toBe('NOT_OFFERED_IN_CLOUD')
      expect(error.message).toBe(SIGNIN_NOT_OFFERED_MESSAGE)
      expect(events.at(-1)).toMatchObject({ event: 'provider.signin', level: 'warn', fields: { kind, step, result: 'refused', reason: 'not_offered', sub: 'person-1' } })
    }
    expect(h.calls).toEqual([])
  })

  it('passes an offered sign-in to core, and the kill switch takes it away again', async () => {
    const registry = new MetricsRegistry()
    setMetricsRegistry(registry)
    const h = harness()
    setTestEnabledSignIns(['chatgpt'])
    const start = h.handler(RPC_CHANNELS.chatgpt.START_OAUTH, () => ({ success: true, authUrl: 'https://auth.openai.com/oauth/authorize?state=s' }))
    expect(await start(ctx())).toMatchObject({ success: true })
    expect(await h.handler(RPC_CHANNELS.onboarding.START_CLAUDE_OAUTH)(ctx()).catch((e: CodedError) => e.code)).toBe('NOT_OFFERED_IN_CLOUD')
    setDisabledFeatures([SIGNIN_FEATURE])
    expect(await start(ctx()).catch((e: CodedError) => e.code)).toBe('NOT_OFFERED_IN_CLOUD')
    expect(events.at(-1)?.fields).toMatchObject({ kind: 'chatgpt', result: 'refused', reason: 'switched_off' })
    expect(registry.value('runner_signin_total', { kind: 'chatgpt', result: 'ok' })).toBe(1)
    expect(registry.value('runner_signin_total', { kind: 'chatgpt', result: 'refused' })).toBe(1)
    expect(registry.value('runner_signin_total', { kind: 'claude', result: 'refused' })).toBe(1)
  })

  it('logs a failed step as a code, never the error\'s words', async () => {
    const h = harness()
    setTestEnabledSignIns(['claude', 'chatgpt'])
    const exchange = h.handler(RPC_CHANNELS.onboarding.EXCHANGE_CLAUDE_CODE, () => { throw new Error('OAuth state does not match for code abc123') })
    await expect(exchange(ctx(), 'abc123#state')).rejects.toThrow('OAuth state')
    expect(events.at(-1)?.fields).toEqual({ kind: 'claude', step: 'complete', result: 'failed', reason: 'state_mismatch' })
    const complete = h.handler(RPC_CHANNELS.chatgpt.COMPLETE_OAUTH, () => ({ success: false, error: 'The sign-in expired. Start again.' }))
    expect(await complete(ctx(), 'flow')).toEqual({ success: false, error: 'The sign-in expired. Start again.' })
    expect(events.at(-1)?.fields).toEqual({ kind: 'chatgpt', step: 'complete', result: 'failed', reason: 'expired' })
    expect(lines.join('\n')).not.toContain('abc123')
  })

  it('signInFailureCode', () => {
    expect(signInFailureCode(new Error('Session expired, start again'))).toBe('expired')
    expect(signInFailureCode('state mismatch')).toBe('state_mismatch')
    expect(signInFailureCode(new Error('This sign-in belongs to a different client'))).toBe('other_client')
    expect(signInFailureCode(new Error('Cancelled by the user'))).toBe('cancelled')
    expect(signInFailureCode(new Error('socket hang up'))).toBe('failed')
    expect(signInFailureCode(undefined)).toBe('failed')
  })
})

describe('cloud-workspace:get-provider-policy', () => {
  it('answers the sign-ins offered now, sorted, and the WEB-17 defaults', async () => {
    expect(providerPolicy()).toEqual({ enabledSignIns: [], allowWorkspaceConnections: true, orgConnectionSlugs: [], aiSettingsVersion: 0 })
    setTestEnabledSignIns(['copilot', 'claude'])
    expect(providerPolicy().enabledSignIns).toEqual(['claude', 'copilot'])
    setDisabledFeatures([SIGNIN_FEATURE])
    expect(providerPolicy().enabledSignIns).toEqual([])

    const handlers = new Map<string, HandlerFn>()
    registerProviderPolicyHandler({ handle: (channel: string, fn: HandlerFn) => { handlers.set(channel, fn) } } as unknown as RpcServer)
    expect([...handlers.keys()]).toEqual([RPC_CHANNELS.cloudWorkspace.GET_PROVIDER_POLICY])
    setDisabledFeatures([])
    expect(await handlers.get(RPC_CHANNELS.cloudWorkspace.GET_PROVIDER_POLICY)!(ctx())).toMatchObject({ enabledSignIns: ['claude', 'copilot'] })
    expect(CLOUD_CHANNELS[RPC_CHANNELS.cloudWorkspace.GET_PROVIDER_POLICY]).toMatchObject({ host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke' })
  })
})

describe('connectionHost', () => {
  it('is the address\'s host, Foundry\'s resource host or the provider\'s default', () => {
    expect(connectionHost(null)).toBeNull()
    expect(connectionHost({ baseUrl: 'https://LLM.Acme.Example/v1' })).toBe('llm.acme.example')
    expect(connectionHost({ providerOptions: { anthropic: { baseUrl: 'https://proxy.acme.example' } } })).toBe('proxy.acme.example')
    expect(connectionHost({ foundry: { resource: 'Res1' } })).toBe('res1.services.ai.azure.com')
    expect(connectionHost({ providerPreset: 'requesty' })).toMatch(/requesty/)
    expect(connectionHost({ providerType: 'anthropic', authType: 'api_key' })).toBe('api.anthropic.com')
    expect(connectionHost({ providerType: 'pi', piAuthProvider: 'deepseek' })).toBe('api.deepseek.com')
    expect(connectionHost({ providerType: 'pi', piAuthProvider: 'openai-codex' })).toBe('chatgpt.com')
    expect(connectionHost({ providerType: 'pi', piAuthProvider: 'amazon-bedrock', awsRegion: 'eu-west-1' })).toBe('bedrock-runtime.eu-west-1.amazonaws.com')
    expect(connectionHost({ providerType: 'pi', piAuthProvider: 'amazon-bedrock', awsRegion: 'x.evil' })).toBeNull()
    expect(connectionHost({ providerPreset: 'vertex', vertex: { region: 'europe-west4' } })).toBe('europe-west4-aiplatform.googleapis.com')
    expect(connectionHost({ providerPreset: 'vertex', vertex: { region: 'global' } })).toBe('aiplatform.googleapis.com')
    expect(connectionHost({ providerPreset: 'vertex', vertex: { region: 'eu' } })).toBe('aiplatform.eu.rep.googleapis.com')
    expect(connectionHost({ foundry: { resource: 'a.b/c' }, providerType: 'anthropic' })).toBe('api.anthropic.com')
    expect(connectionHost({ providerType: 'pi', piAuthProvider: 'no-such' })).toBeNull()
    expect(connectionHost({ baseUrl: 'not a url' })).toBeNull()
  })
})

describe('metrics', () => {
  it('counts setups by provider and result, and refused addresses by reason', async () => {
    const registry = new MetricsRegistry()
    setMetricsRegistry(registry)
    const h = harness()
    const setup = h.handler(SETUP)
    await setup(ctx(), { slug: 'custom-1', baseUrl: 'https://10.0.0.1' })
    await setup(ctx(), { slug: 'anthropic-api', credential: 'k' })
    expect(registry.value('runner_provider_endpoint_refused_total', { reason: 'private_address' })).toBe(1)
    expect(registry.value('runner_provider_setup_total', { provider: 'custom', result: 'refused' })).toBe(1)
    expect(registry.value('runner_provider_setup_total', { provider: 'anthropic', result: 'ok' })).toBe(1)
  })
})

describe('the runner and the setup screen agree on every provider row', () => {
  it('refuses exactly what providerAvailability hides, with a message for each reason, signed in or not', async () => {
    const catalog = new Set(PROVIDER_CATALOG.map(provider => provider.id as string))
    const ctxOf = (signIns: CloudSignInKind[]) => ({
      connection: () => null,
      connectionCount: () => 0,
      enabledSignIns: () => new Set(signIns),
      endpoint: { allowList: () => allow('llm.acme.example'), directHosts: () => [], lookup: async () => ['93.184.216.34'] },
    })
    let checked = 0
    for (const id of Object.keys(CLOUD_PROVIDER_RULES)) {
      const rule = CLOUD_PROVIDER_RULES[id]!
      const base: Record<string, string> = rule.kind === 'sign-in' ? { slug: id, credential: 't' } : catalog.has(id) ? { slug: id, providerPreset: id, credential: 'k' } : { slug: id, piAuthProvider: id, credential: 'k' }
      for (const input of [base, { ...base, baseUrl: 'https://llm.acme.example/v1' }]) {
        for (const signIns of [[], ['claude', 'chatgpt', 'copilot']] as CloudSignInKind[][]) {
          const screen = providerAvailabilityOfSetup({ ...input }, 'cloud', new Set(signIns))
          const runner = await setupRefusal(input, ctxOf(signIns))
          if (screen.available) expect(runner, `${id} ${JSON.stringify(input)} ${signIns}`).toBeNull()
          else {
            expect(runner?.reasonKey, `${id} ${JSON.stringify(input)} ${signIns}`).toBe(screen.reasonKey)
            expect(runner?.message.length, id).toBeGreaterThan(10)
          }
          checked++
        }
      }
    }
    expect(checked).toBe(Object.keys(CLOUD_PROVIDER_RULES).length * 4)
  })
})
