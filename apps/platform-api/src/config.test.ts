import { afterAll, describe, expect, test } from 'bun:test'
import { generateKeyPairSync } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { ADVISORIES_URL_DEFAULT, checkDatabaseTls, ConfigError, DEFAULT_RUNNER_DOCKER_SECURITY_DIR, loadConfig as loadRaw, redactedConfig, TEST_DUMMY_DATABASE_URL, TEST_MASTER_KEY } from './config.ts'
import { createRunnerCa, issueLeaf, loadRunnerCa } from './modules/runners/providers/runner-ca.ts'

/** RUN-09's folder in this checkout. */
const SECURITY_DIR = resolve(import.meta.dir, '../../../infra/runner/security')

/** Database URLs that pass in every environment, so the tests below see only their own problems. */
const DB = {
  DATABASE_URL: 'postgres://nexgile_app:app-secret-pw@db.internal:5432/nexgile?sslmode=verify-full',
  DATABASE_SYSTEM_URL: 'postgres://nexgile_system:system-secret-pw@db.internal:5432/nexgile?sslmode=verify-full',
}
/** What every environment needs besides the database: the web app's OIDC client (required in staging and production). */
// The settings every staging and production test needs; each describe below tests its own section's refusals.
const BASE = {
  ...DB,
  PLATFORM_OIDC_CLIENT_ID: 'nexgile-web',
  PLATFORM_MASTER_KEY: TEST_MASTER_KEY,
  PLATFORM_INTERNAL_PLAINTEXT_OK: '1',
  PLATFORM_SMTP_URL: 'smtps://smtp.example.com:465',
  PLATFORM_EMAIL_FROM: 'Nexgile <no-reply@example.com>',
  PLATFORM_UNSUBSCRIBE_KEY: 'dXV1dXV1dXV1dXV1dXV1dXV1dXV1dXV1dXV1dXV1dXU=',
  PLATFORM_MAX_RUNNING_RUNNERS: '100',
}
/** A KMS key ARN of the right form (PLT-20's aws-kms; nothing calls it here). */
const TEST_KMS_ARN = 'arn:aws:kms:us-east-2:111111111111:key/1234abcd-12ab-34cd-56ef-1234567890ab'
/**
 * PLT-19: staging and production need NEXGILE_CLOUD. The tests of other sections run as `aws`: staging with the local
 * key provider set explicitly, production with NEXGILE_CLOUD's aws-kms (PLT-20: production refuses local), without
 * BASE's local master key. A test that sets the provider or the key itself wins.
 */
const STRICT_CLOUD = { NEXGILE_CLOUD: 'aws', PLATFORM_KEY_PROVIDER: 'local' }
const PRODUCTION_CLOUD = { NEXGILE_CLOUD: 'aws', PLATFORM_KMS_KEY_ID: TEST_KMS_ARN }
function withCloud<T extends Record<string, string | undefined>>(env: T): T {
  if (env.NEXGILE_ENV === 'staging') return { ...STRICT_CLOUD, ...env }
  if (env.NEXGILE_ENV !== 'production') return env
  const out: Record<string, string | undefined> = { ...PRODUCTION_CLOUD, ...env }
  if ((out.PLATFORM_KEY_PROVIDER ?? 'aws-kms') !== 'local' && out.PLATFORM_MASTER_KEY === TEST_MASTER_KEY) out.PLATFORM_MASTER_KEY = undefined
  return out as T
}
/** The loader every section test uses (`loadRaw` for the NEXGILE_CLOUD tests themselves). */
const load = (env: Record<string, string | undefined> = process.env) => loadRaw(withCloud(env))
const loadConfig = (env: Record<string, string> = {}) => load({ ...BASE, ...withCloud(env) })

const dir = mkdtempSync(join(tmpdir(), 'platform-api-config-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

function problems(env: Record<string, string>, base: Record<string, string> = BASE): string[] {
  try {
    load({ ...base, ...withCloud({ ...base, ...env }) })
  } catch (err) {
    expect(err).toBeInstanceOf(ConfigError)
    return [...(err as ConfigError).problems]
  }
  throw new Error('expected loadConfig to fail')
}

describe('loadConfig defaults', () => {
  test('development defaults match the documented table', () => {
    const c = loadConfig({})
    expect(c.env).toBe('development')
    expect([...c.roles].sort()).toEqual(['api', 'worker'])
    expect(c.host).toBe('127.0.0.1')
    expect(c.port).toBe(8080)
    expect(c.internalHost).toBe('127.0.0.1')
    expect(c.internalPort).toBe(8081)
    expect(c.metricsToken).toBeNull()
    expect(c.operatorToken).toBeNull()
    expect(c.publicUrl).toBe('http://localhost:8080')
    expect(c.publicOrigin).toBe('http://localhost:8080')
    expect(c.allowedOrigins).toEqual(['http://localhost:8080'])
    expect(c.trustProxyHops).toBe(0)
    expect(c.maxBodyBytes).toBe(1048576)
    expect(c.logLevel).toBe('info')
    expect(c.logFormat).toBe('json')
    expect(c.shutdownGraceMs).toBe(25000)
    expect(c.requestTimeoutMs).toBe(30000)
    expect(c.otelServiceName).toBe('nexgile-platform-api')
    expect(c.version).toBe('dev')
    expect(c.validateResponses).toBe(true)
  })

  test('empty values count as unset', () => {
    const c = loadConfig({ PLATFORM_METRICS_TOKEN: '', PLATFORM_PORT: '' })
    expect(c.metricsToken).toBeNull()
    expect(c.port).toBe(8080)
  })

  test('the local stack values parse', () => {
    const c = loadConfig({ PLATFORM_PORT: '4100', PLATFORM_INTERNAL_PORT: '4101', PLATFORM_PUBLIC_URL: 'http://localhost:5180' })
    expect(c.port).toBe(4100)
    expect(c.internalPort).toBe(4101)
    expect(c.publicOrigin).toBe('http://localhost:5180')
  })

  test('the shared Fly gateway requires an API-only loopback service with no provider', () => {
    const shared = { NEXGILE_DEV_SHARED_FLY: '1', NEXGILE_ENV: 'development', PLATFORM_ROLE: 'api', PLATFORM_HOST: '127.0.0.1', RUNNER_PROVIDER: 'none', PLATFORM_MAX_RUNNING_RUNNERS: '4' }
    expect(loadConfig(shared).runners).toMatchObject({ sharedFly: true, provider: null, maxRunningRunners: 4 })
    for (const change of [{ PLATFORM_ROLE: 'api,worker' }, { PLATFORM_HOST: '0.0.0.0' }, { RUNNER_PROVIDER: 'docker' }, { NEXGILE_ENV: 'test' }]) {
      expect(problems({ ...shared, ...change }).join('\n')).toContain('NEXGILE_DEV_SHARED_FLY')
    }
  })

  test('roles can be one or both; validate responses is off in production unless asked', () => {
    expect([...loadConfig({ PLATFORM_ROLE: 'worker' }).roles]).toEqual(['worker'])
    expect([...loadConfig({ PLATFORM_ROLE: ' api ' }).roles]).toEqual(['api'])
    const prod = { NEXGILE_ENV: 'production', PLATFORM_PUBLIC_URL: 'https://app.example.com', PLATFORM_METRICS_TOKEN: 'm'.repeat(32) }
    expect(loadConfig(prod).validateResponses).toBe(false)
    expect(loadConfig({ ...prod, PLATFORM_VALIDATE_RESPONSES: '1' }).validateResponses).toBe(true)
  })
})

describe('loadConfig refusals', () => {
  test('an unknown PLATFORM_ variable stops startup naming it', () => {
    const p = problems({ PLATFORM_FOO: '1' })
    expect(p.join('\n')).toContain('PLATFORM_FOO')
  })

  test('several problems are reported together', () => {
    const p = problems({ PLATFORM_FOO: '1', PLATFORM_PORTT: '1' })
    expect(p.some((x) => x.includes('PLATFORM_FOO'))).toBe(true)
    expect(p.some((x) => x.includes('PLATFORM_PORTT'))).toBe(true)
  })

  test('production refuses a non-https public URL', () => {
    const p = problems({ NEXGILE_ENV: 'production', PLATFORM_PUBLIC_URL: 'http://example.com', PLATFORM_METRICS_TOKEN: 'm'.repeat(32) })
    expect(p.join('\n')).toContain('PLATFORM_PUBLIC_URL')
  })

  test('production refuses * and non-https allowed origins, and pretty logs', () => {
    const base = { NEXGILE_ENV: 'production', PLATFORM_PUBLIC_URL: 'https://app.example.com', PLATFORM_METRICS_TOKEN: 'm'.repeat(32) }
    expect(problems({ ...base, PLATFORM_ALLOWED_ORIGINS: '*' }).join('\n')).toContain('"*"')
    expect(problems({ ...base, PLATFORM_ALLOWED_ORIGINS: 'http://app.example.com' }).join('\n')).toContain('must be https')
    expect(problems({ ...base, PLATFORM_LOG_FORMAT: 'pretty' }).join('\n')).toContain('pretty')
  })

  test('staging and production need a metrics token', () => {
    expect(problems({ NEXGILE_ENV: 'staging' }).join('\n')).toContain('PLATFORM_METRICS_TOKEN')
    expect(problems({ NEXGILE_ENV: 'production', PLATFORM_PUBLIC_URL: 'https://a.example.com' }).join('\n')).toContain('PLATFORM_METRICS_TOKEN')
    expect(() => loadConfig({ NEXGILE_ENV: 'staging', PLATFORM_METRICS_TOKEN: 's'.repeat(16) })).not.toThrow()
  })

  test('short tokens are refused in staging and production', () => {
    const p = problems({ NEXGILE_ENV: 'staging', PLATFORM_METRICS_TOKEN: 'short', PLATFORM_OPERATOR_TOKEN: 'x' })
    expect(p.some((x) => x.startsWith('PLATFORM_METRICS_TOKEN') && x.includes('16'))).toBe(true)
    expect(p.some((x) => x.startsWith('PLATFORM_OPERATOR_TOKEN'))).toBe(true)
    expect(p.join('\n')).not.toContain('short')
  })

  test('bad values name the variable', () => {
    expect(problems({ PLATFORM_PORT: '80a' }).join('\n')).toContain('PLATFORM_PORT')
    expect(problems({ PLATFORM_PORT: '70000' }).join('\n')).toContain('PLATFORM_PORT')
    expect(problems({ PLATFORM_PORT: '-1' }).join('\n')).toContain('PLATFORM_PORT')
    expect(problems({ NEXGILE_ENV: 'prod' }).join('\n')).toContain('NEXGILE_ENV')
    expect(problems({ PLATFORM_ROLE: 'api,cron' }).join('\n')).toContain('cron')
    expect(problems({ PLATFORM_ROLE: ',' }).join('\n')).toContain('PLATFORM_ROLE')
    expect(problems({ PLATFORM_LOG_LEVEL: 'verbose' }).join('\n')).toContain('PLATFORM_LOG_LEVEL')
    expect(problems({ PLATFORM_PUBLIC_URL: 'not a url' }).join('\n')).toContain('PLATFORM_PUBLIC_URL')
    expect(problems({ PLATFORM_PUBLIC_URL: 'ftp://x.example' }).join('\n')).toContain('PLATFORM_PUBLIC_URL')
    expect(problems({ PLATFORM_PUBLIC_URL: 'https://u:p@x.example' }).join('\n')).toContain('user name')
    expect(problems({ PLATFORM_ALLOWED_ORIGINS: 'https://a.example/path' }).join('\n')).toContain('PLATFORM_ALLOWED_ORIGINS')
    expect(problems({ PLATFORM_TRUST_PROXY_HOPS: '11' }).join('\n')).toContain('PLATFORM_TRUST_PROXY_HOPS')
    expect(problems({ NEXGILE_VERSION: 'a b' }).join('\n')).toContain('NEXGILE_VERSION')
    expect(problems({ PLATFORM_VALIDATE_RESPONSES: 'maybe' }).join('\n')).toContain('PLATFORM_VALIDATE_RESPONSES')
  })

  test('allowed origins are exact, de-duplicated, and always include the public origin', () => {
    const c = loadConfig({ PLATFORM_ALLOWED_ORIGINS: 'http://localhost:5180, http://localhost:5180,http://LOCALHOST:5181' })
    expect(c.allowedOrigins).toEqual(['http://localhost:8080', 'http://localhost:5180', 'http://localhost:5181'])
  })
})

describe('secrets from files', () => {
  test('PLATFORM_METRICS_TOKEN_FILE behaves as PLATFORM_METRICS_TOKEN with one trailing newline removed', () => {
    const path = join(dir, 'metrics')
    writeFileSync(path, 'file-token\n')
    expect(loadConfig({ PLATFORM_METRICS_TOKEN_FILE: path }).metricsToken).toBe('file-token')
    writeFileSync(path, 'crlf-token\r\n')
    expect(loadConfig({ PLATFORM_METRICS_TOKEN_FILE: path }).metricsToken).toBe('crlf-token')
    writeFileSync(path, 'two-lines\n\n')
    // two are more than `echo` writes: nobody can say what was meant, and no header can carry such a token
    expect(problems({ PLATFORM_METRICS_TOKEN_FILE: path })).toEqual(['PLATFORM_METRICS_TOKEN_FILE: what the file holds begins or ends with a space or a line break'])
  })

  test('a file path with spaces and non-ASCII characters works', () => {
    const path = join(dir, 'op token é.txt')
    writeFileSync(path, 'operator-secret')
    expect(loadConfig({ PLATFORM_OPERATOR_TOKEN_FILE: path }).operatorToken).toBe('operator-secret')
  })

  test('a missing file names the variable and never the content', () => {
    const p = problems({ PLATFORM_METRICS_TOKEN_FILE: join(dir, 'missing') })
    expect(p.join('\n')).toContain('PLATFORM_METRICS_TOKEN_FILE')
    expect(p.join('\n')).toContain('ENOENT')
  })

  test('an empty file, or both the value and the file, are refused', () => {
    const path = join(dir, 'empty')
    writeFileSync(path, '\n')
    expect(problems({ PLATFORM_METRICS_TOKEN_FILE: path }).join('\n')).toContain('empty')
    const full = join(dir, 'full')
    writeFileSync(full, 'secret-content-xyz')
    const p = problems({ PLATFORM_METRICS_TOKEN_FILE: full, PLATFORM_METRICS_TOKEN: 'inline' })
    expect(p.join('\n')).toContain('both set')
    expect(p.join('\n')).not.toContain('secret-content-xyz')
  })

  test('a file token satisfies the staging requirement', () => {
    const path = join(dir, 'staging')
    writeFileSync(path, 's'.repeat(20))
    expect(loadConfig({ NEXGILE_ENV: 'staging', PLATFORM_METRICS_TOKEN_FILE: path }).metricsToken).toBe('s'.repeat(20))
  })
})

describe('redactedConfig', () => {
  test('never contains the secrets', () => {
    const c = loadConfig({ PLATFORM_METRICS_TOKEN: 'metrics-secret-value', PLATFORM_OPERATOR_TOKEN: 'operator-secret-value' })
    const text = JSON.stringify(redactedConfig(c))
    expect(text).not.toContain('metrics-secret-value')
    expect(text).not.toContain('operator-secret-value')
    expect(redactedConfig(c).metrics_protected).toBe(true)
    expect(redactedConfig(c).operator_routes_enabled).toBe(true)
  })
})

describe('database settings (PLT-02)', () => {
  const prod = { NEXGILE_ENV: 'production', PLATFORM_PUBLIC_URL: 'https://app.example.com', PLATFORM_METRICS_TOKEN: 'm'.repeat(32) }

  test('defaults', () => {
    const c = loadConfig()
    expect(c.database).toEqual({ url: DB.DATABASE_URL, systemUrl: DB.DATABASE_SYSTEM_URL, poolMax: 20, statementTimeoutMs: 15000, acquireTimeoutMs: 5000, storageLimitBytes: null })
    expect(c.rateLimitStore).toBe('memory')
    expect(c.jobs).toEqual({ pollMs: 1000, concurrency: 8, lockSeconds: 60 })
    expect(loadConfig(prod).rateLimitStore).toBe('postgres')
  })

  test('values parse', () => {
    const c = loadConfig({ DATABASE_POOL_MAX: '1', DATABASE_STATEMENT_TIMEOUT_MS: '500', DATABASE_ACQUIRE_TIMEOUT_MS: '250', DATABASE_STORAGE_LIMIT_BYTES: '107374182400', PLATFORM_RATE_LIMIT_STORE: 'postgres', PLATFORM_JOBS_POLL_MS: '50', PLATFORM_JOBS_CONCURRENCY: '2', PLATFORM_JOBS_LOCK_SECONDS: '2' })
    expect(c.database).toMatchObject({ poolMax: 1, statementTimeoutMs: 500, acquireTimeoutMs: 250, storageLimitBytes: 107374182400 })
    expect(c.rateLimitStore).toBe('postgres')
    expect(c.jobs).toEqual({ pollMs: 50, concurrency: 2, lockSeconds: 2 })
  })

  test('DATABASE_URL is required and must be a postgres URL; the value is never echoed', () => {
    expect(problems({}, {}).join('\n')).toContain('DATABASE_URL: required')
    const p = problems({ DATABASE_URL: 'mysql://u:hunter2@h/db' })
    expect(p).toContain('DATABASE_URL: must be a postgres:// URL')
    expect(p.join('\n')).not.toContain('hunter2')
    expect(problems({ DATABASE_SYSTEM_URL: 'nope' })).toContain('DATABASE_SYSTEM_URL: must be a postgres:// URL')
  })

  test('development and test need no system URL', () => {
    expect(load({ DATABASE_URL: 'postgres://nexgile:nexgile-dev@127.0.0.1:5442/nexgile', PLATFORM_MASTER_KEY: TEST_MASTER_KEY }).database.systemUrl).toBeNull()
    expect(load({ NEXGILE_ENV: 'test', DATABASE_URL: TEST_DUMMY_DATABASE_URL, PLATFORM_MASTER_KEY: TEST_MASTER_KEY }).database.url).toBe(TEST_DUMMY_DATABASE_URL)
  })

  test('staging and production need DATABASE_SYSTEM_URL, different from DATABASE_URL', () => {
    expect(problems(prod, { DATABASE_URL: DB.DATABASE_URL }).join('\n')).toContain('DATABASE_SYSTEM_URL: required in production')
    expect(problems({ ...prod, DATABASE_SYSTEM_URL: DB.DATABASE_URL })).toContain('DATABASE_SYSTEM_URL: must not be the same as DATABASE_URL')
  })

  test('production refuses a DATABASE_URL without sslmode=require or verify-full, naming the variable and not the value', () => {
    for (const url of ['postgres://nexgile_app:pw-123456@db.internal/nexgile', 'postgres://nexgile_app:pw-123456@db.internal/nexgile?sslmode=prefer', 'postgres://nexgile_app:pw-123456@db.internal/nexgile?sslmode=disable']) {
      const p = problems({ ...prod, DATABASE_URL: url })
      expect(p).toContain('DATABASE_URL: must set sslmode=require or sslmode=verify-full in production')
      expect(p.join('\n')).not.toContain('pw-123456')
      expect(p.join('\n')).not.toContain('db.internal')
    }
    expect(problems({ ...prod, DATABASE_SYSTEM_URL: 'postgres://s:p@db.internal/nexgile' })).toContain('DATABASE_SYSTEM_URL: must set sslmode=require or sslmode=verify-full in production')
    expect(() => loadConfig({ ...prod, DATABASE_URL: 'postgres://a:b@db.internal/nexgile?sslmode=require' })).not.toThrow()
  })

  test('checkDatabaseTls applies to staging and production only', () => {
    const plain = { DATABASE_URL: 'postgres://u:p@h/db' }
    expect(checkDatabaseTls('development', plain)).toEqual([])
    expect(checkDatabaseTls('test', plain)).toEqual([])
    expect(checkDatabaseTls('staging', plain)).toEqual(['DATABASE_URL: must set sslmode=require or sslmode=verify-full in staging'])
    expect(checkDatabaseTls('production', { DATABASE_URL: 'postgres://u:p@h/db?sslmode=verify-full', DATABASE_SYSTEM_URL: null })).toEqual([])
  })

  test('PLATFORM_RATE_LIMIT_FACTOR: 1 by default, 1 to 1000 elsewhere, only 1 in staging and production', () => {
    expect(loadConfig().rateLimitFactor).toBe(1)
    expect(loadConfig({ PLATFORM_RATE_LIMIT_FACTOR: '100' }).rateLimitFactor).toBe(100)
    expect(loadConfig({ NEXGILE_ENV: 'test', PLATFORM_RATE_LIMIT_FACTOR: '1000' }).rateLimitFactor).toBe(1000)
    for (const bad of ['0', '1001', '2.5', 'many']) expect(problems({ PLATFORM_RATE_LIMIT_FACTOR: bad }).join('\n')).toContain('PLATFORM_RATE_LIMIT_FACTOR')
    expect(problems({ ...prod, PLATFORM_RATE_LIMIT_FACTOR: '100' })).toContain("PLATFORM_RATE_LIMIT_FACTOR: must be 1 in production (it raises every rate limit, for the local stack's end-to-end tests only)")
    expect(problems({ ...prod, NEXGILE_ENV: 'staging', PLATFORM_RATE_LIMIT_FACTOR: '2' }).join('\n')).toContain('PLATFORM_RATE_LIMIT_FACTOR: must be 1 in staging')
    expect(loadConfig({ ...prod, PLATFORM_RATE_LIMIT_FACTOR: '1' }).rateLimitFactor).toBe(1)
  })

  test('PLATFORM_PRIVACY_CLOCK_OFFSET_DAYS (OPS-07): 0 by default, 0 to 400 days in development and test, refused in staging and production', () => {
    expect(loadConfig().privacyClockOffsetDays).toBe(0)
    expect(loadConfig({ PLATFORM_PRIVACY_CLOCK_OFFSET_DAYS: '8' }).privacyClockOffsetDays).toBe(8)
    expect(loadConfig({ NEXGILE_ENV: 'test', PLATFORM_PRIVACY_CLOCK_OFFSET_DAYS: '91' }).privacyClockOffsetDays).toBe(91)
    for (const bad of ['-1', '401', '1.5', 'week']) expect(problems({ PLATFORM_PRIVACY_CLOCK_OFFSET_DAYS: bad }).join('\n')).toContain('PLATFORM_PRIVACY_CLOCK_OFFSET_DAYS')
    expect(problems({ ...prod, PLATFORM_PRIVACY_CLOCK_OFFSET_DAYS: '8' })).toContain(
      'PLATFORM_PRIVACY_CLOCK_OFFSET_DAYS: must not be set in production (it moves the deletion and retention clock, for development and tests only)',
    )
    expect(problems({ ...prod, NEXGILE_ENV: 'staging', PLATFORM_PRIVACY_CLOCK_OFFSET_DAYS: '1' }).join('\n')).toContain('PLATFORM_PRIVACY_CLOCK_OFFSET_DAYS: must not be set in staging')
    expect(loadConfig({ ...prod, PLATFORM_PRIVACY_CLOCK_OFFSET_DAYS: '0' }).privacyClockOffsetDays).toBe(0)
  })

  test('staging and production need the postgres rate-limit store', () => {
    expect(problems({ ...prod, PLATFORM_RATE_LIMIT_STORE: 'memory' }).join('\n')).toContain('PLATFORM_RATE_LIMIT_STORE: must be postgres in production')
    expect(problems({ PLATFORM_RATE_LIMIT_STORE: 'redis' }).join('\n')).toContain('PLATFORM_RATE_LIMIT_STORE')
  })

  test('bad numbers name the variable', () => {
    expect(problems({ DATABASE_POOL_MAX: '0' }).join('\n')).toContain('DATABASE_POOL_MAX')
    expect(problems({ DATABASE_STATEMENT_TIMEOUT_MS: '10' }).join('\n')).toContain('DATABASE_STATEMENT_TIMEOUT_MS')
    expect(problems({ DATABASE_ACQUIRE_TIMEOUT_MS: 'x' }).join('\n')).toContain('DATABASE_ACQUIRE_TIMEOUT_MS')
    expect(problems({ PLATFORM_JOBS_CONCURRENCY: '0' }).join('\n')).toContain('PLATFORM_JOBS_CONCURRENCY')
    expect(problems({ PLATFORM_JOBS_LOCK_SECONDS: '0' }).join('\n')).toContain('PLATFORM_JOBS_LOCK_SECONDS')
    expect(problems({ PLATFORM_JOBS_POLL_MS: '1' }).join('\n')).toContain('PLATFORM_JOBS_POLL_MS')
  })

  test('DATABASE_URL_FILE is read like the other secrets', () => {
    const path = join(dir, 'database-url')
    writeFileSync(path, `${DB.DATABASE_URL}\n`)
    expect(load({ DATABASE_URL_FILE: path, PLATFORM_MASTER_KEY: TEST_MASTER_KEY }).database.url).toBe(DB.DATABASE_URL)
  })

  test('redactedConfig holds no connection string or password', () => {
    const text = JSON.stringify(redactedConfig(loadConfig()))
    expect(text).not.toContain('app-secret-pw')
    expect(text).not.toContain('system-secret-pw')
    expect(text).not.toContain('postgres://')
    expect(redactedConfig(loadConfig())).toMatchObject({ database_system_url_set: true, database_pool_max: 20, rate_limit_store: 'memory' })
  })
})

describe('identity settings (PLT-03)', () => {
  const staging = { NEXGILE_ENV: 'staging', PLATFORM_METRICS_TOKEN: 's'.repeat(16) }

  test('defaults: the Nexgile account server, no client in development, 7 idle and 30 absolute days, every domain', () => {
    const c = load({ ...DB, PLATFORM_MASTER_KEY: TEST_MASTER_KEY })
    expect(c.identity).toEqual({
      issuer: 'https://accounts.nexgile.com',
      clientId: null,
      clientSecret: null,
      emailSignIn: true,
      sessionIdleDays: 7,
      sessionMaxDays: 30,
      allowedEmailDomains: [],
      staffEmailDomains: [],
    })
  })

  test('development and test accept the development identity on this machine over http; a trailing slash is dropped', () => {
    expect(loadConfig({ PLATFORM_OIDC_ISSUER: 'http://127.0.0.1:9400/' }).identity.issuer).toBe('http://127.0.0.1:9400')
    expect(loadConfig({ NEXGILE_ENV: 'test', DATABASE_URL: TEST_DUMMY_DATABASE_URL, PLATFORM_OIDC_ISSUER: 'http://localhost:9400' }).identity.issuer).toBe('http://localhost:9400')
    expect(loadConfig({ PLATFORM_OIDC_ISSUER: 'https://id.example.com/realms/nexgile/' }).identity.issuer).toBe('https://id.example.com/realms/nexgile')
  })

  test('staging and production refuse a plain-HTTP or loopback issuer, naming PLATFORM_OIDC_ISSUER', () => {
    for (const issuer of ['http://127.0.0.1:9400', 'https://127.0.0.1:9400', 'https://localhost', 'https://dev.localhost', 'https://[::1]:9400', 'https://0.0.0.0', 'http://accounts.example.com', 'https://127.1.2.3']) {
      const p = problems({ ...staging, PLATFORM_OIDC_ISSUER: issuer })
      expect(p.join('\n')).toContain('PLATFORM_OIDC_ISSUER: must be an https URL that is not on this machine in staging')
    }
    expect(problems({ NEXGILE_ENV: 'production', PLATFORM_PUBLIC_URL: 'https://app.example.com', PLATFORM_METRICS_TOKEN: 'm'.repeat(32), PLATFORM_OIDC_ISSUER: 'http://127.0.0.1:9400' }).join('\n')).toContain(
      'PLATFORM_OIDC_ISSUER: must be an https URL that is not on this machine in production',
    )
    expect(loadConfig({ ...staging, PLATFORM_OIDC_ISSUER: 'https://accounts.example.com' }).identity.issuer).toBe('https://accounts.example.com')
  })

  test('staging and production need a way to sign in: the sign-in by email (on by default) or PLATFORM_OIDC_CLIENT_ID', () => {
    // ADR 0013: with the sign-in by email, a deployment needs no client at the account server
    const { PLATFORM_OIDC_CLIENT_ID: _client, ...noClient } = BASE
    expect(load({ ...noClient, ...withCloud(staging) }).identity).toMatchObject({ clientId: null, emailSignIn: true })
    expect(problems({ ...staging, PLATFORM_EMAIL_SIGNIN: 'false' }, noClient).join('\n')).toContain('PLATFORM_OIDC_CLIENT_ID: required in staging while PLATFORM_EMAIL_SIGNIN is off')
    expect(loadConfig(staging).identity.clientId).toBe('nexgile-web')
    expect(loadConfig({ ...staging, PLATFORM_EMAIL_SIGNIN: 'false' }).identity).toMatchObject({ clientId: 'nexgile-web', emailSignIn: false })
    expect(problems({ PLATFORM_EMAIL_SIGNIN: 'maybe' }).join('\n')).toContain('PLATFORM_EMAIL_SIGNIN')
  })

  test('a bad issuer, client id or day count names the variable', () => {
    expect(problems({ PLATFORM_OIDC_ISSUER: 'not a url' })).toContain('PLATFORM_OIDC_ISSUER: not a valid URL')
    expect(problems({ PLATFORM_OIDC_ISSUER: 'ftp://accounts.example.com' })).toContain('PLATFORM_OIDC_ISSUER: must be an https URL')
    expect(problems({ PLATFORM_OIDC_ISSUER: 'https://u:p@accounts.example.com' })).toContain('PLATFORM_OIDC_ISSUER: must not contain a user name, query or fragment')
    expect(problems({ PLATFORM_OIDC_ISSUER: 'https://accounts.example.com/?x=1' })).toContain('PLATFORM_OIDC_ISSUER: must not contain a user name, query or fragment')
    expect(problems({ PLATFORM_OIDC_CLIENT_ID: 'has space' }).join('\n')).toContain('PLATFORM_OIDC_CLIENT_ID')
    expect(problems({ PLATFORM_OIDC_CLIENT_ID: 'x'.repeat(256) }).join('\n')).toContain('PLATFORM_OIDC_CLIENT_ID')
    expect(problems({ PLATFORM_SESSION_IDLE_DAYS: '0' }).join('\n')).toContain('PLATFORM_SESSION_IDLE_DAYS')
    expect(problems({ PLATFORM_SESSION_MAX_DAYS: '366' }).join('\n')).toContain('PLATFORM_SESSION_MAX_DAYS')
    expect(problems({ PLATFORM_SESSION_IDLE_DAYS: '10', PLATFORM_SESSION_MAX_DAYS: '9' })).toContain('PLATFORM_SESSION_IDLE_DAYS: must not be more than PLATFORM_SESSION_MAX_DAYS')
    expect(loadConfig({ PLATFORM_SESSION_IDLE_DAYS: '1', PLATFORM_SESSION_MAX_DAYS: '1' }).identity).toMatchObject({ sessionIdleDays: 1, sessionMaxDays: 1 })
  })

  test('the email domain allow list is trimmed, lower-cased and de-duplicated; a bad entry is named', () => {
    expect(loadConfig({ PLATFORM_SIGNIN_ALLOWED_EMAIL_DOMAINS: ' Acme.test, @globex.test,,acme.test ' }).identity.allowedEmailDomains).toEqual(['acme.test', 'globex.test'])
    expect(problems({ PLATFORM_SIGNIN_ALLOWED_EMAIL_DOMAINS: 'acme.test,not a domain' })).toContain('PLATFORM_SIGNIN_ALLOWED_EMAIL_DOMAINS: "not a domain" is not a domain like example.com')
    expect(problems({ PLATFORM_SIGNIN_ALLOWED_EMAIL_DOMAINS: 'localhost' }).join('\n')).toContain('PLATFORM_SIGNIN_ALLOWED_EMAIL_DOMAINS')
  })

  test("OPS-10: the staff email domains are read the same way, and none are set by default", () => {
    expect(loadConfig({ PLATFORM_STAFF_EMAIL_DOMAINS: ' Nexgile.test,@nexgile.test, ops.nexgile.test' }).identity.staffEmailDomains).toEqual(['nexgile.test', 'ops.nexgile.test'])
    expect(loadConfig({}).identity.staffEmailDomains).toEqual([])
    expect(problems({ PLATFORM_STAFF_EMAIL_DOMAINS: 'nexgile.test,staff' })).toContain('PLATFORM_STAFF_EMAIL_DOMAINS: "staff" is not a domain like example.com')
  })

  test('the client secret can come from a file and never appears in redactedConfig', () => {
    const path = join(dir, 'oidc-secret')
    writeFileSync(path, 'oidc-client-secret-value\n')
    const c = loadConfig({ PLATFORM_OIDC_CLIENT_SECRET_FILE: path })
    expect(c.identity.clientSecret).toBe('oidc-client-secret-value')
    const redacted = redactedConfig(c)
    expect(JSON.stringify(redacted)).not.toContain('oidc-client-secret-value')
    expect(redacted).toMatchObject({ oidc_issuer: 'https://accounts.nexgile.com', oidc_client_id: 'nexgile-web', oidc_client_secret_set: true, session_idle_days: 7, session_max_days: 30 })
    expect(redactedConfig(loadConfig()).oidc_client_secret_set).toBe(false)
  })
})

describe('audit settings (PLT-10)', () => {
  test('defaults: audit rows kept 400 days, activity 90; both are in the startup line', () => {
    const config = loadConfig()
    expect(config.audit).toEqual({ retentionDays: 400, activityRetentionDays: 90 })
    expect(redactedConfig(config)).toMatchObject({ audit_retention_days: 400, activity_retention_days: 90 })
  })

  test('PLATFORM_AUDIT_RETENTION_DAYS below 90 stops startup naming the variable; 90 is accepted', () => {
    for (const value of ['89', '0', '-1', 'forever', '1.5']) {
      const err = (() => {
        try {
          loadConfig({ PLATFORM_AUDIT_RETENTION_DAYS: value })
          return null
        } catch (e) {
          return e as Error
        }
      })()
      expect(err).toBeInstanceOf(ConfigError)
      expect(err!.message).toContain('PLATFORM_AUDIT_RETENTION_DAYS')
    }
    expect(loadConfig({ PLATFORM_AUDIT_RETENTION_DAYS: '90', PLATFORM_ACTIVITY_RETENTION_DAYS: '30' }).audit).toEqual({ retentionDays: 90, activityRetentionDays: 30 })
    expect(() => loadConfig({ PLATFORM_ACTIVITY_RETENTION_DAYS: '0' })).toThrow('PLATFORM_ACTIVITY_RETENTION_DAYS')
  })
})

describe('key settings (PLT-09, PLT-20)', () => {
  const prod = { NEXGILE_ENV: 'production', PLATFORM_PUBLIC_URL: 'https://app.example.com', PLATFORM_METRICS_TOKEN: 'm'.repeat(32) }
  const noKeys = (() => {
    const { PLATFORM_MASTER_KEY: _k, ...rest } = BASE
    return rest
  })()
  const sixteen = Buffer.alloc(16, 7).toString('base64')
  const localProd = { ...prod, PLATFORM_KEY_PROVIDER: 'local', PLATFORM_MASTER_KEY: TEST_MASTER_KEY }

  test('production starts with NEXGILE_CLOUD=aws\'s aws-kms and a key ARN, with no master key in the environment', () => {
    const c = loadConfig(prod)
    expect(c.keys.provider).toBe('aws-kms')
    expect(c.keys.kms).toMatchObject({ keyId: TEST_KMS_ARN, previousKeyIds: [], endpoint: null })
    expect(c.keys.masterKey.length).toBe(0)
  })

  test('production refuses local whatever PLATFORM_ALLOW_LOCAL_KEYS says (PLT-20 step 4)', () => {
    for (const allow of [undefined, '1', 'true', '0', 'false']) {
      const env: Record<string, string> = { ...localProd }
      if (allow !== undefined) env.PLATFORM_ALLOW_LOCAL_KEYS = allow
      const p = problems(env).join('\n')
      expect([allow, p]).toEqual([allow, expect.stringContaining("PLATFORM_KEY_PROVIDER: production refuses local")])
    }
  })

  test('local still needs a 32-byte PLATFORM_MASTER_KEY, never echoed (staging, development and test)', () => {
    const staging = { ...prod, NEXGILE_ENV: 'staging', PLATFORM_KEY_PROVIDER: 'local' }
    expect(problems(staging, noKeys).join('\n')).toContain('PLATFORM_MASTER_KEY is required')
    const short = problems({ ...staging, PLATFORM_MASTER_KEY: sixteen })
    expect(short.join('\n')).toContain('PLATFORM_MASTER_KEY')
    expect(short.join('\n')).not.toContain(sixteen)
    expect(load({ ...noKeys, ...staging, PLATFORM_MASTER_KEY: TEST_MASTER_KEY }).keys).toMatchObject({ provider: 'local', kms: null })
    expect(load({ ...noKeys, PLATFORM_MASTER_KEY: TEST_MASTER_KEY }).keys.provider).toBe('local')
    // PLATFORM_ALLOW_LOCAL_KEYS is still accepted (deployments that set it keep starting) but changes nothing
    expect(load({ ...noKeys, ...staging, PLATFORM_MASTER_KEY: TEST_MASTER_KEY, PLATFORM_ALLOW_LOCAL_KEYS: '1' }).keys.provider).toBe('local')
  })

  test('an unknown provider stops startup naming PLATFORM_KEY_PROVIDER and the five providers, in every environment', () => {
    for (const env of [{}, prod]) {
      const p = problems({ ...env, PLATFORM_KEY_PROVIDER: 'vault-kms' }).join('\n')
      expect(p).toContain('PLATFORM_KEY_PROVIDER: "vault-kms" is not a key provider (local, aws-kms, gcp-kms, azure-key-vault, oci-vault')
    }
  })

  test('the platform secrets (built-in OAuth clients) are read, with _FILE, and only their names are shown', () => {
    const file = join(dir, 'google-secret')
    writeFileSync(file, 'google-client-secret-value\n')
    const c = loadConfig({ GOOGLE_OAUTH_CLIENT_ID: 'google-client-id-value', GOOGLE_OAUTH_CLIENT_SECRET_FILE: file })
    expect(c.platformSecrets.GOOGLE_OAUTH_CLIENT_ID).toBe('google-client-id-value')
    expect(c.platformSecrets.GOOGLE_OAUTH_CLIENT_SECRET).toBe('google-client-secret-value')
    expect(c.platformSecrets.SLACK_OAUTH_CLIENT_SECRET).toBeNull()
    const shown = JSON.stringify(redactedConfig(c))
    expect(shown).toContain('GOOGLE_OAUTH_CLIENT_SECRET')
    expect(shown).not.toContain('google-client-secret-value')
    expect(shown).not.toContain('google-client-id-value')
  })
})

describe('GitHub App settings (PLT-05)', () => {
  const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs1', format: 'pem' }).toString()
  const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
  const app = {
    GITHUB_APP_ID: '100001',
    GITHUB_APP_SLUG: 'nexgile-staging',
    GITHUB_APP_CLIENT_ID: 'Iv23liExample0001',
    GITHUB_APP_CLIENT_SECRET: 'client-secret-value-0123456789abcdef',
    GITHUB_APP_PRIVATE_KEY: rsa,
    GITHUB_APP_WEBHOOK_SECRET: 'w'.repeat(40),
  }
  const prod = { NEXGILE_ENV: 'production', PLATFORM_PUBLIC_URL: 'https://app.example.com', PLATFORM_METRICS_TOKEN: 'm'.repeat(32) }

  test('none set: no App (the GitHub routes answer 503), github.com by default', () => {
    const c = loadConfig({})
    expect(c.github).toEqual({ apiUrl: 'https://api.github.com', webUrl: 'https://github.com', app: null })
    expect(loadConfig(prod).github.app).toBeNull()
  })

  test('all set: the App, with a trailing slash dropped from the URLs', () => {
    const c = loadConfig({ ...app, GITHUB_API_URL: 'http://127.0.0.1:5185/api/v3/', GITHUB_WEB_URL: 'http://127.0.0.1:5185/' })
    expect(c.github.apiUrl).toBe('http://127.0.0.1:5185/api/v3')
    expect(c.github.webUrl).toBe('http://127.0.0.1:5185')
    expect(c.github.app).toEqual({ id: '100001', slug: 'nexgile-staging', clientId: 'Iv23liExample0001', clientSecret: app.GITHUB_APP_CLIENT_SECRET, privateKeyPem: rsa, webhookSecret: app.GITHUB_APP_WEBHOOK_SECRET, webhookSecretPrevious: null })
  })

  test('some set: startup stops naming each missing one', () => {
    const { GITHUB_APP_CLIENT_SECRET: _s, GITHUB_APP_WEBHOOK_SECRET: _w, ...partial } = app
    const p = problems(partial).join('\n')
    expect(p).toContain('GITHUB_APP_CLIENT_SECRET, GITHUB_APP_WEBHOOK_SECRET are missing')
    expect(problems({ GITHUB_APP_WEBHOOK_SECRET_PREVIOUS: 'x'.repeat(40) }).join('\n')).toContain('GITHUB_APP_WEBHOOK_SECRET_PREVIOUS: set only with')
  })

  test('the private key: PEM RSA, from a file or with \\n escapes; an EC key or garbage is refused without echoing it', () => {
    const file = join(dir, 'github-app.pem')
    writeFileSync(file, rsa)
    const { GITHUB_APP_PRIVATE_KEY: _k, ...noKey } = app
    expect(loadConfig({ ...noKey, GITHUB_APP_PRIVATE_KEY_FILE: file }).github.app!.privateKeyPem.trim()).toBe(rsa.trim())
    expect(loadConfig({ ...app, GITHUB_APP_PRIVATE_KEY: rsa.trim().replace(/\n/g, '\\n') }).github.app!.privateKeyPem).toBe(rsa.trim())
    expect(problems({ ...app, GITHUB_APP_PRIVATE_KEY: ec }).join('\n')).toContain('must be the App\'s RSA private key')
    const garbage = problems({ ...app, GITHUB_APP_PRIVATE_KEY: 'not-a-key-but-secret-text' }).join('\n')
    expect(garbage).toContain('GITHUB_APP_PRIVATE_KEY: is not a PEM private key')
    expect(garbage).not.toContain('not-a-key-but-secret-text')
  })

  test('bad id, slug, client id and URLs name the variable', () => {
    expect(problems({ ...app, GITHUB_APP_ID: 'abc' }).join('\n')).toContain('GITHUB_APP_ID')
    expect(problems({ ...app, GITHUB_APP_SLUG: 'Nexgile App' }).join('\n')).toContain('GITHUB_APP_SLUG')
    expect(problems({ ...app, GITHUB_APP_CLIENT_ID: 'has space' }).join('\n')).toContain('GITHUB_APP_CLIENT_ID')
    expect(problems({ GITHUB_API_URL: 'ftp://github.test' }).join('\n')).toContain('GITHUB_API_URL: must be an http or https URL')
    expect(problems({ GITHUB_WEB_URL: 'https://user:pw@github.test' }).join('\n')).toContain('GITHUB_WEB_URL: must not contain')
    expect(problems({ GITHUB_API_URL: 'not a url' }).join('\n')).toContain('GITHUB_API_URL: not a valid URL')
  })

  test('staging and production: https only and webhook secrets of at least 32 characters; development accepts the fake on http', () => {
    expect(problems({ ...prod, ...app, GITHUB_API_URL: 'http://github.internal' }).join('\n')).toContain('GITHUB_API_URL: must be https in staging and production')
    const short = problems({ ...prod, ...app, GITHUB_APP_WEBHOOK_SECRET: 'short-secret' }).join('\n')
    expect(short).toContain('GITHUB_APP_WEBHOOK_SECRET: must be at least 32 characters')
    expect(short).not.toContain('short-secret')
    expect(problems({ ...prod, ...app, GITHUB_APP_WEBHOOK_SECRET_PREVIOUS: 'old' }).join('\n')).toContain('GITHUB_APP_WEBHOOK_SECRET_PREVIOUS: must be at least 32')
    expect(loadConfig({ ...prod, ...app }).github.app?.slug).toBe('nexgile-staging')
    expect(loadConfig({ ...app, GITHUB_APP_WEBHOOK_SECRET: 'dev', GITHUB_API_URL: 'http://127.0.0.1:5185' }).github.app?.webhookSecret).toBe('dev')
  })

  test('the previous webhook secret is accepted during a rotation, but not the same as the current one', () => {
    expect(loadConfig({ ...app, GITHUB_APP_WEBHOOK_SECRET_PREVIOUS: 'p'.repeat(40) }).github.app!.webhookSecretPrevious).toBe('p'.repeat(40))
    expect(problems({ ...app, GITHUB_APP_WEBHOOK_SECRET_PREVIOUS: app.GITHUB_APP_WEBHOOK_SECRET }).join('\n')).toContain('is the same as GITHUB_APP_WEBHOOK_SECRET')
  })

  test('redactedConfig shows the App id, slug and client id, never a secret or the key', () => {
    const c = loadConfig({ ...app, GITHUB_APP_WEBHOOK_SECRET_PREVIOUS: 'p'.repeat(40) })
    const shown = JSON.stringify(redactedConfig(c))
    expect(redactedConfig(c)).toMatchObject({ github_app_id: '100001', github_app_slug: 'nexgile-staging', github_app_client_id: 'Iv23liExample0001', github_webhook_rotation: true })
    for (const secret of [app.GITHUB_APP_CLIENT_SECRET, app.GITHUB_APP_WEBHOOK_SECRET, 'p'.repeat(40), rsa.split('\n')[1]!]) expect(shown).not.toContain(secret)
  })
})

describe('runner settings (PLT-07)', () => {
  const prod = { NEXGILE_ENV: 'production', PLATFORM_PUBLIC_URL: 'https://app.example.com', PLATFORM_METRICS_TOKEN: 'm'.repeat(32) }
  const digest = `registry.example.com/nexgile/cloud-runner@sha256:${'a'.repeat(64)}`

  test('defaults: Docker in development, the fake in test, none in staging and production; the documented limits', () => {
    const c = loadConfig()
    expect(c.runners).toEqual({
      provider: 'docker',
      image: 'nexgile/cloud-runner:dev',
      startTimeoutSeconds: 120,
      stopGraceSeconds: 60,
      reconcileIntervalSeconds: 15,
      maxRestarts: 3,
      orphanGraceSeconds: 3600,
      maxWorkspaces: 20,
      maxRunning: 3,
      maxRunningRunners: 100,
      maxTurnMinutes: 240,
      volumeRetentionDays: 7,
      hourPrices: null,
      otlpEndpoint: null,
      layersUrl: null,
      phonesOnTrial: null,
      anthropicStandIn: null,
      extensionStoreUrl: null,
      tlsCaFile: null,
      dialProxy: null,
      runtimeClass: null,
      pendingProvider: null,
      kubernetes: null,
      fly: null,
      egressPrivateAllow: [],
      docker: {
        network: 'nexgile-runners',
        platformUrl: 'http://host.docker.internal:8081',
        bootstrapDir: resolve(process.cwd(), '.data/runner-bootstrap'),
        devGhCaFile: resolve(process.cwd(), '../../infra/.data/fake-github/tls/cert.pem'),
        devGitLabCaFile: resolve(process.cwd(), '../../infra/.data/fake-gitlab/tls/cert.pem'),
        securityDir: SECURITY_DIR,
        passesKvm: false,
      },
    })
    expect(loadConfig({ NEXGILE_ENV: 'test' }).runners.provider).toBe('fake')
    expect(loadConfig(prod).runners.provider).toBeNull()
    expect(loadConfig({ ...prod, NEXGILE_ENV: 'staging' }).runners.provider).toBeNull()
    expect(redactedConfig(c)).toMatchObject({
      runner_provider: 'docker',
      runner_image: 'nexgile/cloud-runner:dev',
      default_max_workspaces: 20,
      default_max_running: 3,
      workspace_volume_retention_days: 7,
      runner_otlp_endpoint_set: false,
      runner_tls_ca_file_set: false,
      runner_egress_private_allow: [],
      runner_docker_network: 'nexgile-runners',
      runner_docker_platform_url: 'http://host.docker.internal:8081',
    })
    // OPS-01's host mode writes `RUNNER_PROVIDER=` (empty): that is unset, so the default applies.
    expect(loadConfig({ RUNNER_PROVIDER: '' }).runners.provider).toBe('docker')
    expect(loadConfig({ RUNNER_PROVIDER: 'fake' }).runners.provider).toBe('fake')
    // `none` leaves no provider in any environment (bun run local:dev): the workspace routes answer 503
    expect(loadConfig({ RUNNER_PROVIDER: 'none' }).runners.provider).toBeNull()
    expect(loadConfig({ RUNNER_PROVIDER: ' none ' }).runners.provider).toBeNull()
    expect(problems({ RUNNER_PROVIDER: 'nothing' }).join(' ')).toContain('or none for none')
    expect(redactedConfig(loadConfig({ RUNNER_PROVIDER: 'fake' }))).not.toHaveProperty('runner_docker_network')
  })

  test('the Docker settings: network, platform URL (default from PLATFORM_INTERNAL_PORT), paths against the working folder', () => {
    const c = loadConfig({
      RUNNER_DOCKER_NETWORK: 'my-runners.1',
      RUNNER_DOCKER_PLATFORM_URL: 'http://host.docker.internal:4101/',
      RUNNER_DOCKER_BOOTSTRAP_DIR: '/var/tmp/nexgile-bootstrap',
      RUNNER_DOCKER_DEV_GH_CA_FILE: 'certs/ca.pem',
      RUNNER_DOCKER_DEV_GITLAB_CA_FILE: '/srv/fake-gitlab/cert.pem',
      RUNNER_DOCKER_KVM: 'on',
    })
    // An absolute path stays as it is; Windows puts the working drive in front (DSK-06)
    expect(c.runners.docker).toEqual({ network: 'my-runners.1', platformUrl: 'http://host.docker.internal:4101', bootstrapDir: resolve('/var/tmp/nexgile-bootstrap'), devGhCaFile: resolve(process.cwd(), 'certs/ca.pem'), devGitLabCaFile: resolve('/srv/fake-gitlab/cert.pem'), securityDir: SECURITY_DIR, passesKvm: true })
    expect(loadConfig({ PLATFORM_INTERNAL_PORT: '4101' }).runners.docker.platformUrl).toBe('http://host.docker.internal:4101')
    for (const [name, value, message] of [
      ['RUNNER_DOCKER_NETWORK', '-runners', 'RUNNER_DOCKER_NETWORK: must be a Docker network name'],
      ['RUNNER_DOCKER_NETWORK', 'my runners', 'RUNNER_DOCKER_NETWORK: must be a Docker network name'],
      ['RUNNER_DOCKER_PLATFORM_URL', 'host.docker.internal:8081', 'RUNNER_DOCKER_PLATFORM_URL: '],
      ['RUNNER_DOCKER_PLATFORM_URL', 'ftp://host.docker.internal:8081', 'RUNNER_DOCKER_PLATFORM_URL: must be an http or https URL'],
      ['RUNNER_DOCKER_PLATFORM_URL', 'http://u:p@host.docker.internal:8081', 'RUNNER_DOCKER_PLATFORM_URL: must not contain a user name'],
      ['RUNNER_DOCKER_PLATFORM_URL', 'http://host.docker.internal:8081/?a=1', 'RUNNER_DOCKER_PLATFORM_URL: must not contain a user name, password, query'],
      ['RUNNER_DOCKER_BOOTSTRAP_DIR', '/tmp/a,b', 'RUNNER_DOCKER_BOOTSTRAP_DIR: must not contain a comma'],
      ['RUNNER_DOCKER_DEV_GH_CA_FILE', '/tmp/ca,readonly=false.pem', 'RUNNER_DOCKER_DEV_GH_CA_FILE: must not contain a comma'],
      ['RUNNER_DOCKER_DEV_GITLAB_CA_FILE', '/tmp/ca,readonly=false.pem', 'RUNNER_DOCKER_DEV_GITLAB_CA_FILE: must not contain a comma'],
    ] as const) {
      expect([name, value, problems({ [name]: value }).join('\n')]).toEqual([name, value, expect.stringContaining(message)])
    }
  })

  test("RUNNER_DOCKER_SECURITY_DIR: RUN-09's folder in this checkout by default; one that does not hold RUN-09's profile is a problem", () => {
    // The default comes from config.ts's own folder, so it does not depend on where platform-api starts.
    expect(DEFAULT_RUNNER_DOCKER_SECURITY_DIR).toBe(SECURITY_DIR)
    expect(existsSync(join(SECURITY_DIR, 'profile.json'))).toBe(true)
    const copy = join(dir, 'security')
    mkdirSync(copy)
    for (const f of ['profile.json', 'seccomp-runner.json']) copyFileSync(join(SECURITY_DIR, f), join(copy, f))
    expect(loadConfig({ RUNNER_DOCKER_SECURITY_DIR: copy }).runners.docker.securityDir).toBe(copy)
    expect(loadConfig({ RUNNER_DOCKER_SECURITY_DIR: `  ${copy}  ` }).runners.docker.securityDir).toBe(copy)
    // A relative value is read against the working folder, as the other RUNNER_DOCKER_* paths are.
    expect(problems({ RUNNER_DOCKER_SECURITY_DIR: 'no-such-folder' }).join('\n')).toContain(`RUNNER_DOCKER_SECURITY_DIR (${resolve(process.cwd(), 'no-such-folder')}) has no profile.json`)

    const weak = join(dir, 'weak-security')
    mkdirSync(weak)
    copyFileSync(join(SECURITY_DIR, 'seccomp-runner.json'), join(weak, 'seccomp-runner.json'))
    const profile = JSON.parse(readFileSync(join(SECURITY_DIR, 'profile.json'), 'utf8'))
    writeFileSync(join(weak, 'profile.json'), JSON.stringify({ ...profile, user: { uid: 0, gid: 0, runAsNonRoot: false } }))
    expect(problems({ RUNNER_DOCKER_SECURITY_DIR: weak }).join('\n')).toContain('weaker than the Docker provider allows: user')
    writeFileSync(join(weak, 'profile.json'), JSON.stringify(profile))
    writeFileSync(join(weak, 'seccomp-runner.json'), '{"names": []}')
    expect(problems({ RUNNER_DOCKER_SECURITY_DIR: weak }).join('\n')).toContain('seccomp-runner.json is not a seccomp profile')
    writeFileSync(join(weak, 'profile.json'), '{ not json')
    expect(problems({ RUNNER_DOCKER_SECURITY_DIR: weak }).join('\n')).toContain('profile.json is not JSON')

    // Only the Docker provider reads it.
    expect(loadConfig({ RUNNER_PROVIDER: 'fake', RUNNER_DOCKER_SECURITY_DIR: 'no-such-folder' }).runners.provider).toBe('fake')
    expect(loadConfig({ NEXGILE_ENV: 'test', RUNNER_DOCKER_SECURITY_DIR: 'no-such-folder' }).runners.provider).toBe('fake')
  })

  test('docker is refused in staging and production; an unset provider there means none', () => {
    expect(problems({ ...prod, RUNNER_PROVIDER: 'docker' }).join('\n')).toContain('RUNNER_PROVIDER: docker is for development and test only')
    expect(problems({ ...prod, NEXGILE_ENV: 'staging', RUNNER_PROVIDER: 'docker' }).join('\n')).toContain('not allowed in staging')
    expect(loadConfig({ NEXGILE_ENV: 'test', RUNNER_PROVIDER: 'docker' }).runners.provider).toBe('docker')
  })

  test('BACKUP_VOLUME_SNAPSHOTS and BACKUP_REGION (OPS-06): off and unset by default; snapshots need a runner provider', () => {
    expect(loadConfig({}).backups).toEqual({ volumeSnapshots: false, region: null })
    expect(loadConfig({ BACKUP_VOLUME_SNAPSHOTS: 'on', BACKUP_REGION: 'eu-central-1' }).backups).toEqual({ volumeSnapshots: true, region: 'eu-central-1' })
    expect(redactedConfig(loadConfig({ BACKUP_VOLUME_SNAPSHOTS: '1', BACKUP_REGION: 'local-backup' }))).toMatchObject({ backup_volume_snapshots: true, backup_region: 'local-backup' })
    expect(problems({ BACKUP_VOLUME_SNAPSHOTS: 'sometimes' }).join('\n')).toContain('BACKUP_VOLUME_SNAPSHOTS')
    for (const region of ['EU-WEST-1', 'eu_west_1', 'x', '-eu', `eu-${'x'.repeat(40)}`]) expect(problems({ BACKUP_REGION: region }).join('\n')).toContain('BACKUP_REGION: must be a region name')
    expect(problems({ ...prod, BACKUP_VOLUME_SNAPSHOTS: 'on' }).join('\n')).toContain('BACKUP_VOLUME_SNAPSHOTS: needs a runner provider with volume snapshots')
    expect(loadConfig({ ...prod, BACKUP_VOLUME_SNAPSHOTS: 'off' }).backups.volumeSnapshots).toBe(false)
  })

  test('RUNNER_PHONES_ON_TRIAL (MCH-8): two values, in development and test only', () => {
    for (const value of ['made-up', 'without-kvm']) {
      expect(loadConfig({ RUNNER_PHONES_ON_TRIAL: value }).runners.phonesOnTrial).toBe(value)
      expect(() => loadConfig({ ...prod, RUNNER_PHONES_ON_TRIAL: value })).toThrow('RUNNER_PHONES_ON_TRIAL')
    }
    expect(loadConfig({ RUNNER_PHONES_ON_TRIAL: '' }).runners.phonesOnTrial).toBeNull()
    expect(() => loadConfig({ RUNNER_PHONES_ON_TRIAL: 'yes' })).toThrow('RUNNER_PHONES_ON_TRIAL')
  })

  test('RUNNER_ANTHROPIC_STANDIN: a made-up model on this computer, in development and test only', () => {
    for (const value of ['http://host.docker.internal:4120', 'http://127.0.0.1:4120']) {
      expect(loadConfig({ RUNNER_ANTHROPIC_STANDIN: value }).runners.anthropicStandIn).toBe(value)
      expect(() => loadConfig({ ...prod, RUNNER_ANTHROPIC_STANDIN: value })).toThrow('RUNNER_ANTHROPIC_STANDIN')
    }
    expect(loadConfig({ RUNNER_ANTHROPIC_STANDIN: '' }).runners.anthropicStandIn).toBeNull()
    for (const value of ['https://model.example.com', 'http://10.0.0.5:4120', '4120']) expect(() => loadConfig({ RUNNER_ANTHROPIC_STANDIN: value }), value).toThrow('RUNNER_ANTHROPIC_STANDIN')
  })

  test('RUNNER_LAYERS_URL and RUNNER_EXTENSION_STORE_URL: an https address without credentials; unset by default', () => {
    for (const [key, name] of [['RUNNER_LAYERS_URL', 'layersUrl'], ['RUNNER_EXTENSION_STORE_URL', 'extensionStoreUrl']] as const) {
      const read = (value: string) => loadConfig({ [key]: value }).runners[name]
      expect(read('https://mirror.example.com/layers/')).toBe('https://mirror.example.com/layers')
      expect(read('http://127.0.0.1:9000')).toBe('http://127.0.0.1:9000')
      expect(read(' ')).toBeNull()
      for (const wrong of ['mirror.example.com', 'ftp://mirror.example.com', 'https://mirror.example.com/?a=1', 'https://user:pw@mirror.example.com']) expect(problems({ [key]: wrong }).join('\n')).toContain(`${key}: must`)
    }
  })

  test('RUNNER_OTLP_ENDPOINT: an http(s) URL without credentials; unset by default', () => {
    expect(loadConfig({ RUNNER_OTLP_ENDPOINT: 'http://otel-collector:4318/' }).runners.otlpEndpoint).toBe('http://otel-collector:4318')
    expect(redactedConfig(loadConfig({ RUNNER_OTLP_ENDPOINT: 'http://otel-collector:4318' }))).toMatchObject({ runner_otlp_endpoint_set: true })
    expect(problems({ RUNNER_OTLP_ENDPOINT: 'otel-collector:4318' }).join('\n')).toContain('RUNNER_OTLP_ENDPOINT: ')
    expect(problems({ RUNNER_OTLP_ENDPOINT: 'grpc://otel:4317' }).join('\n')).toContain('RUNNER_OTLP_ENDPOINT: must be an http or https URL')
    expect(problems({ RUNNER_OTLP_ENDPOINT: 'https://user:pw@otel.example.com' }).join('\n')).toContain('RUNNER_OTLP_ENDPOINT: must not contain a user name or password')
    expect(JSON.stringify(redactedConfig(loadConfig({ RUNNER_OTLP_ENDPOINT: 'https://otel.example.com/v1?token=x' })))).not.toContain('token=x')
  })

  test('RUNNER_TLS_CA_FILE: a readable PEM certificate file, relative to the working folder; unset by default', () => {
    const ca = join(dir, 'runner-ca.pem')
    writeFileSync(ca, '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n')
    const notPem = join(dir, 'runner-ca.txt')
    writeFileSync(notPem, 'not a certificate')
    expect(loadConfig({ RUNNER_TLS_CA_FILE: ca }).runners.tlsCaFile).toBe(ca)
    expect(redactedConfig(loadConfig({ RUNNER_TLS_CA_FILE: ca }))).toMatchObject({ runner_tls_ca_file_set: true })
    expect(problems({ RUNNER_TLS_CA_FILE: notPem }).join('\n')).toContain(`RUNNER_TLS_CA_FILE: ${notPem} holds no PEM certificate`)
    expect(problems({ RUNNER_TLS_CA_FILE: 'certs/missing.pem' }).join('\n')).toContain(`RUNNER_TLS_CA_FILE: cannot read ${resolve(process.cwd(), 'certs/missing.pem')}`)
  })

  test('RUNNER_EGRESS_PRIVATE_ALLOW: host:port entries, never in production', () => {
    expect(loadConfig({ RUNNER_EGRESS_PRIVATE_ALLOW: ' fake-model.internal:8443 , 10.0.0.5:80,' }).runners.egressPrivateAllow).toEqual(['fake-model.internal:8443', '10.0.0.5:80'])
    expect(loadConfig({ ...prod, NEXGILE_ENV: 'staging', RUNNER_EGRESS_PRIVATE_ALLOW: 'fake-model.internal:8443' }).runners.egressPrivateAllow).toEqual(['fake-model.internal:8443'])
    expect(problems({ ...prod, RUNNER_EGRESS_PRIVATE_ALLOW: 'fake-model.internal:8443' }).join('\n')).toContain('RUNNER_EGRESS_PRIVATE_ALLOW: not allowed in production')
    for (const bad of ['fake-model.internal', 'fake-model.internal:0', 'fake-model.internal:70000', 'http://fake-model:80', '*.internal:443']) {
      expect([bad, problems({ RUNNER_EGRESS_PRIVATE_ALLOW: bad }).join('\n')]).toEqual([bad, expect.stringContaining('is not host:port')])
    }
  })

  test('every setting parses, and out-of-range values stop startup naming the variable', () => {
    const c = loadConfig({
      RUNNER_PROVIDER: ' fake ',
      RUNNER_IMAGE: 'registry.example.com:5000/team/runner:v1.2',
      RUNNER_START_TIMEOUT_SECONDS: '30',
      RUNNER_STOP_GRACE_SECONDS: '0',
      RUNNER_RECONCILE_INTERVAL_SECONDS: '5',
      RUNNER_MAX_RESTARTS: '0',
      RUNNER_ORPHAN_GRACE_SECONDS: '60',
      PLATFORM_DEFAULT_MAX_WORKSPACES: '100',
      PLATFORM_DEFAULT_MAX_RUNNING: '10',
      PLATFORM_MAX_RUNNING_RUNNERS: '2',
      RUNNER_MAX_TURN_MINUTES: '1',
      WORKSPACE_VOLUME_RETENTION_DAYS: '0',
    })
    expect(c.runners).toMatchObject({ provider: 'fake', image: 'registry.example.com:5000/team/runner:v1.2', startTimeoutSeconds: 30, stopGraceSeconds: 0, reconcileIntervalSeconds: 5, maxRestarts: 0, orphanGraceSeconds: 60, maxWorkspaces: 100, maxRunning: 10, maxRunningRunners: 2, maxTurnMinutes: 1, volumeRetentionDays: 0 })
    for (const [name, value] of [
      ['RUNNER_START_TIMEOUT_SECONDS', '0'],
      ['RUNNER_START_TIMEOUT_SECONDS', '3601'],
      ['RUNNER_STOP_GRACE_SECONDS', '601'],
      ['RUNNER_RECONCILE_INTERVAL_SECONDS', '0'],
      ['RUNNER_MAX_RESTARTS', '-1'],
      ['RUNNER_ORPHAN_GRACE_SECONDS', '59'],
      ['RUNNER_ORPHAN_GRACE_SECONDS', '604801'],
      ['PLATFORM_DEFAULT_MAX_WORKSPACES', '0'],
      ['PLATFORM_DEFAULT_MAX_RUNNING', 'many'],
      ['PLATFORM_MAX_RUNNING_RUNNERS', '0'],
      ['RUNNER_MAX_TURN_MINUTES', '0'],
      ['RUNNER_MAX_TURN_MINUTES', '1441'],
      ['WORKSPACE_VOLUME_RETENTION_DAYS', '1.5'],
    ] as const) {
      expect([name, value, problems({ [name]: value }).join('\n')]).toEqual([name, value, expect.stringContaining(name)])
    }
  })

  test('RUNNER_HOUR_PRICES_USD (MCH-1): a price for every size, or none at all', () => {
    expect(loadConfig({ RUNNER_HOUR_PRICES_USD: ' small:0.02, medium:0.04 ,large:0 ' }).runners.hourPrices).toEqual({ small: 0.02, medium: 0.04, large: 0 })
    expect(loadConfig({ RUNNER_HOUR_PRICES_USD: '' }).runners.hourPrices).toBeNull()
    for (const value of ['small:0.02', 'small:0.02,medium:0.04', 'small:0.02,medium:0.04,large:-1', 'small:0.02,medium:0.04,large:x', 'small:0.02,medium:0.04,large:', 'small:0.02,medium:0.04,large:1e9', 'small:0.02,medium:0.04,huge:1', 'small:0.02,medium:0.04,large:0.08,huge:1', 'small:0.02,small:0.03,medium:0.04,large:0.08', '0.02'])
      expect([value, problems({ RUNNER_HOUR_PRICES_USD: value }).join('\n')]).toEqual([value, expect.stringContaining('RUNNER_HOUR_PRICES_USD')])
  })

  test('PLATFORM_MAX_RUNNING_RUNNERS (OPS-13): 10 in development and test, required in staging and production', () => {
    const { PLATFORM_MAX_RUNNING_RUNNERS: _set, ...without } = BASE
    expect(load({ ...without }).runners.maxRunningRunners).toBe(10)
    expect(load({ ...without, NEXGILE_ENV: 'test' }).runners.maxRunningRunners).toBe(10)
    for (const env of ['staging', 'production']) {
      expect(problems({ ...prod, NEXGILE_ENV: env }, without)).toContain(
        `PLATFORM_MAX_RUNNING_RUNNERS: must be set in ${env} (the most runners the environment may run at once; docs/cloud/capacity-and-cost.md)`,
      )
      expect(loadConfig({ ...prod, NEXGILE_ENV: env, PLATFORM_MAX_RUNNING_RUNNERS: '250' }).runners.maxRunningRunners).toBe(250)
    }
  })

  test('PLATFORM_ABUSE_SOURCE (OPS-13): docker beside the docker provider, fake in test, none where real customers run', () => {
    expect(loadConfig({}).abuse.source).toBe('docker')
    expect(loadConfig({ RUNNER_PROVIDER: 'fake' }).abuse.source).toBe('fake')
    expect(loadConfig({ NEXGILE_ENV: 'test' }).abuse.source).toBe('fake')
    expect(loadConfig({ PLATFORM_ABUSE_SOURCE: ' fake ' }).abuse.source).toBe('fake')
    expect(loadConfig({ PLATFORM_ABUSE_SOURCE: 'none' }).abuse.source).toBeNull()
    expect(redactedConfig(loadConfig({ PLATFORM_ABUSE_SOURCE: 'none' }))).toMatchObject({ abuse_source: null })
    expect(problems({ PLATFORM_ABUSE_SOURCE: 'falco' }).join('\n')).toContain('PLATFORM_ABUSE_SOURCE: "falco" is not an abuse source (one of docker, fake or none')
    for (const env of ['staging', 'production']) {
      expect(loadConfig({ ...prod, NEXGILE_ENV: env }).abuse.source).toBeNull()
      expect(loadConfig({ ...prod, NEXGILE_ENV: env, PLATFORM_ABUSE_SOURCE: 'none' }).abuse.source).toBeNull()
      for (const name of ['docker', 'fake']) {
        expect(problems({ ...prod, NEXGILE_ENV: env, PLATFORM_ABUSE_SOURCE: name }).join('\n')).toContain(`PLATFORM_ABUSE_SOURCE: ${name} is for development and test only and is not allowed in ${env}`)
      }
    }
  })

  test('an unknown provider and a bad image reference stop startup; fake is refused in staging and production', () => {
    expect(problems({ RUNNER_PROVIDER: 'nomad' }).join('\n')).toContain('RUNNER_PROVIDER: "nomad" is not a runner provider (one of fake, docker, kubernetes')
    for (const image of ['Nexgile/Runner:dev', 'runner:dev with space', 'runner@sha256:short', 'https://registry.example.com/runner']) expect(problems({ RUNNER_IMAGE: image }).join('\n')).toContain('RUNNER_IMAGE: must be an image reference')
    // Empty counts as unset, as for every variable.
    expect(loadConfig({ RUNNER_IMAGE: '' }).runners.image).toBe('nexgile/cloud-runner:dev')
    expect(problems({ ...prod, RUNNER_PROVIDER: 'fake' }).join('\n')).toContain('RUNNER_PROVIDER: fake runs no runner and is not allowed in production')
    expect(problems({ ...prod, NEXGILE_ENV: 'staging', RUNNER_PROVIDER: 'fake' }).join('\n')).toContain('not allowed in staging')
  })

  test('a tag is enough without a provider or outside staging and production; the digest form parses everywhere', () => {
    expect(loadConfig({ ...prod, RUNNER_IMAGE: 'nexgile/cloud-runner:v1' }).runners.image).toBe('nexgile/cloud-runner:v1')
    expect(loadConfig({ RUNNER_IMAGE: digest }).runners.image).toBe(digest)
    expect(loadConfig({ ...prod, RUNNER_IMAGE: digest }).runners.image).toBe(digest)
  })
})

describe('kubernetes runner settings (OPS-11 M2)', () => {
  const prod = { NEXGILE_ENV: 'production', PLATFORM_PUBLIC_URL: 'https://app.example.com', PLATFORM_METRICS_TOKEN: 'm'.repeat(32) }
  const k8sDir = join(dir, 'k8s')
  mkdirSync(k8sDir, { recursive: true })
  const write = (name: string, text: string) => {
    const file = join(k8sDir, name)
    writeFileSync(file, text)
    return file
  }
  const ca = createRunnerCa({ commonName: 'Nexgile runner CA (config test)' })
  const other = createRunnerCa({ commonName: 'another CA' })
  const expired = createRunnerCa({ commonName: 'expired CA', notBefore: new Date(Date.now() - 2 * 86_400_000), notAfter: new Date(Date.now() - 86_400_000) })
  const notCa = createRunnerCa({ commonName: 'not a CA', ca: false, keyUsage: [0] })
  const caCert = write('ca.pem', ca.certPem)
  const caKey = write('ca-key.pem', ca.keyPem)
  const otherKey = write('other-key.pem', other.keyPem)
  const expiredCert = write('expired.pem', expired.certPem)
  const expiredKey = write('expired-key.pem', expired.keyPem)
  const notCaCert = write('not-ca.pem', notCa.certPem)
  const notCaKey = write('not-ca-key.pem', notCa.keyPem)
  const apiToken = write('api-token', 'eyJhbGciOiJSUzI1NiJ9.api-token-for-config-test\n')
  const apiCa = write('api-ca.pem', other.certPem)
  const emptyToken = write('empty-token', '\n')
  const image = `localhost:5001/nexgile/cloud-runner@sha256:${'b'.repeat(64)}`
  /** A local cluster (kind): in-cluster, runc, a plain http platform URL. */
  const local = {
    RUNNER_PROVIDER: 'kubernetes',
    RUNNER_IMAGE: image,
    RUNNER_K8S_RUNTIME_CLASS: 'runc',
    RUNNER_K8S_PLATFORM_URL: 'http://platform-api.nexgile-platform-api.svc.cluster.local:8081',
    RUNNER_TLS_CA_FILE: caCert,
    RUNNER_TLS_CA_KEY_FILE: caKey,
    KUBERNETES_SERVICE_HOST: '10.96.0.1',
    KUBERNETES_SERVICE_PORT: '443',
  }
  /** Production on aws (NEXGILE_CLOUD fills the provider and the runtime class once a setting is set). */
  const cloud = {
    ...prod,
    RUNNER_IMAGE: `123456789012.dkr.ecr.us-east-2.amazonaws.com/nexgile/cloud-runner@sha256:${'c'.repeat(64)}`,
    RUNNER_K8S_REGION: 'us-east-2',
    RUNNER_K8S_VOLUME_KEY_ID: TEST_KMS_ARN,
    RUNNER_K8S_PLATFORM_URL: 'https://platform-api.nexgile-platform-api.svc.cluster.local:8081',
    RUNNER_TLS_CA_FILE: caCert,
    RUNNER_TLS_CA_KEY_FILE: caKey,
    KUBERNETES_SERVICE_HOST: '172.20.0.1',
    KUBERNETES_SERVICE_PORT: '443',
  }

  test('a local cluster: every default, in-cluster, the startup line shows the binding and no key', () => {
    const c = loadConfig(local)
    expect(c.runners.provider).toBe('kubernetes')
    expect(c.runners.runtimeClass).toBe('runc')
    expect(c.runners.kubernetes).toEqual({
      apiUrl: null,
      apiTokenFile: null,
      apiCaFile: null,
      namespace: 'nexgile-runners',
      service: 'nexgile-runners',
      clusterDomain: 'cluster.local',
      storageClass: 'nexgile-runner-volumes',
      snapshotClass: 'nexgile-runner-volumes',
      volumeAccessMode: 'ReadWriteOncePod',
      reclaim: 'retain',
      region: 'local',
      volumeKeyId: 'local-unencrypted',
      platformUrl: 'http://platform-api.nexgile-platform-api.svc.cluster.local:8081',
      imageRepository: 'localhost:5001/nexgile/cloud-runner',
      userNamespaces: true,
      nodeProfiles: 'runtime-default',
      guestUserNamespaces: false,
      hostPool: { key: 'nexgile.com/host-pool', value: 'runners' },
      graphics: null,
      caCertFile: caCert,
      caKeyFile: caKey,
      runnerDomain: 'nexgile-runners.nexgile-runners.svc.cluster.local',
    })
    const shown = redactedConfig(c)
    expect(shown).toMatchObject({
      runner_provider: 'kubernetes',
      runner_k8s_api: 'in-cluster',
      runner_k8s_namespace: 'nexgile-runners',
      runner_k8s_region: 'local',
      runner_k8s_reclaim: 'retain',
      runner_k8s_host_pool: 'nexgile.com/host-pool=runners',
      runner_k8s_user_namespaces: true,
      runner_k8s_node_profiles: 'runtime-default',
      runner_k8s_guest_user_namespaces: false,
      // the weaker choices are named in the startup line (OPS-11 review)
      runner_k8s_weaker_isolation: ["the runtime's default seccomp and AppArmor profiles, not RUN-09's (RUNNER_K8S_NODE_PROFILES)"],
    })
    expect(JSON.stringify(shown)).not.toContain(ca.keyPem.split('\n')[1] as string)
    // the other providers' settings are not shown
    expect(shown).not.toHaveProperty('runner_docker_network')
  })

  test('each setting is read, checked and named when wrong', () => {
    const c = loadConfig({
      ...local,
      RUNNER_K8S_NAMESPACE: 'runners-a',
      RUNNER_K8S_SERVICE: 'runner-dns',
      RUNNER_K8S_CLUSTER_DOMAIN: 'corp.internal',
      RUNNER_K8S_STORAGE_CLASS: 'csi-hostpath-sc',
      RUNNER_K8S_SNAPSHOT_CLASS: 'csi-hostpath-snapclass',
      RUNNER_K8S_VOLUME_ACCESS_MODE: 'ReadWriteOnce',
      RUNNER_K8S_RECLAIM: 'delete',
      RUNNER_K8S_NODE_PROFILES: 'localhost',
      RUNNER_K8S_USER_NAMESPACES: 'off',
      RUNNER_K8S_HOST_POOL: 'none',
      RUNNER_K8S_REGION: 'kind-local',
    }).runners.kubernetes
    expect(c).toMatchObject({
      namespace: 'runners-a',
      service: 'runner-dns',
      clusterDomain: 'corp.internal',
      storageClass: 'csi-hostpath-sc',
      snapshotClass: 'csi-hostpath-snapclass',
      volumeAccessMode: 'ReadWriteOnce',
      reclaim: 'delete',
      nodeProfiles: 'localhost',
      userNamespaces: false,
      hostPool: null,
      region: 'kind-local',
      runnerDomain: 'runner-dns.runners-a.svc.corp.internal',
    })
    const weaker = (env: Record<string, string>) => redactedConfig(loadConfig({ ...local, ...env })).runner_k8s_weaker_isolation
    expect(weaker({ RUNNER_K8S_NODE_PROFILES: 'localhost', RUNNER_K8S_USER_NAMESPACES: 'on' })).toEqual([])
    expect(weaker({ RUNNER_K8S_NODE_PROFILES: 'localhost', RUNNER_K8S_USER_NAMESPACES: 'off' })).toEqual(['user namespaces off (RUNNER_K8S_USER_NAMESPACES)'])
    expect(weaker({ RUNNER_K8S_NODE_PROFILES: 'runtime-default', RUNNER_K8S_USER_NAMESPACES: 'off' })).toHaveLength(2)
    // A guest kernel's user namespaces (AWS's Nitro Sandbox, #437): off unless asked for, and named in the startup line.
    expect(loadConfig({ ...local }).runners.kubernetes?.guestUserNamespaces).toBe(false)
    const guest = { RUNNER_K8S_RUNTIME_CLASS: 'isolated-sandbox', RUNNER_K8S_USER_NAMESPACES: 'off', RUNNER_K8S_GUEST_USER_NAMESPACES: 'on' }
    expect(loadConfig({ ...local, ...guest }).runners.kubernetes).toMatchObject({ guestUserNamespaces: true, userNamespaces: false, nodeProfiles: 'runtime-default' })
    expect(redactedConfig(loadConfig({ ...local, ...guest }))).toMatchObject({ runner_k8s_guest_user_namespaces: true })
    expect(weaker(guest)).toEqual([
      'user namespaces off (RUNNER_K8S_USER_NAMESPACES)',
      "no seccomp profile on the runner's container in its guest kernel, not RUN-09's (RUNNER_K8S_GUEST_USER_NAMESPACES)",
      "a privileged init container sets the pod's guest kernel (RUNNER_K8S_GUEST_USER_NAMESPACES)",
    ])
    expect(loadConfig({ ...local, ...guest, RUNNER_K8S_GUEST_USER_NAMESPACES: 'off' }).runners.kubernetes?.guestUserNamespaces).toBe(false)
    expect(loadConfig({ ...local, RUNNER_K8S_HOST_POOL: 'example.com/pool=gpu-free' }).runners.kubernetes?.hostPool).toEqual({ key: 'example.com/pool', value: 'gpu-free' })
    const refused: Array<[Record<string, string>, string]> = [
      [{ RUNNER_K8S_NAMESPACE: 'Runners_A' }, 'RUNNER_K8S_NAMESPACE: "Runners_A" is not a namespace name'],
      [{ RUNNER_K8S_SERVICE: 'a'.repeat(64) }, 'RUNNER_K8S_SERVICE: '],
      [{ RUNNER_K8S_CLUSTER_DOMAIN: 'cluster..local' }, 'RUNNER_K8S_CLUSTER_DOMAIN: "cluster..local" is not a DNS domain'],
      [{ RUNNER_K8S_STORAGE_CLASS: 'gp3 encrypted' }, 'RUNNER_K8S_STORAGE_CLASS: '],
      [{ RUNNER_K8S_VOLUME_ACCESS_MODE: 'ReadWriteMany' }, 'RUNNER_K8S_VOLUME_ACCESS_MODE: "ReadWriteMany" is not ReadWriteOncePod or ReadWriteOnce'],
      [{ RUNNER_K8S_RECLAIM: 'keep' }, 'RUNNER_K8S_RECLAIM: "keep" is not retain or delete'],
      [{ RUNNER_K8S_NODE_PROFILES: 'unconfined' }, 'RUNNER_K8S_NODE_PROFILES: "unconfined" is not runtime-default or localhost'],
      [{ RUNNER_K8S_USER_NAMESPACES: 'maybe' }, 'RUNNER_K8S_USER_NAMESPACES: must be on or off'],
      [{ RUNNER_K8S_GUEST_USER_NAMESPACES: 'maybe' }, 'RUNNER_K8S_GUEST_USER_NAMESPACES: must be on or off'],
      // its init container is privileged: only in the class whose pods have a guest kernel of their own
      [{ RUNNER_K8S_GUEST_USER_NAMESPACES: 'on', RUNNER_K8S_USER_NAMESPACES: 'off' }, 'RUNNER_K8S_GUEST_USER_NAMESPACES: only with RUNNER_K8S_RUNTIME_CLASS=isolated-sandbox'],
      [{ RUNNER_K8S_GUEST_USER_NAMESPACES: 'on', RUNNER_K8S_USER_NAMESPACES: 'off', RUNNER_K8S_RUNTIME_CLASS: 'kata-vm-isolation' }, 'RUNNER_K8S_GUEST_USER_NAMESPACES: only with RUNNER_K8S_RUNTIME_CLASS=isolated-sandbox'],
      [{ RUNNER_K8S_GUEST_USER_NAMESPACES: 'on', RUNNER_K8S_USER_NAMESPACES: 'on', RUNNER_K8S_RUNTIME_CLASS: 'isolated-sandbox' }, 'RUNNER_K8S_GUEST_USER_NAMESPACES: not with RUNNER_K8S_USER_NAMESPACES=on'],
      [{ RUNNER_K8S_GUEST_USER_NAMESPACES: 'on', RUNNER_K8S_USER_NAMESPACES: 'off', RUNNER_K8S_RUNTIME_CLASS: 'isolated-sandbox', RUNNER_K8S_NODE_PROFILES: 'localhost' }, 'RUNNER_K8S_GUEST_USER_NAMESPACES: not with RUNNER_K8S_NODE_PROFILES=localhost'],
      [{ RUNNER_K8S_HOST_POOL: 'runners' }, 'RUNNER_K8S_HOST_POOL: must be key=value'],
      [{ RUNNER_K8S_HOST_POOL: 'pool=bad value' }, 'RUNNER_K8S_HOST_POOL: must be key=value'],
      [{ RUNNER_K8S_GPU_RESOURCE: 'nvidia.com/gpu', RUNNER_K8S_GPU_POOL: 'none' }, 'RUNNER_K8S_GPU_RESOURCE, RUNNER_K8S_GPU_POOL: only with RUNNER_K8S_GPU_CARD'],
      [{ RUNNER_K8S_GPU_CARD: 'NVIDIA L4' }, 'RUNNER_K8S_GPU_CARD: must be the name of the card and its memory in GiB'],
      [{ RUNNER_K8S_GPU_CARD: 'NVIDIA L4, 0' }, 'RUNNER_K8S_GPU_CARD: must be'],
      [{ RUNNER_K8S_GPU_CARD: 'X, 8', RUNNER_K8S_GPU_RESOURCE: 'gpu' }, 'RUNNER_K8S_GPU_RESOURCE: must be the name of a resource'],
      [{ RUNNER_K8S_GPU_CARD: 'X, 8', RUNNER_K8S_GPU_POOL: 'gpu' }, 'RUNNER_K8S_GPU_POOL: must be key=value'],
      [{ RUNNER_K8S_GPU_CARD: 'X, 8', RUNNER_K8S_GPU_RUNTIME_CLASS: 'G Visor' }, 'RUNNER_K8S_GPU_RUNTIME_CLASS: is not'],
      [{ RUNNER_K8S_GPU_CARD: 'X, 8', RUNNER_K8S_GPU_LIBRARIES_IMAGE: 'acme/cuda:13' }, 'RUNNER_K8S_GPU_LIBRARIES_IMAGE: must be an image by its digest'],
      [{ RUNNER_K8S_GPU_CARD: 'X, 8', RUNNER_K8S_GPU_LIBRARIES_FOLDER: '/usr/local/cuda' }, 'RUNNER_K8S_GPU_LIBRARIES_FOLDER: must be a folder of'],
      [{ RUNNER_K8S_REGION: 'US East' }, 'RUNNER_K8S_REGION: must be a region name'],
      [{ RUNNER_K8S_VOLUME_KEY_ID: 'key with spaces' }, 'RUNNER_K8S_VOLUME_KEY_ID: must be printable ASCII without spaces'],
      [{ RUNNER_K8S_PLATFORM_URL: 'ftp://platform-api:8081' }, 'RUNNER_K8S_PLATFORM_URL: must be an http or https URL'],
      [{ RUNNER_K8S_PLATFORM_URL: 'https://user:pw@platform-api:8081' }, 'RUNNER_K8S_PLATFORM_URL: must not contain a user name, password, query or fragment'],
      [{ RUNNER_K8S_PLATFORM_URL: 'not a url' }, 'RUNNER_K8S_PLATFORM_URL: not a valid URL'],
      [{ RUNNER_K8S_IMAGE_REPOSITORY: 'localhost:5001/nexgile/other-runner' }, 'RUNNER_IMAGE: must be an image of RUNNER_K8S_IMAGE_REPOSITORY'],
      [{ RUNNER_K8S_IMAGE_REPOSITORY: 'localhost:5001/nexgile/cloud-runner:dev' }, 'RUNNER_K8S_IMAGE_REPOSITORY: "localhost:5001/nexgile/cloud-runner:dev" is not a repository'],
      [{ RUNNER_K8S_RUNTIME_CLASS: 'Kata' }, 'RUNNER_K8S_RUNTIME_CLASS: "Kata" is not a Kubernetes runtime class name'],
    ]
    for (const [env, message] of refused) expect(problems({ ...local, ...env }).join('\n')).toContain(message)
  })

  test('nodes with graphics cards (MCH-10): none unless one is named', () => {
    const graphics = (env: Record<string, string>) => loadConfig({ ...local, ...env }).runners.kubernetes?.graphics
    expect(graphics({})).toBeNull()
    expect(graphics({ RUNNER_K8S_GPU_CARD: 'NVIDIA RTX PRO 6000, Server Edition , 96' })).toEqual({
      card: { name: 'NVIDIA RTX PRO 6000, Server Edition', memoryMiB: 98_304 }, resource: 'nvidia.com/gpu', pool: { key: 'nexgile.com/host-pool', value: 'runners-gpu' }, runtimeClass: null, libraries: null,
    })
    const image = `registry.example/acme/cuda@sha256:${'ab'.repeat(32)}`
    expect(graphics({ RUNNER_K8S_GPU_CARD: 'AMD Instinct MI300X, 192', RUNNER_K8S_GPU_RESOURCE: 'amd.com/gpu', RUNNER_K8S_GPU_POOL: 'none', RUNNER_K8S_GPU_RUNTIME_CLASS: 'gvisor', RUNNER_K8S_GPU_LIBRARIES_IMAGE: image, RUNNER_K8S_GPU_LIBRARIES_FOLDER: '/opt/rocm/' })).toEqual({
      card: { name: 'AMD Instinct MI300X', memoryMiB: 196_608 }, resource: 'amd.com/gpu', pool: null, runtimeClass: 'gvisor', libraries: { image, folder: 'opt/rocm' },
    })
    expect(redactedConfig(loadConfig({ ...local, RUNNER_K8S_GPU_CARD: 'NVIDIA L4, 24' }))).toMatchObject({ runner_k8s_gpu_card: 'NVIDIA L4' })
    // the runners' own runtime is no other one
    const own = loadConfig(local).runners.runtimeClass!
    expect(graphics({ RUNNER_K8S_GPU_CARD: 'NVIDIA L4, 24', RUNNER_K8S_GPU_RUNTIME_CLASS: own })?.runtimeClass).toBeNull()
  })

  test('what the provider needs is required, each named: the runtime class, the API, the platform URL, a digest, the CA', () => {
    const p = problems({ RUNNER_PROVIDER: 'kubernetes' }).join('\n')
    for (const message of [
      'RUNNER_K8S_RUNTIME_CLASS: required with RUNNER_PROVIDER=kubernetes',
      'RUNNER_K8S_API: in-cluster needs KUBERNETES_SERVICE_HOST and KUBERNETES_SERVICE_PORT',
      'RUNNER_K8S_PLATFORM_URL: required with RUNNER_PROVIDER=kubernetes',
      'RUNNER_IMAGE: must be pinned by digest (…@sha256:<64 hex>) with RUNNER_PROVIDER=kubernetes',
      'RUNNER_TLS_CA_FILE: required with RUNNER_PROVIDER=kubernetes',
      'RUNNER_TLS_CA_KEY_FILE: required with RUNNER_PROVIDER=kubernetes',
    ]) {
      expect(p).toContain(message)
    }
    // a tag is refused in development too: the binding runs images by digest only
    expect(problems({ ...local, RUNNER_IMAGE: 'localhost:5001/nexgile/cloud-runner:dev' }).join('\n')).toContain('RUNNER_IMAGE: must be pinned by digest')
    expect(problems({ ...local, RUNNER_TLS_CA_KEY_FILE: join(k8sDir, 'missing.pem') }).join('\n')).toContain(`RUNNER_TLS_CA_KEY_FILE: cannot read ${join(k8sDir, 'missing.pem')}`)
    // the pod security profile comes from RUN-09's folder, as for docker
    const emptyDir = join(dir, 'no-profile')
    mkdirSync(emptyDir, { recursive: true })
    expect(problems({ ...local, RUNNER_DOCKER_SECURITY_DIR: emptyDir }).join('\n')).toContain(`RUNNER_DOCKER_SECURITY_DIR (${emptyDir}) has no readable profile.json`)
  })

  test('an API server by URL: https only, with its token and CA files; in-cluster takes neither file', () => {
    const outside = { ...local, RUNNER_K8S_API: 'https://127.0.0.1:6443/', RUNNER_K8S_API_TOKEN_FILE: apiToken, RUNNER_K8S_API_CA_FILE: apiCa, KUBERNETES_SERVICE_HOST: '', KUBERNETES_SERVICE_PORT: '' }
    expect(loadConfig(outside).runners.kubernetes).toMatchObject({ apiUrl: 'https://127.0.0.1:6443', apiTokenFile: apiToken, apiCaFile: apiCa })
    expect(redactedConfig(loadConfig(outside))).toMatchObject({ runner_k8s_api: 'https://127.0.0.1:6443' })
    // neither the token nor the API's CA reaches the startup line
    expect(JSON.stringify(redactedConfig(loadConfig(outside)))).not.toContain('api-token-for-config-test')
    const refused: Array<[Record<string, string>, string]> = [
      [{ RUNNER_K8S_API: 'http://127.0.0.1:6443' }, 'RUNNER_K8S_API: must be in-cluster or an https URL (TLS to the API server is always verified)'],
      [{ RUNNER_K8S_API: 'https://admin:pw@127.0.0.1:6443' }, 'RUNNER_K8S_API: must not contain a user name, password, query or fragment'],
      [{ RUNNER_K8S_API: 'kind' }, 'RUNNER_K8S_API: must be in-cluster or an https URL'],
      [{ RUNNER_K8S_API_TOKEN_FILE: '' }, 'RUNNER_K8S_API_TOKEN_FILE: required with RUNNER_K8S_API set to a URL'],
      [{ RUNNER_K8S_API_CA_FILE: '' }, 'RUNNER_K8S_API_CA_FILE: required with RUNNER_K8S_API set to a URL'],
      [{ RUNNER_K8S_API_TOKEN_FILE: emptyToken }, `RUNNER_K8S_API_TOKEN_FILE: ${emptyToken} is empty`],
      [{ RUNNER_K8S_API_CA_FILE: apiToken }, `RUNNER_K8S_API_CA_FILE: ${apiToken} holds no PEM certificate`],
    ]
    for (const [env, message] of refused) {
      const p = problems({ ...outside, ...env }).join('\n')
      expect(p).toContain(message)
      expect(p).not.toContain('api-token-for-config-test')
    }
    expect(problems({ ...local, RUNNER_K8S_API_TOKEN_FILE: apiToken }).join('\n')).toContain('RUNNER_K8S_API_TOKEN_FILE and RUNNER_K8S_API_CA_FILE: only with RUNNER_K8S_API set to a URL')
  })

  test('the runner CA: its certificate and key must match, and it must be a valid CA; no key material in the message', () => {
    const cases: Array<[Record<string, string>, string]> = [
      [{ RUNNER_TLS_CA_KEY_FILE: otherKey }, 'RUNNER_TLS_CA_FILE and RUNNER_TLS_CA_KEY_FILE: '],
      [{ RUNNER_TLS_CA_FILE: expiredCert, RUNNER_TLS_CA_KEY_FILE: expiredKey }, 'RUNNER_TLS_CA_FILE and RUNNER_TLS_CA_KEY_FILE: '],
      [{ RUNNER_TLS_CA_FILE: notCaCert, RUNNER_TLS_CA_KEY_FILE: notCaKey }, 'RUNNER_TLS_CA_FILE and RUNNER_TLS_CA_KEY_FILE: '],
    ]
    const messages = new Set<string>()
    for (const [env, message] of cases) {
      const p = problems({ ...local, ...env }).join('\n')
      expect(p).toContain(message)
      messages.add(p)
      for (const pair of [ca, other, expired, notCa]) {
        for (const line of pair.keyPem.split('\n').filter((l) => l && !l.startsWith('-----'))) expect(p).not.toContain(line)
      }
    }
    // three different refusals, each saying what is wrong
    expect(messages.size).toBe(3)
  })

  test('staging and production: a sandboxed runtime class, a region, a cloud key id, a host pool and https', () => {
    for (const env of ['staging', 'production']) {
      const base = { ...cloud, NEXGILE_ENV: env }
      const c = loadConfig(base)
      expect(c.runners.provider).toBe('kubernetes')
      expect(c.runners.runtimeClass).toBe('isolated-sandbox')
      // user namespaces are off on the clouds by default: the sandboxed runtime is the boundary there
      expect(c.runners.kubernetes).toMatchObject({ region: 'us-east-2', volumeKeyId: TEST_KMS_ARN, userNamespaces: false, hostPool: { key: 'nexgile.com/host-pool', value: 'runners' } })
      for (const unsandboxed of ['runc', 'crun']) {
        expect(problems({ ...base, RUNNER_K8S_RUNTIME_CLASS: unsandboxed }).join('\n')).toContain(`RUNNER_K8S_RUNTIME_CLASS: ${unsandboxed} runs a runner on the node's own kernel and is for a local cluster only, not ${env}`)
      }
      const { RUNNER_K8S_REGION: _r, RUNNER_K8S_VOLUME_KEY_ID: _k, ...noRegion } = base
      const p = problems({ ...noRegion, RUNNER_PROVIDER: 'kubernetes' }).join('\n')
      expect(p).toContain(`RUNNER_K8S_REGION: required with RUNNER_PROVIDER=kubernetes in ${env}`)
      expect(p).toContain(`RUNNER_K8S_VOLUME_KEY_ID: required with RUNNER_PROVIDER=kubernetes in ${env}`)
      expect(problems({ ...base, RUNNER_K8S_VOLUME_KEY_ID: 'alias/runner-volumes' }).join('\n')).toContain('RUNNER_K8S_VOLUME_KEY_ID: not a aws-kms key id')
      expect(problems({ ...base, RUNNER_K8S_HOST_POOL: 'none' }).join('\n')).toContain(`RUNNER_K8S_HOST_POOL: none is for development and test only; in ${env}`)
      expect(problems({ ...base, RUNNER_K8S_GPU_CARD: 'X, 8', RUNNER_K8S_GPU_POOL: 'none', RUNNER_K8S_GPU_RUNTIME_CLASS: 'runc' }).filter((line) => line.startsWith('RUNNER_K8S_GPU'))).toHaveLength(2)
      expect(problems({ ...base, RUNNER_K8S_PLATFORM_URL: 'http://platform-api:8081' }).join('\n')).toContain(`RUNNER_K8S_PLATFORM_URL: must be https in ${env}`)
      expect(problems({ ...base, RUNNER_IMAGE: '123456789012.dkr.ecr.us-east-2.amazonaws.com/nexgile/cloud-runner:v1' }).join('\n')).toContain(`RUNNER_IMAGE: must be pinned by digest (…@sha256:<64 hex>) in ${env}`)
    }
  })

  test("NEXGILE_CLOUD's kubernetes default: pending until one of its settings is set, then required in full", () => {
    // nothing set: the provider waits and the startup line says so (PLT-19's behaviour, kept)
    const { RUNNER_K8S_REGION: _r, RUNNER_K8S_VOLUME_KEY_ID: _k, RUNNER_K8S_PLATFORM_URL: _u, RUNNER_TLS_CA_KEY_FILE: _ck, ...unconfigured } = cloud
    const waiting = loadConfig(unconfigured)
    expect([waiting.runners.provider, waiting.runners.pendingProvider, waiting.runners.kubernetes]).toEqual([null, 'kubernetes', null])
    // any one of them asks for the provider, and startup names what it still lacks
    const p = problems({ ...unconfigured, RUNNER_K8S_NAMESPACE: 'nexgile-runners' }).join('\n')
    expect(p).toContain('RUNNER_K8S_PLATFORM_URL: required with RUNNER_PROVIDER=kubernetes')
    expect(p).toContain('RUNNER_TLS_CA_KEY_FILE: required with RUNNER_PROVIDER=kubernetes')
    expect(p).toContain('RUNNER_K8S_REGION: required with RUNNER_PROVIDER=kubernetes in production')
    // an explicit provider still wins over the default
    expect(problems({ ...cloud, RUNNER_PROVIDER: 'docker' }).join('\n')).toContain('RUNNER_PROVIDER: docker is for development and test only')
  })

  test('BACKUP_REGION: refused with kubernetes volume snapshots (a cluster makes no cross-region copies); snapshots alone are fine', () => {
    expect(loadConfig({ ...local, BACKUP_VOLUME_SNAPSHOTS: 'on' }).backups).toEqual({ volumeSnapshots: true, region: null })
    expect(problems({ ...local, BACKUP_VOLUME_SNAPSHOTS: 'on', BACKUP_REGION: 'eu-central-1' }).join('\n')).toContain("BACKUP_REGION: a cluster's VolumeSnapshots stay in its region")
  })
})

describe('fly-machines runner settings (ADR 0015)', () => {
  const flyDir = join(dir, 'fly')
  mkdirSync(flyDir, { recursive: true })
  const write = (name: string, text: string) => {
    const file = join(flyDir, name)
    writeFileSync(file, text)
    return file
  }
  const ca = createRunnerCa({ commonName: 'Nexgile runner CA (fly config test)' })
  const other = createRunnerCa({ commonName: 'another CA' })
  const caCert = write('ca.pem', ca.certPem)
  const caKey = write('ca-key.pem', ca.keyPem)
  const otherKey = write('other-key.pem', other.keyPem)
  const token = write('runners-token', 'FlyV1 fm2_runners-token-for-config-test\n')
  const egressToken = write('egress-token', 'FlyV1 fm2_egress-token-for-config-test\n')
  const emptyToken = write('empty-token', '\n')
  const twoLines = write('two-lines', 'one\ntwo\n')
  const image = `registry.fly.io/nexgile-staging-runners@sha256:${'d'.repeat(64)}`
  /** Staging on Fly.io: NEXGILE_CLOUD=fly names the provider once one of its settings is set. */
  const staging = {
    NEXGILE_ENV: 'staging',
    NEXGILE_CLOUD: 'fly',
    PLATFORM_PUBLIC_URL: 'https://app.staging.example.com',
    PLATFORM_METRICS_TOKEN: 'm'.repeat(32),
    PLATFORM_EDGE_SECRET: 'e'.repeat(32),
    RUNNER_IMAGE: image,
    RUNNER_FLY_API_TOKEN_FILE: token,
    RUNNER_FLY_APP: 'nexgile-staging-runners',
    RUNNER_FLY_EGRESS_APP: 'nexgile-staging-egress',
    RUNNER_FLY_REGION: 'iad',
    RUNNER_FLY_PLATFORM_URL: 'https://nexgile-staging-api.internal:8081',
    RUNNER_TLS_CA_FILE: caCert,
    RUNNER_TLS_CA_KEY_FILE: caKey,
  }
  const raw = (env: Record<string, string>) => loadRaw({ ...BASE, ...env })
  const rawProblems = (env: Record<string, string>): string => {
    try {
      raw(env)
    } catch (err) {
      return [...(err as ConfigError).problems].join('\n')
    }
    return ''
  }

  test("NEXGILE_CLOUD=fly's default: pending until one of its settings is set, then the provider with every default", () => {
    const { RUNNER_FLY_API_TOKEN_FILE: _t, RUNNER_FLY_APP: _a, RUNNER_FLY_EGRESS_APP: _e, RUNNER_FLY_REGION: _r, RUNNER_FLY_PLATFORM_URL: _u, RUNNER_TLS_CA_KEY_FILE: _k, ...unconfigured } = staging
    const waiting = raw(unconfigured)
    expect([waiting.runners.provider, waiting.runners.pendingProvider, waiting.runners.fly]).toEqual([null, 'fly-machines', null])

    const c = raw(staging)
    expect([c.runners.provider, c.runners.pendingProvider, c.runners.kubernetes, c.runners.runtimeClass]).toEqual(['fly-machines', null, null, null])
    expect(c.runners.fly).toEqual({
      apiUrl: 'https://api.machines.dev',
      tokenFile: token,
      egressTokenFile: token,
      runnersApp: 'nexgile-staging-runners',
      egressApp: 'nexgile-staging-egress',
      region: 'iad',
      platformUrl: 'https://nexgile-staging-api.internal:8081',
      platformAddresses: null,
      scope: null,
      imageRepository: 'registry.fly.io/nexgile-staging-runners',
      egressImageRepository: null,
      caCertFile: caCert,
      caKeyFile: caKey,
    })
    // the startup line names the apps and never a token or a key
    const shown = JSON.stringify(redactedConfig(c))
    expect(redactedConfig(c)).toMatchObject({ runner_provider: 'fly-machines', runner_provider_pending: null, runner_fly_app: 'nexgile-staging-runners', runner_fly_egress_app: 'nexgile-staging-egress', runner_fly_region: 'iad', runner_fly_platform_url: 'https://nexgile-staging-api.internal:8081' })
    for (const secret of ['fm2_runners-token-for-config-test', ca.keyPem.split('\n')[1]!]) expect(shown).not.toContain(secret)
  })

  test("a developer's machine: its scope, the relay's address in place of a lookup, and the proxy it dials its runners through; staging takes the scope only", () => {
    const dev = {
      ...staging,
      NEXGILE_ENV: 'development',
      RUNNER_PROVIDER: 'fly-machines',
      RUNNER_FLY_PLATFORM_URL: 'https://p-d1a2b3c4.nexgile-dev.internal:8081',
      RUNNER_FLY_PLATFORM_ADDRESSES: 'fdaa:0:1:a7b:1::2, fdaa:0:1:a7b:1::3',
      RUNNER_FLY_SCOPE: 'd1a2b3c4',
      RUNNER_DIAL_PROXY: 'http://127.0.0.1:4107',
    }
    const c = raw(dev)
    expect([c.runners.provider, c.runners.fly?.scope, c.runners.fly?.platformAddresses, c.runners.dialProxy]).toEqual(['fly-machines', 'd1a2b3c4', ['fdaa:0:1:a7b:1::2', 'fdaa:0:1:a7b:1::3'], 'http://127.0.0.1:4107'])
    expect(redactedConfig(c)).toMatchObject({ runner_fly_scope: 'd1a2b3c4' })
    // staging: a scope is a name on its Machines; the two others are a developer's machine's only
    const s = raw({ ...staging, RUNNER_FLY_SCOPE: 'blue' })
    expect([s.runners.fly?.scope, s.runners.fly?.platformAddresses, s.runners.dialProxy]).toEqual(['blue', null, null])
    const cases: Array<[Record<string, string>, string]> = [
      [{ ...staging, RUNNER_FLY_PLATFORM_ADDRESSES: 'fdaa:0:1:a7b:1::2' }, 'RUNNER_FLY_PLATFORM_ADDRESSES: not in staging'],
      [{ ...staging, RUNNER_DIAL_PROXY: 'http://127.0.0.1:4107' }, 'RUNNER_DIAL_PROXY: not in staging'],
      [{ ...dev, RUNNER_FLY_PLATFORM_ADDRESSES: 'relay.internal' }, 'RUNNER_FLY_PLATFORM_ADDRESSES: one to eight IP addresses'],
      [{ ...dev, RUNNER_FLY_SCOPE: 'Not_A_Scope' }, 'RUNNER_FLY_SCOPE: 2 to 40 lower-case letters, digits and -'],
      [{ ...dev, RUNNER_DIAL_PROXY: 'http://proxy.example.com:8080' }, 'RUNNER_DIAL_PROXY: must be http://127.0.0.1:<port>'],
      [{ ...dev, RUNNER_DIAL_PROXY: 'https://127.0.0.1:4107' }, 'RUNNER_DIAL_PROXY: must be http://127.0.0.1:<port>'],
      [{ ...dev, RUNNER_DIAL_PROXY: 'http://127.0.0.1' }, 'RUNNER_DIAL_PROXY: must be http://127.0.0.1:<port>'],
    ]
    for (const [env, problem] of cases) expect(rawProblems(env)).toContain(problem)
  })

  test('one setting asks for the provider, and startup names everything it still lacks', () => {
    const p = rawProblems({ NEXGILE_ENV: 'staging', NEXGILE_CLOUD: 'fly', PLATFORM_PUBLIC_URL: 'https://app.staging.example.com', PLATFORM_METRICS_TOKEN: 'm'.repeat(32), PLATFORM_EDGE_SECRET: 'e'.repeat(32), RUNNER_FLY_REGION: 'iad' })
    for (const line of [
      'RUNNER_IMAGE: must be pinned by digest',
      'RUNNER_FLY_API_TOKEN_FILE: required with RUNNER_PROVIDER=fly-machines',
      'RUNNER_FLY_APP: required with RUNNER_PROVIDER=fly-machines',
      'RUNNER_FLY_EGRESS_APP: required with RUNNER_PROVIDER=fly-machines',
      'RUNNER_FLY_PLATFORM_URL: required with RUNNER_PROVIDER=fly-machines',
      'RUNNER_TLS_CA_FILE: required with RUNNER_PROVIDER=fly-machines',
      'RUNNER_TLS_CA_KEY_FILE: required with RUNNER_PROVIDER=fly-machines',
    ])
      expect(p).toContain(line)
  })

  test('each setting is checked, and a mistake is named by its setting', () => {
    const cases: Array<[Record<string, string>, string]> = [
      [{ RUNNER_IMAGE: 'registry.fly.io/nexgile-staging-runners:v1' }, 'RUNNER_IMAGE: must be pinned by digest'],
      [{ RUNNER_IMAGE: `registry.fly.io/another-app@sha256:${'d'.repeat(64)}`, RUNNER_FLY_IMAGE_REPOSITORY: 'registry.fly.io/nexgile-staging-runners' }, 'RUNNER_IMAGE: must be an image of RUNNER_FLY_IMAGE_REPOSITORY'],
      [{ RUNNER_FLY_IMAGE_REPOSITORY: 'registry.fly.io/nexgile-staging-runners:v1' }, 'RUNNER_FLY_IMAGE_REPOSITORY: "registry.fly.io/nexgile-staging-runners:v1" is not a repository'],
      [{ RUNNER_FLY_EGRESS_IMAGE_REPOSITORY: 'not a repository' }, 'RUNNER_FLY_EGRESS_IMAGE_REPOSITORY: "not a repository" is not a repository'],
      [{ RUNNER_FLY_API_URL: 'http://api.machines.dev' }, 'RUNNER_FLY_API_URL: must be an https URL'],
      [{ RUNNER_FLY_API_URL: 'https://user:pw@api.machines.dev' }, 'RUNNER_FLY_API_URL: must not contain a user name, password, query or fragment'],
      [{ RUNNER_FLY_API_URL: 'not a url' }, 'RUNNER_FLY_API_URL: not a valid URL'],
      [{ RUNNER_FLY_API_TOKEN_FILE: join(flyDir, 'missing') }, 'RUNNER_FLY_API_TOKEN_FILE: cannot read'],
      [{ RUNNER_FLY_API_TOKEN_FILE: emptyToken }, 'holds no token (one line)'],
      [{ RUNNER_FLY_EGRESS_API_TOKEN_FILE: twoLines }, 'RUNNER_FLY_EGRESS_API_TOKEN_FILE:'],
      [{ RUNNER_FLY_APP: 'Nexgile_Runners' }, 'RUNNER_FLY_APP: "Nexgile_Runners" is not a Fly.io app name'],
      [{ RUNNER_FLY_EGRESS_APP: 'nexgile-staging-runners' }, 'RUNNER_FLY_EGRESS_APP: must not be RUNNER_FLY_APP'],
      [{ RUNNER_FLY_REGION: 'us-east' }, 'RUNNER_FLY_REGION: "us-east" is not a Fly.io region code'],
      [{ RUNNER_FLY_PLATFORM_URL: 'http://nexgile-staging-api.internal:8081' }, 'RUNNER_FLY_PLATFORM_URL: must be https in staging'],
      [{ RUNNER_FLY_PLATFORM_URL: 'ftp://nexgile-staging-api.internal:8081' }, 'RUNNER_FLY_PLATFORM_URL: must be an http or https URL'],
      [{ RUNNER_FLY_PLATFORM_URL: 'https://nexgile-staging-api.internal:8081/?a=1' }, 'RUNNER_FLY_PLATFORM_URL: must not contain a user name, password, query or fragment'],
      [{ RUNNER_TLS_CA_KEY_FILE: otherKey }, 'RUNNER_TLS_CA_FILE and RUNNER_TLS_CA_KEY_FILE:'],
      [{ BACKUP_VOLUME_SNAPSHOTS: '1' }, 'BACKUP_VOLUME_SNAPSHOTS: the fly-machines provider has no named volume snapshots'],
    ]
    for (const [change, expected] of cases) expect(rawProblems({ ...staging, ...change })).toContain(expected)
    // a token file of its own for the gateways' app, and a repository of its own for their image
    const c = raw({ ...staging, RUNNER_FLY_EGRESS_API_TOKEN_FILE: egressToken, RUNNER_FLY_EGRESS_IMAGE_REPOSITORY: 'registry.fly.io/nexgile-staging-egress', RUNNER_FLY_API_URL: 'https://api.machines.dev/' })
    expect([c.runners.fly?.egressTokenFile, c.runners.fly?.egressImageRepository, c.runners.fly?.apiUrl]).toEqual([egressToken, 'registry.fly.io/nexgile-staging-egress', 'https://api.machines.dev'])
  })

  test('development may use plain http for the API and the platform URL; another cloud may ask for the provider by name', () => {
    const { NEXGILE_ENV: _e, NEXGILE_CLOUD: _c, PLATFORM_EDGE_SECRET: _s, PLATFORM_PUBLIC_URL: _p, PLATFORM_METRICS_TOKEN: _m, ...rest } = staging
    const c = raw({ ...rest, RUNNER_PROVIDER: 'fly-machines', RUNNER_FLY_API_URL: 'http://127.0.0.1:4280', RUNNER_FLY_PLATFORM_URL: 'http://127.0.0.1:8081' })
    expect([c.env, c.runners.provider, c.runners.fly?.apiUrl, c.runners.fly?.platformUrl]).toEqual(['development', 'fly-machines', 'http://127.0.0.1:4280', 'http://127.0.0.1:8081'])
  })

  test("staging's own file, infra/fly/staging/api/fly.toml, loads: every path it names is a file Fly.io writes from a secret", () => {
    const toml = Bun.TOML.parse(readFileSync(resolve(import.meta.dir, '../../../infra/fly/staging/api/fly.toml'), 'utf8')) as {
      env: Record<string, string>
      app: string
      files: Array<{ guest_path: string; secret_name: string }>
      http_service: unknown
      services?: unknown
    }
    const leaf = issueLeaf(loadRunnerCa(ca.certPem, ca.keyPem), { dnsName: 'nexgile-staging-api.internal', validHours: 24 }, Date.now())
    // What each secret of `[[files]]` holds on staging, by name (docs/cloud/fly.md, "Runners").
    const held: Record<string, string> = {
      PLATFORM_INTERNAL_TLS_CERT_B64: leaf.certPem,
      PLATFORM_INTERNAL_TLS_KEY_B64: leaf.keyPem,
      RUNNER_TLS_CA_B64: ca.certPem,
      RUNNER_TLS_CA_KEY_B64: ca.keyPem,
      RUNNER_FLY_API_TOKEN_B64: 'FlyV1 fm2_runners-token-for-config-test\n',
      RUNNER_FLY_EGRESS_API_TOKEN_B64: 'FlyV1 fm2_egress-token-for-config-test\n',
    }
    expect(toml.files.map((f) => f.secret_name).sort()).toEqual(Object.keys(held).sort())
    const at = new Map(toml.files.map((f) => [f.guest_path, write(f.secret_name, held[f.secret_name]!)]))
    // a path among the settings without a file, or a file that no setting names, is a mistake in fly.toml
    const paths = Object.values(toml.env).filter((value) => value.startsWith('/'))
    expect(paths.sort()).toEqual([...at.keys()].sort())
    const settings = Object.fromEntries(Object.entries(toml.env).map(([key, value]) => [key, at.get(value) ?? value]))
    // the app's other secrets (docs/cloud/fly.md, "The service"), each of the form staging's has
    const secrets = {
      DATABASE_URL: 'postgres://nexgile_app:app-secret-pw@nexgile-staging-db.internal:5432/nexgile?sslmode=require',
      DATABASE_SYSTEM_URL: 'postgres://nexgile_system:system-secret-pw@nexgile-staging-db.internal:5432/nexgile?sslmode=require',
      PLATFORM_MASTER_KEY: TEST_MASTER_KEY,
      PLATFORM_UNSUBSCRIBE_KEY: BASE.PLATFORM_UNSUBSCRIBE_KEY,
      PLATFORM_EDGE_SECRET: 'e'.repeat(32),
      PLATFORM_METRICS_TOKEN: 'm'.repeat(32),
      PLATFORM_OPERATOR_TOKEN: 'o'.repeat(32),
      PLATFORM_SMTP_URL: 'smtp://user:mail-secret-pw@smtp.example.com:587?requireTLS=true',
      OBJECT_STORAGE_ACCESS_KEY_ID: 'tid_example',
      OBJECT_STORAGE_SECRET_ACCESS_KEY: 'tsec_example-secret-value',
      GITHUB_APP_PRIVATE_KEY: generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs1', format: 'pem' }).toString(),
      GITHUB_APP_WEBHOOK_SECRET: 'w'.repeat(40),
      GITHUB_APP_CLIENT_SECRET: 'client-secret-value-0123456789abcdef',
    }
    const c = loadRaw({ ...secrets, ...settings })
    expect([c.env, c.cloud, c.runners.provider, c.runners.pendingProvider]).toEqual(['staging', 'fly', 'fly-machines', null])
    expect(c.runners.fly).toMatchObject({ runnersApp: 'nexgile-staging-runners', egressApp: 'nexgile-staging-egress', region: 'iad', imageRepository: 'registry.fly.io/nexgile-staging-runners' })
    // Runners call the internal listener over TLS, on the port it listens on, by the name of the app on the private
    // network. The listener is on the Machine's private address only, and its port is in no Fly.io service, so the
    // proxy passes nothing from the internet to it.
    const url = new URL(c.runners.fly!.platformUrl)
    expect([url.protocol, url.hostname, Number(url.port)]).toEqual(['https:', `${toml.app}.internal`, c.internalPort])
    expect([c.internalHost, c.internalTls !== null]).toEqual(['fly-local-6pn', true])
    expect(JSON.stringify([toml.http_service, toml.services ?? []])).not.toContain(String(c.internalPort))
  })
})

describe('internal listener transport (PLT-15 step 9)', () => {
  const prod = { NEXGILE_ENV: 'production', PLATFORM_PUBLIC_URL: 'https://app.example.com', PLATFORM_METRICS_TOKEN: 'm'.repeat(32) }
  const { PLATFORM_INTERNAL_PLAINTEXT_OK: _plaintext, ...noFlags } = BASE
  const certFile = join(dir, 'internal-cert.pem')
  const keyFile = join(dir, 'internal-key.pem')
  writeFileSync(certFile, '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n')
  writeFileSync(keyFile, '-----BEGIN PRIVATE KEY-----\nMIIE\n-----END PRIVATE KEY-----\n')

  test('development serves plain HTTP on any host, with no flag', () => {
    const c = load({ ...noFlags, PLATFORM_INTERNAL_HOST: '0.0.0.0' })
    expect(c.internalHost).toBe('0.0.0.0')
    expect(c.internalTls).toBeNull()
    expect(redactedConfig(c).internal_tls).toBe(false)
  })

  test('production refuses plain HTTP without the cert and key or PLATFORM_INTERNAL_PLAINTEXT_OK=1, naming the variables', () => {
    const p = problems(prod, noFlags).join('\n')
    expect(p).toContain('PLATFORM_INTERNAL_TLS_CERT, PLATFORM_INTERNAL_TLS_KEY: the internal listener would serve plain HTTP')
    expect(p).toContain('PLATFORM_INTERNAL_PLAINTEXT_OK=1')
    expect(load({ ...noFlags, ...prod, PLATFORM_INTERNAL_PLAINTEXT_OK: '1' }).internalTls).toBeNull()
    expect(problems({ ...prod, PLATFORM_INTERNAL_PLAINTEXT_OK: '0' }, noFlags).join('\n')).toContain('PLATFORM_INTERNAL_TLS_CERT')
    const tls = load({ ...noFlags, ...prod, PLATFORM_INTERNAL_TLS_CERT: certFile, PLATFORM_INTERNAL_TLS_KEY: keyFile })
    expect(tls.internalTls).toEqual({ certFile, keyFile })
    expect(redactedConfig(tls).internal_tls).toBe(true)
  })

  test('production refuses every-interface hosts without PLATFORM_INTERNAL_ALLOW_ALL_INTERFACES=1', () => {
    for (const host of ['0.0.0.0', '::', '[::]']) {
      const p = problems({ ...prod, PLATFORM_INTERNAL_HOST: host })
      expect(p.join('\n')).toContain(`PLATFORM_INTERNAL_HOST: "${host}" listens on every interface`)
      expect(p.join('\n')).toContain('PLATFORM_INTERNAL_ALLOW_ALL_INTERFACES=1')
    }
    expect(load({ ...BASE, ...prod, PLATFORM_INTERNAL_HOST: '0.0.0.0', PLATFORM_INTERNAL_ALLOW_ALL_INTERFACES: '1' }).internalHost).toBe('0.0.0.0')
    expect(problems({ ...prod, PLATFORM_INTERNAL_HOST: '0.0.0.0', PLATFORM_INTERNAL_ALLOW_ALL_INTERFACES: '0' }).join('\n')).toContain('listens on every interface')
    // A private address is the expected production setting.
    expect(load({ ...BASE, ...prod, PLATFORM_INTERNAL_HOST: '10.0.3.7' }).internalHost).toBe('10.0.3.7')
    // Staging is not checked (the issue's rule is production's).
    expect(load({ ...noFlags, ...prod, NEXGILE_ENV: 'staging', PLATFORM_INTERNAL_HOST: '0.0.0.0' }).internalHost).toBe('0.0.0.0')
  })

  test('the cert and key come together and must be readable PEM files, in every environment', () => {
    expect(problems({ PLATFORM_INTERNAL_TLS_CERT: certFile })).toContain('PLATFORM_INTERNAL_TLS_KEY: required when PLATFORM_INTERNAL_TLS_CERT is set (set both or neither)')
    expect(problems({ PLATFORM_INTERNAL_TLS_KEY: keyFile })).toContain('PLATFORM_INTERNAL_TLS_CERT: required when PLATFORM_INTERNAL_TLS_KEY is set (set both or neither)')
    const missing = join(dir, 'no-such.pem')
    expect(problems({ PLATFORM_INTERNAL_TLS_CERT: missing, PLATFORM_INTERNAL_TLS_KEY: keyFile })).toContain(`PLATFORM_INTERNAL_TLS_CERT: cannot read ${missing}`)
    expect(problems({ PLATFORM_INTERNAL_TLS_CERT: keyFile, PLATFORM_INTERNAL_TLS_KEY: keyFile })).toContain(`PLATFORM_INTERNAL_TLS_CERT: ${keyFile} is not a PEM certificate`)
    expect(problems({ PLATFORM_INTERNAL_TLS_CERT: certFile, PLATFORM_INTERNAL_TLS_KEY: certFile })).toContain(`PLATFORM_INTERNAL_TLS_KEY: ${certFile} is not a PEM private key`)
    // A relative path resolves against the working directory.
    expect(loadConfig({ PLATFORM_INTERNAL_TLS_CERT: certFile, PLATFORM_INTERNAL_TLS_KEY: keyFile }).internalTls?.certFile).toBe(resolve(certFile))
  })
})

describe('the specs limits (SPC-01)', () => {
  test('defaults, overrides, the startup line, and out-of-range values stop startup naming the variable', () => {
    expect(loadConfig({}).specs).toEqual({ maxProjectsPerOrg: 200, maxMembersPerProject: 500, maxSpecsPerProject: 500, maxDocumentsPerProject: 5000, maxDocumentBytes: 524_288, maxTitleChars: 200, maxPendingSuggestions: 500 })
    const c = loadConfig({
      SPECS_MAX_PROJECTS_PER_ORG: '3',
      SPECS_MAX_MEMBERS_PER_PROJECT: '4',
      SPECS_MAX_SPECS_PER_PROJECT: '5',
      SPECS_MAX_DOCUMENTS_PER_PROJECT: '6',
      SPECS_MAX_DOCUMENT_BYTES: '1024',
      SPECS_MAX_TITLE_CHARS: '1',
      SPECS_MAX_PENDING_SUGGESTIONS: '7',
    })
    expect(c.specs).toEqual({ maxProjectsPerOrg: 3, maxMembersPerProject: 4, maxSpecsPerProject: 5, maxDocumentsPerProject: 6, maxDocumentBytes: 1024, maxTitleChars: 1, maxPendingSuggestions: 7 })
    expect(redactedConfig(c)).toMatchObject({ specs_max_projects_per_org: 3, specs_max_members_per_project: 4, specs_max_specs_per_project: 5, specs_max_documents_per_project: 6, specs_max_document_bytes: 1024, specs_max_title_chars: 1, specs_max_pending_suggestions: 7 })
    for (const [name, value] of [
      ['SPECS_MAX_PROJECTS_PER_ORG', '0'],
      ['SPECS_MAX_PROJECTS_PER_ORG', '100001'],
      ['SPECS_MAX_MEMBERS_PER_PROJECT', 'many'],
      ['SPECS_MAX_SPECS_PER_PROJECT', '1.5'],
      ['SPECS_MAX_DOCUMENTS_PER_PROJECT', '1000001'],
      ['SPECS_MAX_DOCUMENT_BYTES', '1023'],
      ['SPECS_MAX_DOCUMENT_BYTES', '524289'],
      ['SPECS_MAX_TITLE_CHARS', '201'],
      ['SPECS_MAX_PENDING_SUGGESTIONS', '0'],
      ['SPECS_MAX_PENDING_SUGGESTIONS', '501'],
    ] as const) {
      expect([name, value, problems({ [name]: value }).join('\n')]).toEqual([name, value, expect.stringContaining(name)])
    }
  })
})

describe('object storage settings (PLT-17)', () => {
  const prod = { NEXGILE_ENV: 'production', PLATFORM_PUBLIC_URL: 'https://app.example.com', PLATFORM_METRICS_TOKEN: 'm'.repeat(32) }

  test('defaults: s3 in development, fs in test, the documented buckets, region and 10 GiB limit; path style follows the endpoint', () => {
    const dev = loadConfig({}).storage
    expect(dev).toMatchObject({ driver: 's3', endpoint: null, publicEndpoint: null, region: 'us-east-1', buckets: { objects: 'nexgile-dev-objects', exports: 'nexgile-dev-exports' }, accessKeyId: null, secretAccessKey: null, forcePathStyle: false, fsDir: './.data/objects', replica: null, defaultBytesMax: 10_737_418_240 })
    // In test: the fs driver, and bucket names without the local database password (`nexgile-dev`) in them.
    expect(loadConfig({ NEXGILE_ENV: 'test' }).storage).toMatchObject({ driver: 'fs', buckets: { objects: 'nexgile-test-objects', exports: 'nexgile-test-exports' } })
    expect(loadConfig({ NEXGILE_ENV: 'test', OBJECT_STORAGE_BUCKET: 'acme-objects' }).storage.buckets).toEqual({ objects: 'acme-objects', exports: 'nexgile-test-exports' })
    const local = loadConfig({ OBJECT_STORAGE_ENDPOINT: 'http://127.0.0.1:9500/', OBJECT_STORAGE_ACCESS_KEY_ID: 'nexgile', OBJECT_STORAGE_SECRET_ACCESS_KEY: 'local-dev-value' }).storage
    expect(local).toMatchObject({ endpoint: 'http://127.0.0.1:9500', publicEndpoint: 'http://127.0.0.1:9500', forcePathStyle: true, accessKeyId: 'nexgile' })
    expect(loadConfig({ OBJECT_STORAGE_ENDPOINT: 'http://s3:8333', OBJECT_STORAGE_PUBLIC_ENDPOINT: 'http://localhost:9500', OBJECT_STORAGE_FORCE_PATH_STYLE: 'false' }).storage).toMatchObject({ endpoint: 'http://s3:8333', publicEndpoint: 'http://localhost:9500', forcePathStyle: false })
  })

  test('production refuses the fs and memory drivers and an http: endpoint, naming the variable', () => {
    expect(problems({ ...prod, OBJECT_STORAGE_DRIVER: 'fs' }).join('\n')).toContain('OBJECT_STORAGE_DRIVER: must be s3, gcs or azure-blob in production')
    expect(problems({ ...prod, OBJECT_STORAGE_DRIVER: 'memory' }).join('\n')).toContain('OBJECT_STORAGE_DRIVER: must be s3, gcs or azure-blob in production')
    expect(problems({ ...prod, OBJECT_STORAGE_ENDPOINT: 'http://s3.internal:9000' }).join('\n')).toContain('OBJECT_STORAGE_ENDPOINT: must be https in production')
    expect(problems({ ...prod, OBJECT_STORAGE_PUBLIC_ENDPOINT: 'http://s3.example.com' }).join('\n')).toContain('OBJECT_STORAGE_PUBLIC_ENDPOINT: must be https in production')
    expect(problems({ ...prod, OBJECT_STORAGE_REPLICA_BUCKET: 'nexgile-replica', OBJECT_STORAGE_REPLICA_ENDPOINT: 'http://replica.internal' }).join('\n')).toContain('OBJECT_STORAGE_REPLICA_ENDPOINT: must be https in production')
    expect(problems({ NEXGILE_ENV: 'staging', OBJECT_STORAGE_DRIVER: 'fs' }).join('\n')).toContain('OBJECT_STORAGE_DRIVER: must be s3, gcs or azure-blob in staging')
    // s3 over https is accepted in production (with the rest of a production configuration).
    let left: string[] = []
    try {
      load({ ...BASE, ...prod, OBJECT_STORAGE_ENDPOINT: 'https://s3.eu-west-1.example.com' })
    } catch (err) {
      left = [...(err as ConfigError).problems]
    }
    expect(left.join('\n')).not.toContain('OBJECT_STORAGE')
  })

  test('endpoints are checked; keys come together; buckets are S3 names and differ; a replica needs its bucket; unknown OBJECT_STORAGE_ names stop startup', () => {
    expect(problems({ OBJECT_STORAGE_ENDPOINT: 'ftp://x' }).join('\n')).toContain('OBJECT_STORAGE_ENDPOINT: must be an http(s) URL')
    expect(problems({ OBJECT_STORAGE_ENDPOINT: 'http://user:pass@x' }).join('\n')).toContain('OBJECT_STORAGE_ENDPOINT: must not contain a user name')
    expect(problems({ OBJECT_STORAGE_ENDPOINT: 'not a url' }).join('\n')).toContain('OBJECT_STORAGE_ENDPOINT: not a valid URL')
    expect(problems({ OBJECT_STORAGE_ACCESS_KEY_ID: 'only-the-id' }).join('\n')).toContain('set both or neither')
    expect(problems({ OBJECT_STORAGE_BUCKET: 'Bad_Bucket' }).join('\n')).toContain('OBJECT_STORAGE_BUCKET')
    expect(problems({ OBJECT_STORAGE_EXPORTS_BUCKET: 'nexgile-dev-objects' }).join('\n')).toContain('must not be the same bucket')
    expect(problems({ OBJECT_STORAGE_REPLICA_ENDPOINT: 'https://replica.example.com' }).join('\n')).toContain('OBJECT_STORAGE_REPLICA_BUCKET: required')
    expect(problems({ OBJECT_STORAGE_BUKCET: 'x' }).join('\n')).toContain('OBJECT_STORAGE_BUKCET is not an object storage setting')
    expect(problems({ PLATFORM_DEFAULT_STORAGE_BYTES_MAX: '0' }).join('\n')).toContain('PLATFORM_DEFAULT_STORAGE_BYTES_MAX')
    expect(loadConfig({ OBJECT_STORAGE_REPLICA_BUCKET: 'nexgile-replica' }).storage.replica).toEqual({ bucket: 'nexgile-replica', endpoint: null, region: 'us-east-1' })
  })

  test('the access keys may come from _FILE; the startup line shows where storage is, never a credential', () => {
    const idFile = join(dir, 's3-id')
    const keyFile = join(dir, 's3-key')
    writeFileSync(idFile, 'AKIDFROMFILE\n')
    writeFileSync(keyFile, 'secret-from-file-value\n')
    const c = loadConfig({ OBJECT_STORAGE_ACCESS_KEY_ID_FILE: idFile, OBJECT_STORAGE_SECRET_ACCESS_KEY_FILE: keyFile, OBJECT_STORAGE_ENDPOINT: 'http://127.0.0.1:9500' })
    expect([c.storage.accessKeyId, c.storage.secretAccessKey]).toEqual(['AKIDFROMFILE', 'secret-from-file-value'])
    const shown = JSON.stringify(redactedConfig(c))
    expect(shown).toContain('"object_storage_driver":"s3"')
    expect(shown).toContain('"object_storage_access":"static"')
    expect(shown).not.toContain('secret-from-file-value')
    expect(shown).not.toContain('AKIDFROMFILE')
  })

  test('gcs (PLT-19): accepted in production; workload identity only (no static key, no replica); its own settings', () => {
    let left: string[] = []
    try {
      load({ ...BASE, ...prod, NEXGILE_CLOUD: 'gcp', OBJECT_STORAGE_BUCKET: 'acme-objects', OBJECT_STORAGE_EXPORTS_BUCKET: 'acme-exports', OBJECT_STORAGE_GCS_SERVICE_ACCOUNT: 'platform-api@acme-prod.iam.gserviceaccount.com' })
    } catch (err) {
      left = [...(err as ConfigError).problems]
    }
    expect(left.join('\n')).not.toContain('OBJECT_STORAGE')
    const c = loadConfig({ OBJECT_STORAGE_DRIVER: 'gcs', OBJECT_STORAGE_GCS_SERVICE_ACCOUNT: 'platform-api@acme.iam.gserviceaccount.com', GCE_METADATA_HOST: '169.254.169.254:80' })
    expect(c.storage).toMatchObject({ driver: 'gcs', endpoint: null, gcs: { serviceAccount: 'platform-api@acme.iam.gserviceaccount.com', iamEndpoint: null, metadataHost: '169.254.169.254:80' } })
    expect(loadConfig({ OBJECT_STORAGE_DRIVER: 'gcs' }).storage.gcs).toEqual({ serviceAccount: null, iamEndpoint: null, metadataHost: null })
    expect(loadConfig({ OBJECT_STORAGE_DRIVER: 'gcs', OBJECT_STORAGE_GCS_IAM_ENDPOINT: 'http://127.0.0.1:8085/' }).storage.gcs.iamEndpoint).toBe('http://127.0.0.1:8085')
    expect(problems({ ...prod, OBJECT_STORAGE_DRIVER: 'gcs', OBJECT_STORAGE_GCS_IAM_ENDPOINT: 'http://iam.internal' }).join('\n')).toContain('OBJECT_STORAGE_GCS_IAM_ENDPOINT: must be https in production')
    expect(problems({ OBJECT_STORAGE_GCS_IAM_ENDPOINT: 'https://iamcredentials.googleapis.com' })).toEqual(['OBJECT_STORAGE_GCS_IAM_ENDPOINT: only the gcs driver reads it (OBJECT_STORAGE_DRIVER is s3)'])
    expect(redactedConfig(c)).toMatchObject({ object_storage_driver: 'gcs', object_storage_access: 'workload_identity' })
    expect(problems({ OBJECT_STORAGE_DRIVER: 'gcs', OBJECT_STORAGE_ACCESS_KEY_ID: 'GOOG1EXAMPLE', OBJECT_STORAGE_SECRET_ACCESS_KEY: 'hmac-value' })).toEqual([
      "OBJECT_STORAGE_ACCESS_KEY_ID and OBJECT_STORAGE_SECRET_ACCESS_KEY: the gcs driver uses workload identity (the metadata server's token), never a static key; unset them",
    ])
    expect(problems({ OBJECT_STORAGE_DRIVER: 'gcs', OBJECT_STORAGE_REPLICA_BUCKET: 'acme-replica' })).toEqual(['OBJECT_STORAGE_REPLICA_BUCKET: the gcs driver has no replica bucket (a dual-region bucket keeps the second copy); unset it'])
    expect(problems({ OBJECT_STORAGE_GCS_SERVICE_ACCOUNT: 'platform-api@acme.iam.gserviceaccount.com' })).toEqual(['OBJECT_STORAGE_GCS_SERVICE_ACCOUNT: only the gcs driver reads it (OBJECT_STORAGE_DRIVER is s3)'])
    expect(problems({ OBJECT_STORAGE_DRIVER: 'gcs', OBJECT_STORAGE_GCS_SERVICE_ACCOUNT: 'not an email' }).join('\n')).toContain('OBJECT_STORAGE_GCS_SERVICE_ACCOUNT: must be a service account email')
    expect(problems({ OBJECT_STORAGE_DRIVER: 'gcs', GCE_METADATA_HOST: 'http://metadata' }).join('\n')).toContain('GCE_METADATA_HOST: must be a host or host:port')
    expect(problems({ ...prod, OBJECT_STORAGE_DRIVER: 'gcs', OBJECT_STORAGE_ENDPOINT: 'http://gcs.internal' }).join('\n')).toContain('OBJECT_STORAGE_ENDPOINT: must be https in production')
  })

  test('azure-blob (PLT-19): accepted in production; Entra Workload ID only (no account key, no replica); its own settings', () => {
    const identity = { AZURE_TENANT_ID: '7f3c1b8e-0d4a-4c2e-9a51-3e6b2f0c9d11', AZURE_CLIENT_ID: '2b9e4f60-71ac-4d3b-8e05-c4a1d7f2e6b3', AZURE_FEDERATED_TOKEN_FILE: '/var/run/secrets/azure/tokens/azure-identity-token' }
    const resourceId = '/subscriptions/0b1c2d3e-4f50-6172-8394-a5b6c7d8e9f0/resourceGroups/nexgile-prod/providers/Microsoft.Storage/storageAccounts/acmeobjects'
    let left: string[] = []
    try {
      load({ ...BASE, ...prod, NEXGILE_CLOUD: 'azure', ...identity, OBJECT_STORAGE_AZURE_ACCOUNT: 'acmeobjects', OBJECT_STORAGE_AZURE_RESOURCE_ID: resourceId, OBJECT_STORAGE_BUCKET: 'objects', OBJECT_STORAGE_EXPORTS_BUCKET: 'exports' })
    } catch (err) {
      left = [...(err as ConfigError).problems]
    }
    expect(left.join('\n')).not.toMatch(/OBJECT_STORAGE|AZURE_/)
    const c = loadConfig({ OBJECT_STORAGE_DRIVER: 'azure-blob', ...identity, OBJECT_STORAGE_AZURE_ACCOUNT: 'acmeobjects', OBJECT_STORAGE_AZURE_RESOURCE_ID: resourceId, AZURE_AUTHORITY_HOST: 'https://login.microsoftonline.com/' })
    expect(c.storage).toMatchObject({ driver: 'azure-blob', endpoint: null, gcs: { serviceAccount: null }, azure: { account: 'acmeobjects', resourceId, armEndpoint: null, ...{ tenantId: identity.AZURE_TENANT_ID, clientId: identity.AZURE_CLIENT_ID, federatedTokenFile: identity.AZURE_FEDERATED_TOKEN_FILE }, authorityHost: 'https://login.microsoftonline.com' } })
    expect(loadConfig({}).storage.azure).toBeNull()
    expect(redactedConfig(c)).toMatchObject({ object_storage_driver: 'azure-blob', object_storage_access: 'workload_identity' })
    // what AKS workload identity sets is required; the account too
    expect(problems({ OBJECT_STORAGE_DRIVER: 'azure-blob' })).toEqual([
      'OBJECT_STORAGE_AZURE_ACCOUNT, AZURE_TENANT_ID, AZURE_CLIENT_ID, AZURE_FEDERATED_TOKEN_FILE: required by the azure-blob driver (the storage account, and the workload identity AKS sets in a pod labelled azure.workload.identity/use=true)',
    ])
    expect(problems({ OBJECT_STORAGE_DRIVER: 'azure-blob', ...identity, OBJECT_STORAGE_AZURE_ACCOUNT: 'acmeobjects', OBJECT_STORAGE_ACCESS_KEY_ID: 'acmeobjects', OBJECT_STORAGE_SECRET_ACCESS_KEY: 'account-key-value' })).toEqual([
      'OBJECT_STORAGE_ACCESS_KEY_ID and OBJECT_STORAGE_SECRET_ACCESS_KEY: the azure-blob driver uses Entra Workload ID, never an account key; unset them',
    ])
    expect(problems({ OBJECT_STORAGE_DRIVER: 'azure-blob', ...identity, OBJECT_STORAGE_AZURE_ACCOUNT: 'acmeobjects', OBJECT_STORAGE_REPLICA_BUCKET: 'replica' })).toEqual([
      'OBJECT_STORAGE_REPLICA_BUCKET: the azure-blob driver has no replica bucket (geo-redundant storage keeps the second copy); unset it',
    ])
    expect(problems({ OBJECT_STORAGE_DRIVER: 'azure-blob', ...identity, OBJECT_STORAGE_AZURE_ACCOUNT: 'otheraccount', OBJECT_STORAGE_AZURE_RESOURCE_ID: resourceId })).toEqual([
      'OBJECT_STORAGE_AZURE_RESOURCE_ID: must name the storage account OBJECT_STORAGE_AZURE_ACCOUNT names (otheraccount)',
    ])
    expect(problems({ OBJECT_STORAGE_DRIVER: 'azure-blob', ...identity, OBJECT_STORAGE_AZURE_ACCOUNT: 'Acme_Objects' }).join('\n')).toContain('OBJECT_STORAGE_AZURE_ACCOUNT: must be a storage account name')
    expect(problems({ OBJECT_STORAGE_DRIVER: 'azure-blob', ...identity, OBJECT_STORAGE_AZURE_ACCOUNT: 'acmeobjects', OBJECT_STORAGE_AZURE_RESOURCE_ID: '/subscriptions/x/acmeobjects' }).join('\n')).toContain('OBJECT_STORAGE_AZURE_RESOURCE_ID: must be /subscriptions/')
    expect(problems({ OBJECT_STORAGE_DRIVER: 'azure-blob', ...identity, AZURE_TENANT_ID: 'contoso.onmicrosoft.com', OBJECT_STORAGE_AZURE_ACCOUNT: 'acmeobjects' }).join('\n')).toContain('AZURE_TENANT_ID: must be a tenant id (a GUID)')
    expect(problems({ ...prod, OBJECT_STORAGE_DRIVER: 'azure-blob', ...identity, OBJECT_STORAGE_AZURE_ACCOUNT: 'acmeobjects', AZURE_AUTHORITY_HOST: 'http://login.internal/' }).join('\n')).toContain('AZURE_AUTHORITY_HOST: must be https in production')
    expect(problems({ ...prod, OBJECT_STORAGE_DRIVER: 'azure-blob', ...identity, OBJECT_STORAGE_AZURE_ACCOUNT: 'acmeobjects', OBJECT_STORAGE_AZURE_ARM_ENDPOINT: 'http://arm.internal' }).join('\n')).toContain('OBJECT_STORAGE_AZURE_ARM_ENDPOINT: must be https in production')
    // only the azure-blob driver reads its OBJECT_STORAGE_AZURE_* settings; AKS's AZURE_* variables may be there for others
    expect(problems({ OBJECT_STORAGE_AZURE_ACCOUNT: 'acmeobjects' })).toEqual(['OBJECT_STORAGE_AZURE_ACCOUNT: only the azure-blob driver reads it (OBJECT_STORAGE_DRIVER is s3)'])
    expect(problems({ OBJECT_STORAGE_DRIVER: 'gcs', OBJECT_STORAGE_AZURE_RESOURCE_ID: resourceId })).toEqual(['OBJECT_STORAGE_AZURE_RESOURCE_ID: only the azure-blob driver reads it (OBJECT_STORAGE_DRIVER is gcs)'])
    expect(loadConfig({ ...identity }).storage).toMatchObject({ driver: 's3', azure: null })
  })
})

describe('email settings (PLT-12)', () => {
  const prod = { NEXGILE_ENV: 'production', PLATFORM_PUBLIC_URL: 'https://app.example.com', PLATFORM_METRICS_TOKEN: 'm'.repeat(32) }
  const noEmail = { ...BASE } as Record<string, string>
  delete noEmail.PLATFORM_SMTP_URL
  delete noEmail.PLATFORM_EMAIL_FROM

  test('defaults: log in development (files in .data/emails of the service folder), memory in test, smtp in staging and production; 600 a minute, 20 an hour to one person', () => {
    const dev = load({ ...noEmail }).email
    expect(dev).toEqual({ provider: 'log', smtpUrl: null, microsoft: null, requireTls: false, from: 'Nexgile <no-reply@nexgile.localhost>', replyTo: null, dir: resolve(process.cwd(), '.data/emails'), maxPerMinute: 600, maxPerPersonHour: 20 })
    expect(load({ ...noEmail, NEXGILE_ENV: 'test' }).email.provider).toBe('memory')
    expect(load({ ...BASE, ...prod }).email).toMatchObject({ provider: 'smtp', smtpUrl: 'smtps://smtp.example.com:465', requireTls: true, from: 'Nexgile <no-reply@example.com>' })
    // the local stack: smtp to Mailpit without TLS is fine in development
    expect(load({ ...noEmail, PLATFORM_EMAIL_PROVIDER: 'smtp', PLATFORM_SMTP_URL: 'smtp://127.0.0.1:1025', PLATFORM_EMAIL_MAX_PER_MINUTE: '60' }).email).toMatchObject({ provider: 'smtp', smtpUrl: 'smtp://127.0.0.1:1025', requireTls: false, maxPerMinute: 60 })
  })

  test('production refuses log and memory, a plain smtp:// URL without STARTTLS, and a missing URL or sender, naming the variable and not the value', () => {
    const all = (env: Record<string, string>, base: Record<string, string> = BASE) => problems({ ...prod, ...env }, base).join('\n')
    expect(all({ PLATFORM_EMAIL_PROVIDER: 'log' })).toContain('PLATFORM_EMAIL_PROVIDER: must be smtp in production')
    expect(all({ PLATFORM_EMAIL_PROVIDER: 'memory' })).toContain('PLATFORM_EMAIL_PROVIDER: must be smtp in production')
    const plain = all({ PLATFORM_SMTP_URL: 'smtp://mailer:s3cret-pass@smtp.example.com:587' })
    expect(plain).toContain('PLATFORM_SMTP_URL: TLS is required in production')
    expect(plain).not.toContain('s3cret-pass')
    expect(load({ ...BASE, ...prod, PLATFORM_SMTP_URL: 'smtp://smtp.example.com:587?requireTLS=true' }).email).toMatchObject({ provider: 'smtp', requireTls: true })
    expect(all({}, noEmail)).toContain('PLATFORM_SMTP_URL: required with PLATFORM_EMAIL_PROVIDER=smtp')
    expect(all({}, noEmail)).toContain('PLATFORM_EMAIL_FROM: required in production')
    expect(problems({ NEXGILE_ENV: 'staging', PLATFORM_EMAIL_PROVIDER: 'log' }, noEmail).join('\n')).toContain('PLATFORM_EMAIL_FROM: required in staging')
    expect(all({ PLATFORM_SMTP_URL: 'https://smtp.example.com' })).toContain('PLATFORM_SMTP_URL: must start with smtp:// or smtps://')
    expect(all({ PLATFORM_SMTP_URL: 'not a url' })).toContain('PLATFORM_SMTP_URL: not a valid URL')
    expect(all({ PLATFORM_EMAIL_FROM: 'Nexgile <no-reply@example.com>\r\nBcc: x@y.z' })).toContain('PLATFORM_EMAIL_FROM: must be an address')
    expect(all({ PLATFORM_EMAIL_REPLY_TO: 'not an address' })).toContain('PLATFORM_EMAIL_REPLY_TO: must be an address')
    expect(all({ PLATFORM_EMAIL_MAX_PER_MINUTE: '0' })).toContain('PLATFORM_EMAIL_MAX_PER_MINUTE')
    // the test people of a developer's stack get more than a person may
    expect(load({ ...noEmail, PLATFORM_EMAIL_MAX_PER_PERSON_HOUR: '10000' }).email.maxPerPersonHour).toBe(10_000)
    for (const NEXGILE_ENV of ['staging', 'production']) expect(problems({ ...prod, NEXGILE_ENV, PLATFORM_EMAIL_MAX_PER_PERSON_HOUR: '10000' }).join('\n')).toContain(`PLATFORM_EMAIL_MAX_PER_PERSON_HOUR: must be 20 in ${NEXGILE_ENV}`)
    expect(load({ ...BASE, ...prod, PLATFORM_EMAIL_MAX_PER_PERSON_HOUR: '20' }).email.maxPerPersonHour).toBe(20)
    expect(all({ PLATFORM_EMAIL_PROVIDR: 'smtp' })).toContain('PLATFORM_EMAIL_PROVIDR is not a platform-api setting')
  })

  test('a mailbox of Microsoft 365 that takes no password: an application signs in, with one proof and no password beside it', () => {
    const of = (env: Record<string, string>): Record<string, string> => ({ ...prod, PLATFORM_SMTP_URL: 'smtp://agents%40example.com@smtp.office365.com:587?requireTLS=true', PLATFORM_SMTP_MICROSOFT_TENANT: 'acme.example', PLATFORM_SMTP_MICROSOFT_CLIENT_ID: 'mail-app', ...env })
    const secret = { PLATFORM_SMTP_MICROSOFT_CLIENT_SECRET: 'hidden-word' }
    const config = load({ ...BASE, ...of(secret) })
    expect(config.email).toMatchObject({ smtpUrl: 'smtp://agents%40example.com@smtp.office365.com:587?requireTLS=true', microsoft: { tenant: 'acme.example', clientId: 'mail-app', proof: { secret: 'hidden-word' } } })
    const shown = JSON.stringify(redactedConfig(config))
    expect(shown).toContain('"email_signs_in_at_microsoft":true')
    expect(shown).not.toMatch(/hidden-word|agents%40/)
    const file = join(dir, 'mail-secret')
    writeFileSync(file, 'from-a-file\n')
    expect(load({ ...BASE, ...of({ PLATFORM_SMTP_MICROSOFT_CLIENT_SECRET_FILE: file }) }).email.microsoft?.proof).toEqual({ secret: 'from-a-file' })
    expect(load({ ...BASE, ...of({ PLATFORM_SMTP_MICROSOFT_TOKEN_FILE: '/var/run/secrets/token' }) }).email.microsoft?.proof).toEqual({ tokenFile: '/var/run/secrets/token' })
    const wrong = (env: Record<string, string>) => problems(of(env)).join('\n')
    expect(wrong({})).toContain('and only one of them')
    expect(wrong({ ...secret, PLATFORM_SMTP_MICROSOFT_CERTIFICATE: 'made-up' })).toContain('and only one of them')
    expect(wrong({ ...secret, PLATFORM_SMTP_MICROSOFT_TENANT: '' })).toContain('PLATFORM_SMTP_MICROSOFT_TENANT: required')
    expect(wrong({ ...secret, PLATFORM_SMTP_MICROSOFT_CLIENT_ID: ' ' })).toContain('PLATFORM_SMTP_MICROSOFT_CLIENT_ID: required')
    expect(wrong({ PLATFORM_SMTP_MICROSOFT_TOKEN_FILE: 'token' })).toContain('PLATFORM_SMTP_MICROSOFT_TOKEN_FILE: must be an absolute path')
    for (const user of ['', 'agents%40example.com:hidden-word@']) {
      const said = wrong({ ...secret, PLATFORM_SMTP_URL: `smtp://${user}smtp.office365.com:587?requireTLS=true` })
      expect(said).toContain('PLATFORM_SMTP_URL: with PLATFORM_SMTP_MICROSOFT_TENANT it names the mailbox and no password')
      expect(said).not.toContain('hidden-word')
    }
  })

  test('an installation for one organisation can do without a mail server, when nobody signs in with a code by email', () => {
    const own = { ...noEmail, ...prod, PLATFORM_SINGLE_ORG: '1', PLATFORM_OIDC_ISSUER: 'https://sign-in.example.com', PLATFORM_EMAIL_PROVIDER: 'none', PLATFORM_EMAIL_SIGNIN: '0' }
    const refused = (env: Record<string, string>) => problems({ ...own, ...env }, noEmail).join('\n')
    expect(load(own).email).toMatchObject({ provider: 'none', smtpUrl: null })
    expect(refused({ PLATFORM_SINGLE_ORG: '0' })).toBe('PLATFORM_EMAIL_PROVIDER: only an installation for one organisation can do without email (PLATFORM_SINGLE_ORG=1)')
    expect(refused({ PLATFORM_EMAIL_SIGNIN: '1' })).toContain('set PLATFORM_EMAIL_SIGNIN=0')
    expect(refused({ PLATFORM_SMTP_URL: 'smtps://mail.example.com' })).toContain('PLATFORM_SMTP_URL: names a mail server')
    const { PLATFORM_EMAIL_SIGNIN: _, ...silent } = own
    // such an installation has no code by email unless somebody asks for it; a developer's machine has
    expect(load(silent).identity.emailSignIn).toBe(false)
    expect(problems({ ...silent, NEXGILE_ENV: 'development' }, noEmail).join('\n')).toContain('set PLATFORM_EMAIL_SIGNIN=0')
  })

  test('an installation whose only sign-in is the code by email cannot close email', () => {
    const { PLATFORM_OIDC_CLIENT_ID: _, ...codeOnly } = { ...BASE, ...prod, PLATFORM_OUTGOING_OFF: 'mail' }
    expect(problems(codeOnly, {}).join('\n')).toContain('PLATFORM_OUTGOING_OFF: with mail nobody gets a code')
    expect(load({ ...codeOnly, PLATFORM_OIDC_CLIENT_ID: 'acme' }).installation.closed).toEqual(['mail'])
  })

  test('PLATFORM_SMTP_URL_FILE is read like the other secrets; the startup line shows the SMTP host, never the URL', () => {
    const file = join(dir, 'smtp-url')
    writeFileSync(file, 'smtps://mailer:pa55-from-file@smtp.example.com\n')
    const config = load({ ...noEmail, ...prod, PLATFORM_SMTP_URL_FILE: file, PLATFORM_EMAIL_FROM: 'no-reply@example.com' })
    expect(config.email.smtpUrl).toBe('smtps://mailer:pa55-from-file@smtp.example.com')
    const shown = JSON.stringify(redactedConfig(config))
    expect(shown).toContain('"email_provider":"smtp"')
    expect(shown).toContain('"email_smtp_host":"smtp.example.com:465"')
    expect(shown).not.toContain('pa55-from-file')
    expect(shown).not.toContain('mailer')
  })
})

describe('unsubscribe and stream settings (PLT-12)', () => {
  const prod = { NEXGILE_ENV: 'production', PLATFORM_PUBLIC_URL: 'https://app.example.com', PLATFORM_METRICS_TOKEN: 'm'.repeat(32) }
  const key = (c: string) => Buffer.alloc(32, c).toString('base64')

  test('a key made at start in development and test; required, 32 bytes, in staging and production; previous keys; the stream limit', () => {
    const noKey = { ...BASE } as Record<string, string>
    delete noKey.PLATFORM_UNSUBSCRIBE_KEY
    const dev = load(noKey).notifications
    expect(dev.unsubscribeKeyGenerated).toBe(true)
    expect(dev.unsubscribeKey).toHaveLength(32)
    expect(load(noKey).notifications.unsubscribeKey).not.toEqual(dev.unsubscribeKey)
    expect(dev).toMatchObject({ previousUnsubscribeKeys: [], sseMax: 10_000 })
    const given = load({ ...BASE, ...prod, PLATFORM_UNSUBSCRIBE_KEY: key('a'), PLATFORM_UNSUBSCRIBE_KEYS_PREVIOUS: `${key('b')}, ${key('c')}`, PLATFORM_SSE_MAX: '2' }).notifications
    expect(given).toMatchObject({ unsubscribeKeyGenerated: false, sseMax: 2 })
    expect(Buffer.from(given.unsubscribeKey).toString('base64')).toBe(key('a'))
    expect(given.previousUnsubscribeKeys.map((k) => Buffer.from(k).toString('base64'))).toEqual([key('b'), key('c')])
    expect(problems({ ...prod }, noKey).join('\n')).toContain('PLATFORM_UNSUBSCRIBE_KEY: required in production')
    const short = problems({ ...prod, PLATFORM_UNSUBSCRIBE_KEY: Buffer.alloc(16, 'x').toString('base64') }).join('\n')
    expect(short).toContain('PLATFORM_UNSUBSCRIBE_KEY: must be base64 of 32 bytes')
    expect(short).not.toContain(Buffer.alloc(16, 'x').toString('base64'))
    expect(problems({ ...prod, PLATFORM_UNSUBSCRIBE_KEYS_PREVIOUS: `${key('b')},nope` }).join('\n')).toContain('PLATFORM_UNSUBSCRIBE_KEYS_PREVIOUS: entry 2 is not base64 of 32 bytes')
    expect(problems({ ...prod, PLATFORM_SSE_MAX: '0' }).join('\n')).toContain('PLATFORM_SSE_MAX')
    const shown = JSON.stringify(redactedConfig(load({ ...BASE, PLATFORM_UNSUBSCRIBE_KEY: key('z') })))
    expect(shown).toContain('"unsubscribe_signing":"configured"')
    expect(shown).not.toContain(key('z'))
  })

  test('the made-up push service of the tests (EVR-1): an origin, in development and test only', () => {
    expect(load(BASE).notifications.pushTestOrigin).toBeNull()
    expect(load({ ...BASE, PLATFORM_PUSH_TEST_ORIGIN: 'http://127.0.0.1:4190' }).notifications.pushTestOrigin).toBe('http://127.0.0.1:4190')
    expect(load({ ...BASE, PLATFORM_PUSH_TEST_ORIGIN: ' ' }).notifications.pushTestOrigin).toBeNull()
    for (const wrong of ['127.0.0.1:4190', 'http://127.0.0.1:4190/push', 'file:///etc', 'http://user@127.0.0.1']) {
      expect(problems({ PLATFORM_PUSH_TEST_ORIGIN: wrong }).join('\n')).toContain('PLATFORM_PUSH_TEST_ORIGIN: must be an origin')
    }
    for (const env of ['staging', 'production']) {
      expect(problems({ ...prod, NEXGILE_ENV: env, PLATFORM_PUSH_TEST_ORIGIN: 'https://push.example.com' }).join('\n')).toContain(`PLATFORM_PUSH_TEST_ORIGIN: refused in ${env}`)
    }
  })
})

describe('billing settings (PLT-16)', () => {
  const prod = { NEXGILE_ENV: 'production', PLATFORM_PUBLIC_URL: 'https://app.example.com', PLATFORM_METRICS_TOKEN: 'm'.repeat(32) }

  test('defaults: billing off, 7 days of grace, no origins, not paused', () => {
    expect(loadConfig({}).billing).toEqual({ provider: 'none', fakeSecret: null, graceDays: 7, allowedOrigins: [], applyPaused: false })
    expect(loadConfig({ ...prod }).billing.provider).toBe('none')
  })

  test('fake: in development and test only, with a secret; its pages are on the public origin unless origins are given', () => {
    const dev = loadConfig({ PLATFORM_BILLING_PROVIDER: 'fake', PLATFORM_BILLING_FAKE_SECRET: 'dev-only' }).billing
    expect(dev).toEqual({ provider: 'fake', fakeSecret: 'dev-only', graceDays: 7, allowedOrigins: ['http://localhost:8080'], applyPaused: false })
    expect(loadConfig({ NEXGILE_ENV: 'test', PLATFORM_BILLING_PROVIDER: 'fake', PLATFORM_BILLING_FAKE_SECRET: 'x', PLATFORM_BILLING_ALLOWED_ORIGINS: 'http://127.0.0.1:9999, https://pay.example.com/' }).billing.allowedOrigins).toEqual(['http://127.0.0.1:9999', 'https://pay.example.com'])
    for (const env of ['production', 'staging']) {
      const p = problems({ ...prod, NEXGILE_ENV: env, PLATFORM_BILLING_PROVIDER: 'fake', PLATFORM_BILLING_FAKE_SECRET: 'not-shown-anywhere' }).join('\n')
      expect(p).toContain(`PLATFORM_BILLING_PROVIDER: fake is refused in ${env}`)
      expect(p).not.toContain('not-shown-anywhere')
    }
    expect(problems({ PLATFORM_BILLING_PROVIDER: 'fake' }).join('\n')).toContain('PLATFORM_BILLING_FAKE_SECRET: required with PLATFORM_BILLING_PROVIDER=fake')
    expect(problems({ PLATFORM_BILLING_PROVIDER: 'stripe' }).join('\n')).toContain('PLATFORM_BILLING_PROVIDER')
  })

  test('origins must be origins, https outside development and test; grace 0 to 60; the switch is 0 or 1; unknown names stop startup', () => {
    const all = (env: Record<string, string>) => problems(env).join('\n')
    expect(all({ PLATFORM_BILLING_ALLOWED_ORIGINS: 'https://pay.example.com/checkout' })).toContain('must be an origin only')
    expect(all({ PLATFORM_BILLING_ALLOWED_ORIGINS: 'not a url' })).toContain('PLATFORM_BILLING_ALLOWED_ORIGINS: "not a url" is not an origin')
    expect(problems({ ...prod, PLATFORM_BILLING_ALLOWED_ORIGINS: 'http://pay.example.com' }).join('\n')).toContain('must be https in production')
    expect(loadConfig({ ...prod, PLATFORM_BILLING_ALLOWED_ORIGINS: 'https://pay.example.com' }).billing.allowedOrigins).toEqual(['https://pay.example.com'])
    expect(loadConfig({ PLATFORM_BILLING_GRACE_DAYS: '0' }).billing.graceDays).toBe(0)
    expect(loadConfig({ PLATFORM_BILLING_GRACE_DAYS: '60' }).billing.graceDays).toBe(60)
    expect(all({ PLATFORM_BILLING_GRACE_DAYS: '61' })).toContain('PLATFORM_BILLING_GRACE_DAYS')
    expect(all({ PLATFORM_BILLING_GRACE_DAYS: '-1' })).toContain('PLATFORM_BILLING_GRACE_DAYS')
    expect(loadConfig({ PLATFORM_BILLING_APPLY_PAUSED: '1' }).billing.applyPaused).toBe(true)
    expect(all({ PLATFORM_BILLING_APPLY_PAUSED: 'yes' })).toContain('PLATFORM_BILLING_APPLY_PAUSED')
    expect(all({ PLATFORM_BILLING_PROVIDR: 'fake' })).toContain('PLATFORM_BILLING_PROVIDR is not a platform-api setting')
  })

  test('the secret may come from _FILE; the startup line says whether it is set, never its value', () => {
    const file = join(dir, 'billing-fake-secret')
    writeFileSync(file, 'fake-secret-from-file\n')
    const config = loadConfig({ PLATFORM_BILLING_PROVIDER: 'fake', PLATFORM_BILLING_FAKE_SECRET_FILE: file })
    expect(config.billing.fakeSecret).toBe('fake-secret-from-file')
    const shown = JSON.stringify(redactedConfig(config))
    expect(shown).toContain('"billing_provider":"fake"')
    expect(shown).toContain('"billing_fake_secret_set":true')
    expect(shown).not.toContain('fake-secret-from-file')
  })
})

describe('private Git hosts (PLT-06)', () => {
  test('empty by default; a comma list of CIDRs, normalised; anything else stops startup naming the variable; shown in the redacted config', () => {
    expect(loadConfig({}).gitHosts).toEqual({ allowPrivateAddresses: [] })
    expect(loadConfig({ PLATFORM_ALLOW_PRIVATE_GIT_HOSTS: ' 10.0.0.0/8, fd00::/8 ,192.168.4.0/24' }).gitHosts.allowPrivateAddresses).toEqual(['10.0.0.0/8', 'fd00::/8', '192.168.4.0/24'])
    for (const bad of ['10.0.0.0', '10.0.0.0/33', 'gitlab.internal', '::1/129']) {
      expect(problems({ PLATFORM_ALLOW_PRIVATE_GIT_HOSTS: bad }).join('\n')).toContain(`PLATFORM_ALLOW_PRIVATE_GIT_HOSTS: "${bad}" is not a CIDR`)
    }
    expect(redactedConfig(loadConfig({ PLATFORM_ALLOW_PRIVATE_GIT_HOSTS: '10.0.0.0/8' })).git_allow_private_addresses).toEqual(['10.0.0.0/8'])
    // WIS-4: the same for the databases that a chat can ask
    expect(loadConfig({}).dataHosts.allowPrivateAddresses).toEqual([])
    const both = loadConfig({ PLATFORM_ALLOW_PRIVATE_DATA_HOSTS: '10.1.0.0/16, ::1/128' })
    expect([both.dataHosts.allowPrivateAddresses, both.gitHosts.allowPrivateAddresses, redactedConfig(both).data_allow_private_addresses]).toEqual([['10.1.0.0/16', '::1/128'], [], ['10.1.0.0/16', '::1/128']])
    expect(problems({ PLATFORM_ALLOW_PRIVATE_DATA_HOSTS: 'db.internal' }).join('\n')).toContain('PLATFORM_ALLOW_PRIVATE_DATA_HOSTS: "db.internal" is not a CIDR')
  })

  test('the made-up Azure DevOps (RPO-3), Bitbucket (RPO-4) and open Git hosts (BLD-7) are for development and tests: refused in staging and production, and only an http address', () => {
    for (const [name, field, address] of [
      ['AZURE_DEVOPS_FAKE_URL', 'azureDevOpsFakeUrl', 'http://127.0.0.1:4141'],
      ['BITBUCKET_FAKE_URL', 'bitbucketFakeUrl', 'http://127.0.0.1:4142'],
      ['OPEN_GIT_FAKE_URL', 'openGitFakeUrl', 'http://127.0.0.1:4143'],
    ] as const) {
      for (const env of ['development', 'test']) expect(loadConfig({ NEXGILE_ENV: env, [name]: ` ${address} ` }).gitHosts).toEqual({ allowPrivateAddresses: [], [field]: address })
      expect(loadConfig({ [name]: ' ' }).gitHosts).toEqual({ allowPrivateAddresses: [] })
      for (const env of ['staging', 'production']) expect(problems({ NEXGILE_ENV: env, [name]: address }).join('\n')).toContain(`${name}: refused in ${env}`)
      for (const bad of ['https://127.0.0.1:4141', 'http://a:b@127.0.0.1:4141', 'http://127.0.0.1:4141/path', 'nonsense']) {
        expect(problems({ [name]: bad }).join('\n')).toContain(`${name}: must be an http address without a path, such as ${address}`)
      }
    }
  })

  test('the made-up sources (CTL-7), chat programs (DOR-5) and clouds (MCH-13) are for development and tests: refused in staging and production, and only an http address', () => {
    for (const [name, field, address] of [['SOURCES_FAKE_URL', 'sourcesFakeUrl', 'http://127.0.0.1:4130'], ['CHAT_PROGRAMS_FAKE_URL', 'chatProgramsFakeUrl', 'http://127.0.0.1:4145'], ['CLOUDS_FAKE_URL', 'cloudsFakeUrl', 'http://127.0.0.1:4146']] as const) {
      expect(['development', 'test'].map((env) => loadConfig({ NEXGILE_ENV: env, [name]: ` ${address} ` })[field])).toEqual([address, address])
      expect([loadConfig({}), loadConfig({ [name]: ' ' })].map((one) => one[field])).toEqual([null, null])
      for (const env of ['staging', 'production']) expect(problems({ NEXGILE_ENV: env, [name]: address }).join('\n')).toContain(`${name}: refused in ${env}`)
      for (const bad of ['https://127.0.0.1:4145', 'http://a:b@127.0.0.1:4145', `${address}/path`, 'nonsense']) expect(problems({ [name]: bad }).join('\n')).toContain(`${name}: must be an http address without a path, such as ${address}`)
    }
  })
})

describe('ADVISORIES_URL (SCN-4)', () => {
  const of = (env: string) => ({ NEXGILE_ENV: env, PLATFORM_PUBLIC_URL: 'https://app.example.com', PLATFORM_METRICS_TOKEN: 'm'.repeat(32) })
  test('is the open database unless somebody names a mirror or none; tests read none', () => {
    for (const env of ['development', 'staging', 'production']) expect(loadConfig(of(env)).advisoriesUrl).toBe(ADVISORIES_URL_DEFAULT)
    expect(loadConfig(of('test')).advisoriesUrl).toBeNull()
    for (const env of ['development', 'test', 'staging', 'production']) {
      expect(loadConfig({ ...of(env), ADVISORIES_URL: ' ' }).advisoriesUrl).toBeNull()
      expect(loadConfig({ ...of(env), ADVISORIES_URL: ' https://mirror.example.com/osv/ ' }).advisoriesUrl).toBe('https://mirror.example.com/osv')
    }
    for (const env of ['development', 'test']) expect(loadConfig({ ...of(env), ADVISORIES_URL: 'http://127.0.0.1:4130/advisories' }).advisoriesUrl).toBe('http://127.0.0.1:4130/advisories')
    for (const env of ['staging', 'production']) {
      for (const bad of ['http://mirror.example.com', 'ftp://mirror.example.com', 'https://mirror.example.com?key=1', 'https://mirror.example.com/#a', 'nonsense']) expect(problems({ ...of(env), ADVISORIES_URL: bad }).join('\n')).toContain('ADVISORIES_URL: must be an https address without a query')
      expect(problems({ ...of(env), ADVISORIES_URL: 'https://a:b@mirror.example.com' }).join('\n')).toContain('ADVISORIES_URL: must not contain a user name or password')
    }
  })
})

describe('PLATFORM_IDENTITY_ISSUER (MCH-13)', () => {
  test('is an https address as clouds compare it, letter for letter; unset, the address of the app counts', () => {
    expect([loadConfig({}), loadConfig({ PLATFORM_IDENTITY_ISSUER: ' ' })].map((one) => one.identityIssuer)).toEqual([null, null])
    for (const good of ['https://id.example.com', 'https://id.example.com/cloud', 'http://localhost:5180']) expect(loadConfig({ PLATFORM_IDENTITY_ISSUER: ` ${good} ` }).identityIssuer).toBe(good)
    for (const bad of ['https://id.example.com/', 'https://ID.example.com', 'id.example.com', 'https://a:b@id.example.com', 'https://id.example.com?x=1', 'nonsense']) {
      expect(problems({ PLATFORM_IDENTITY_ISSUER: bad }).join('\n')).toContain('PLATFORM_IDENTITY_ISSUER: must be an https address in small letters')
    }
    for (const env of ['staging', 'production']) {
      for (const bad of ['http://id.example.com', 'https://id.example.com:8443']) expect(problems({ NEXGILE_ENV: env, PLATFORM_IDENTITY_ISSUER: bad }).join('\n')).toContain('PLATFORM_IDENTITY_ISSUER: must be')
    }
  })
})

describe('NEXGILE_CLOUD (PLT-19)', () => {
  // D2's table, written out here rather than read from CLOUD_DEFAULTS, so a wrong cell in config.ts fails.
  // `pending` cells name a provider that is not built yet: the runner provider stays unset, a key provider stops
  // startup naming the issue that builds it. Every storage driver of the table is built (azure-blob since PLT-19 M3).
  const TABLE = {
    aws: { runner: { pending: 'kubernetes' }, runtime: 'isolated-sandbox', storage: 's3', keys: 'aws-kms' },
    gcp: { runner: { pending: 'kubernetes' }, runtime: 'microvm', storage: 'gcs', keys: 'gcp-kms' },
    azure: { runner: { pending: 'kubernetes' }, runtime: 'kata-vm-isolation', storage: 'azure-blob', keys: 'azure-key-vault' },
    oci: { runner: { pending: 'kubernetes' }, runtime: 'kata', storage: 's3', keys: 'oci-vault' },
    // ADR 0015: Fly.io has no key service; its runner provider (Fly Machines) waits for its settings, as kubernetes does
    fly: { runner: { pending: 'fly-machines' }, runtime: null, storage: 's3', keys: 'local' },
    local: { runner: 'docker', runtime: null, storage: 's3', keys: 'local' },
  } as const
  const raw = (env: Record<string, string>) => loadRaw({ ...BASE, ...env })
  const rawProblems = (env: Record<string, string>) => {
    try {
      raw(env)
    } catch (err) {
      expect(err).toBeInstanceOf(ConfigError)
      return [...(err as ConfigError).problems]
    }
    return []
  }

  for (const [cloud, row] of Object.entries(TABLE)) {
    test(`${cloud}: each default of the table, and each explicit setting wins`, () => {
      // what the cloud's key provider needs (PLT-20): its key id (and OCI Vault's crypto endpoint), and no local master key
      const kmsNeeds: Record<string, Record<string, string>> = {
        aws: { PLATFORM_KMS_KEY_ID: TEST_KMS_ARN },
        gcp: { PLATFORM_KMS_KEY_ID: 'projects/nexgile-test/locations/us-central1/keyRings/nexgile-test/cryptoKeys/workspace-secrets' },
        azure: { PLATFORM_KMS_KEY_ID: 'https://nexgile-test-ab12c.vault.azure.net/keys/workspace-secrets' },
        oci: { PLATFORM_KMS_KEY_ID: 'ocid1.key.oc1.iad.abcdefghijkl.abuwcljrsxyz0123456789', PLATFORM_KMS_ENDPOINT: 'https://abcdefghijkl-crypto.kms.us-ashburn-1.oraclecloud.com' },
        fly: {},
        local: {},
      }
      const explicitKeys: Record<string, string> = row.keys === 'local' ? {} : { PLATFORM_MASTER_KEY: '', ...kmsNeeds[cloud] }
      // what the cloud's own driver needs (azure-blob: the account and AKS's workload identity variables)
      const identity: Record<string, string> = cloud === 'azure' ? { AZURE_TENANT_ID: '7f3c1b8e-0d4a-4c2e-9a51-3e6b2f0c9d11', AZURE_CLIENT_ID: '2b9e4f60-71ac-4d3b-8e05-c4a1d7f2e6b3', AZURE_FEDERATED_TOKEN_FILE: '/var/run/secrets/azure/tokens/azure-identity-token' } : {}
      const driverNeeds: Record<string, string> = cloud === 'azure' ? { ...identity, OBJECT_STORAGE_AZURE_ACCOUNT: 'nexgiletest' } : {}
      const explicitStorage: Record<string, string> = driverNeeds
      const c = raw({ NEXGILE_CLOUD: cloud, ...explicitKeys, ...explicitStorage })
      expect(c.cloud).toBe(cloud as never)
      // RUNNER_PROVIDER
      if (typeof row.runner === 'string') expect([c.runners.provider, c.runners.pendingProvider]).toEqual([row.runner as never, null])
      else expect([c.runners.provider, c.runners.pendingProvider]).toEqual([null, row.runner.pending])
      expect(raw({ NEXGILE_CLOUD: cloud, ...explicitKeys, ...explicitStorage, RUNNER_PROVIDER: 'fake' }).runners).toMatchObject({ provider: 'fake', pendingProvider: null })
      // RUNNER_K8S_RUNTIME_CLASS
      expect(c.runners.runtimeClass).toBe(row.runtime)
      expect(raw({ NEXGILE_CLOUD: cloud, ...explicitKeys, ...explicitStorage, RUNNER_K8S_RUNTIME_CLASS: 'gvisor' }).runners.runtimeClass).toBe('gvisor')
      // OBJECT_STORAGE_DRIVER (every cloud's driver is built since PLT-19's azure-blob)
      expect(c.storage.driver).toBe(row.storage as never)
      expect(raw({ NEXGILE_CLOUD: cloud, ...explicitKeys, ...identity, OBJECT_STORAGE_DRIVER: 'memory' }).storage.driver).toBe('memory')
      // PLATFORM_KEY_PROVIDER (every cloud's KMS is built since PLT-20); an explicit local wins
      expect(c.keys.provider).toBe(row.keys as never)
      expect(raw({ NEXGILE_CLOUD: cloud, ...explicitStorage, PLATFORM_KEY_PROVIDER: 'local' }).keys.provider).toBe('local')
      if (row.keys !== 'local') {
        expect(c.keys.kms?.keyId).toBe(kmsNeeds[cloud]?.PLATFORM_KMS_KEY_ID as string)
        // the cloud's KMS needs its key id: without one, startup names the variable and the form it takes
        expect(rawProblems({ NEXGILE_CLOUD: cloud, ...explicitStorage, PLATFORM_MASTER_KEY: '' }).join('\n')).toContain(`PLATFORM_KMS_KEY_ID: required with PLATFORM_KEY_PROVIDER=${row.keys}`)
      }
    })
  }

  test('unset: no cloud, and every default stays as before PLT-19 (Docker and s3 in development, the fake and fs in test)', () => {
    const dev = raw({})
    expect([dev.cloud, dev.runners.provider, dev.runners.pendingProvider, dev.runners.runtimeClass, dev.storage.driver, dev.keys.provider]).toEqual([null, 'docker', null, null, 's3', 'local'])
    const t = raw({ NEXGILE_ENV: 'test' })
    expect([t.cloud, t.runners.provider, t.storage.driver]).toEqual([null, 'fake', 'fs'])
  })

  test('staging and production: required, local refused, anything else not a cloud; aws starts with aws-kms', () => {
    const prod = { NEXGILE_ENV: 'production', PLATFORM_PUBLIC_URL: 'https://app.example.com', PLATFORM_METRICS_TOKEN: 'm'.repeat(32), PLATFORM_MASTER_KEY: '', PLATFORM_KMS_KEY_ID: TEST_KMS_ARN }
    for (const env of ['staging', 'production']) {
      expect(rawProblems({ ...prod, NEXGILE_ENV: env })).toContain(
        `NEXGILE_CLOUD: required in ${env} (aws, gcp, azure, oci or fly: the cloud it runs on, which fills that cloud's defaults; see docs/cloud/platform-api.md)`,
      )
      expect(rawProblems({ ...prod, NEXGILE_ENV: env, NEXGILE_CLOUD: 'local' })).toContain(`NEXGILE_CLOUD: local is for development and test only, not ${env}`)
    }
    expect(rawProblems({ NEXGILE_CLOUD: 'ibm' })).toEqual(['NEXGILE_CLOUD: "ibm" is not one of aws, gcp, azure, oci, fly, local'])
    const c = raw({ ...prod, NEXGILE_CLOUD: 'aws' })
    expect([c.cloud, c.runners.provider, c.runners.pendingProvider, c.runners.runtimeClass, c.storage.driver, c.keys.provider]).toEqual(['aws', null, 'kubernetes', 'isolated-sandbox', 's3', 'aws-kms'])
    // the startup line says which cloud and what is pending, and names the KMS key
    expect(redactedConfig(c)).toMatchObject({ cloud: 'aws', runner_provider: null, runner_provider_pending: 'kubernetes', runner_runtime_class: 'isolated-sandbox', object_storage_driver: 's3', kek_provider: 'aws-kms', master_kek_id: TEST_KMS_ARN })
    // a set value is checked as before: docker is still refused in production, whatever the cloud
    expect(rawProblems({ ...prod, NEXGILE_CLOUD: 'aws', RUNNER_PROVIDER: 'docker' }).join('\n')).toContain('RUNNER_PROVIDER: docker is for development and test only')
  })

  test('fly (ADR 0015): staging starts with the local key provider, s3 and no runner provider; production refuses the local key provider', () => {
    const EDGE = 'e'.repeat(32)
    const staging = { NEXGILE_ENV: 'staging', NEXGILE_CLOUD: 'fly', PLATFORM_PUBLIC_URL: 'https://app.staging.example.com', PLATFORM_METRICS_TOKEN: 'm'.repeat(32), PLATFORM_EDGE_SECRET: EDGE }
    const c = raw(staging)
    expect([c.cloud, c.runners.provider, c.runners.pendingProvider, c.runners.runtimeClass, c.storage.driver, c.keys.provider]).toEqual(['fly', null, 'fly-machines', null, 's3', 'local'])
    expect(redactedConfig(c)).toMatchObject({ cloud: 'fly', runner_provider: null, runner_provider_pending: 'fly-machines', object_storage_driver: 's3', kek_provider: 'local', edge_secret_required: true, edge_secret_rotation: false })
    // asked for by name, the provider needs its settings (the block "fly-machines runner settings" below)
    expect(rawProblems({ ...staging, RUNNER_PROVIDER: 'fly-machines' }).join('\n')).toContain('RUNNER_FLY_APP: required with RUNNER_PROVIDER=fly-machines')
    expect(rawProblems({ ...staging, NEXGILE_ENV: 'production', PLATFORM_PUBLIC_URL: 'https://app.example.com' }).join('\n')).toContain('PLATFORM_KEY_PROVIDER: production refuses local')
  })

  test('PLATFORM_EDGE_SECRET (ADR 0015): required on fly in staging and production, a header value of 32 characters or more, with one previous value for a rotation', () => {
    const EDGE = 'e'.repeat(32)
    const fly = { NEXGILE_CLOUD: 'fly', PLATFORM_PUBLIC_URL: 'https://app.staging.example.com', PLATFORM_METRICS_TOKEN: 'm'.repeat(32) }
    for (const env of ['staging', 'production']) {
      expect(rawProblems({ ...fly, NEXGILE_ENV: env }).join('\n')).toContain(`PLATFORM_EDGE_SECRET: required in ${env} with NEXGILE_CLOUD=fly`)
      expect(rawProblems({ ...fly, NEXGILE_ENV: env, PLATFORM_EDGE_SECRET: EDGE }).join('\n')).not.toContain('PLATFORM_EDGE_SECRET')
    }
    // not required elsewhere: the other clouds keep the service on a private network, and development has no edge
    expect(raw({}).edgeSecrets).toEqual([])
    expect(raw({ NEXGILE_CLOUD: 'fly' }).edgeSecrets).toEqual([])
    expect(redactedConfig(raw({}))).toMatchObject({ edge_secret_required: false, edge_secret_rotation: false })
    expect(rawProblems({ NEXGILE_ENV: 'staging', NEXGILE_CLOUD: 'aws', PLATFORM_KEY_PROVIDER: 'local', PLATFORM_PUBLIC_URL: 'https://app.staging.example.com', PLATFORM_METRICS_TOKEN: 'm'.repeat(32) }).join('\n')).not.toContain('PLATFORM_EDGE_SECRET')
    // set anywhere, it is checked; the current one comes first
    const previous = 'p'.repeat(40)
    expect(raw({ PLATFORM_EDGE_SECRET: EDGE }).edgeSecrets).toEqual([EDGE])
    const rotating = raw({ PLATFORM_EDGE_SECRET: EDGE, PLATFORM_EDGE_SECRET_PREVIOUS: previous })
    expect(rotating.edgeSecrets).toEqual([EDGE, previous])
    expect(redactedConfig(rotating)).toMatchObject({ edge_secret_required: true, edge_secret_rotation: true })
    expect(JSON.stringify(redactedConfig(rotating))).not.toContain(EDGE)
    expect(JSON.stringify(redactedConfig(rotating))).not.toContain(previous)
    expect(rawProblems({ PLATFORM_EDGE_SECRET: 'e'.repeat(31) })).toContain('PLATFORM_EDGE_SECRET: must be at least 32 characters')
    expect(rawProblems({ PLATFORM_EDGE_SECRET: `${'e'.repeat(31)} x` })).toContain('PLATFORM_EDGE_SECRET: must be visible ASCII characters without spaces (it is sent as a header value)')
    expect(rawProblems({ PLATFORM_EDGE_SECRET_PREVIOUS: previous })).toContain('PLATFORM_EDGE_SECRET_PREVIOUS: set only with PLATFORM_EDGE_SECRET')
    expect(rawProblems({ PLATFORM_EDGE_SECRET: EDGE, PLATFORM_EDGE_SECRET_PREVIOUS: EDGE })).toContain('PLATFORM_EDGE_SECRET_PREVIOUS: is the same as PLATFORM_EDGE_SECRET')
    expect(rawProblems({ PLATFORM_EDGE_SECRET: EDGE, PLATFORM_EDGE_SECRET_PREVIOUS: 'short' })).toContain('PLATFORM_EDGE_SECRET_PREVIOUS: must be at least 32 characters')
    // as a file, like every secret
    const file = join(dir, 'edge-secret')
    writeFileSync(file, `${EDGE}\n`)
    expect(raw({ PLATFORM_EDGE_SECRET_FILE: file }).edgeSecrets).toEqual([EDGE])
  })

  test('RUNNER_K8S_RUNTIME_CLASS is a Kubernetes name', () => {
    expect(raw({ RUNNER_K8S_RUNTIME_CLASS: 'kata-vm-isolation' }).runners.runtimeClass).toBe('kata-vm-isolation')
    for (const bad of ['Kata', 'kata_vm', '-kata', 'a'.repeat(64)]) {
      expect(rawProblems({ RUNNER_K8S_RUNTIME_CLASS: bad }).join('\n')).toContain('RUNNER_K8S_RUNTIME_CLASS: ')
    }
  })
})

describe("Nexgile's model (ACC-5)", () => {
  const prod = { NEXGILE_ENV: 'production', PLATFORM_PUBLIC_URL: 'https://app.example.com', PLATFORM_METRICS_TOKEN: 'm'.repeat(32) }
  const KEY = 'sk-ant-test-hosted-key-not-real-0123456789'

  test('without a key there is no hosted model, whatever else is set; the startup line says so', () => {
    expect(loadConfig({}).hostedModel).toBeNull()
    expect(loadConfig({ PLATFORM_HOSTED_MODEL_MODELS: 'claude-haiku-5-5', PLATFORM_HOSTED_MODEL_DAILY_COST_USD: '2' }).hostedModel).toBeNull()
    expect(loadConfig({ PLATFORM_HOSTED_MODEL_API_KEY: '   ' }).hostedModel).toBeNull()
    expect(redactedConfig(loadConfig({}))).toMatchObject({ hosted_model_set: false, hosted_model_models: [], hosted_model_daily_cost_usd: null, hosted_model_fake: false })
  })

  test('with a key: the default model and 5 USD a day; a list of models, trimmed and without repeats; never the key in the startup line', () => {
    expect(loadConfig({ PLATFORM_HOSTED_MODEL_API_KEY: KEY }).hostedModel).toEqual({ apiKey: KEY, models: ['claude-opus-5-5'], dailyCostUsd: 5, fakeUrl: null })
    const listed = loadConfig({ PLATFORM_HOSTED_MODEL_API_KEY: KEY, PLATFORM_HOSTED_MODEL_MODELS: ' claude-haiku-5-5, claude-opus-5-5 ,claude-haiku-5-5,', PLATFORM_HOSTED_MODEL_DAILY_COST_USD: '2.5' })
    expect(listed.hostedModel).toMatchObject({ models: ['claude-haiku-5-5', 'claude-opus-5-5'], dailyCostUsd: 2.5 })
    const shown = JSON.stringify(redactedConfig(listed))
    expect(shown).toContain('"hosted_model_set":true')
    expect(shown).not.toContain(KEY)
  })

  test("the day's cap is never above the agent's own: the lower one holds, and lowering only the agent's still starts", () => {
    expect(loadConfig({ PLATFORM_HOSTED_MODEL_API_KEY: KEY, SPECS_AGENT_ORG_DAILY_COST_USD: '3' }).hostedModel?.dailyCostUsd).toBe(3)
    expect(loadConfig({ PLATFORM_HOSTED_MODEL_API_KEY: KEY, SPECS_AGENT_ORG_DAILY_COST_USD: '3', PLATFORM_HOSTED_MODEL_DAILY_COST_USD: '40' }).hostedModel?.dailyCostUsd).toBe(3)
    expect(loadConfig({ SPECS_AGENT_ORG_DAILY_COST_USD: '1' }).specsAgent.orgDailyCostUsd).toBe(1)
    // 0 is not a way to stop it (the flag and the key are): refused, as below 0 and a word
    expect(problems({ PLATFORM_HOSTED_MODEL_API_KEY: KEY, PLATFORM_HOSTED_MODEL_DAILY_COST_USD: '0' }).join('\n')).toContain('PLATFORM_HOSTED_MODEL_DAILY_COST_USD')
    expect(problems({ PLATFORM_HOSTED_MODEL_API_KEY: KEY, PLATFORM_HOSTED_MODEL_DAILY_COST_USD: '-1' }).join('\n')).toContain('PLATFORM_HOSTED_MODEL_DAILY_COST_USD')
    expect(problems({ PLATFORM_HOSTED_MODEL_API_KEY: KEY, PLATFORM_HOSTED_MODEL_DAILY_COST_USD: 'lots' }).join('\n')).toContain('PLATFORM_HOSTED_MODEL_DAILY_COST_USD')
  })

  test('the fake model is for development and tests only, and must be an http address; refusals never show the key', () => {
    expect(loadConfig({ PLATFORM_HOSTED_MODEL_API_KEY: KEY, PLATFORM_HOSTED_MODEL_FAKE_URL: 'http://127.0.0.1:4120/v1' }).hostedModel?.fakeUrl).toBe('http://127.0.0.1:4120/v1')
    for (const env of ['production', 'staging']) {
      const p = problems({ ...prod, NEXGILE_ENV: env, PLATFORM_HOSTED_MODEL_API_KEY: KEY, PLATFORM_HOSTED_MODEL_FAKE_URL: 'http://fake-llm:4120/v1' }).join('\n')
      expect(p).toContain(`PLATFORM_HOSTED_MODEL_FAKE_URL: refused in ${env}`)
      expect(p).not.toContain(KEY)
    }
    expect(problems({ PLATFORM_HOSTED_MODEL_API_KEY: KEY, PLATFORM_HOSTED_MODEL_FAKE_URL: 'ftp://fake/v1' }).join('\n')).toContain('PLATFORM_HOSTED_MODEL_FAKE_URL: must be an http address')
    expect(problems({ PLATFORM_HOSTED_MODEL_API_KEY: KEY, PLATFORM_HOSTED_MODEL_FAKE_URL: 'not a url' }).join('\n')).toContain('PLATFORM_HOSTED_MODEL_FAKE_URL: must be an http address')
    // a real key in production, without the fake, starts
    expect(loadConfig({ ...prod, PLATFORM_HOSTED_MODEL_API_KEY: KEY }).hostedModel).toMatchObject({ fakeUrl: null })
  })

  test('the fake model for what the service asks itself: development and tests only, an http address, and it needs no other setting', () => {
    expect(loadConfig({}).directModelFakeUrl).toBeNull()
    expect(loadConfig({ PLATFORM_DIRECT_MODEL_FAKE_URL: ' ' }).directModelFakeUrl).toBeNull()
    expect(loadConfig({ PLATFORM_DIRECT_MODEL_FAKE_URL: 'http://127.0.0.1:4120/v1' }).directModelFakeUrl).toBe('http://127.0.0.1:4120/v1')
    for (const env of ['production', 'staging']) expect(problems({ ...prod, NEXGILE_ENV: env, PLATFORM_DIRECT_MODEL_FAKE_URL: 'http://fake-llm:4120/v1' }).join('\n')).toContain(`PLATFORM_DIRECT_MODEL_FAKE_URL: refused in ${env}`)
    for (const url of ['ftp://fake/v1', 'not a url']) expect(problems({ PLATFORM_DIRECT_MODEL_FAKE_URL: url }).join('\n')).toContain('PLATFORM_DIRECT_MODEL_FAKE_URL: must be an http address')
  })

  test('a key too short, a model id with spaces or controls, more than 10 models: each stops startup naming its variable', () => {
    const p = (env: Record<string, string>) => problems(env).join('\n')
    expect(p({ PLATFORM_HOSTED_MODEL_API_KEY: 'short' })).toContain('PLATFORM_HOSTED_MODEL_API_KEY: too short to be a provider key')
    expect(p({ PLATFORM_HOSTED_MODEL_API_KEY: 'short' })).not.toContain('short"')
    expect(p({ PLATFORM_HOSTED_MODEL_API_KEY: KEY, PLATFORM_HOSTED_MODEL_MODELS: 'claude opus' })).toContain('PLATFORM_HOSTED_MODEL_MODELS: "claude opus" is not a model id')
    expect(p({ PLATFORM_HOSTED_MODEL_API_KEY: KEY, PLATFORM_HOSTED_MODEL_MODELS: 'claude-\u0007bell' })).toContain('PLATFORM_HOSTED_MODEL_MODELS')
    expect(p({ PLATFORM_HOSTED_MODEL_API_KEY: KEY, PLATFORM_HOSTED_MODEL_MODELS: Array.from({ length: 11 }, (_, i) => `m-${i}`).join(',') })).toContain('PLATFORM_HOSTED_MODEL_MODELS: at most 10 models')
    expect(loadConfig({ PLATFORM_HOSTED_MODEL_API_KEY: KEY, PLATFORM_HOSTED_MODEL_MODELS: Array.from({ length: 10 }, (_, i) => `m-${i}`).join(',') }).hostedModel?.models).toHaveLength(10)
  })

  test('the key may come from _FILE, trimmed', () => {
    const file = join(dir, 'hosted-model-key')
    writeFileSync(file, `${KEY}\n`)
    expect(loadConfig({ PLATFORM_HOSTED_MODEL_API_KEY_FILE: file }).hostedModel?.apiKey).toBe(KEY)
  })
})

describe('what agents may spend', () => {
  test('what an organisation may set for its agents at most: defaults, and each variable', () => {
    expect(loadConfig({}).agentLimitsMax).toEqual({ specsDayUsd: 1000, recoveryDayUsd: 1000, runsDayUsd: 5000, runUsd: 500, requestUsd: 200, runsAtOnce: 100, jobsAtOnce: 10, answersPerPerson: 500 })
    const set = loadConfig({
      AGENT_LIMITS_MAX_SPECS_DAY_USD: '1',
      AGENT_LIMITS_MAX_RECOVERY_DAY_USD: '2',
      AGENT_LIMITS_MAX_RUNS_DAY_USD: '3',
      AGENT_LIMITS_MAX_RUN_USD: '4.5',
      AGENT_LIMITS_MAX_REQUEST_USD: '8.5',
      AGENT_LIMITS_MAX_RUNS_AT_ONCE: '5',
      AGENT_LIMITS_MAX_JOBS_AT_ONCE: '6',
      AGENT_LIMITS_MAX_ANSWERS_PER_PERSON: '7',
    })
    expect(set.agentLimitsMax).toEqual({ specsDayUsd: 1, recoveryDayUsd: 2, runsDayUsd: 3, runUsd: 4.5, requestUsd: 8.5, runsAtOnce: 5, jobsAtOnce: 6, answersPerPerson: 7 })
    for (const [name, wrong] of [['AGENT_LIMITS_MAX_RUN_USD', '0'], ['AGENT_LIMITS_MAX_JOBS_AT_ONCE', '101'], ['AGENT_LIMITS_MAX_RUNS_AT_ONCE', 'many']] as const) expect(() => loadConfig({ [name]: wrong })).toThrow(ConfigError)
  })
})

describe('long recovery runs (RPO-7.2)', () => {
  test('5 USD an area and 25 USD a day; a day has room for one area at least; both are in the startup line', () => {
    expect(loadConfig({}).specsRecovery).toEqual({ orgDailyCostUsd: 25, areaMaxCostUsd: 5 })
    const set = loadConfig({ SPECS_RECOVERY_ORG_DAILY_COST_USD: '40', SPECS_RECOVERY_AREA_MAX_COST_USD: '2.5' })
    expect(set.specsRecovery).toEqual({ orgDailyCostUsd: 40, areaMaxCostUsd: 2.5 })
    expect(redactedConfig(set)).toMatchObject({ specs_recovery_org_daily_cost_usd: 40, specs_recovery_area_max_cost_usd: 2.5 })
    expect(problems({ SPECS_RECOVERY_ORG_DAILY_COST_USD: '4' })).toEqual(['SPECS_RECOVERY_ORG_DAILY_COST_USD: must be at least SPECS_RECOVERY_AREA_MAX_COST_USD'])
    for (const value of ['0', '-1', 'much']) expect(problems({ SPECS_RECOVERY_AREA_MAX_COST_USD: value }).join('\n')).toContain('SPECS_RECOVERY_AREA_MAX_COST_USD')
  })
})

describe('emails to projects (SRC-13)', () => {
  const secret = 's'.repeat(32)
  const mail = { PLATFORM_INBOUND_MAIL_DOMAIN: 'In.Example.com ', PLATFORM_INBOUND_MAIL_SECRET: secret }

  test('none without the settings; with them the domain, and the secret before a change as well', () => {
    expect(loadConfig().inboundMail).toBeNull()
    expect(loadConfig({ PLATFORM_INBOUND_MAIL_DOMAIN: '', PLATFORM_INBOUND_MAIL_SECRET: '' }).inboundMail).toBeNull()
    expect(loadConfig(mail).inboundMail).toEqual({ domain: 'in.example.com', secrets: [secret] })
    expect(loadConfig({ ...mail, PLATFORM_INBOUND_MAIL_SECRET_PREVIOUS: 'o'.repeat(32) }).inboundMail?.secrets).toEqual([secret, 'o'.repeat(32)])
  })

  test('the startup line has the domain and no secret', () => {
    const line = JSON.stringify(redactedConfig(loadConfig(mail)))
    expect(line).toContain('in.example.com')
    expect(line).not.toContain(secret)
  })

  test('each setting is checked, and a mistake is named by its setting', () => {
    const cases: Array<[Record<string, string>, string]> = [
      [{ PLATFORM_INBOUND_MAIL_DOMAIN: 'in.example.com' }, 'PLATFORM_INBOUND_MAIL_SECRET: required'],
      [{ PLATFORM_INBOUND_MAIL_SECRET: secret }, 'PLATFORM_INBOUND_MAIL_DOMAIN: required'],
      [{ PLATFORM_INBOUND_MAIL_SECRET_PREVIOUS: secret }, 'PLATFORM_INBOUND_MAIL_SECRET: required'],
      [{ ...mail, PLATFORM_INBOUND_MAIL_DOMAIN: 'shop@example.com' }, 'PLATFORM_INBOUND_MAIL_DOMAIN: must be a host name'],
      [{ ...mail, PLATFORM_INBOUND_MAIL_DOMAIN: 'localhost' }, 'PLATFORM_INBOUND_MAIL_DOMAIN: must be a host name'],
      [{ ...mail, PLATFORM_INBOUND_MAIL_SECRET: 'short' }, 'PLATFORM_INBOUND_MAIL_SECRET: must be at least 32'],
      [{ ...mail, PLATFORM_INBOUND_MAIL_SECRET: `${secret} ä` }, 'PLATFORM_INBOUND_MAIL_SECRET: must be visible ASCII'],
      [{ ...mail, PLATFORM_INBOUND_MAIL_SECRET_PREVIOUS: secret }, 'PLATFORM_INBOUND_MAIL_SECRET_PREVIOUS: is the same'],
    ]
    for (const [env, start] of cases) {
      const found = problems(env)
      expect({ start, found: found.some((p) => p.startsWith(start)) }).toEqual({ start, found: true })
      expect(found.join('\n')).not.toContain(secret)
    }
  })
})
