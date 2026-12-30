/** WEB-17's organisation AI settings: the schemas and routes of the API, and the runner's answer. */
import { describe, expect, test } from 'bun:test'
import { AI_SETTINGS_ROUTE, OrgConnectionWorkspaceSlug, RUNNER_ROUTES, RunnerAiSettingsResponse, emptyRunnerAiSettings } from '../src/internal/index.ts'
import { ROUTES } from '../src/routes.ts'
import {
  AI_API_KEY_MAX,
  AI_CONNECTION_ERROR_CODES,
  AI_CONNECTIONS_PER_ORG,
  AI_MODEL_PRICE_MAX,
  AI_MODEL_TOKENS_MAX,
  AI_POLICY_GLOB_MAX,
  AI_POLICY_LIST_MAX,
  AI_SETTINGS_ROUTES,
  AiConnection,
  AiConnectionSlug,
  AiModelDetailsList,
  AiPolicy,
  AiVersionConflictDetails,
  CreateAiConnectionBody,
  ORG_CONNECTION_SLUG_PREFIX,
  PutAiPolicyBody,
  RotateAiKeyBody,
  UpdateAiConnectionBody,
} from '../src/schemas/ai-settings.ts'

const ID = '0195d8a4-6c1e-7a00-8000-000000000001'
const AT = '2026-12-01T10:00:00.000Z'
const create = { slug: 'deepseek', name: 'DeepSeek', presetId: 'deepseek', providerType: 'pi', apiKey: 'sk-abcdefgh1234', workspaceScope: 'all' } as const // gitleaks:allow: a test value, not a secret (OPS-05)
const connection: AiConnection = {
  id: ID,
  slug: 'deepseek',
  name: 'DeepSeek',
  providerType: 'pi',
  presetId: 'deepseek',
  baseUrl: null,
  models: ['deepseek-chat'],
  defaultModel: 'deepseek-chat',
  modelDetails: {},
  keyLast4: '1234',
  workspaceScope: 'all',
  workspaceIds: [],
  version: 1,
  createdAt: AT,
  updatedAt: AT,
  lastError: null,
}
const policy: PutAiPolicyBody = { expectedVersion: 0, allowedModels: ['deepseek-*'], allowedMcpServers: null, defaultPermissionMode: 'ask', allowWorkspaceConnections: false, defaultConnectionSlug: 'deepseek' }

describe('routes', () => {
  test('eleven session routes under /api/v1/orgs/:orgId/, org scope, in ROUTES; the create route refuses idempotent replays (the body has a key)', () => {
    expect(Object.fromEntries(Object.values(AI_SETTINGS_ROUTES).map((r) => [r.id, `${r.method} ${r.path}`]))).toEqual({
      'ai.cowork.models': 'GET /api/v1/orgs/:orgId/ai/cowork/models',
      'ai.cowork': 'POST /api/v1/orgs/:orgId/ai/cowork',
      'ai.connections.list': 'GET /api/v1/orgs/:orgId/ai-connections',
      'ai.connections.create': 'POST /api/v1/orgs/:orgId/ai-connections',
      'ai.connections.update': 'PATCH /api/v1/orgs/:orgId/ai-connections/:connectionId',
      'ai.connections.rotateKey': 'PUT /api/v1/orgs/:orgId/ai-connections/:connectionId/key',
      'ai.connections.delete': 'DELETE /api/v1/orgs/:orgId/ai-connections/:connectionId',
      'ai.connections.check': 'POST /api/v1/orgs/:orgId/ai-connections/:connectionId/check',
      'ai.policy.get': 'GET /api/v1/orgs/:orgId/ai-policy',
      'ai.policy.put': 'PUT /api/v1/orgs/:orgId/ai-policy',
      'ai.use.put': 'PUT /api/v1/orgs/:orgId/ai-use',
      'ai.hostedModel.get': 'GET /api/v1/orgs/:orgId/ai-hosted-model',
      'ai.hostedModel.put': 'PUT /api/v1/orgs/:orgId/ai-hosted-model',
    })
    for (const r of Object.values(AI_SETTINGS_ROUTES)) {
      expect([r.id, r.auth, r.scope]).toEqual([r.id, 'session', 'org'])
      expect(ROUTES[r.id]).toBe(r as never)
    }
    expect(AI_SETTINGS_ROUTES['ai.connections.create'].status).toBe(201)
    expect(AI_SETTINGS_ROUTES['ai.connections.create'].idempotency).toEqual({ refuse: expect.stringContaining('API key') })
    expect(AI_SETTINGS_ROUTES['ai.connections.delete'].status).toBe(204)
  })

  test("the runner's route is PLT-15's reserved GET /internal/v1/runner/ai-settings", () => {
    const r = RUNNER_ROUTES['runner.aiSettings']
    expect([r.method, r.path, r.auth, r.scope]).toEqual(['GET', `/internal/v1/runner/${AI_SETTINGS_ROUTE}`, 'runner', 'none'])
    expect(r.response).toBe(RunnerAiSettingsResponse)
    expect(ROUTES['runner.aiSettings']).toBe(r)
  })
})

describe('connections', () => {
  test('a slug is lower-case letters, digits and -, at most 40 characters, starting with a letter or digit', () => {
    for (const ok of ['a', 'deepseek', 'team-1', '0x', 'a'.repeat(40)]) expect(AiConnectionSlug.safeParse(ok).success).toBe(true)
    for (const bad of ['', '-a', 'A', 'a_b', 'a b', 'a'.repeat(41), 'ü']) expect(AiConnectionSlug.safeParse(bad).success).toBe(false)
    expect(ORG_CONNECTION_SLUG_PREFIX).toBe('org-')
  })

  test('the create body needs a key of 8 to 4096 printable characters without spaces, and takes nothing else', () => {
    expect(CreateAiConnectionBody.parse(create)).toEqual(create)
    expect(CreateAiConnectionBody.safeParse({ ...create, apiKey: 'short' }).success).toBe(false)
    expect(CreateAiConnectionBody.safeParse({ ...create, apiKey: 'has a space' }).success).toBe(false)
    expect(CreateAiConnectionBody.safeParse({ ...create, apiKey: 'line\nbreak1' }).success).toBe(false)
    expect(CreateAiConnectionBody.safeParse({ ...create, apiKey: 'k'.repeat(AI_API_KEY_MAX + 1) }).success).toBe(false)
    expect(CreateAiConnectionBody.safeParse({ ...create, apiKey: 'k'.repeat(AI_API_KEY_MAX) }).success).toBe(true)
    expect(CreateAiConnectionBody.safeParse({ ...create, extra: 1 }).success).toBe(false)
    expect(CreateAiConnectionBody.safeParse({ ...create, providerType: 'openai' }).success).toBe(false)
    expect(CreateAiConnectionBody.safeParse({ ...create, name: '   ' }).success).toBe(false)
    expect(CreateAiConnectionBody.safeParse({ ...create, name: 'tab\there' }).success).toBe(false)
    expect(CreateAiConnectionBody.safeParse({ ...create, models: ['two words'] }).success).toBe(false)
  })

  test('an update never takes the slug or the key, and needs expectedVersion', () => {
    expect(UpdateAiConnectionBody.safeParse({ expectedVersion: 1, name: 'New' }).success).toBe(true)
    expect(UpdateAiConnectionBody.safeParse({ expectedVersion: 1, baseUrl: null, defaultModel: null }).success).toBe(true)
    expect(UpdateAiConnectionBody.safeParse({ name: 'New' }).success).toBe(false)
    expect(UpdateAiConnectionBody.safeParse({ expectedVersion: 1, slug: 'other' }).success).toBe(false)
    expect(UpdateAiConnectionBody.safeParse({ expectedVersion: 1, apiKey: 'sk-abcdefgh' }).success).toBe(false)
    expect(UpdateAiConnectionBody.safeParse({ expectedVersion: -1 }).success).toBe(false)
    expect(RotateAiKeyBody.safeParse({ apiKey: 'sk-abcdefgh' }).success).toBe(true)
    expect(RotateAiKeyBody.safeParse({ apiKey: 'sk-abcdefgh', name: 'x' }).success).toBe(false)
  })

  test("what the models of the organisation's own server can do and cost: limits an agent can work with, prices from 0, nothing else (#1174)", () => {
    const details = (of: unknown) => AiModelDetailsList.safeParse({ 'acme-large': of }).success
    expect(details({ contextWindow: 1_000_000, maxOutputTokens: 64_000, readsImages: true, inputPrice: 0.3, cachedInputPrice: 0.006, outputPrice: 1.2 })).toBe(true)
    expect(details({})).toBe(true)
    expect(details({ inputPrice: 0, outputPrice: AI_MODEL_PRICE_MAX })).toBe(true)
    for (const wrong of [{ contextWindow: 4_095 }, { contextWindow: 8_192.5 }, { maxOutputTokens: 255 }, { maxOutputTokens: AI_MODEL_TOKENS_MAX + 1 }, { inputPrice: -0.1 }, { outputPrice: AI_MODEL_PRICE_MAX + 1 }, { outputPrice: '1.2' }, { price: 1 }]) {
      expect([wrong, details(wrong)]).toEqual([wrong, false])
    }
    expect(AiModelDetailsList.safeParse({ 'two words': {} }).success).toBe(false)
    expect(AiModelDetailsList.safeParse(Object.fromEntries(Array.from({ length: 101 }, (_, i) => [`m-${i}`, {}]))).success).toBe(false)
  })

  test('an answer never carries the key: only keyLast4 (null for members)', () => {
    expect(AiConnection.parse(connection)).toEqual(connection)
    expect(AiConnection.parse({ ...connection, keyLast4: null }).keyLast4).toBeNull()
    expect(AiConnection.safeParse({ ...connection, apiKey: 'sk-abcdefgh1234' }).success).toBe(false) // gitleaks:allow: a test value, not a secret (OPS-05)
    expect(AiConnection.safeParse({ ...connection, keyLast4: '12345' }).success).toBe(false)
    expect(AI_CONNECTIONS_PER_ORG).toBe(50)
  })

  test("the last error a workspace reported is a known code, a time and the workspace (null once it is gone), never the provider's text", () => {
    const lastError = { code: 'invalid_api_key', at: AT, workspaceId: ID, workspaceName: 'Acme web' } as const
    expect(AiConnection.parse({ ...connection, lastError })).toEqual({ ...connection, lastError })
    expect(AiConnection.parse({ ...connection, lastError: { ...lastError, workspaceId: null, workspaceName: null } }).lastError?.workspaceId).toBeNull()
    expect(AiConnection.safeParse({ ...connection, lastError: { ...lastError, code: 'aborted' } }).success).toBe(false)
    expect(AiConnection.safeParse({ ...connection, lastError: { ...lastError, message: '401 Incorrect API key sk-…' } }).success).toBe(false)
    expect(AiConnection.safeParse({ ...connection, lastError: undefined }).success).toBe(false)
    // errors of the request itself are not about the connection
    for (const code of ['image_too_large', 'model_refusal', 'invalid_request', 'mcp_unreachable', 'empty_response', 'unknown_error']) expect(AI_CONNECTION_ERROR_CODES).not.toContain(code as never)
  })
})

describe('policy', () => {
  test('lists are null (not managed), empty (none) or up to 100 globs of up to 200 characters', () => {
    expect(PutAiPolicyBody.parse(policy)).toEqual(policy)
    expect(PutAiPolicyBody.safeParse({ ...policy, allowedModels: [] }).success).toBe(true)
    expect(PutAiPolicyBody.safeParse({ ...policy, allowedModels: Array.from({ length: AI_POLICY_LIST_MAX }, (_, i) => `m${i}`) }).success).toBe(true)
    expect(PutAiPolicyBody.safeParse({ ...policy, allowedModels: Array.from({ length: AI_POLICY_LIST_MAX + 1 }, (_, i) => `m${i}`) }).success).toBe(false)
    expect(PutAiPolicyBody.safeParse({ ...policy, allowedMcpServers: ['x'.repeat(AI_POLICY_GLOB_MAX)] }).success).toBe(true)
    expect(PutAiPolicyBody.safeParse({ ...policy, allowedMcpServers: ['x'.repeat(AI_POLICY_GLOB_MAX + 1)] }).success).toBe(false)
    expect(PutAiPolicyBody.safeParse({ ...policy, allowedMcpServers: ['url:https://mcp.example.com/*', 'command:npx *'] }).success).toBe(true)
    expect(PutAiPolicyBody.safeParse({ ...policy, allowedModels: [' padded'] }).success).toBe(false)
    expect(PutAiPolicyBody.safeParse({ ...policy, allowedModels: ['a\u0000b'] }).success).toBe(false)
    expect(PutAiPolicyBody.safeParse({ ...policy, defaultPermissionMode: 'yolo' }).success).toBe(false)
    expect(PutAiPolicyBody.safeParse({ ...policy, defaultConnectionSlug: 'org-deepseek!' }).success).toBe(false)
    const { expectedVersion: _, ...rest } = policy
    expect(PutAiPolicyBody.safeParse(rest).success).toBe(false)
  })

  test('a policy never saved has version 0 and no updatedAt; a stale write names the current version', () => {
    const fresh = { allowedModels: null, allowedMcpServers: null, defaultPermissionMode: null, allowBypassPermissions: true, allowWorkspaceConnections: true, defaultConnectionSlug: null, version: 0, updatedAt: null }
    expect(AiPolicy.parse(fresh)).toEqual(fresh)
    expect(AiVersionConflictDetails.parse({ reason: 'version_conflict', currentVersion: 3 })).toEqual({ reason: 'version_conflict', currentVersion: 3 })
  })
})

describe("the runner's answer", () => {
  test('connections are org-<slug> with the key; the policy carries only managed keys; extra fields are accepted', () => {
    const answer: RunnerAiSettingsResponse = {
      version: 4,
      connections: [{ slug: 'org-deepseek', name: 'DeepSeek', providerType: 'pi', presetId: 'deepseek', models: [], apiKey: 'sk-abcdefgh1234' }], // gitleaks:allow: a test value, not a secret (OPS-05)
      policy: { allowWorkspaceConnections: false, defaultConnectionSlug: 'org-deepseek', allowedModels: ['deepseek-*'] },
    }
    expect(RunnerAiSettingsResponse.parse(answer)).toEqual(answer)
    expect(RunnerAiSettingsResponse.parse({ ...answer, later: true })).toEqual(answer)
    expect(RunnerAiSettingsResponse.safeParse({ ...answer, connections: [{ ...answer.connections[0], slug: 'deepseek' }] }).success).toBe(false)
    expect(RunnerAiSettingsResponse.safeParse({ ...answer, policy: { ...answer.policy, defaultConnectionSlug: 'deepseek' } }).success).toBe(false)
    expect(RunnerAiSettingsResponse.safeParse({ ...answer, version: -1 }).success).toBe(false)
    expect(OrgConnectionWorkspaceSlug.safeParse(`org-${'a'.repeat(40)}`).success).toBe(true)
    expect(OrgConnectionWorkspaceSlug.safeParse(`org-${'a'.repeat(41)}`).success).toBe(false)
  })

  test('before the platform ever answered: version 0, no connection, nothing managed', () => {
    expect(emptyRunnerAiSettings()).toEqual({ version: 0, connections: [], policy: { allowWorkspaceConnections: true } })
    expect(RunnerAiSettingsResponse.parse(emptyRunnerAiSettings())).toEqual(emptyRunnerAiSettings())
    expect(emptyRunnerAiSettings()).not.toBe(emptyRunnerAiSettings())
  })
})
