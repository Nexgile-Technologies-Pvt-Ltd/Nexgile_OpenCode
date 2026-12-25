/**
 * PRV-08 (issue #195): provider regression suite. Every provider the app offers, the
 * reference's and OpenCode's own (➕), is added the way its setup screen adds it, lists
 * its models, and builds its request through the backend it runs on:
 *
 * - the providers come from the setup screen's own list (`config/provider-presets.ts`,
 *   the onboarding choices and the local model step), so a provider added there without
 *   a case here fails the suite;
 * - "add" is the screen's submit payload (`apiSetupMethodToConnectionSetup`, the submit
 *   helpers) sent to the real setup RPC;
 * - the Pi backend's request is built from the connection by the real backend factory,
 *   `PiAgent` auth and the Pi subprocess's routing code (`provider-runtime.ts`,
 *   `provider-endpoint-env.ts`, `resolvePiModel`, the request hook), sent through the Pi
 *   SDK's own provider adapter with the network stubbed;
 * - the Claude backend's request is the env the Claude Agent SDK runs with
 *   (`resolveAuthEnvVars`) and the model the session starts on.
 *
 * Labels are snapshotted (`__snapshots__/provider-regression.test.ts.snap`): changing one
 * is a decision, made by updating the snapshot on purpose.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { join, resolve } from 'node:path'
import { ModelRegistry, ModelRuntime } from '@earendil-works/pi-coding-agent'
import { InMemoryCredentialStore, InMemoryModelsStore } from '@earendil-works/pi-ai'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { getLlmConnection, getPiModelsForAuthProvider, getAllPiModels, registerPiModelResolver, resolveAuthEnvVars, type LlmConnection } from '@nexgile/shared/config'
import { loadStoredConfig, saveConfig } from '@nexgile/shared/config/storage'
import { CONFIG_DIR } from '@nexgile/shared/config/paths'
import { getCredentialManager } from '@nexgile/shared/credentials'
import { API_KEY_PRESETS, OPENAI_COMPAT_CUSTOM_URL_PRESETS, presetsForProviderType, type ProviderPreset } from '@nexgile/shared/config/provider-presets'
import { PROVIDER_CATALOG, catalogBaseUrl, type CatalogProvider } from '@nexgile/shared/config/provider-catalog'
import { createBackendFromConnection } from '@nexgile/shared/agent/backend/factory'
import { toPiProviderId } from '@nexgile/shared/config/pi-provider-ids'
import { resolveModelForProvider } from '@nexgile/shared/agent/backend/factory'
import { apiSetupMethodToConnectionSetup, BASE_SLUG_FOR_METHOD } from '@nexgile/app-ui/renderer/hooks/useOnboarding.ts'
import type { ApiSetupMethod } from '@nexgile/app-ui/renderer/components/onboarding/APISetupStep.tsx'
import { resolveCustomEndpointPayload, resolvePiAuthProviderForSubmit } from '@nexgile/app-ui/renderer/components/apisetup/submit-helpers.ts'
import { customEndpointProviderConfig, type ProviderRoutingConfig } from '../../../../../../packages/pi-agent-server/src/provider-runtime.ts'
import { connectionPiProvider, hasCustomEndpoint, syncPiCredentialStore } from '../../../../../../packages/pi-agent-server/src/credential-routing.ts'
import { providerEndpointEnv, providerEndpointOverrides } from '../../../../../../packages/pi-agent-server/src/provider-endpoint-env.ts'
import { normalizeCustomEndpointModelEntry } from '../../../../../../packages/pi-agent-server/src/custom-endpoint-models.ts'
import { resolvePiModel } from '../../../../../../packages/pi-agent-server/src/model-resolution.ts'
import { transformProviderRequest } from '../../../../../../packages/pi-agent-server/src/request-body-extras.ts'
import { registerLlmConnectionsHandlers } from '@nexgile/server-core/handlers/rpc/llm-connections'

const REPO_ROOT = resolve(import.meta.dir, '../../../../../..')

// ---------------------------------------------------------------------------
// RPC handlers (as the app registers them)
// ---------------------------------------------------------------------------

type Handler = (ctx: unknown, ...args: any[]) => Promise<any>
const handlers = new Map<string, Handler>()
const call = (channel: string, ...args: unknown[]) => handlers.get(channel)!({ clientId: 'test' }, ...args)

// Put config.json back: the connections added here would be a later test file's defaults (DSK-13)
const configFile = join(CONFIG_DIR, 'config.json')
const savedConfig = existsSync(configFile) ? readFileSync(configFile, 'utf-8') : null
afterAll(() => {
  if (savedConfig === null) rmSync(configFile, { force: true })
  else writeFileSync(configFile, savedConfig)
})

beforeAll(() => {
  if (!process.env.NEXGILE_CONFIG_DIR) throw new Error('Run from the repository root so the test preload sets NEXGILE_CONFIG_DIR')
  if (!loadStoredConfig()) saveConfig({ workspaces: [], activeWorkspaceId: null, activeSessionId: null } as never)
  registerPiModelResolver(piAuthProvider => (piAuthProvider ? getPiModelsForAuthProvider(piAuthProvider) : getAllPiModels()))
  const server = { handle: (channel: string, handler: Handler) => handlers.set(channel, handler), push: () => {}, invokeClient: async () => undefined, hasClientCapability: () => false, findClientsWithCapability: () => [] }
  const deps = {
    sessionManager: { reinitializeAuth: async () => {} },
    platform: { logger: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} } },
    oauthFlowStore: {},
  }
  registerLlmConnectionsHandlers(server as never, deps as never)
  // The Qwen client's sign-in file (Qwen Code reads its token from it)
  mkdirSync(workspace.rootPath, { recursive: true })
  writeFileSync(VERTEX_KEY_FILE, JSON.stringify({ type: 'service_account', project_id: 'regression-project', private_key_id: 'k1', private_key: '-----BEGIN PRIVATE KEY-----\nMIIB\n-----END PRIVATE KEY-----\n', client_email: 'regression@regression-project.iam.gserviceaccount.com', client_id: '1', token_uri: 'https://oauth2.googleapis.com/token' }))
  writeFileSync(QWEN_CREDENTIALS, JSON.stringify({ access_token: 'key-qwen-code', refresh_token: 'refresh', token_type: 'Bearer', expiry_date: Date.now() + 3_600_000, resource_url: 'portal.qwen.ai' }))
})
// Put back the catalog resolver of the test setup (tests/setup/register-pi-model-resolver.ts), not an
// empty one: later files in the same run import that setup only once and read the catalog through it
afterAll(() => registerPiModelResolver(piAuthProvider => (piAuthProvider ? getPiModelsForAuthProvider(piAuthProvider) : getAllPiModels())))

// ---------------------------------------------------------------------------
// The network: every request is recorded and refused
// ---------------------------------------------------------------------------

interface SeenRequest { url: string; headers: Record<string, string>; body: any }
const originalFetch = globalThis.fetch
const savedEnv = { ...process.env }

function stubNetwork(seen: SeenRequest[]): void {
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = input instanceof Request ? input : undefined
    const headers: Record<string, string> = {}
    new Headers(init?.headers ?? request?.headers).forEach((value, key) => { headers[key.toLowerCase()] = value })
    let raw: unknown = init?.body ?? (request ? new Uint8Array(await request.clone().arrayBuffer()) : undefined)
    if (raw instanceof ArrayBuffer) raw = new Uint8Array(raw)
    if (raw instanceof Uint8Array) {
      // The Codex provider compresses its request body
      const encoding = headers['content-encoding']
      const bytes = encoding === 'zstd' ? Bun.zstdDecompressSync(raw as Uint8Array<ArrayBuffer>) : encoding === 'gzip' ? Bun.gunzipSync(raw as Uint8Array<ArrayBuffer>) : raw
      raw = new TextDecoder().decode(bytes)
    }
    let body: any = raw
    if (typeof raw === 'string') { try { body = JSON.parse(raw) } catch { /* not JSON */ } }
    seen.push({ url: String(request ? request.url : input), headers, body })
    return new Response('{"error":{"message":"stub","type":"invalid_request_error"}}', { status: 400, headers: { 'content-type': 'application/json' } })
  }) as typeof fetch
}

afterEach(() => {
  globalThis.fetch = originalFetch
  for (const key of Object.keys(process.env)) if (!(key in savedEnv)) delete process.env[key]
  Object.assign(process.env, savedEnv)
})

// ---------------------------------------------------------------------------
// Providers
// ---------------------------------------------------------------------------

/** One provider as its setup screen adds it. */
interface ProviderCase {
  /** What the screen calls it */
  label: string
  /** Onboarding / Add connection method */
  method: ApiSetupMethod
  /** The screen's submit data (ApiKeySubmitData / LocalModelSubmitData / OAuth result) */
  submit: Record<string, any>
  /** OAuth tokens the sign-in stores (subscriptions) */
  oauth?: { accessToken: string; refreshToken?: string; idToken?: string; expiresAt?: number }
  /** Where its requests must go (start of the URL); undefined when the SDK uses its own transport */
  host?: string
  /** Backend it runs on */
  backend: 'pi' | 'claude'
  /** The request is built by an SDK that does not use fetch (AWS SDK): checked at the request hook */
  transport?: 'aws' | 'google-auth'
}

const KEY = (label: string) => `key-${label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`

/** Tenant URLs for presets whose endpoint the user types. */
const TENANT_URLS: Record<string, string> = {
  'azure-openai-responses': 'https://regression.openai.azure.com/openai/v1',
  'cloudflare-ai-gateway': 'https://gateway.ai.cloudflare.com/v1/acc123/gw456',
}

/** A JWT the ChatGPT sign-in returns (the Codex provider reads the account id from it). */
function fakeChatGptJwt(): string {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')
  return `${encode({ alg: 'none' })}.${encode({ 'https://api.openai.com/auth': { chatgpt_account_id: 'acct-regression' }, exp: Math.floor(Date.now() / 1000) + 3600 })}.sig`
}

/** The models the API key screen's Best / Balanced / Fast pickers offer for a preset. */
async function tierModels(preset: string): Promise<string[]> {
  const listed = await call(RPC_CHANNELS.pi.GET_PROVIDER_MODELS, preset)
  const ids: string[] = listed.models.map((m: { id: string }) => m.id)
  return [ids[0]!, ids[Math.min(1, ids.length - 1)]!, ids.at(-1)!]
}

/** The submit data of a catalog provider (ApiKeyInput `submitCatalogProvider` / `submitFoundry`). */
async function catalogSubmit(provider: CatalogProvider, vertexFamily?: 'gemini' | 'claude'): Promise<Record<string, any>> {
  if (provider.route === 'foundry') {
    return { apiKey: KEY(provider.label), connectionDefaultModel: 'claude-opus-5-5', models: ['claude-opus-5-5', 'claude-haiku-4-5'], modelSelectionMode: 'userDefined3Tier', providerPreset: provider.id, foundry: { resource: 'regression-foundry', auth: 'api_key' } }
  }
  const staticModels = provider.models.kind === 'static' ? provider.models.models.map(m => m.id)
    : provider.models.kind === 'pi' ? [...new Set(await tierModels(provider.piAuthProvider ?? provider.id))] : []
  const models = provider.route === 'vertex'
    ? (vertexFamily === 'claude' ? ['claude-opus-5-5'] : ['gemini-4-neon'])
    : staticModels.length > 0 ? staticModels.slice(0, 3) : [provider.models.kind === 'fetch' && provider.models.defaultModelId ? provider.models.defaultModelId : 'regression-model']
  const isOpenAiCompat = provider.route === 'openai-compat' || provider.route === 'qwen-code'
  return {
    apiKey: provider.apiKey === 'none' ? '' : KEY(provider.label),
    baseUrl: provider.route === 'openai-compat' ? catalogBaseUrl(provider, provider.defaultBaseUrl || 'https://regression.example.com/v1') : undefined,
    connectionDefaultModel: models[0],
    models,
    piAuthProvider: provider.route === 'pi' ? provider.piAuthProvider : provider.route === 'vertex' ? (vertexFamily === 'gemini' ? 'google-vertex' : undefined) : 'openai',
    modelSelectionMode: 'userDefined3Tier',
    customEndpoint: isOpenAiCompat ? { api: 'openai-completions', ...(provider.headers ? { headers: { ...provider.headers } } : {}) } : undefined,
    providerPreset: provider.id,
    vertex: provider.route === 'vertex' ? { family: vertexFamily, projectId: 'regression-project', region: 'us-east5', keyFile: VERTEX_KEY_FILE } : undefined,
    credentialsPath: provider.route === 'qwen-code' ? QWEN_CREDENTIALS : undefined,
  }
}

const QWEN_CREDENTIALS = join(process.env.NEXGILE_CONFIG_DIR ?? '/tmp', 'qwen-regression-oauth.json')
/** A service account key file the Vertex AI form points at. */
const VERTEX_KEY_FILE = join(process.env.NEXGILE_CONFIG_DIR ?? '/tmp', 'vertex-regression-key.json')

/** The submit data of a non-catalog preset on the API key screen (ApiKeyInput `handleSubmit`). */
async function presetSubmit(preset: ProviderPreset, flow: 'pi_api_key' | 'anthropic', customApi: 'openai-completions' | 'anthropic-messages' = 'openai-completions'): Promise<Record<string, any>> {
  const isPiFlow = flow === 'pi_api_key'
  const piAuthProvider = isPiFlow ? resolvePiAuthProviderForSubmit(preset.key, preset.key) : undefined
  const baseUrl = TENANT_URLS[preset.key] ?? preset.url
  if (preset.key === 'amazon-bedrock') {
    return {
      apiKey: '', piAuthProvider, bedrockAuthMethod: 'iam_credentials', awsRegion: 'us-east-1',
      iamCredentials: { accessKeyId: 'AKIAREGRESSION', secretAccessKey: 'secret-regression' },
      providerOptions: { bedrock: { region: 'us-east-1', crossRegion: true, globalInference: false, serviceTier: 'default', promptCaching: true, enable1MContext: false } },
      connectionDefaultModel: undefined, models: undefined,
    }
  }
  const isDefault = ['anthropic', 'openai', 'pi', 'google'].includes(preset.key)
  const hasPiModels = isPiFlow && !isDefault && preset.key !== 'custom' && !OPENAI_COMPAT_CUSTOM_URL_PRESETS.has(preset.key)
  if (hasPiModels) {
    const models = await tierModels(preset.key)
    return { apiKey: KEY(preset.label), baseUrl: baseUrl || undefined, connectionDefaultModel: models[0], models, piAuthProvider, modelSelectionMode: 'userDefined3Tier', providerOptions: undefined }
  }
  const model = preset.key === 'custom' ? 'regression-model' : OPENAI_COMPAT_CUSTOM_URL_PRESETS.has(preset.key) ? (preset.key === 'manifest' ? 'auto' : 'kimi-k2.6') : ''
  const effectiveBaseUrl = preset.key === 'custom' ? 'https://llm.regression.example/v1' : baseUrl
  const { customEndpoint, piAuthProvider: resolved } = resolveCustomEndpointPayload({
    activePreset: preset.key, baseUrl: effectiveBaseUrl, customApi,
    brandedOpenAiCompatPresets: OPENAI_COMPAT_CUSTOM_URL_PRESETS, fallbackPiAuthProvider: piAuthProvider,
  })
  const models = model ? [model] : []
  return {
    apiKey: KEY(preset.label),
    baseUrl: isDefault || !effectiveBaseUrl ? undefined : effectiveBaseUrl,
    connectionDefaultModel: models[0],
    models: models.length > 0 ? models : undefined,
    piAuthProvider: resolved,
    modelSelectionMode: isPiFlow ? (models.length > 0 ? 'userDefined3Tier' : 'automaticallySyncedFromProvider') : undefined,
    customEndpoint,
    providerOptions: undefined,
  }
}

/** Every provider the app offers, in the order its screens list them. */
async function allProviderCases(): Promise<ProviderCase[]> {
  const cases: ProviderCase[] = []
  // Subscriptions (onboarding provider choices)
  cases.push({ label: 'Claude Pro / Max', method: 'claude_oauth', submit: {}, oauth: { accessToken: 'sk-ant-oat-regression' }, backend: 'claude' })
  cases.push({ label: 'Codex · ChatGPT Plus', method: 'pi_chatgpt_oauth', submit: {}, oauth: { accessToken: fakeChatGptJwt(), refreshToken: 'refresh-regression', idToken: fakeChatGptJwt(), expiresAt: Date.now() + 3_600_000 }, host: 'https://chatgpt.com/backend-api/', backend: 'pi' })
  cases.push({ label: 'GitHub Copilot', method: 'pi_copilot_oauth', submit: {}, oauth: { accessToken: 'copilot-token-regression', refreshToken: 'github-token-regression', expiresAt: Date.now() + 3_600_000 }, host: 'https://api.individual.githubcopilot.com/', backend: 'pi' })
  // Local model (Ollama)
  cases.push({ label: 'Local model (Ollama)', method: 'anthropic_api_key', submit: { baseUrl: 'http://localhost:11434/v1', connectionDefaultModel: 'qwen3-coder', models: ['qwen3-coder'], customEndpoint: { api: 'openai-completions' } }, host: 'http://localhost:11434/v1/', backend: 'pi' })
  // Anthropic on the Claude Agent SDK (the `anthropic-api` connection: Anthropic API key mode)
  cases.push({ label: 'Anthropic (Claude Agent SDK)', method: 'anthropic_api_key', submit: { apiKey: KEY('Anthropic Claude') }, backend: 'claude' })
  // API key screen (Nexgile Code Backend): every preset
  for (const preset of API_KEY_PRESETS) {
    if (preset.catalog) {
      const families: Array<'gemini' | 'claude' | undefined> = preset.catalog.route === 'vertex' ? ['gemini', 'claude'] : [undefined]
      for (const family of families) {
        const submit = await catalogSubmit(preset.catalog, family)
        const claudeBackend = preset.catalog.route === 'foundry' || family === 'claude'
        cases.push({
          label: family ? `${preset.label} (${family === 'gemini' ? 'Gemini' : 'Claude'})` : preset.label,
          method: 'pi_api_key', submit,
          host: claudeBackend || family ? undefined : submit.baseUrl,
          backend: claudeBackend ? 'claude' : 'pi',
          transport: family === 'gemini' ? 'google-auth' : undefined,
        })
      }
      continue
    }
    if (preset.key === 'custom') {
      const anthropicCompatible = await presetSubmit(preset, 'pi_api_key', 'anthropic-messages')
      cases.push({ label: `${preset.label} (Anthropic Compatible)`, method: 'pi_api_key', submit: anthropicCompatible, host: anthropicCompatible.baseUrl, backend: 'pi' })
    }
    const submit = await presetSubmit(preset, 'pi_api_key')
    cases.push({
      label: preset.label, method: 'pi_api_key', submit,
      host: preset.key === 'amazon-bedrock' ? undefined : (submit.baseUrl ?? preset.url),
      backend: 'pi',
      transport: preset.key === 'amazon-bedrock' ? 'aws' : undefined,
    })
  }
  return cases
}

// ---------------------------------------------------------------------------
// Add, list, build the request
// ---------------------------------------------------------------------------

let nextSlug = 600
/** Adds the provider through the setup RPC, as onboarding does; returns the connection. */
async function addProvider(provider: ProviderCase): Promise<LlmConnection> {
  const slug = `${BASE_SLUG_FOR_METHOD[provider.method]}-${nextSlug++}`
  const { apiKey, connectionDefaultModel, ...rest } = provider.submit
  const setup = apiSetupMethodToConnectionSetup(provider.method, {
    credential: provider.oauth?.accessToken ?? (apiKey || undefined),
    connectionDefaultModel,
    ...rest,
  } as never, slug, new Set())
  const result = await call(RPC_CHANNELS.settings.SETUP_LLM_CONNECTION, setup)
  expect(result).toEqual({ success: true })
  if (provider.oauth) await getCredentialManager().setLlmOAuth(slug, provider.oauth)
  return getLlmConnection(slug)!
}

/** The models its model picker offers. */
async function listedModels(connection: LlmConnection): Promise<string[]> {
  const ids = (connection.models ?? []).map(m => (typeof m === 'string' ? m : m.id))
  if (connection.providerType === 'pi' && connection.piAuthProvider && !connection.providerPreset && connection.piAuthProvider !== 'github-copilot') {
    // The setup screen's list of the provider's models
    const listed = await call(RPC_CHANNELS.pi.GET_PROVIDER_MODELS, connection.piAuthProvider)
    expect(listed.models.length).toBeGreaterThan(0)
  }
  return ids
}

const workspace = { id: 'ws-regression', name: 'Regression', rootPath: join(process.env.NEXGILE_CONFIG_DIR ?? '/tmp', 'regression-workspace') }

/** The first request the Pi backend sends for a chat on the connection. */
async function piRequest(connection: LlmConnection): Promise<{ request?: SeenRequest; payload?: any; model: string; error?: string }> {
  const agent = createBackendFromConnection(connection.slug, {
    workspace: workspace as never,
    session: { id: 'regression', workspaceRootPath: workspace.rootPath, createdAt: Date.now(), lastUsedAt: Date.now() } as never,
    isHeadless: true,
  } as never, { appRootPath: REPO_ROOT, isPackaged: false }) as any
  try {
    // What the Pi agent sends the subprocess at init (pi-agent/subprocess.ts)
    const runtime = agent.config.runtime
    const piAuth = await agent.getPiAuth()
    const mayUseLegacyKey = !runtime.piAuthProvider || runtime.piAuthProvider === 'anthropic'
    const legacyApiKey = !piAuth && !runtime.customEndpoint && mayUseLegacyKey ? await agent.getApiKey() : undefined
    Object.assign(process.env, agent.buildAwsEnv(piAuth, runtime), await agent.buildProviderEnv(runtime))
    const init: ProviderRoutingConfig & { model: string; customModels?: unknown[]; providerOptions?: unknown } = {
      apiKey: legacyApiKey || '',
      model: agent._model,
      piAuth: piAuth ? { ...piAuth, provider: toPiProviderId(piAuth.provider) } : undefined,
      piAuthProvider: runtime.piAuthProvider ? toPiProviderId(runtime.piAuthProvider) : undefined,
      baseUrl: runtime.baseUrl,
      customEndpoint: runtime.customEndpoint,
      customModels: runtime.customModels,
      providerOptions: connection.providerOptions,
    }
    // What the subprocess does with it (pi-agent-server/src/index.ts)
    Object.assign(process.env, providerEndpointEnv(init.piAuth?.provider, init.baseUrl))
    const credentials = new InMemoryCredentialStore()
    await syncPiCredentialStore(credentials, init, () => {})
    const modelRuntime = await ModelRuntime.create({ credentials, modelsPath: null, modelsStore: new InMemoryModelsStore() } as never)
    const registry = new ModelRegistry(modelRuntime)
    if (init.baseUrl?.trim() && init.customEndpoint) {
      const entries = ((init.customModels?.length ? init.customModels : [init.model || 'default']) as never[]).map(normalizeCustomEndpointModelEntry)
      const overrides = new Map(entries.map(({ id, ...rest }) => [id, rest]))
      registry.registerProvider('custom-endpoint', customEndpointProviderConfig(init, init.customEndpoint.api, init.baseUrl.trim(), entries.map(e => e.id), id => overrides.get(id)) as never)
    } else {
      for (const override of providerEndpointOverrides(init.piAuth?.provider, init.baseUrl, connection.providerOptions)) registry.registerProvider(override.provider, override.config as never)
    }
    const model = resolvePiModel(registry, init.model, connectionPiProvider(init), hasCustomEndpoint(init))
    if (!model) return { model: init.model, error: `model ${init.model} not found` }
    const seen: SeenRequest[] = []
    stubNetwork(seen)
    let payload: any
    const message = await (modelRuntime as unknown as { streamSimple: Function })
      .streamSimple(model, { messages: [{ role: 'user', content: 'hi', timestamp: Date.now() }] }, {
        maxRetries: 0,
        onPayload: (body: unknown) => {
          const changed = transformProviderRequest(body, { customEndpoint: init.customEndpoint, provider: init.piAuth?.provider, providerOptions: connection.providerOptions as never })
          payload = changed ?? body
          return changed
        },
      })
      .result()
    return { request: seen[0], payload, model: (model as { id: string }).id, error: seen[0] ? undefined : message.errorMessage }
  } finally {
    agent.destroy?.()
  }
}

/** The Claude Agent SDK's env and model for a chat on the connection. */
async function claudeRequest(connection: LlmConnection) {
  const auth = await resolveAuthEnvVars(connection, connection.slug, getCredentialManager(), async slug => ({ accessToken: (await getCredentialManager().getLlmOAuth(slug))?.accessToken }))
  return { env: auth.envVars, success: auth.success, model: resolveModelForProvider('anthropic', undefined, connection) }
}

function bareModelId(id: string): string {
  return id.replace(/^pi\//, '')
}

// ---------------------------------------------------------------------------
// The suite
// ---------------------------------------------------------------------------

let cases: ProviderCase[] = []
const added = new Map<string, LlmConnection>()

/** The cases, made once: a connection added from a case keeps that case's credentials. */
async function providerCases(): Promise<ProviderCase[]> {
  if (cases.length === 0) cases = await allProviderCases()
  return cases
}

/** The provider's connection, added through the setup RPC by the first test that needs it (any, in a random order: DSK-13). */
async function addedConnection(provider: ProviderCase): Promise<LlmConnection> {
  const known = added.get(provider.label)
  if (known) return known
  const connection = await addProvider(provider)
  added.set(provider.label, connection)
  return connection
}

describe('every provider (PRV-08)', () => {
  beforeAll(async () => {
    await providerCases()
  })

  it('covers every provider the setup screens offer', () => {
    const covered = new Set(cases.map(c => c.label.replace(/ \((Gemini|Claude|Anthropic Compatible|Claude Agent SDK)\)$/, '')))
    for (const preset of API_KEY_PRESETS) expect(covered.has(preset.label)).toBe(true)
    for (const label of ['Claude Pro / Max', 'Codex · ChatGPT Plus', 'GitHub Copilot', 'Local model (Ollama)']) expect(covered.has(label)).toBe(true)
    for (const provider of PROVIDER_CATALOG) expect(covered.has(provider.label)).toBe(true)
  })

  it('adds, lists models and builds a correct request for each one', async () => {
    const failures: string[] = []
    for (const provider of cases) {
      try {
        const connection = await addedConnection(provider)
        const models = await listedModels(connection)
        if (models.length === 0) throw new Error('lists no models')
        if (!connection.defaultModel || !models.includes(connection.defaultModel)) throw new Error(`default model ${connection.defaultModel} is not listed`)

        if (provider.backend === 'claude') {
          expect(connection.providerType).toBe('anthropic')
          const claude = await claudeRequest(connection)
          if (!claude.success) throw new Error('Claude auth env not resolved')
          const credentialSent = Object.values(claude.env).some(value => value.includes(provider.oauth?.accessToken ?? provider.submit.apiKey ?? '\u0000'))
          const ambient = !!connection.vertex
          if (!credentialSent && !ambient) throw new Error(`credential not in the Claude env: ${Object.keys(claude.env).join(', ')}`)
          if (bareModelId(claude.model) !== bareModelId(String(provider.submit.connectionDefaultModel ?? connection.defaultModel))) throw new Error(`Claude model ${claude.model}`)
          continue
        }

        const pi = await piRequest(connection)
        // The session's model, as resolved for the wire (MiniMax CN takes names without the `MiniMax-` prefix)
        const chosen = bareModelId(connection.defaultModel!)
        const expectedModel = connection.piAuthProvider === 'minimax-cn' ? chosen.replace(/^MiniMax-/, '') : chosen
        if (pi.model !== expectedModel && !pi.error?.startsWith('model ')) throw new Error(`resolved model ${pi.model}, expected ${expectedModel}`)
        if (provider.transport) {
          // The SDK sends the request itself: check what it was given
          if (!pi.payload) throw new Error(`no request built: ${pi.error}`)
          if (!JSON.stringify(pi.payload).includes(expectedModel)) throw new Error(`payload lacks model ${expectedModel}: ${JSON.stringify(pi.payload).slice(0, 200)}`)
          continue
        }
        if (!pi.request) throw new Error(`no request sent: ${pi.error}`)
        if (provider.host && !pi.request.url.startsWith(provider.host.replace(/\/?$/, '/')) && !pi.request.url.startsWith(provider.host)) throw new Error(`request went to ${pi.request.url}, expected ${provider.host}`)
        const secret = provider.oauth?.accessToken ?? provider.submit.apiKey
        if (secret && !Object.values(pi.request.headers).some(value => value.includes(secret)) && !pi.request.url.includes(secret)) throw new Error(`credential not sent (headers: ${Object.keys(pi.request.headers).join(', ')})`)
        if (!`${pi.request.url} ${JSON.stringify(pi.request.body)}`.includes(expectedModel)) throw new Error(`request lacks model ${expectedModel}`)
      } catch (error) {
        failures.push(`${provider.label}: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    expect(failures).toEqual([])
    expect(added.size).toBe(cases.length)
    if (process.env.PRV08_WRITE_FIXTURE === '1') writeSavedConnectionsFixture()
  }, 120_000)
})

// ---------------------------------------------------------------------------
// Saved connections from the current release load unchanged
// ---------------------------------------------------------------------------

const FIXTURE = join(import.meta.dir, '__fixtures__', 'saved-connections.json')

/** Fields the startup migration fills in on an older connection that lacks them (inferred, never overwritten). */
const BACKFILLED_FIELDS = ['modelSelectionMode']

/**
 * Regenerates the fixture from the connections the suite just added (`PRV08_WRITE_FIXTURE=1`):
 * what this release saves for each provider, with machine-specific paths made stable.
 */
function writeSavedConnectionsFixture(): void {
  const configDir = process.env.NEXGILE_CONFIG_DIR!
  const current = [...added.values()].map(connection => JSON.parse(JSON.stringify(connection).split(configDir).join('/home/user/.config-regression')))
  const existing = JSON.parse(readFileSync(FIXTURE, 'utf-8')) as { olderShapes: unknown[] }
  writeFileSync(FIXTURE, `${JSON.stringify({ ...existing, currentRelease: current }, null, 2)}\n`)
}

/** Runs the app's startup migrations on a config with these connections, in a fresh process. */
function loadInFreshApp(connections: LlmConnection[]): { onDisk: LlmConnection[]; loaded: LlmConnection[] } {
  const configDir = mkdtempSync(join(tmpdir(), 'prv08-config-'))
  const workspaceRoot = join(configDir, 'workspaces', 'my-workspace')
  mkdirSync(workspaceRoot, { recursive: true })
  writeFileSync(join(workspaceRoot, 'config.json'), JSON.stringify({ id: 'ws-config-1', name: 'My Workspace', slug: 'my-workspace', createdAt: 1, updatedAt: 1 }))
  writeFileSync(join(configDir, 'config.json'), JSON.stringify({
    workspaces: [{ id: 'ws-1', name: 'My Workspace', rootPath: workspaceRoot, createdAt: 1 }],
    activeWorkspaceId: 'ws-1', activeSessionId: null,
    defaultLlmConnection: connections[0]!.slug,
    llmConnections: connections,
  }, null, 2))
  const shared = join(REPO_ROOT, 'packages', 'shared')
  const script = [
    `import '${pathToFileURL(join(shared, 'tests', 'setup', 'register-pi-model-resolver.ts')).href}'`,
    `import { migrateLegacyLlmConnectionsConfig, migrateOrphanedDefaultConnections } from '${pathToFileURL(join(shared, 'src', 'config', 'storage', 'llm-connection-migrations.ts')).href}'`,
    `import { getLlmConnections } from '${pathToFileURL(join(shared, 'src', 'config', 'storage', 'llm-connections.ts')).href}'`,
    // As SessionManager.initialize does at startup
    'migrateLegacyLlmConnectionsConfig()',
    'migrateOrphanedDefaultConnections()',
    'console.log(JSON.stringify(getLlmConnections()))',
  ].join('\n')
  const run = Bun.spawnSync([process.execPath, '--eval', script], { env: { ...process.env, NEXGILE_CONFIG_DIR: configDir }, stdout: 'pipe', stderr: 'pipe' })
  if (run.exitCode !== 0) throw new Error(`startup failed: ${run.stderr.toString()}`)
  const lines = run.stdout.toString().trim().split('\n')
  return {
    onDisk: JSON.parse(readFileSync(join(configDir, 'config.json'), 'utf-8')).llmConnections,
    loaded: JSON.parse(lines.at(-1)!),
  }
}

describe('saved connections (PRV-08)', () => {
  const fixture = JSON.parse(readFileSync(FIXTURE, 'utf-8')) as { olderShapes: LlmConnection[]; currentRelease: LlmConnection[] }

  it('the fixture holds a connection for every provider the suite adds', () => {
    expect(fixture.currentRelease.length).toBeGreaterThanOrEqual(40)
    expect(new Set(fixture.currentRelease.map(c => c.slug)).size).toBe(fixture.currentRelease.length)
  })

  it('load unchanged after the startup migrations, on disk and in the app', () => {
    const connections = [...fixture.currentRelease, ...fixture.olderShapes]
    const { onDisk, loaded } = loadInFreshApp(connections)
    for (const after of [onDisk, loaded]) {
      expect(after.map(c => c.slug)).toEqual(connections.map(c => c.slug))
      for (const [index, saved] of connections.entries()) {
        const now = after[index]! as unknown as Record<string, unknown>
        // A model list the provider owns (auto-synced) is re-synced from the catalog at startup;
        // everything the user set, including a model list they chose, stays as saved.
        const providerOwned = saved.modelSelectionMode === 'automaticallySyncedFromProvider' ? ['models'] : []
        for (const [field, value] of Object.entries(saved)) {
          if (providerOwned.includes(field)) continue
          expect({ slug: saved.slug, field, value: now[field] }).toEqual({ slug: saved.slug, field, value })
        }
        // Fields a saved connection lacked may only be filled in where the app infers them
        expect(Object.keys(now).filter(field => !(field in saved) && !BACKFILLED_FIELDS.includes(field))).toEqual([])
        if (providerOwned.length > 0) {
          const ids = ((now.models ?? []) as Array<string | { id: string }>).map(m => (typeof m === 'string' ? m : m.id))
          expect(ids).toContain(saved.defaultModel ?? '')
        }
      }
    }
    }, 30_000)

  it('lose only the models the catalog has dropped, and keep a default that works', () => {
    const base = { providerType: 'pi', authType: 'api_key', modelSelectionMode: 'userDefined3Tier', createdAt: 1 } as const
    const { loaded } = loadInFreshApp([
      // Gone from the Pi catalog in 1.11: Gemini 2.5 on Vertex AI, GPT-5 mini and nano on OpenAI
      { ...base, slug: 'openai', name: 'OpenAI', piAuthProvider: 'openai', models: ['pi/gpt-5-mini', 'pi/gpt-5.5', 'pi/gpt-5-nano'], defaultModel: 'pi/gpt-5-mini' },
      { ...base, slug: 'vertex', name: 'Vertex', piAuthProvider: 'google-vertex', vertex: { family: 'gemini', projectId: 'p', region: 'global' }, models: ['pi/gemini-2.5-pro'], defaultModel: 'pi/gemini-2.5-pro' },
    ] as LlmConnection[])
    expect(loaded[0]).toMatchObject({ models: ['pi/gpt-5.5'], defaultModel: 'pi/gpt-5.5' })
    // Nothing of the list is left: the provider's current models and default take its place
    expect(loaded[1]!.models!.length).toBeGreaterThan(1)
    expect(loaded[1]!.defaultModel).toBe('pi/gemini-4-neon')
    // A chat still on the retired model runs on the connection's default
    expect(resolveModelForProvider('pi', 'pi/gpt-5-nano', loaded[0]!)).toBe('pi/gpt-5.5')
  }, 30_000)
})

// ---------------------------------------------------------------------------
// Labels
// ---------------------------------------------------------------------------

describe('provider labels (PRV-08)', () => {
  const en = JSON.parse(readFileSync(join(REPO_ROOT, 'packages/shared/src/i18n/locales/en.json'), 'utf-8')) as Record<string, string>

  it('keep OpenCode\'s own labels (decision of 10 Nov 2026)', () => {
    const labels = API_KEY_PRESETS.map(p => p.label)
    for (const label of ['Google AI Studio', 'z.ai (GLM)', 'Minimax Global', 'Minimax CN', 'Moonshot AI', 'Custom']) expect(labels).toContain(label)
    expect(en['onboarding.providerSelect.codexChatGPT']).toBe('Codex · ChatGPT Plus')
  })

  it('are unchanged (snapshot)', async () => {
    // Every provider's connection, also when this test runs before the one that adds them
    for (const provider of await providerCases()) await addedConnection(provider)
    const piProviders: Array<{ key: string; label: string }> = await call(RPC_CHANNELS.pi.GET_API_KEY_PROVIDERS)
    const offeredPiProviders = new Set([...API_KEY_PRESETS.map(p => toPiProviderId(p.key)), ...[...added.values()].map(c => c.piAuthProvider ?? '')])
    expect({
      // Onboarding: "How would you like to connect?"
      onboardingChoices: ['claudeProMax', 'codexChatGPT', 'githubCopilot', 'localModel', 'otherProvider'].map(key => en[`onboarding.providerSelect.${key}`]),
      // The API key screen's provider list, in its order (key: label)
      apiKeyScreen: API_KEY_PRESETS.map(p => `${p.key}: ${p.label}`),
      // The labels OpenCode gives the Pi SDK providers the screen offers (others follow the SDK's list)
      piApiKeyProviders: piProviders.filter(p => offeredPiProviders.has(p.key)).map(p => `${p.key}: ${p.label}`),
      // The name a new connection on each provider gets, without the number that tells it from an earlier one ("… 2", "… (2)")
      connectionNames: [...added.entries()].map(([label, connection]) => `${label}: ${connection.name.replace(/ (?:\d+|\(\d+\))$/, '')}`),
    }).toMatchSnapshot()
  }, 120_000)
})
