/**
 * PLT-20's end-to-end run with a real model: platform-api processes on the `aws-kms` provider (LocalStack's KMS, as
 * aws-kms.integration.ts) keep an organisation's DeepSeek key, and a runner gets it and uses it.
 *
 * 1. A person signs in and creates an organisation; its owner saves a DeepSeek connection (WEB-17) with the key from
 *    DEEPSEEK_API_KEY: the organisation's data key is made and wrapped by KMS, the key is stored encrypted under it.
 * 2. The process is replaced by one that starts cold (no cached data key) and is changed to a second KMS key, the first
 *    one previous, while the runner works: the runner registers with a bootstrap token (PLT-15), and
 *    `GET /internal/v1/runner/ai-settings` answers the key, opened through KMS.
 * 3. The runner streams a DeepSeek chat completion with the key it was given, and the answer arrives.
 * 4. A runner token signed with the platform's signing key (wrapped by KMS) verifies against the JWKS the runner
 *    reads.
 * 5. The key is in no process output, no database text and no audit row.
 *
 * Skipped without DEEPSEEK_API_KEY (or without LocalStack, outside CI), so `test:platform` and CI never need the key.
 * The key is read from the environment and never printed. Run with TEST_DATABASE_URL and the key set.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { CreateKeyCommand, KMSClient } from '@aws-sdk/client-kms'
import { Jwks } from '@nexgile/platform-client'
import { RunnerAiSettingsResponse } from '@nexgile/platform-client/internal'
import { createLocalJWKSet, jwtVerify } from 'jose'
import { startFakeOidcServer, type FakeOidcServer } from '../../../packages/server-core/src/account/__tests__/fake-oidc-server.ts'
import { loadConfig, testConfig } from '../src/config.ts'
import { createKeyServices } from '../src/modules/keys/index.ts'
import { createKeyProvider } from '../src/modules/keys/provider.ts'
import { issueBootstrapCredential, newRunnerToken } from '../src/modules/runners/credentials.ts'
import { createCapturingLogger } from '../src/observability/logger.ts'
import { localStackSkipReason, startLocalStack } from './helpers/localstack.ts'
import type { PlatformProcess } from './helpers/process.ts'
import { platformTestDb, spawnOnDb, type PlatformTestDb } from './helpers/platform-db.ts'
import { authHeaders, signIn, type SignedIn } from './helpers/sign-in.ts'

const KEY = process.env.DEEPSEEK_API_KEY ?? ''
const AWS_TEST_ENV = { AWS_ACCESS_KEY_ID: 'test', AWS_SECRET_ACCESS_KEY: 'test', AWS_EC2_METADATA_DISABLED: 'true' }
Object.assign(process.env, AWS_TEST_ENV)
for (const name of ['AWS_SESSION_TOKEN', 'AWS_PROFILE', 'AWS_CONTAINER_CREDENTIALS_FULL_URI', 'AWS_WEB_IDENTITY_TOKEN_FILE']) delete process.env[name]

const started = KEY ? await startLocalStack() : ({ ok: false, reason: 'DEEPSEEK_API_KEY is not set' } as const)
const skip = KEY ? localStackSkipReason(started) : 'DEEPSEEK_API_KEY is not set'
if (!KEY) console.info('skipped: DEEPSEEK_API_KEY is not set')
const URL_ = started.ok ? started.localstack.url : 'http://127.0.0.1:1'
const PUBLIC_URL = 'http://localhost:5184'
const ORIGIN = new URL(PUBLIC_URL).origin

let t: PlatformTestDb
let oidc: FakeOidcServer
const procs: PlatformProcess[] = []
let A = ''
let B = ''

const kmsEnv = (current: string, previous: string[] = []): Record<string, string> => ({
  ...AWS_TEST_ENV,
  PLATFORM_ROLE: 'api',
  PLATFORM_PUBLIC_URL: PUBLIC_URL,
  PLATFORM_OIDC_ISSUER: oidc.issuer,
  PLATFORM_OIDC_CLIENT_ID: 'nexgile-web-kms-ds',
  PLATFORM_OIDC_CLIENT_SECRET: 'kms-ds-secret',
  PLATFORM_KEY_PROVIDER: 'aws-kms',
  PLATFORM_KMS_KEY_ID: current,
  PLATFORM_KMS_KEY_IDS_PREVIOUS: previous.join(','),
  PLATFORM_KMS_ENDPOINT: URL_,
  PLATFORM_MASTER_KEY: '',
  PLATFORM_DEK_CACHE_SECONDS: '0',
})

async function instance(env: Record<string, string>): Promise<{ p: PlatformProcess; base: string; internal: string }> {
  const p = spawnOnDb(t.url, env)
  procs.push(p)
  const { publicPort, internalPort } = await p.waitForListening(30_000)
  return { p, base: `http://127.0.0.1:${publicPort}`, internal: `http://127.0.0.1:${internalPort}` }
}

describe.skipIf(skip !== null)('DeepSeek through platform-api on aws-kms (PLT-20)', () => {
  beforeAll(async () => {
    const admin = new KMSClient({ region: 'us-east-1', endpoint: URL_, credentials: { accessKeyId: 'test', secretAccessKey: 'test' } })
    const make = async () => (await admin.send(new CreateKeyCommand({ KeySpec: 'SYMMETRIC_DEFAULT', KeyUsage: 'ENCRYPT_DECRYPT' }))).KeyMetadata?.Arn as string
    ;[A, B] = await Promise.all([make(), make()])
    t = await platformTestDb()
    oidc = await startFakeOidcServer({ clientId: 'nexgile-web-kms-ds', clientSecret: 'kms-ds-secret', users: [], license: null })
  })
  afterAll(async () => {
    for (const p of procs) p.kill('SIGKILL')
    const output = procs.flatMap((p) => p.lines).join('\n')
    const dbText = t ? ((await t.admin`select coalesce(string_agg(row_to_json(a)::text, '|'), '') as x from audit_events a`) as Array<{ x: string }>)[0]?.x ?? '' : ''
    await oidc?.close()
    await t?.drop()
    if (started.ok) await started.localstack.stop()
    // the key itself is never compared by printing it: only whether it occurs
    expect(output.includes(KEY)).toBe(false)
    expect(dbText.includes(KEY)).toBe(false)
  })

  test('the key saved through the API reaches a runner through KMS, and DeepSeek streams an answer with it', async () => {
    // 1. save the organisation's DeepSeek connection
    const one = await instance(kmsEnv(A))
    const me: SignedIn = await signIn(one.base, `kms-ds-${Date.now().toString(36)}@acme.test`)
    const org = await fetch(`${one.base}/api/v1/orgs`, {
      method: 'POST',
      headers: { ...authHeaders(me, ORIGIN), 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'KMS DeepSeek', slug: `kms-ds-${Date.now().toString(36)}` }),
    })
    expect(org.status).toBe(201)
    const orgId = ((await org.json()) as { org: { id: string } }).org.id
    const saved = await fetch(`${one.base}/api/v1/orgs/${orgId}/ai-connections`, {
      method: 'POST',
      headers: { ...authHeaders(me, ORIGIN), 'content-type': 'application/json' },
      body: JSON.stringify({ slug: 'deepseek', name: 'DeepSeek', presetId: 'deepseek', providerType: 'pi', models: ['deepseek-chat'], defaultModel: 'deepseek-chat', apiKey: KEY, workspaceScope: 'all' }),
    })
    const savedText = await saved.text()
    expect(saved.status).toBe(201)
    expect(savedText.includes(KEY)).toBe(false)
    expect((await t.admin`select kek_id from org_keys where org_id = ${orgId}`) as unknown[]).toEqual([{ kek_id: A }])
    const stored = (await t.admin`select row_to_json(c)::text as x from org_ai_connections c where org_id = ${orgId}`) as Array<{ x: string }>
    expect(stored).toHaveLength(1)
    expect(stored[0]?.x.includes(KEY)).toBe(false)
    one.p.kill('SIGKILL')

    // 2. a cold process on key B (A previous); a runner of a workspace registers and reads the AI settings
    const two = await instance(kmsEnv(B, [A]))
    const wsId = Bun.randomUUIDv7()
    const instanceId = Bun.randomUUIDv7()
    const now = new Date()
    await t.admin`
      insert into workspaces (id, org_id, name, owner_user_id, kind, desired_state, state, state_changed_at, provider, created_at)
      values (${wsId}, ${orgId}, 'kms-deepseek', ${me.userId}, 'interactive', 'stopped', 'stopped', ${now}, 'fake', ${now})`
    await t.admin`
      insert into runner_instances (id, org_id, workspace_id, resource_class, image, created_at, started_at)
      values (${instanceId}, ${orgId}, ${wsId}, 'small', 'nexgile/cloud-runner:test', ${now}, ${now})`
    const bootstrap = newRunnerToken('bootstrap')
    await issueBootstrapCredential(t.db, orgId, { workspaceId: wsId, runnerInstanceId: instanceId, token: bootstrap, at: now })
    const reg = await fetch(`${two.internal}/internal/v1/runner/register`, {
      method: 'POST',
      headers: { authorization: `Bearer ${bootstrap}`, 'content-type': 'application/json' },
      body: JSON.stringify({ runnerVersion: '1.0.0-kms', protocolVersion: 1 }),
    })
    expect(reg.status).toBe(200)
    const registered = (await reg.json()) as { sessionToken: string; platform: { issuer: string; jwksUrl: string; audience: string } }
    const ai = await fetch(`${two.internal}/internal/v1/runner/ai-settings`, { headers: { authorization: `Bearer ${registered.sessionToken}` } })
    expect(ai.status).toBe(200)
    const settings = RunnerAiSettingsResponse.parse(await ai.json())
    expect(settings.connections.map((c) => [c.slug, c.presetId, c.models])).toEqual([['org-deepseek', 'deepseek', ['deepseek-chat']]])
    const delivered = settings.connections[0]?.apiKey ?? ''
    expect(delivered === KEY).toBe(true)

    // 3. the runner's model call with the key it was given: a streamed DeepSeek chat completion
    const began = performance.now()
    const res = await fetch('https://api.deepseek.com/chat/completions', {
      method: 'POST',
      headers: { authorization: `Bearer ${delivered}`, 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'deepseek-chat', stream: true, max_tokens: 20, messages: [{ role: 'user', content: 'Reply with exactly the word KMSOK and nothing else.' }] }),
    })
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type') ?? '').toContain('text/event-stream')
    const reader = (res.body as ReadableStream<Uint8Array>).getReader()
    const decoder = new TextDecoder()
    let firstToken: number | null = null
    let text = ''
    let raw = ''
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      raw += decoder.decode(value, { stream: true })
      const lines = raw.split('\n')
      raw = lines.pop() ?? ''
      for (const line of lines) {
        if (!line.startsWith('data: ') || line === 'data: [DONE]') continue
        const delta = (JSON.parse(line.slice(6)) as { choices?: Array<{ delta?: { content?: string } }> }).choices?.[0]?.delta?.content ?? ''
        if (delta && firstToken === null) firstToken = performance.now() - began
        text += delta
      }
    }
    expect(text.toUpperCase()).toContain('KMSOK')
    console.info(`DeepSeek streamed "${text.trim()}" with the key delivered through aws-kms; first token after ${Math.round(firstToken ?? -1)} ms`)

    // 4. a runner token from the platform's signing key (unwrapped by KMS) verifies against the JWKS the runner reads
    const jwks = Jwks.parse(await (await fetch(registered.platform.jwksUrl.replace(/^https?:\/\/[^/]+/, two.internal))).json())
    const config = testConfig({ publicUrl: PUBLIC_URL })
    const keys = createKeyServices({
      config,
      db: t.db,
      logger: createCapturingLogger().logger,
      provider: createKeyProvider(
        loadConfig({ NEXGILE_ENV: 'test', DATABASE_URL: 'postgres://unit-test@127.0.0.1:1/unit_test', PLATFORM_KEY_PROVIDER: 'aws-kms', PLATFORM_KMS_KEY_ID: B, PLATFORM_KMS_KEY_IDS_PREVIOUS: A, PLATFORM_KMS_ENDPOINT: URL_ }).keys,
      ),
    })
    const token = await keys.signRunnerToken({ sub: me.userId, org: orgId, ws: wsId, rid: instanceId, role: 'owner', name: 'Owner', cid: 'kms-e2e' })
    const verified = await jwtVerify(token, createLocalJWKSet(jwks), { algorithms: ['EdDSA'], typ: 'nexgile-runner-access+jwt', issuer: registered.platform.issuer, audience: registered.platform.audience })
    expect(verified.payload.ws).toBe(wsId)
    expect(two.p.entries().find((e) => e.event === 'keys_ready')).toMatchObject({ key_provider: 'aws-kms', master_key_id: B })
  }, 180_000)
})
