import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  QWEN_OAUTH_CLIENT_ID,
  QWEN_OAUTH_TOKEN_ENDPOINT,
  buildVertexClaudeEnv,
  buildVertexGeminiEnv,
  getQwenCodeAccess,
  isQwenTokenValid,
  qwenCodeBaseUrl,
  readQwenCodeCredentials,
  resolveQwenCredentialsPath,
  resolveVertexKeyFile,
  validateVertexCredentialsJson,
  writeVertexCredentialsFile,
} from '../provider-credentials.ts'
import { resolveAuthEnvVars, type LlmConnection } from '../llm-connections.ts'

let dir: string
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'prv01-creds-')) })
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

function writeQwenFile(contents: Record<string, unknown>): string {
  const file = join(dir, 'oauth_creds.json')
  writeFileSync(file, JSON.stringify(contents))
  return file
}

describe('Qwen Code credentials', () => {
  it('resolves ~ and the default path', () => {
    expect(resolveQwenCredentialsPath()).toBe(join(homedir(), '.qwen', 'oauth_creds.json'))
    expect(resolveQwenCredentialsPath('  ')).toBe(join(homedir(), '.qwen', 'oauth_creds.json'))
    expect(resolveQwenCredentialsPath('~/x/creds.json')).toBe(join(homedir(), 'x', 'creds.json'))
    expect(resolveQwenCredentialsPath('/abs/creds.json')).toBe('/abs/creds.json')
  })

  it('turns the file resource_url into an https …/v1 endpoint', () => {
    expect(qwenCodeBaseUrl({ resource_url: 'portal.qwen.ai' })).toBe('https://portal.qwen.ai/v1')
    expect(qwenCodeBaseUrl({ resource_url: 'https://portal.qwen.ai/v1/' })).toBe('https://portal.qwen.ai/v1')
    expect(qwenCodeBaseUrl({})).toBe('https://dashscope.aliyuncs.com/compatible-mode/v1')
  })

  it('reads the file and explains a missing token', () => {
    const file = writeQwenFile({ access_token: 'at', refresh_token: 'rt', expiry_date: 123, resource_url: 'portal.qwen.ai' })
    expect(readQwenCodeCredentials(file)).toMatchObject({ access_token: 'at', refresh_token: 'rt', expiry_date: 123 })
    const empty = writeQwenFile({ refresh_token: 'rt' })
    expect(() => readQwenCodeCredentials(empty)).toThrow(/no access_token/)
    expect(() => readQwenCodeCredentials(join(dir, 'missing.json'))).toThrow(/Could not read/)
  })

  it('treats a token expiring within 30 seconds as expired', () => {
    const now = 1_000_000
    expect(isQwenTokenValid({ access_token: 'a', refresh_token: 'r', expiry_date: now + 60_000 }, now)).toBe(true)
    expect(isQwenTokenValid({ access_token: 'a', refresh_token: 'r', expiry_date: now + 10_000 }, now)).toBe(false)
    expect(isQwenTokenValid({ access_token: 'a', refresh_token: 'r', expiry_date: 0 }, now)).toBe(false)
  })

  it('uses a valid token as is', async () => {
    const file = writeQwenFile({ access_token: 'fresh', refresh_token: 'rt', expiry_date: Date.now() + 3_600_000, resource_url: 'portal.qwen.ai' })
    const fetchImpl = (async () => { throw new Error('should not refresh') }) as unknown as typeof fetch
    expect(await getQwenCodeAccess(file, { fetchImpl })).toEqual({ accessToken: 'fresh', baseUrl: 'https://portal.qwen.ai/v1' })
  })

  it('refreshes an expired token and writes it back to the file', async () => {
    const file = writeQwenFile({ access_token: 'old', refresh_token: 'rt-1', expiry_date: Date.now() - 1000, resource_url: 'portal.qwen.ai' })
    const requests: Array<{ url: string; body: string }> = []
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      requests.push({ url, body: String(init?.body) })
      return new Response(JSON.stringify({ access_token: 'new', refresh_token: 'rt-2', expires_in: 600 }), { status: 200 })
    }) as unknown as typeof fetch

    const access = await getQwenCodeAccess(file, { fetchImpl })
    expect(access.accessToken).toBe('new')
    expect(requests).toHaveLength(1)
    expect(requests[0]!.url).toBe(QWEN_OAUTH_TOKEN_ENDPOINT)
    const body = new URLSearchParams(requests[0]!.body)
    expect(body.get('grant_type')).toBe('refresh_token')
    expect(body.get('refresh_token')).toBe('rt-1')
    expect(body.get('client_id')).toBe(QWEN_OAUTH_CLIENT_ID)

    const saved = JSON.parse(readFileSync(file, 'utf-8'))
    expect(saved.access_token).toBe('new')
    expect(saved.refresh_token).toBe('rt-2')
    expect(saved.resource_url).toBe('portal.qwen.ai')
    expect(saved.expiry_date).toBeGreaterThan(Date.now())
  })

  it('reports a refused refresh', async () => {
    const file = writeQwenFile({ access_token: 'old', refresh_token: 'rt', expiry_date: 1 })
    const fetchImpl = (async () => new Response('invalid_grant', { status: 400, statusText: 'Bad Request' })) as unknown as typeof fetch
    await expect(getQwenCodeAccess(file, { fetchImpl })).rejects.toThrow(/token refresh failed: 400/)
  })
})

describe('GCP Vertex AI credentials', () => {
  const vertex = { family: 'gemini' as const, projectId: ' my-project ', region: 'europe-west4' }

  it('validates a pasted credentials JSON', () => {
    expect(validateVertexCredentialsJson('{"type":"service_account","project_id":"p"}')).toBeNull()
    expect(validateVertexCredentialsJson('{"project_id":"p"}')).toMatch(/"type"/)
    expect(validateVertexCredentialsJson('not json')).toMatch(/not valid JSON/)
  })

  it('writes a pasted JSON to a private file, once per content', () => {
    const json = '{"type":"service_account","private_key":"k"}'
    const file = writeVertexCredentialsFile(json)
    expect(readFileSync(file, 'utf-8')).toBe(json)
    expect(writeVertexCredentialsFile(json)).toBe(file)
    if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600)
  })

  it('prefers the stored JSON, then the key file, then application default credentials', () => {
    const fromJson = resolveVertexKeyFile({ ...vertex, keyFile: '/keys/sa.json' }, '{"type":"service_account"}')
    expect(fromJson && existsSync(fromJson)).toBe(true)
    expect(resolveVertexKeyFile({ ...vertex, keyFile: '/keys/sa.json' })).toBe('/keys/sa.json')
    expect(resolveVertexKeyFile({ ...vertex, keyFile: '~/sa.json' })).toBe(join(homedir(), 'sa.json'))
    expect(resolveVertexKeyFile(vertex)).toBeUndefined()
  })

  it('sets the Pi google-vertex env for Gemini', () => {
    expect(buildVertexGeminiEnv({ ...vertex, keyFile: '/keys/sa.json' })).toEqual({
      GOOGLE_CLOUD_PROJECT: 'my-project',
      GOOGLE_CLOUD_LOCATION: 'europe-west4',
      GOOGLE_APPLICATION_CREDENTIALS: '/keys/sa.json',
    })
    expect(buildVertexGeminiEnv({ ...vertex, region: '' })).toEqual({
      GOOGLE_CLOUD_PROJECT: 'my-project',
      GOOGLE_CLOUD_LOCATION: 'us-east5',
    })
  })

  it('sets the Claude Agent SDK Vertex env for Claude', () => {
    expect(buildVertexClaudeEnv({ ...vertex, family: 'claude' })).toEqual({
      CLAUDE_CODE_USE_VERTEX: '1',
      ANTHROPIC_VERTEX_PROJECT_ID: 'my-project',
      CLOUD_ML_REGION: 'europe-west4',
    })
  })
})

describe('resolveAuthEnvVars for Claude on Vertex', () => {
  function connection(overrides: Partial<LlmConnection>): LlmConnection {
    return {
      slug: 'gcp-vertex-ai',
      name: 'GCP Vertex AI',
      providerType: 'anthropic',
      authType: 'environment',
      providerPreset: 'vertex',
      vertex: { family: 'claude', projectId: 'proj-1', region: 'us-east5' },
      createdAt: 0,
      ...overrides,
    } as LlmConnection
  }
  const credentialManager = (json: string | null) => ({
    getLlmApiKey: async () => { throw new Error('Vertex never reads an API key') },
    getLlmServiceAccount: async () => (json ? { serviceAccountJson: json } : null),
  })

  it('uses application default credentials without a key', async () => {
    const result = await resolveAuthEnvVars(connection({}), 'gcp-vertex-ai', credentialManager(null) as any, async () => ({}))
    expect(result).toEqual({
      success: true,
      envVars: { CLAUDE_CODE_USE_VERTEX: '1', ANTHROPIC_VERTEX_PROJECT_ID: 'proj-1', CLOUD_ML_REGION: 'us-east5' },
    })
  })

  it('points the SDK at the key file', async () => {
    const result = await resolveAuthEnvVars(
      connection({ vertex: { family: 'claude', projectId: 'proj-1', region: 'global', keyFile: '/keys/sa.json' } }),
      'gcp-vertex-ai', credentialManager(null) as any, async () => ({}),
    )
    expect(result.envVars).toMatchObject({ CLOUD_ML_REGION: 'global', GOOGLE_APPLICATION_CREDENTIALS: '/keys/sa.json' })
    expect(result.envVars.ANTHROPIC_API_KEY).toBeUndefined()
    expect(result.envVars.ANTHROPIC_BASE_URL).toBeUndefined()
  })

  it('writes the stored credentials JSON to a file for the SDK', async () => {
    const json = '{"type":"service_account","client_email":"a@b"}'
    const result = await resolveAuthEnvVars(
      connection({ authType: 'service_account_file', vertex: { family: 'claude', projectId: 'proj-1', region: 'us-east5', keyFile: '/ignored.json' } }),
      'gcp-vertex-ai', credentialManager(json) as any, async () => ({}),
    )
    const file = result.envVars.GOOGLE_APPLICATION_CREDENTIALS
    expect(file).not.toBe('/ignored.json')
    expect(readFileSync(file ?? '', 'utf-8')).toBe(json)
  })

  it('fails without a project id', async () => {
    const result = await resolveAuthEnvVars(
      connection({ vertex: { family: 'claude', projectId: ' ', region: 'us-east5' } }),
      'gcp-vertex-ai', credentialManager(null) as any, async () => ({}),
    )
    expect(result.success).toBe(false)
  })
})
