/**
 * PRV-02: provider-specific options go through the real setup RPC with the
 * payloads the API key screen sends, are checked there (ARN format and region,
 * profile name) and are stored on the connection. A later save that sends no
 * options keeps them.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { getLlmConnection, registerPiModelResolver, getPiModelsForAuthProvider, getAllPiModels, updateLlmConnection } from '@nexgile/shared/config'
import { loadStoredConfig, saveConfig } from '@nexgile/shared/config/storage'
import { CONFIG_DIR } from '@nexgile/shared/config/paths'
import { registerLlmConnectionsHandlers } from './llm-connections'

type Handler = (ctx: unknown, ...args: any[]) => Promise<any>
const handlers = new Map<string, Handler>()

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
})

const call = (channel: string, ...args: unknown[]) => handlers.get(channel)!({ clientId: 'test' }, ...args)

const SONNET = 'us.anthropic.claude-sonnet-4-5-20250929-v1:0'

/** What the Bedrock form sends (useOnboarding's Bedrock path). */
function bedrockSetup(slug: string, extra: Record<string, unknown>) {
  return {
    slug,
    defaultModel: SONNET,
    models: [SONNET],
    piAuthProvider: 'amazon-bedrock',
    modelSelectionMode: 'userDefined3Tier',
    awsRegion: 'us-east-1',
    ...extra,
  }
}

describe('Amazon Bedrock options (PRV-02)', () => {
  it('stores profile auth, global inference, service tier, VPC endpoint, caching and 1M context', async () => {
    const slug = 'pi-api-key-301'
    const result = await call(RPC_CHANNELS.settings.SETUP_LLM_CONNECTION, bedrockSetup(slug, {
      bedrockAuthMethod: 'profile',
      providerOptions: {
        bedrock: {
          region: 'us-east-1', profile: 'dev', crossRegion: true, globalInference: true,
          serviceTier: 'flex', vpcEndpoint: 'https://vpce-1.bedrock-runtime.us-east-1.vpce.amazonaws.com/',
          promptCaching: false, enable1MContext: true,
        },
      },
    }))
    expect(result).toEqual({ success: true })
    const connection = getLlmConnection(slug)!
    expect(connection.authType).toBe('environment')
    expect(connection.providerOptions).toEqual({
      bedrock: {
        region: 'us-east-1', profile: 'dev', globalInference: true, serviceTier: 'flex',
        vpcEndpoint: 'https://vpce-1.bedrock-runtime.us-east-1.vpce.amazonaws.com', promptCaching: false, enable1MContext: true,
      },
    })
    // Global inference turns the us. model id into global.
    expect(connection.defaultModel).toBe('pi/global.anthropic.claude-sonnet-4-5-20250929-v1:0')

    // Saving other fields keeps the options
    updateLlmConnection(slug, { name: 'Renamed' })
    expect(getLlmConnection(slug)!.providerOptions?.bedrock?.profile).toBe('dev')
  })

  it('uses in-region model ids when cross-region inference is off', async () => {
    const slug = 'pi-api-key-302'
    expect(await call(RPC_CHANNELS.settings.SETUP_LLM_CONNECTION, bedrockSetup(slug, {
      bedrockAuthMethod: 'iam_credentials',
      iamCredentials: { accessKeyId: 'AKIA', secretAccessKey: 'secret' },
      providerOptions: { bedrock: { region: 'us-east-1', crossRegion: false } },
    }))).toEqual({ success: true })
    expect(getLlmConnection(slug)!.defaultModel).toBe('pi/anthropic.claude-sonnet-4-5-20250929-v1:0')
  })

  it('stores a Bedrock API key connection with a custom ARN', async () => {
    const slug = 'pi-api-key-303'
    const arn = 'arn:aws:bedrock:us-east-1:123456789012:application-inference-profile/team-sonnet'
    expect(await call(RPC_CHANNELS.settings.SETUP_LLM_CONNECTION, bedrockSetup(slug, {
      credential: 'bedrock-api-key',
      bedrockAuthMethod: 'api_key',
      providerOptions: { bedrock: { region: 'us-east-1', customArn: arn } },
    }))).toEqual({ success: true })
    const connection = getLlmConnection(slug)!
    expect(connection.authType).toBe('api_key')
    expect(connection.providerOptions?.bedrock?.customArn).toBe(arn)
  })

  it('rejects a malformed ARN, an ARN of another region and a profile without a name', async () => {
    const bad = await call(RPC_CHANNELS.settings.SETUP_LLM_CONNECTION, bedrockSetup('pi-api-key-304', {
      bedrockAuthMethod: 'environment',
      providerOptions: { bedrock: { region: 'us-east-1', customArn: 'arn:aws:bedrock:nope' } },
    }))
    expect(bad).toEqual({ success: false, error: 'Invalid ARN format. Please check the format requirements.' })

    const otherRegion = await call(RPC_CHANNELS.settings.SETUP_LLM_CONNECTION, bedrockSetup('pi-api-key-305', {
      bedrockAuthMethod: 'environment',
      providerOptions: { bedrock: { region: 'us-east-1', customArn: 'arn:aws:bedrock:eu-west-1:123456789012:application-inference-profile/x' } },
    }))
    expect(otherRegion.success).toBe(false)
    expect(otherRegion.error).toContain('eu-west-1')

    const noProfile = await call(RPC_CHANNELS.settings.SETUP_LLM_CONNECTION, bedrockSetup('pi-api-key-306', {
      bedrockAuthMethod: 'profile',
      providerOptions: { bedrock: { region: 'us-east-1' } },
    }))
    expect(noProfile).toEqual({ success: false, error: 'Enter the AWS profile name.' })
    expect(getLlmConnection('pi-api-key-304')).toBeNull()
  })

  it('keeps the earlier behaviour (us. ids, no options) for a form that sends none', async () => {
    const slug = 'pi-api-key-307'
    expect(await call(RPC_CHANNELS.settings.SETUP_LLM_CONNECTION, bedrockSetup(slug, { bedrockAuthMethod: 'environment' }))).toEqual({ success: true })
    const connection = getLlmConnection(slug)!
    expect(connection.providerOptions).toBeUndefined()
    expect(connection.defaultModel).toBe(`pi/${SONNET}`)
  })
})

describe('OpenRouter and Mistral options (PRV-02)', () => {
  it('stores OpenRouter provider routing and the Codestral base URL', async () => {
    expect(await call(RPC_CHANNELS.settings.SETUP_LLM_CONNECTION, {
      slug: 'pi-api-key-308', credential: 'or-key', piAuthProvider: 'openrouter',
      providerOptions: { openRouter: { order: ['anthropic', 'amazon-bedrock'], allowFallbacks: false } },
    })).toEqual({ success: true })
    expect(getLlmConnection('pi-api-key-308')!.providerOptions).toEqual({ openRouter: { order: ['anthropic', 'amazon-bedrock'], allowFallbacks: false } })

    expect(await call(RPC_CHANNELS.settings.SETUP_LLM_CONNECTION, {
      slug: 'pi-api-key-309', credential: 'mistral-key', piAuthProvider: 'mistral',
      providerOptions: { mistral: { codestralBaseUrl: 'https://codestral.mistral.ai/' } },
    })).toEqual({ success: true })
    expect(getLlmConnection('pi-api-key-309')!.providerOptions).toEqual({ mistral: { codestralBaseUrl: 'https://codestral.mistral.ai' } })
  })

  it("stores the Anthropic provider's custom base URL and Authorization header, for Claude and the Pi backend", async () => {
    // Anthropic API Key (Claude backend): stays a Claude connection with Anthropic's models
    expect(await call(RPC_CHANNELS.settings.SETUP_LLM_CONNECTION, {
      slug: 'anthropic-api-310', credential: 'sk-ant-key',
      providerOptions: { anthropic: { baseUrl: 'https://gateway.example.com/anthropic/', useAuthToken: true } },
    })).toEqual({ success: true })
    const claude = getLlmConnection('anthropic-api-310')!
    expect(claude.providerType).toBe('anthropic')
    expect(claude.authType).toBe('api_key')
    expect(claude.baseUrl).toBeUndefined()
    expect(claude.providerOptions).toEqual({ anthropic: { baseUrl: 'https://gateway.example.com/anthropic', useAuthToken: true } })
    expect((claude.models ?? []).length).toBeGreaterThan(0)

    // API key screen's Anthropic preset (Pi backend): keeps its Pi Anthropic models
    expect(await call(RPC_CHANNELS.settings.SETUP_LLM_CONNECTION, {
      slug: 'pi-api-key-311', credential: 'sk-ant-key', piAuthProvider: 'anthropic',
      providerOptions: { anthropic: { baseUrl: 'https://proxy.example.com' } },
    })).toEqual({ success: true })
    const pi = getLlmConnection('pi-api-key-311')!
    expect(pi.piAuthProvider).toBe('anthropic')
    expect(pi.providerOptions).toEqual({ anthropic: { baseUrl: 'https://proxy.example.com' } })
    expect((pi.models ?? []).length).toBeGreaterThan(0)

    // Unticking both drops the options; a base URL that is no http(s) URL is refused
    expect(await call(RPC_CHANNELS.settings.SETUP_LLM_CONNECTION, { slug: 'pi-api-key-311', piAuthProvider: 'anthropic', providerOptions: null })).toEqual({ success: true })
    expect(getLlmConnection('pi-api-key-311')!.providerOptions).toBeUndefined()
    const bad = await call(RPC_CHANNELS.settings.SETUP_LLM_CONNECTION, { slug: 'pi-api-key-312', credential: 'k', piAuthProvider: 'anthropic', providerOptions: { anthropic: { baseUrl: 'gateway.example.com' } } })
    expect(bad.success).toBe(false)
    expect(bad.error).toMatch(/http:\/\/ or https:\/\//)
  })

  it('stores OpenAI Compatible headers, Host header, reasoning and Ollama num_ctx on the endpoint', async () => {
    expect(await call(RPC_CHANNELS.settings.SETUP_LLM_CONNECTION, {
      slug: 'pi-api-key-310', credential: 'key', baseUrl: 'https://llm.internal.example/v1',
      defaultModel: 'my-model', models: ['my-model'],
      customEndpoint: { api: 'openai-completions', headers: { 'X-Team': 'core' }, hostHeader: 'llm.example', reasoning: true },
    })).toEqual({ success: true })
    expect(getLlmConnection('pi-api-key-310')!.customEndpoint).toEqual({ api: 'openai-completions', headers: { 'X-Team': 'core' }, hostHeader: 'llm.example', reasoning: true })

    expect(await call(RPC_CHANNELS.settings.SETUP_LLM_CONNECTION, {
      slug: 'pi-api-key-311', credential: 'ollama-key', baseUrl: 'http://localhost:11434',
      defaultModel: 'llama3', models: ['llama3'],
      customEndpoint: { api: 'openai-completions', numCtx: 32768 },
    })).toEqual({ success: true })
    expect(getLlmConnection('pi-api-key-311')!.customEndpoint?.numCtx).toBe(32768)
  })
})
