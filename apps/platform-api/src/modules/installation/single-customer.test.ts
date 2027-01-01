/**
 * CTL-10: the platform starts with what the OpenTofu part gives it for one customer (infra/tofu/envs/customer-aws and customer-azure). The two
 * files `tests/settings.json` there are what the modules answer for a made-up customer; `tofu test` holds them to the modules, and this test holds the
 * platform to them: a setting that one side renames fails here or there.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ConfigError, loadConfig } from '../../config.ts'
import { createRunnerCa } from '../runners/providers/runner-ca.ts'

const ENVS = join(import.meta.dir, '../../../../../infra/tofu/envs')
const dir = mkdtempSync(join(tmpdir(), 'single-customer-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const ca = createRunnerCa({ commonName: 'made-up CA of an installation' })

/** Made-up values of the right shape for each secret the settings name by its file. */
const SECRETS: Record<string, string> = {
  DATABASE_URL: 'postgres://nexgile_app:made-up@db.shop.example:5432/nexgile?sslmode=verify-full',
  DATABASE_SYSTEM_URL: 'postgres://nexgile_system:made-up@db.shop.example:5432/nexgile?sslmode=verify-full',
  PLATFORM_SMTP_URL: 'smtps://mailer:made-up@mail.shop.example:465',
  RUNNER_TLS_CA: ca.certPem,
  RUNNER_TLS_CA_KEY: ca.keyPem,
  INTERNAL_TLS_CERT: '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n',
  INTERNAL_TLS_KEY: '-----BEGIN PRIVATE KEY-----\nMIIE\n-----END PRIVATE KEY-----\n',
}
/** Where the secrets are mounted in the pod (infra/tofu/modules/api-service). */
const MOUNTED = '/run/secrets/nexgile/'
const secretFor = (name: string) => SECRETS[name] ?? Buffer.from(name.padEnd(32, '.').slice(0, 32)).toString('base64')

function settingsOf(cloud: 'aws' | 'azure', change: Record<string, string | undefined> = {}): Record<string, string> {
  const given = JSON.parse(readFileSync(join(ENVS, `customer-${cloud}`, 'tests/settings.json'), 'utf8')) as Record<string, string>
  const folder = join(dir, cloud)
  mkdirSync(folder, { recursive: true })
  // Kubernetes says the first two to every pod, and Azure the others to one that has an identity
  const env: Record<string, string> = {
    KUBERNETES_SERVICE_HOST: '10.60.0.1',
    KUBERNETES_SERVICE_PORT: '443',
    ...(cloud === 'azure' && {
      AZURE_TENANT_ID: '44444444-4444-4444-4444-444444444444',
      AZURE_CLIENT_ID: 'cccccccc-0000-4000-8000-000000000001',
      AZURE_FEDERATED_TOKEN_FILE: '/var/run/secrets/azure/tokens/azure-identity-token',
      AZURE_AUTHORITY_HOST: 'https://login.microsoftonline.com/',
    }),
  }
  for (const [name, value] of Object.entries({ ...given, ...change })) {
    if (value === undefined) continue
    // what the image brings along stands in the repository
    env[name] = value.startsWith('/app/') ? join(ENVS, '../../..', value.slice('/app/'.length)) : value
    if (!value.startsWith(MOUNTED)) continue
    const secret = value.slice(MOUNTED.length)
    env[name] = join(folder, secret)
    writeFileSync(env[name], secretFor(secret))
  }
  return env
}
const problemsOf = (env: Record<string, string>) => {
  try {
    loadConfig(env)
    return []
  } catch (error) {
    if (error instanceof ConfigError) return error.message.split('\n')
    throw error
  }
}

describe.each(['aws', 'azure'] as const)('an installation for one customer on %s', (cloud) => {
  test('the platform takes the settings as they are', () => {
    expect(problemsOf(settingsOf(cloud))).toEqual([])
    const config = loadConfig(settingsOf(cloud))
    expect({ env: config.env, one: config.singleOrg, cloud: config.cloud, email: config.identity.emailSignIn }).toEqual({ env: 'production', one: true, cloud, email: false })
    expect([config.publicUrl, config.identity.issuer]).toEqual(['https://app.nexgile.shop.example', 'https://sign-in.shop.example'])
  })

  test('nobody gets in beside the sign-in of the company', () => {
    const { PLATFORM_EMAIL_SIGNIN: _, ...unsaid } = settingsOf(cloud)
    expect(loadConfig(unsaid).identity.emailSignIn).toBe(false)
    expect(problemsOf(settingsOf(cloud, { PLATFORM_EMAIL_SIGNIN: '1' })).join()).toContain('PLATFORM_EMAIL_SIGNIN: must be off with PLATFORM_SINGLE_ORG=1')
    expect(problemsOf(settingsOf(cloud, { PLATFORM_OIDC_ISSUER: undefined })).join()).toContain('PLATFORM_OIDC_ISSUER: required with PLATFORM_SINGLE_ORG=1')
    expect(problemsOf(settingsOf(cloud, { PLATFORM_OIDC_CLIENT_ID: undefined })).join()).toContain('PLATFORM_OIDC_CLIENT_ID: required in production')
  })

  test('the hosted product may keep its sign-in by email', () => {
    const problems = problemsOf(settingsOf(cloud, { PLATFORM_SINGLE_ORG: '0', PLATFORM_EMAIL_SIGNIN: '1' }))
    expect(problems.filter((p) => p.includes('EMAIL_SIGNIN') || p.includes('OIDC'))).toEqual([])
  })
})
