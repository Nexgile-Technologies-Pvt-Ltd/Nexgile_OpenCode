/**
 * The `aws-kms` key provider of PLT-20 against LocalStack's KMS (test/helpers/localstack.ts starts it when
 * TEST_LOCALSTACK_URL is unset), with PostgreSQL and real platform-api processes:
 *
 * - the provider contract (provider-contract.ts) with keys built from the configuration;
 * - what is AWS's own: the encryption context binds the associated data in KMS itself, a previous key in another
 *   region, a disabled key and a key pending deletion are `provider_unavailable` (rotation and verify stop instead of
 *   calling rows broken), an alias is refused, an endpoint that does not answer fails within the time limit;
 * - moving a database from the local provider to aws-kms: refused without the old local key, started with it in
 *   PLATFORM_MASTER_KEYS_PREVIOUS, `keys.ts rotate-master` without a key file, then verify with KMS only;
 * - a rotation from key A to key B while two processes in the middle of a rolling change (A current with B announced,
 *   B current with A previous) take writes with no data key cache: no answer is a 503;
 * - startup stops on a disabled key, naming the key and the service's code;
 * - no data key, wrapped key or secret value in any process's output or error;
 * - the time of an unwrap with the data key cache warm (p95 under 50 ms) and of a cache miss (recorded).
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { randomBytes, randomUUID } from 'node:crypto'
import {
  CreateAliasCommand,
  CreateKeyCommand,
  DecryptCommand,
  DisableKeyCommand,
  EnableKeyCommand,
  KMSClient,
  ScheduleKeyDeletionCommand,
} from '@aws-sdk/client-kms'
import { startFakeOidcServer, type FakeOidcServer } from '../../../packages/server-core/src/account/__tests__/fake-oidc-server.ts'
import { runKeys } from '../scripts/keys.ts'
import { ConfigError, loadConfig, TEST_MASTER_KEY, testConfig } from '../src/config.ts'
import { AWS_KMS_CONTEXT_KEY, awsKmsClient, awsKmsErrorCode, awsKmsKeys } from '../src/modules/keys/aws-kms.ts'
import { orgKeyAad } from '../src/modules/keys/crypto.ts'
import { createKeyServices } from '../src/modules/keys/index.ts'
import { KeyProviderProbeError, probeKeyProvider } from '../src/modules/keys/kms-providers.ts'
import { errorText, keyProviderContract, secretForms } from '../src/modules/keys/provider-contract.ts'
import { createKeyProvider, isKeyUnavailable, kekIdOf, KeyChain, LocalKeyProvider, type KeyProvider } from '../src/modules/keys/provider.ts'
import { createCapturingLogger } from '../src/observability/logger.ts'
import { localStackSkipReason, startLocalStack } from './helpers/localstack.ts'
import { APP_DIR, baseEnv, spawnPlatform, type PlatformProcess } from './helpers/process.ts'
import { platformTestDb, spawnOnDb, type PlatformTestDb } from './helpers/platform-db.ts'
import { checkGuardedValues, describeGuard, guardedValue } from './helpers/secret-guard.ts'
import { authHeaders, signIn, type SignedIn } from './helpers/sign-in.ts'

// LocalStack takes any access key; a developer's real AWS settings must not reach it.
const AWS_TEST_ENV = { AWS_ACCESS_KEY_ID: 'test', AWS_SECRET_ACCESS_KEY: 'test', AWS_EC2_METADATA_DISABLED: 'true' }
Object.assign(process.env, AWS_TEST_ENV)
for (const name of ['AWS_SESSION_TOKEN', 'AWS_PROFILE', 'AWS_CONTAINER_CREDENTIALS_FULL_URI', 'AWS_CONTAINER_CREDENTIALS_RELATIVE_URI', 'AWS_WEB_IDENTITY_TOKEN_FILE']) {
  delete process.env[name]
}

const started = await startLocalStack()
const skip = localStackSkipReason(started)
const URL_ = started.ok ? started.localstack.url : 'http://127.0.0.1:1'

const OLD = new Uint8Array(Buffer.from(TEST_MASTER_KEY, 'base64'))
const OLD_ID = kekIdOf(OLD)
const PUBLIC_URL = 'http://localhost:5183'
const ORIGIN = new URL(PUBLIC_URL).origin

/** The service's own client, for creating and changing keys (not the provider's). */
const admin = (region = 'us-east-1') => new KMSClient({ region, endpoint: URL_, credentials: { accessKeyId: 'test', secretAccessKey: 'test' } })

async function createKey(region = 'us-east-1', description = 'nexgile PLT-20 test'): Promise<string> {
  const out = await admin(region).send(new CreateKeyCommand({ KeySpec: 'SYMMETRIC_DEFAULT', KeyUsage: 'ENCRYPT_DECRYPT', Description: description }))
  const arn = out.KeyMetadata?.Arn
  if (!arn) throw new Error('CreateKey answered no ARN')
  return arn
}

/** The configuration's keys for aws-kms with `current` (and `previous`, then local `localPrevious`). */
function kmsKeysConfig(current: string, previous: string[] = [], localPrevious: string[] = [], endpoint = URL_) {
  return loadConfig({
    NEXGILE_ENV: 'test',
    DATABASE_URL: 'postgres://unit-test@127.0.0.1:1/unit_test',
    PLATFORM_KEY_PROVIDER: 'aws-kms',
    PLATFORM_KMS_KEY_ID: current,
    PLATFORM_KMS_KEY_IDS_PREVIOUS: previous.join(','),
    PLATFORM_KMS_ENDPOINT: endpoint,
    PLATFORM_MASTER_KEYS_PREVIOUS: localPrevious.join(','),
  }).keys
}

/** Environment of a child process on aws-kms (no PLATFORM_MASTER_KEY). */
function kmsEnv(current: string, previous: string[] = [], extra: Record<string, string> = {}): Record<string, string> {
  return {
    ...AWS_TEST_ENV,
    PLATFORM_KEY_PROVIDER: 'aws-kms',
    PLATFORM_KMS_KEY_ID: current,
    PLATFORM_KMS_KEY_IDS_PREVIOUS: previous.join(','),
    PLATFORM_KMS_ENDPOINT: URL_,
    PLATFORM_MASTER_KEY: '',
    ...extra,
  }
}

const pct = (sorted: number[], p: number) => sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)] as number
const summary = (ms: number[]) => {
  const s = [...ms].sort((x, y) => x - y)
  return { n: s.length, p50: Number(pct(s, 50).toFixed(3)), p95: Number(pct(s, 95).toFixed(3)), max: Number((s.at(-1) as number).toFixed(3)) }
}

let A = ''
let B = ''
let EU = ''
let calls = 0
const countingClient = (region: string): KMSClient => {
  const c = awsKmsClient(region, { endpoint: URL_ })
  c.middlewareStack.add(
    (next) => async (args) => {
      calls += 1
      return next(args)
    },
    { step: 'initialize', name: 'nexgileCountCalls' },
  )
  return c
}
const chainOf = (ids: string[], local: KeyProvider[] = []) => {
  const keys = awsKmsKeys(ids, { endpoint: URL_, clientFor: countingClient })
  return new KeyChain('aws-kms', keys[0] as KeyProvider, [...keys.slice(1), ...local])
}

let keysReady: Promise<void> | null = null
const ensureKeys = () =>
  (keysReady ??= (async () => {
    ;[A, B, EU] = await Promise.all([createKey(), createKey(), createKey('eu-west-1')])
  })())

if (skip === null) {
  keyProviderContract('aws-kms @ LocalStack KMS', async () => {
    await ensureKeys()
    return {
      a: createKeyProvider(kmsKeysConfig(A)),
      rotated: chainOf([B, A]),
      unknownKekId: `arn:aws:kms:us-east-1:000000000000:key/${randomUUID()}`,
      serviceCalls: () => calls,
    }
  })
}

const procs: PlatformProcess[] = []
const keyOutputs: string[] = []
let t: PlatformTestDb
let oidc: FakeOidcServer

describe.skipIf(skip !== null)('aws-kms (PLT-20) against LocalStack KMS', () => {
  beforeAll(async () => {
    await ensureKeys()
    t = await platformTestDb()
    oidc = await startFakeOidcServer({ clientId: 'nexgile-web-kms', clientSecret: 'kms-secret', users: [], license: null })
  })
  afterAll(async () => {
    for (const p of procs) p.kill('SIGKILL')
    // no wrapped key of any row, and no guarded value, in any output
    const wrapped = t
      ? ((await t.admin`select wrapped as w from org_keys union all select private_wrapped from signing_keys`) as Array<{ w: Uint8Array }>)
      : []
    const output = [...procs.flatMap((p) => p.lines), ...keyOutputs].join('\n')
    const leaked = wrapped.flatMap((r) => secretForms(new Uint8Array(r.w))).filter((f) => output.includes(f))
    const guard = t ? await checkGuardedValues(t.admin) : null
    if (guard) console.info(describeGuard(guard))
    await oidc?.close()
    await t?.drop()
    if (started.ok) await started.localstack.stop()
    expect(leaked).toEqual([])
    expect(guard?.found ?? []).toEqual([])
  })

  /** A platform-api process on the test database. */
  async function instance(env: Record<string, string> = {}): Promise<{ p: PlatformProcess; base: string }> {
    const p = spawnOnDb(t.url, {
      PLATFORM_ROLE: 'api',
      PLATFORM_PUBLIC_URL: PUBLIC_URL,
      PLATFORM_OIDC_ISSUER: oidc.issuer,
      PLATFORM_OIDC_CLIENT_ID: 'nexgile-web-kms',
      PLATFORM_OIDC_CLIENT_SECRET: 'kms-secret',
      ...env,
    })
    procs.push(p)
    const { publicPort } = await p.waitForListening(30_000)
    return { p, base: `http://127.0.0.1:${publicPort}` }
  }

  /** A platform-api process that must stop during startup; its log entries. */
  async function failedStart(env: Record<string, string>): Promise<PlatformProcess> {
    const p = spawnOnDb(t.url, { PLATFORM_ROLE: 'api', ...env })
    procs.push(p)
    expect(await p.exited).not.toBe(0)
    return p
  }

  function keysProcess(args: string[], env: Record<string, string>): PlatformProcess {
    const p = spawnPlatform(['bun', 'scripts/keys.ts', ...args], { cwd: APP_DIR, env: baseEnv({ NEXGILE_ENV: 'test', DATABASE_URL: t.url, ...env }) })
    procs.push(p)
    return p
  }

  async function keys(args: string[], env: Record<string, string>) {
    const out: string[] = []
    const err: string[] = []
    const code = await runKeys(args, { NEXGILE_ENV: 'test', DATABASE_URL: t.url, ...env }, { out: (l) => out.push(l), err: (l) => err.push(l) })
    keyOutputs.push(...out, ...err)
    return { code, out, err, text: [...out, ...err].join('\n') }
  }

  const kekCounts = async () => {
    const rows = (await t.admin`
      select kek_id, count(*)::int as n from (select kek_id from org_keys union all select kek_id from signing_keys) x group by kek_id`) as Array<{ kek_id: string; n: number }>
    return Object.fromEntries(rows.map((r) => [r.kek_id, r.n]))
  }

  let me: SignedIn
  let ORG = ''
  const secrets: Array<{ name: string; value: string }> = []
  const put = async (base: string, orgId: string, name: string): Promise<number> => {
    const value = guardedValue()
    const res = await fetch(`${base}/api/v1/orgs/${orgId}/secrets/${name}`, {
      method: 'PUT',
      headers: { ...authHeaders(me, ORIGIN), 'content-type': 'application/json' },
      body: JSON.stringify({ value, kind: 'env', shareWithWorkspaces: true }),
    })
    await res.arrayBuffer()
    if (res.status === 200 || res.status === 201) {
      const i = secrets.findIndex((s) => s.name === name)
      if (orgId === ORG) {
        if (i >= 0) secrets[i] = { name, value }
        else secrets.push({ name, value })
      }
    }
    return res.status
  }
  const newOrg = async (base: string, slug: string): Promise<string> => {
    const res = await fetch(`${base}/api/v1/orgs`, {
      method: 'POST',
      headers: { ...authHeaders(me, ORIGIN), 'content-type': 'application/json' },
      body: JSON.stringify({ name: slug, slug: `${slug}-${Date.now().toString(36)}` }),
    })
    expect(res.status).toBe(201)
    return ((await res.json()) as { org: { id: string } }).org.id
  }

  describe('what is particular to AWS KMS', () => {
    test('KMS itself binds the associated data: the wrapped key does not decrypt without its encryption context', async () => {
      const p = createKeyProvider(kmsKeysConfig(A))
      const dek = new Uint8Array(randomBytes(32))
      const w = await p.wrap(dek, 'org-key:aws:1')
      expect(w.kekId).toBe(A)
      expect([w.iv.length, w.tag.length]).toEqual([0, 0])
      const client = admin()
      // The service's error code as the provider reads it: where node_modules holds a second copy of @smithy/core (CI's
      // install), the SDK names every error `Error` and only the wire `__type` says which
      const kmsError = (call: Promise<unknown>) => call.then(() => 'no error', awsKmsErrorCode)
      expect(await kmsError(client.send(new DecryptCommand({ KeyId: A, CiphertextBlob: w.ciphertext })))).toBe('InvalidCiphertextException')
      expect(await kmsError(client.send(new DecryptCommand({ KeyId: A, CiphertextBlob: w.ciphertext, EncryptionContext: { [AWS_KMS_CONTEXT_KEY]: 'org-key:aws:2' } })))).toBe(
        'InvalidCiphertextException',
      )
      const ok = await client.send(new DecryptCommand({ KeyId: A, CiphertextBlob: w.ciphertext, EncryptionContext: { [AWS_KMS_CONTEXT_KEY]: 'org-key:aws:1' } }))
      expect(Buffer.from(ok.Plaintext as Uint8Array).equals(Buffer.from(dek))).toBe(true)
      // the key named in Decrypt must be the one that wrapped: KMS refuses key B for a blob of key A
      expect(await kmsError(client.send(new DecryptCommand({ KeyId: B, CiphertextBlob: w.ciphertext, EncryptionContext: { [AWS_KMS_CONTEXT_KEY]: 'org-key:aws:1' } })))).toBe(
        'IncorrectKeyException',
      )
    })

    test('a previous key in another region unwraps through its own regional client; a local master key after the KMS keys too', async () => {
      const eu = createKeyProvider(kmsKeysConfig(EU))
      const local = new LocalKeyProvider(OLD)
      const dek = new Uint8Array(randomBytes(32))
      const fromEu = await eu.wrap(dek, 'org-key:region:1')
      const fromLocal = await local.wrap(dek, 'org-key:region:2')
      const chain = createKeyProvider(kmsKeysConfig(A, [EU], [TEST_MASTER_KEY]))
      expect(chain.kekIds()).toEqual([A, EU, OLD_ID])
      expect(Buffer.from(await chain.unwrap(fromEu, 'org-key:region:1')).equals(Buffer.from(dek))).toBe(true)
      expect(Buffer.from(await chain.unwrap(fromLocal, 'org-key:region:2')).equals(Buffer.from(dek))).toBe(true)
      expect((await chain.wrap(dek, 'org-key:region:3')).kekId).toBe(A)
    })

    test('a disabled key is provider_unavailable (not decrypt_failed) for wrap, unwrap and the startup probe; enabled again it works', async () => {
      const arn = await createKey()
      const p = createKeyProvider(kmsKeysConfig(arn))
      const dek = new Uint8Array(randomBytes(32))
      const w = await p.wrap(dek, 'org-key:disabled:1')
      await admin().send(new DisableKeyCommand({ KeyId: arn }))
      for (const call of [() => p.wrap(dek, 'org-key:disabled:2'), () => p.unwrap(w, 'org-key:disabled:1')]) {
        const err = await call().then(
          () => null,
          (e: unknown) => e,
        )
        expect(isKeyUnavailable(err)).toBe(true)
        expect(err).toMatchObject({ reason: 'provider_unavailable', kekId: arn, code: 'DisabledException' })
        for (const f of secretForms(dek)) expect(errorText(err)).not.toContain(f)
        for (const f of secretForms(w.ciphertext)) expect(errorText(err)).not.toContain(f)
      }
      const probe = await probeKeyProvider(p).then(
        () => null,
        (e: unknown) => e,
      )
      expect(probe).toBeInstanceOf(KeyProviderProbeError)
      expect((probe as Error).message).toContain(arn)
      expect((probe as Error).message).toContain('DisabledException')
      await admin().send(new EnableKeyCommand({ KeyId: arn }))
      expect(Buffer.from(await p.unwrap(w, 'org-key:disabled:1')).equals(Buffer.from(dek))).toBe(true)
    })

    test('a key pending deletion is provider_unavailable with KMSInvalidStateException', async () => {
      const arn = await createKey()
      const p = createKeyProvider(kmsKeysConfig(arn))
      const w = await p.wrap(new Uint8Array(randomBytes(32)), 'org-key:deleting:1')
      await admin().send(new ScheduleKeyDeletionCommand({ KeyId: arn, PendingWindowInDays: 7 }))
      await expect(p.unwrap(w, 'org-key:deleting:1')).rejects.toMatchObject({ reason: 'provider_unavailable', code: 'KMSInvalidStateException' })
    })

    test('an alias, a key id without its ARN and an ARN of another service are refused by the configuration', async () => {
      const alias = `alias/nexgile-test-${Date.now().toString(36)}`
      await admin().send(new CreateAliasCommand({ AliasName: alias, TargetKeyId: A }))
      const region = 'us-east-1'
      for (const id of [`arn:aws:kms:${region}:000000000000:${alias}`, alias, A.split('/').at(-1) as string, `arn:aws:s3:::bucket`]) {
        let err: unknown = null
        try {
          kmsKeysConfig(id)
        } catch (e) {
          err = e
        }
        expect(err).toBeInstanceOf(ConfigError)
        expect((err as ConfigError).problems.some((p) => p.startsWith('PLATFORM_KMS_KEY_ID: not a aws-kms key id'))).toBe(true)
      }
    })

    test('an endpoint that does not answer fails within the time limit, as provider_unavailable', async () => {
      const p = createKeyProvider(kmsKeysConfig(A, [], [], 'http://127.0.0.1:1'))
      const began = performance.now()
      await expect(p.wrap(new Uint8Array(randomBytes(32)), 'org-key:down:1')).rejects.toMatchObject({ reason: 'provider_unavailable', kekId: A })
      expect(performance.now() - began).toBeLessThan(16_000)
    }, 30_000)
  })

  describe('moving a database from local to aws-kms, then rotating KMS keys', () => {
    test('seed: an organisation and secrets written by a platform-api on the local provider', async () => {
      const { base } = await instance()
      me = await signIn(base, `kms-owner-${Date.now().toString(36)}@acme.test`)
      ORG = await newOrg(base, 'kms-move')
      for (let i = 0; i < 5; i++) expect([200, 201]).toContain(await put(base, ORG, `LOCAL_${i}`))
      expect(await kekCounts()).toEqual({ [OLD_ID]: 2 })
      for (const x of procs.splice(0)) x.kill('SIGKILL')
    }, 60_000)

    test('aws-kms without the old local key stops startup naming it; a disabled current key stops startup naming the key and the code', async () => {
      const p = await failedStart(kmsEnv(A))
      const line = p.entries().find((e) => e.event === 'master_key_unknown')
      expect(line?.kek_ids).toEqual([OLD_ID])
      expect(String(line?.msg)).toContain('PLATFORM_MASTER_KEYS_PREVIOUS')

      const disabled = await createKey()
      await admin().send(new DisableKeyCommand({ KeyId: disabled }))
      const q = await failedStart(kmsEnv(disabled, [], { PLATFORM_MASTER_KEYS_PREVIOUS: TEST_MASTER_KEY }))
      const unusable = q.entries().find((e) => e.event === 'key_provider_unusable')
      expect(unusable).toMatchObject({ key_provider: 'aws-kms', kek_id: disabled, reason: 'provider_unavailable: DisabledException' })
      for (const x of [p, q]) expect(x.lines.join('\n')).not.toContain(TEST_MASTER_KEY)

      // a local master key next to a KMS provider is a configuration error, not a silent fallback
      const r = await failedStart(kmsEnv(A, [], { PLATFORM_MASTER_KEY: TEST_MASTER_KEY }))
      const invalid = r.entries().find((e) => e.event === 'config_invalid')
      expect(JSON.stringify(invalid?.problems)).toContain('PLATFORM_MASTER_KEY - the aws-kms provider keeps its key')
      expect(r.lines.join('\n')).not.toContain(TEST_MASTER_KEY)
    }, 60_000)

    test('with the old key in PLATFORM_MASTER_KEYS_PREVIOUS it starts, reads the local rows and wraps new keys under KMS', async () => {
      const { p, base } = await instance(kmsEnv(A, [], { PLATFORM_MASTER_KEYS_PREVIOUS: TEST_MASTER_KEY }))
      const ready = p.entries().find((e) => e.event === 'keys_ready')
      expect(ready).toMatchObject({ key_provider: 'aws-kms', master_key_id: A, kms_probe_ms: expect.any(Number) })
      const startup = p.entries().find((e) => e.event === 'startup')?.config as Record<string, unknown>
      expect(startup).toMatchObject({ kek_provider: 'aws-kms', master_kek_id: A, previous_master_kek_ids: [OLD_ID], kms_endpoint: URL_ })
      expect(await put(base, ORG, 'LOCAL_0')).toBe(200)
      const other = await newOrg(base, 'kms-new')
      expect(await put(base, other, 'KMS_0')).toBe(201)
      const kekOf = (await t.admin`select kek_id from org_keys where org_id = ${other}`) as Array<{ kek_id: string }>
      expect(kekOf).toEqual([{ kek_id: A }])
      for (const x of procs.splice(0)) x.kill('SIGKILL')
    }, 60_000)

    test('rotate-master moves every row to the KMS key without a key file; verify passes with KMS only', async () => {
      const env = kmsEnv(A, [], { PLATFORM_MASTER_KEYS_PREVIOUS: TEST_MASTER_KEY })
      const file = await keys(['rotate-master', '--new-key-file', '/dev/null'], env)
      expect(file.code).toBe(2)
      expect(file.text).toContain(`--new-key-file is for the local provider; with aws-kms the new key is PLATFORM_KMS_KEY_ID (${A})`)
      const p = keysProcess(['rotate-master'], env)
      expect(await p.exited).toBe(0)
      const out = p.lines.join('\n')
      expect(out).toContain(`rotate-master: 1 organisation keys and 1 signing keys re-wrapped under ${A}`)
      expect(out).toContain('0 rows left under other master keys')
      expect(out).toContain('PLATFORM_KMS_KEY_IDS_PREVIOUS')
      expect(await kekCounts()).toEqual({ [A]: 3 })
      const v = await keys(['verify'], kmsEnv(A))
      expect(v.code).toBe(0)
      expect(v.out.at(-1)).toBe('0 failures')
      const svc = createKeyServices({ config: testConfig(), db: t.db, logger: createCapturingLogger().logger, provider: createKeyProvider(kmsKeysConfig(A)) })
      const resolved = await svc.resolveForWorkspace(ORG, Bun.randomUUIDv7())
      for (const s of secrets) expect([s.name, resolved[s.name]]).toEqual([s.name, s.value])
    }, 60_000)

    test('rotation from key A to key B while two processes of a rolling change take writes with no cache: no 503, every row ends under B', async () => {
      // more rows, so the rotation takes a while: 240 organisations with a key under A
      const pa = createKeyProvider(kmsKeysConfig(A))
      const run = Date.now().toString(36)
      const orgs = Array.from({ length: 240 }, (_, i) => ({ id: Bun.randomUUIDv7(), slug: `kms-rot-${run}-${i}`, name: `KMS rotation ${i}` }))
      await t.admin`insert into organizations ${t.admin(orgs, 'id', 'slug', 'name')}`
      const rows = await Promise.all(
        orgs.map(async (o) => {
          const w = await pa.wrap(new Uint8Array(randomBytes(32)), orgKeyAad(o.id, 1))
          return { org_id: o.id, version: 1, kek_id: w.kekId, wrapped: Buffer.from(w.ciphertext), iv: Buffer.from(w.iv), tag: Buffer.from(w.tag) }
        }),
      )
      await t.admin`insert into org_keys ${t.admin(rows, 'org_id', 'version', 'kek_id', 'wrapped', 'iv', 'tag')}`
      const total = (await kekCounts())[A] as number

      // X: A current with B announced (the first step of the change); Y: B current with A previous (the second)
      // (the rate limits are raised: this test writes far faster than a person)
      const x = await instance(kmsEnv(A, [B], { PLATFORM_DEK_CACHE_SECONDS: '0', PLATFORM_RATE_LIMIT_FACTOR: '100' }))
      const y = await instance(kmsEnv(B, [A], { PLATFORM_DEK_CACHE_SECONDS: '0', PLATFORM_RATE_LIMIT_FACTOR: '100' }))
      const other = await newOrg(y.base, 'kms-rot-y')
      const statuses: Record<number, number> = {}
      const rot = keysProcess(['rotate-master', '--batch-size', '20', '--pause-ms', '120'], kmsEnv(B, [A]))
      let done = false
      void rot.exited.then(() => {
        done = true
      })
      let n = 0
      while (!done && n < 400) {
        const targets: Array<[string, string]> = [
          [x.base, ORG],
          [y.base, ORG],
          [x.base, other],
          [y.base, other],
        ]
        const answers = await Promise.all(targets.map(([base, org], i) => put(base, org, `ROT_${i}_${n % 5}`)))
        for (const s of answers) statuses[s] = (statuses[s] ?? 0) + 1
        n += 1
      }
      expect(await rot.exited).toBe(0)
      expect(n).toBeGreaterThan(5)
      expect(statuses[503] ?? 0).toBe(0)
      expect(Object.keys(statuses).sort()).toEqual(Object.keys(statuses).filter((s) => s === '200' || s === '201').sort())
      const out = rot.lines.join('\n')
      expect(out).toMatch(new RegExp(`rotate-master: \\d+ organisation keys and 1 signing keys re-wrapped under ${B.replace(/[/.]/g, '\\$&')}`))
      expect(out).toContain('0 failures')
      expect(await kekCounts()).toEqual({ [B]: total + 1 })
      const audit = (await t.admin`select details, outcome from audit_events where action = 'keys.master_rotated' order by occurred_at`) as Array<{ details: Record<string, unknown>; outcome: string }>
      expect(audit.at(-1)).toMatchObject({ outcome: 'success', details: { failures: 0, rows_left: 0 } })
      // writes after the rotation, on both, and a process that knows only B
      expect(await put(x.base, ORG, 'AFTER_X')).toBe(201)
      expect(await put(y.base, ORG, 'AFTER_Y')).toBe(201)
      for (const p of procs.splice(0)) p.kill('SIGKILL')
      const v = await keys(['verify'], kmsEnv(B))
      expect(v.out.at(-1)).toBe('0 failures')
      const { p } = await instance(kmsEnv(B))
      expect(p.entries().find((e) => e.event === 'keys_ready')).toMatchObject({ master_key_id: B })
      console.info(`rotation A→B: ${total} rows re-wrapped while ${n * 4} writes ran on two processes; answers ${JSON.stringify(statuses)}`)
      p.kill('SIGKILL')
    }, 180_000)
  })

  describe('latency', () => {
    test('unwrap with the data key cache warm: p95 under 50 ms; cache misses (a key service call each) measured', async () => {
      const provider = createKeyProvider(kmsKeysConfig(B))
      const config = testConfig({ keys: { ...testConfig().keys, dekCacheSeconds: 300 } })
      const svc = createKeyServices({ config, db: t.db, logger: createCapturingLogger().logger, provider })
      const orgs = ((await t.admin`select org_id from org_keys where kek_id = ${B} and version = 1 order by org_id limit 200`) as Array<{ org_id: string }>).map((r) => r.org_id)
      expect(orgs.length).toBeGreaterThanOrEqual(200)
      const miss: number[] = []
      const warm: number[] = []
      for (const org of orgs) {
        await t.db.withOrg(org, async (tx) => {
          let s = performance.now()
          await svc.keyring.version(tx, 1)
          miss.push(performance.now() - s)
          s = performance.now()
          await svc.keyring.version(tx, 1)
          warm.push(performance.now() - s)
        })
      }
      // the provider alone (a Decrypt each), without the database read
      const wrapped = await Promise.all(Array.from({ length: 50 }, (_, i) => provider.wrap(new Uint8Array(randomBytes(32)), `org-key:latency:${i}`)))
      const direct: number[] = []
      for (const [i, w] of wrapped.entries()) {
        const s = performance.now()
        await provider.unwrap(w, `org-key:latency:${i}`)
        direct.push(performance.now() - s)
      }
      const result = { warm: summary(warm), miss: summary(miss), decrypt: summary(direct) }
      console.info(`aws-kms @ LocalStack latency (ms): ${JSON.stringify(result)}`)
      expect(result.warm.p95).toBeLessThan(50)
      expect(svc.keyring.unwraps).toBe(orgs.length)
    }, 120_000)
  })
})
