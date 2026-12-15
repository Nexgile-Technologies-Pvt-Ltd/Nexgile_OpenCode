/**
 * `scripts/storage.ts` without a database or a storage server (PLT-17 steps 10 and 14): its usage errors (exit 2),
 * the demo's refusal outside development and test (exit 1, before it connects to anything), and `check` on a driver
 * that has no buckets. The demo runs in test/objects.integration.ts (memory store) and, with `check` on correct and
 * broken bucket settings, in test/object-storage.integration.ts (the local S3-compatible server).
 */
import { describe, expect, test } from 'bun:test'
import { TEST_MASTER_KEY } from '../src/config.ts'
import { parseStorageArgs, runStorage, StorageUsageError } from '../scripts/storage.ts'

async function run(argv: string[], env: Record<string, string>) {
  const out: string[] = []
  const err: string[] = []
  const code = await runStorage(argv, env, { out: (l) => out.push(l), err: (l) => err.push(l) })
  return { code, out, err: err.join('\n') }
}

describe('scripts/storage.ts', () => {
  test('arguments: check [--replication], and demo --org <slug or id> [--as <email>]', () => {
    expect(parseStorageArgs(['check'])).toEqual({ command: 'check' })
    expect(parseStorageArgs(['check', '--replication'])).toEqual({ command: 'check', replication: true })
    expect(() => parseStorageArgs(['check', '--fix'])).toThrow('check takes only --replication')
    expect(() => parseStorageArgs(['check', '--replication', '--fix'])).toThrow('check takes only --replication')
    expect(parseStorageArgs(['demo', '--org', 'acme-dev'])).toEqual({ command: 'demo', org: 'acme-dev' })
    expect(parseStorageArgs(['demo', '--org', '0195D8A4-6C1E-7A00-8000-00000000000A', '--as', 'owner@acme.test'])).toEqual({
      command: 'demo',
      org: '0195d8a4-6c1e-7a00-8000-00000000000a',
      as: 'owner@acme.test',
    })
    for (const [argv, message] of [
      [[], 'name a command'],
      [['upload'], 'unknown command "upload"'],
      [['demo'], 'demo needs --org'],
      [['demo', '--org'], '--org needs an organisation slug or id'],
      [['demo', '--org', '../etc'], '--org needs an organisation slug or id'],
      [['demo', '--org', 'acme-dev', '--as', 'not an email'], '--as needs an email address'],
      [['demo', '--org', 'acme-dev', '--force'], 'unknown option "--force"'],
    ] as const) {
      expect(() => parseStorageArgs([...argv])).toThrow(StorageUsageError)
      expect(() => parseStorageArgs([...argv])).toThrow(message)
    }
  })

  test('a usage error exits 2 and prints the usage', async () => {
    const r = await run(['demo'], { NEXGILE_ENV: 'test' })
    expect(r.code).toBe(2)
    expect(r.err).toContain('Usage (from apps/platform-api)')
  })

  test('outside development and test the demo exits 1 before it connects to anything', async () => {
    // A complete staging configuration (its storage and database are never reached).
    const staging = {
      NEXGILE_ENV: 'staging',
      PLATFORM_PUBLIC_URL: 'https://staging.example.com',
      PLATFORM_METRICS_TOKEN: 'm'.repeat(32),
      PLATFORM_OIDC_ISSUER: 'https://account.example.com',
      PLATFORM_OIDC_CLIENT_ID: 'nexgile-web',
      DATABASE_URL: 'postgres://nexgile_app:unused@db.invalid:5432/nexgile?sslmode=require',
      DATABASE_SYSTEM_URL: 'postgres://nexgile_system:unused@db.invalid:5432/nexgile?sslmode=require',
      PLATFORM_MASTER_KEY: TEST_MASTER_KEY,
      PLATFORM_INTERNAL_PLAINTEXT_OK: '1',
      OBJECT_STORAGE_DRIVER: 's3',
      OBJECT_STORAGE_ENDPOINT: 'https://s3.invalid',
      PLATFORM_SMTP_URL: 'smtps://smtp.invalid:465',
      PLATFORM_EMAIL_FROM: 'no-reply@example.com',
      PLATFORM_UNSUBSCRIBE_KEY: 'dXV1dXV1dXV1dXV1dXV1dXV1dXV1dXV1dXV1dXV1dXU=',
      PLATFORM_MAX_RUNNING_RUNNERS: '100',
      // PLT-19: staging needs the cloud; staging may keep the local key provider (D2), production may not (PLT-20)
      NEXGILE_CLOUD: 'aws',
      PLATFORM_KEY_PROVIDER: 'local',
    }
    const started = Date.now()
    const r = await run(['demo', '--org', 'acme-dev'], staging)
    expect(r.code).toBe(1)
    expect(r.err).toContain('demo runs only with NEXGILE_ENV development or test (this is staging)')
    expect(r.out).toEqual([])
    expect(Date.now() - started).toBeLessThan(2000)
  })

  test('check reads S3, GCS, Azure Blob and OCI bucket settings only: another driver exits 1 naming it', async () => {
    const r = await run(['check'], { NEXGILE_ENV: 'test', DATABASE_URL: 'postgres://nexgile_app:unused@127.0.0.1:1/nexgile', PLATFORM_MASTER_KEY: TEST_MASTER_KEY, OBJECT_STORAGE_DRIVER: 'memory' })
    expect(r.code).toBe(1)
    expect(r.err).toContain('check reads the settings of S3, GCS, Azure Blob or OCI buckets; OBJECT_STORAGE_DRIVER is memory')
  })
})
