import { describe, expect, it } from 'bun:test'
import {
  BEDROCK_1M_CONTEXT_BETA,
  CUSTOM_ENDPOINT_CONTEXT_WINDOW,
  applyProviderOptionsToPayload,
  bedrockAuthMethodOf,
  bedrockAuthTypeFor,
  bedrockInferencePrefix,
  bedrockRuntimeEndpoint,
  connectionModelContextWindow,
  endpointRequestHeaders,
  unsendableHeaderCharacter,
  isCodestralModel,
  isOllamaUrl,
  isValidVpcEndpoint,
  normalizeNumCtx,
  normalizeProviderOptions,
  isHttpUrl,
  parseProviderOrder,
  validateBedrockArn,
  zaiEntrypointBaseUrl,
  zaiEntrypointForUrl,
} from '../provider-options.ts'
import { toBedrockNativeId, fromBedrockNativeId } from '../llm-connections.ts'

describe('Bedrock auth methods', () => {
  it('maps each method to the stored auth type and back', () => {
    expect(bedrockAuthTypeFor('iam_credentials')).toBe('iam_credentials')
    expect(bedrockAuthTypeFor('api_key')).toBe('api_key')
    expect(bedrockAuthTypeFor('profile')).toBe('environment')
    expect(bedrockAuthTypeFor('environment')).toBe('environment')
    expect(bedrockAuthMethodOf('environment', { profile: 'dev' })).toBe('profile')
    expect(bedrockAuthMethodOf('environment', undefined)).toBe('environment')
    expect(bedrockAuthMethodOf('api_key', undefined)).toBe('api_key')
    expect(bedrockAuthMethodOf('iam_credentials', undefined)).toBe('iam_credentials')
  })
})

describe('bedrockRuntimeEndpoint (RUN-23)', () => {
  it('the access keys\' region, else the connection\'s, else us-east-1; a VPC endpoint wins; a bad region never makes a host', () => {
    expect(bedrockRuntimeEndpoint({ region: 'us-west-2' }, 'eu-central-1')).toEqual({ url: 'https://bedrock-runtime.eu-central-1.amazonaws.com', region: 'eu-central-1' })
    expect(bedrockRuntimeEndpoint({ region: 'us-west-2' })).toEqual({ url: 'https://bedrock-runtime.us-west-2.amazonaws.com', region: 'us-west-2' })
    expect(bedrockRuntimeEndpoint(undefined)).toEqual({ url: 'https://bedrock-runtime.us-east-1.amazonaws.com', region: 'us-east-1' })
    expect(bedrockRuntimeEndpoint({ region: 'us-gov-west-1' })).toEqual({ url: 'https://bedrock-runtime.us-gov-west-1.amazonaws.com', region: 'us-gov-west-1' })
    expect(bedrockRuntimeEndpoint({ region: 'cn-northwest-1' }).url).toBe('https://bedrock-runtime.cn-northwest-1.amazonaws.com.cn')
    expect(bedrockRuntimeEndpoint({ region: 'evil.example/x' }, ' ')).toEqual({ url: 'https://bedrock-runtime.us-east-1.amazonaws.com', region: 'us-east-1' })
    expect(bedrockRuntimeEndpoint({ vpcEndpoint: 'https://vpce-1.bedrock-runtime.us-east-2.vpce.amazonaws.com//', region: 'us-east-2' }))
      .toEqual({ url: 'https://vpce-1.bedrock-runtime.us-east-2.vpce.amazonaws.com', region: 'us-east-2' })
  })
})

describe('validateBedrockArn', () => {
  const arn = 'arn:aws:bedrock:us-west-2:123456789012:application-inference-profile/abc123'

  it('accepts an ARN in the connection region', () => {
    expect(validateBedrockArn(arn, 'us-west-2')).toEqual({ ok: true, region: 'us-west-2' })
    expect(validateBedrockArn('arn:aws:bedrock:eu-west-1::foundation-model/anthropic.claude-sonnet-4-5-v1:0')).toEqual({ ok: true, region: 'eu-west-1' })
  })

  it('rejects a malformed ARN', () => {
    expect(validateBedrockArn('not-an-arn')).toEqual({ ok: false, error: 'invalidArnFormat' })
    expect(validateBedrockArn('arn:aws:s3:us-east-1:123456789012:bucket/x')).toEqual({ ok: false, error: 'invalidArnFormat' })
  })

  it('rejects an ARN of another region', () => {
    expect(validateBedrockArn(arn, 'us-east-1')).toEqual({ ok: false, error: 'arnRegionMismatch', arnRegion: 'us-west-2' })
  })
})

describe('Bedrock inference prefix and model ids', () => {
  it('keeps cross-region (us/eu) as the default', () => {
    expect(bedrockInferencePrefix(undefined)).toBe('us')
    expect(bedrockInferencePrefix({ region: 'eu-central-1' })).toBe('eu')
    expect(bedrockInferencePrefix({ region: 'us-east-1', crossRegion: false })).toBe('none')
    expect(bedrockInferencePrefix({ region: 'eu-central-1', globalInference: true })).toBe('global')
  })

  it('builds the model id for each prefix', () => {
    const bare = fromBedrockNativeId('us.anthropic.claude-sonnet-4-5-20250929-v1:0')
    expect(toBedrockNativeId(bare, 'global')).toStartWith('global.anthropic.')
    expect(toBedrockNativeId(bare, 'none')).toStartWith('anthropic.')
    expect(toBedrockNativeId(bare, 'us')).toStartWith('us.anthropic.')
  })

  it('checks VPC endpoints', () => {
    expect(isValidVpcEndpoint('https://vpce-1.bedrock-runtime.us-east-1.vpce.amazonaws.com')).toBe(true)
    expect(isValidVpcEndpoint('not a url')).toBe(false)
  })
})

describe('normalizeProviderOptions', () => {
  it('drops empty and default values', () => {
    expect(normalizeProviderOptions(undefined)).toBeUndefined()
    expect(normalizeProviderOptions({ bedrock: { region: ' ', crossRegion: true, serviceTier: 'standard', promptCaching: true } })).toBeUndefined()
    expect(normalizeProviderOptions({ openRouter: { order: [], allowFallbacks: false } })).toBeUndefined()
  })

  it('keeps chosen values, trimmed', () => {
    expect(normalizeProviderOptions({
      bedrock: { region: 'us-east-1', profile: ' dev ', crossRegion: false, serviceTier: 'flex', vpcEndpoint: 'https://vpc.example.com/', promptCaching: false, enable1MContext: true },
      openRouter: { order: ['anthropic', ' openai ', 'anthropic'], allowFallbacks: false },
      mistral: { codestralBaseUrl: 'https://codestral.mistral.ai/' },
    })).toEqual({
      bedrock: { region: 'us-east-1', profile: 'dev', crossRegion: false, serviceTier: 'flex', vpcEndpoint: 'https://vpc.example.com', promptCaching: false, enable1MContext: true },
      openRouter: { order: ['anthropic', 'openai'], allowFallbacks: false },
      mistral: { codestralBaseUrl: 'https://codestral.mistral.ai' },
    })
  })

  it("keeps the Anthropic provider's custom base URL and Authorization header choice (PRV-02)", () => {
    expect(normalizeProviderOptions({ anthropic: { baseUrl: ' https://gateway.example.com/anthropic/ ', useAuthToken: true } }))
      .toEqual({ anthropic: { baseUrl: 'https://gateway.example.com/anthropic', useAuthToken: true } })
    expect(normalizeProviderOptions({ anthropic: { baseUrl: '', useAuthToken: false } })).toBeUndefined()
    expect(normalizeProviderOptions({ anthropic: { useAuthToken: true } })).toEqual({ anthropic: { useAuthToken: true } })
    expect(isHttpUrl('https://gateway.example.com')).toBe(true)
    expect(isHttpUrl('ftp://gateway.example.com')).toBe(false)
    expect(isHttpUrl('gateway')).toBe(false)
  })

  it('parses OpenRouter provider order', () => {
    expect(parseProviderOrder('anthropic, openai\n together ,')).toEqual(['anthropic', 'openai', 'together'])
  })
})

describe('applyProviderOptionsToPayload', () => {
  const converse = {
    modelId: 'us.anthropic.claude-sonnet-4-5-20250929-v1:0',
    system: [{ text: 'sys' }, { cachePoint: { type: 'default' } }],
    messages: [{ role: 'user', content: [{ text: 'hi' }, { cachePoint: { type: 'default' } }] }],
  }

  it('applies Bedrock ARN, service tier, 1M beta and prompt caching off', () => {
    const arn = 'arn:aws:bedrock:us-east-1:123456789012:application-inference-profile/p1'
    const out = applyProviderOptionsToPayload(converse, {
      provider: 'amazon-bedrock',
      providerOptions: { bedrock: { customArn: arn, serviceTier: 'priority', enable1MContext: true, promptCaching: false } },
    }) as Record<string, any>
    expect(out.modelId).toBe(arn)
    expect(out.serviceTier).toEqual({ type: 'priority' })
    expect(out.additionalModelRequestFields.anthropic_beta).toEqual([BEDROCK_1M_CONTEXT_BETA])
    expect(JSON.stringify(out)).not.toContain('cachePoint')
  })

  it('leaves Bedrock requests alone without options and never adds the 1M beta to other models', () => {
    expect(applyProviderOptionsToPayload(converse, { provider: 'amazon-bedrock' })).toBeUndefined()
    expect(applyProviderOptionsToPayload({ ...converse, modelId: 'us.meta.llama3-70b' }, {
      provider: 'amazon-bedrock',
      providerOptions: { bedrock: { enable1MContext: true } },
    })).toBeUndefined()
  })

  it('adds OpenRouter routing and Ollama num_ctx to chat-completions bodies', () => {
    const body = { model: 'x', messages: [] }
    expect(applyProviderOptionsToPayload(body, { provider: 'openrouter', providerOptions: { openRouter: { order: ['a'], allowFallbacks: false } } }))
      .toEqual({ model: 'x', messages: [], provider: { order: ['a'], allow_fallbacks: false } })
    expect(applyProviderOptionsToPayload(body, { provider: 'custom-endpoint', numCtx: 8192 }))
      .toEqual({ model: 'x', messages: [], options: { num_ctx: 8192 } })
    expect(applyProviderOptionsToPayload(body, { provider: 'openai' })).toBeUndefined()
  })
})

describe('endpoint helpers', () => {
  it('merges custom headers and the Host header, dropping bad ones', () => {
    expect(endpointRequestHeaders({ headers: { 'X-Team': 'a', 'Bad Name': 'b', 'X-Inject': 'a\r\nb' }, hostHeader: 'api.internal' }))
      .toEqual({ 'X-Team': 'a', Host: 'api.internal' })
    expect(endpointRequestHeaders({})).toBeUndefined()
  })

  it('names the place of a character that no header can hold (#1803)', () => {
    expect(unsendableHeaderCharacter('Bearer “abc”')).toBe(8)
    // An emoji before it counts as one character, as a person counts
    expect(unsendableHeaderCharacter('🎁')).toBe(1)
    expect(unsendableHeaderCharacter('a\nb')).toBe(2)
    expect(unsendableHeaderCharacter('Köln\t~')).toBeNull()
    expect(unsendableHeaderCharacter('')).toBeNull()
  })

  it('recognizes Ollama and normalizes num_ctx', () => {
    expect(isOllamaUrl('http://localhost:11434')).toBe(true)
    expect(isOllamaUrl('http://ollama.lan:8080/v1')).toBe(true)
    expect(isOllamaUrl('http://localhost:1234/v1')).toBe(false)
    expect(normalizeNumCtx('32768')).toBe(32768)
    expect(normalizeNumCtx(64)).toBeUndefined()
    expect(normalizeNumCtx(1.5)).toBeUndefined()
  })

  it('maps Z.ai entrypoints to base URLs and back', () => {
    expect(zaiEntrypointBaseUrl('china_coding')).toBe('https://open.bigmodel.cn/api/coding/paas/v4')
    expect(zaiEntrypointForUrl('https://api.z.ai/api/paas/v4')).toBe('international_api')
    expect(zaiEntrypointForUrl(undefined)).toBe('international_coding')
  })

  it('recognizes Codestral models', () => {
    expect(isCodestralModel('codestral-latest')).toBe(true)
    expect(isCodestralModel('mistral-large-latest')).toBe(false)
  })
})

describe('connectionModelContextWindow', () => {
  const catalog = (id: string) => (id === 'gpt-known' ? 400_000 : undefined)
  it('is what the connection says of the model, then the default of a custom endpoint, then the catalog', () => {
    const customEndpoint = { api: 'openai-completions' }
    expect(connectionModelContextWindow('house', { customEndpoint, customModels: [{ id: 'house', contextWindow: 32_000 }] }, catalog)).toBe(32_000)
    expect(connectionModelContextWindow('house', { customEndpoint, customModels: ['house'] }, catalog)).toBe(CUSTOM_ENDPOINT_CONTEXT_WINDOW)
    expect(connectionModelContextWindow('gpt-known', { customEndpoint, customModels: [{ id: 'gpt-known' }] }, catalog)).toBe(CUSTOM_ENDPOINT_CONTEXT_WINDOW)
    expect(connectionModelContextWindow('gpt-known', {}, catalog)).toBe(400_000)
    expect(connectionModelContextWindow('nobody-knows', {}, catalog)).toBeUndefined()
  })
})
