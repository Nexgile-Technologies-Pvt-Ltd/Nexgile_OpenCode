/**
 * The staging and production startup checks of the database: the role check (exported, called directly so the TLS
 * check does not fail first) and the TLS rule, with roles created by the test.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { SQL } from 'bun'
import { UNSAFE_ROLE_MESSAGE, UnsafeDatabaseRoleError } from '@nexgile/db'
import { DEV_APP_PASSWORD, DEV_APP_ROLE } from '@nexgile/db/src/connect.ts'
import { testAdminUrl } from '@nexgile/db/src/testing.ts'
import { withCredentials } from '@nexgile/db/src/url.ts'
import { randomBytes } from 'node:crypto'
import { checkDatabaseTls } from '../src/config.ts'
import { checkDatabaseRole } from '../src/database.ts'
import { baseEnv, spawnPlatform } from './helpers/process.ts'
import { FIXTURE, platformTestDb, type PlatformTestDb } from './helpers/platform-db.ts'

const suffix = randomBytes(4).toString('hex')
const password = `pw-${randomBytes(8).toString('hex')}`
const ROLES = { super: `plt02_super_${suffix}`, bypass: `plt02_bypass_${suffix}`, owner: `plt02_owner_${suffix}`, plain: `plt02_plain_${suffix}` }
let t: PlatformTestDb
const server = new SQL(testAdminUrl(), { max: 1 })
const urlFor = (user: string, pw = password) => withCredentials(t.url, { user, password: pw })

beforeAll(async () => {
  t = await platformTestDb()
  await server.unsafe(`create role ${ROLES.super} login superuser password '${password}'`)
  await server.unsafe(`create role ${ROLES.bypass} login bypassrls password '${password}'`)
  await server.unsafe(`create role ${ROLES.owner} login password '${password}'`)
  await server.unsafe(`create role ${ROLES.plain} login password '${password}'`)
  await t.admin.unsafe(`create table plt02_owned (id int); alter table plt02_owned owner to ${ROLES.owner}`)
})
afterAll(async () => {
  await t?.drop()
  for (const r of Object.values(ROLES)) await server.unsafe(`drop role if exists ${r}`).catch(() => {})
  await server.close()
})

async function refusal(url: string): Promise<UnsafeDatabaseRoleError> {
  const err = await checkDatabaseRole(url).then(
    () => null,
    (e: unknown) => e,
  )
  expect(err).toBeInstanceOf(UnsafeDatabaseRoleError)
  return err as UnsafeDatabaseRoleError
}

describe('checkDatabaseRole (NEXGILE_ENV=production startup)', () => {
  test('refuses a superuser', async () => {
    const err = await refusal(urlFor(ROLES.super))
    expect(err.message).toStartWith('database role must not be a superuser, have BYPASSRLS or own tables')
    expect(err.reasons).toContain('superuser')
    expect(err.message).not.toContain(password)
  })

  test('refuses a role with BYPASSRLS', async () => {
    const err = await refusal(urlFor(ROLES.bypass))
    expect(err.message).toStartWith(UNSAFE_ROLE_MESSAGE)
    expect(err.reasons).toEqual(['BYPASSRLS'])
  })

  test('refuses a role that owns tables', async () => {
    const err = await refusal(urlFor(ROLES.owner))
    expect(err.reasons).toEqual(['owns 1 table(s)'])
  })

  test('passes for nexgile_app and for a plain role', async () => {
    await checkDatabaseRole(urlFor(DEV_APP_ROLE, DEV_APP_PASSWORD))
    await checkDatabaseRole(urlFor(ROLES.plain))
  })
})

describe('TLS to the database (production)', () => {
  test('checkDatabaseTls refuses a DATABASE_URL without sslmode=require or verify-full, naming the variable only', () => {
    const problems = checkDatabaseTls('production', { DATABASE_URL: urlFor(DEV_APP_ROLE), DATABASE_SYSTEM_URL: `${urlFor(ROLES.bypass)}?sslmode=verify-full` })
    expect(problems).toEqual(['DATABASE_URL: must set sslmode=require or sslmode=verify-full in production'])
  })

  test('the production process stops at startup naming DATABASE_URL, never its value', async () => {
    const p = spawnPlatform(FIXTURE, {
      env: baseEnv({
        NEXGILE_ENV: 'production',
        NEXGILE_TEST_FAKE_DB: '0',
        PLATFORM_PUBLIC_URL: 'https://app.example.com',
        PLATFORM_METRICS_TOKEN: 'm'.repeat(32),
        PLATFORM_OIDC_ISSUER: 'https://account.example.com',
        PLATFORM_OIDC_CLIENT_ID: 'nexgile-web',
        DATABASE_URL: urlFor(ROLES.plain),
        DATABASE_SYSTEM_URL: `${urlFor(ROLES.bypass)}?sslmode=require`,
        // PLT-19: production needs the cloud; PLT-20: its key provider is NEXGILE_CLOUD's aws-kms (a key ARN, and no
        // local master key), so DATABASE_URL is the one problem: startup stops at the configuration, before any KMS call.
        NEXGILE_CLOUD: 'aws',
        PLATFORM_KMS_KEY_ID: 'arn:aws:kms:us-east-2:111111111111:key/1234abcd-12ab-34cd-56ef-1234567890ab',
        PLATFORM_MASTER_KEY: '',
        // PLT-15: production also refuses a plain-HTTP internal listener without this opt-in.
        PLATFORM_INTERNAL_PLAINTEXT_OK: '1',
        // PLT-17: production takes only the s3 driver (baseEnv's memory store is refused there).
        OBJECT_STORAGE_DRIVER: 's3',
        OBJECT_STORAGE_ENDPOINT: 'https://s3.example.com',
        // PLT-12: production sends email through an SMTP server over TLS, from a named sender.
        PLATFORM_SMTP_URL: 'smtps://smtp.example.com:465',
        PLATFORM_EMAIL_FROM: 'no-reply@example.com',
        PLATFORM_UNSUBSCRIBE_KEY: 'dXV1dXV1dXV1dXV1dXV1dXV1dXV1dXV1dXV1dXV1dXU=',
        // OPS-13: staging and production name the environment's cap on running runners.
        PLATFORM_MAX_RUNNING_RUNNERS: '100',
      }),
    })
    expect(await p.exited).toBe(1)
    const fatal = p.entries().find((e) => e.level === 'fatal')
    expect(fatal?.event).toBe('config_invalid')
    expect(fatal?.problems).toEqual(['DATABASE_URL - must set sslmode=require or sslmode=verify-full in production'])
    expect(p.lines.join('\n')).not.toContain(password)
  }, 20_000)

  test('with sslmode=require the client asks the server for TLS (the local server has none, so it is refused)', async () => {
    const err = await checkDatabaseRole(`${urlFor(ROLES.plain)}?sslmode=require`).then(
      () => null,
      (e: unknown) => e as Error,
    )
    expect(err).not.toBeNull()
    expect(String(err?.message)).not.toContain(password)
  })
})
