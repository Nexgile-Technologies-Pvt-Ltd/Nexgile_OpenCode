/**
 * OPS-10 step 2 without a database: what `buildLaunchStatus` answers from the configuration, the flags, the legal
 * versions and the counts query (a fake transaction here; the counts against PostgreSQL are in
 * test/launch-status.integration.ts), and the operator route `GET /internal/v1/ops/launch-status`: only with the
 * operator token and the `X-Nexgile-Operator` header, and only on the internal listener.
 */
import { describe, expect, test } from 'bun:test'
import type { Db, Tx } from '@nexgile/db'
import { LEGAL_VERSIONS, type AcceptedDocument, type LegalVersion } from '@nexgile/platform-client'
import { LAUNCH_STATUS_PATH, LaunchStatus } from '@nexgile/platform-client/internal'
import { testConfig, type PlatformConfig } from '../../config.ts'
import { FlagService, type FlagRules } from '../../flags/flags.ts'
import { FLAGS } from '../../flags/registry.ts'
import { createCapturingLogger } from '../../observability/logger.ts'
import { buildTestApp } from '../../../test/helpers/test-app.ts'
import { fakeDb } from '../../../test/helpers/fake-db.ts'
import { buildLaunchStatus, LaunchStatusUnavailable, type LaunchStatusDeps } from '../launch-status.ts'

const SHA = '3f2c9a1b7e4d5c6a8b9f0e1d2c3b4a5f6e7d8c9b'
const OPERATOR_TOKEN = 'unit-operator-token-0123456789abcdef'

interface Query {
  name: string
  text: string
  values: unknown[]
}

/** A piece of a statement. */
class Fragment extends String {}

/** A Db whose `system` runs the callback with a transaction that answers each named query from `answers`. */
function countsDb(answers: Record<string, unknown[]>): Db & { tasks: string[]; queries: Query[] } {
  const db = Object.assign(fakeDb(), { tasks: [] as string[], queries: [] as Query[] })
  const tag = (name: string) => async (strings: TemplateStringsArray, ...values: unknown[]) => {
    // a fragment is part of the text, not a value
    db.queries.push({ name, text: strings.reduce((text, s, i) => `${text}${values[i - 1] instanceof Fragment ? values[i - 1] : '$'}${s}`), values: values.filter((v) => !(v instanceof Fragment)) })
    return answers[name] ?? []
  }
  db.system = (async (task: string, fn: (tx: Tx) => Promise<unknown>) => {
    db.tasks.push(task)
    return fn({ sql: tag('sql'), named: tag, fragment: (strings: TemplateStringsArray, ...values: unknown[]) => new Fragment(String.raw({ raw: strings }, ...values)) } as unknown as Tx)
  }) as Db['system']
  return db
}

const COUNTS = {
  'launch.status.external': [{ orgs: '4', users: '11' }],
  'launch.status.last_runs': [
    { kind: 'abuse.detect', at: new Date('2026-12-02T09:55:00Z') },
    { kind: 'privacy.retention', at: new Date('2026-12-02T03:00:00Z') },
  ],
}

function flagService(stored: Record<string, FlagRules> | 'failing' = {}): FlagService {
  const { logger } = createCapturingLogger({ env: 'test', version: 'test' })
  return new FlagService({
    env: 'production',
    logger,
    source: {
      async load() {
        if (stored === 'failing') throw new Error('database down')
        return new Map(Object.entries(stored))
      },
    },
  })
}

function deps(o: { config?: Partial<PlatformConfig>; flags?: FlagService; db?: Db; versions?: Record<AcceptedDocument, readonly LegalVersion[]> } = {}): LaunchStatusDeps {
  const base = testConfig()
  return {
    config: { ...base, env: 'production', version: SHA, runners: { ...base.runners, maxRunningRunners: 20 }, email: { ...base.email, provider: 'smtp' }, identity: { ...base.identity, staffEmailDomains: ['nexgile.test'] }, ...o.config },
    db: o.db ?? countsDb(COUNTS),
    flags: o.flags ?? flagService(),
    legal: { versions: o.versions ?? LEGAL_VERSIONS },
  }
}

describe('buildLaunchStatus', () => {
  test('answers every fact of step 2 in the route schema: the release, the flags, the cap, the counts, the last runs, the legal versions and the email provider', async () => {
    const status = await buildLaunchStatus(deps())
    expect(LaunchStatus.parse(status)).toEqual(status)
    expect(status).toEqual({
      env: 'production',
      release: SHA,
      flags: FLAGS.map((f) => ({ key: f.key, enabled: f.defaultOn, killSwitch: f.killSwitch })),
      betaAllowlist: false,
      maxRunningRunners: 20,
      externalOrgs: 4,
      externalUsers: 11,
      abuseDetectorLastRunAt: '2026-12-02T09:55:00.000Z',
      retentionJobLastRunAt: '2026-12-02T03:00:00.000Z',
      legalVersions: { terms: '2026-12-02', 'acceptable-use': '2026-12-02', privacy: '2026-12-02' },
      emailProvider: 'smtp',
    })
    expect(status.flags.filter((f) => f.killSwitch).length).toBeGreaterThan(5)
  })

  test('the flags are the stored rules read now: a kill switch turned off is off, the beta allow-list at 100% is on', async () => {
    const status = await buildLaunchStatus(deps({ flags: flagService({ 'cloud.terminal': { enabled: false }, 'cloud.beta_allowlist': { enabled: true, percent: 100 } }) }))
    expect(status.flags.find((f) => f.key === 'cloud.terminal')).toEqual({ key: 'cloud.terminal', enabled: false, killSwitch: true })
    expect(status.flags.find((f) => f.key === 'cloud.beta_allowlist')).toEqual({ key: 'cloud.beta_allowlist', enabled: true, killSwitch: false })
    expect(status.betaAllowlist).toBe(true)
  })

  test('the beta allow-list on for some organisations only is not on for the environment', async () => {
    const status = await buildLaunchStatus(deps({ flags: flagService({ 'cloud.beta_allowlist': { enabled: true, percent: 50 } }) }))
    expect(status.betaAllowlist).toBe(false)
  })

  test('flags that cannot be read refuse the answer instead of reporting the defaults; after one good read the rules last read stay', async () => {
    await expect(buildLaunchStatus(deps({ flags: flagService('failing') }))).rejects.toBeInstanceOf(LaunchStatusUnavailable)
    let fail = false
    const { logger } = createCapturingLogger({ env: 'test', version: 'test' })
    const flags = new FlagService({
      env: 'production',
      logger,
      source: {
        async load() {
          if (fail) throw new Error('database down')
          return new Map([['cloud.terminal', { enabled: false }]])
        },
      },
    })
    expect(await flags.refresh()).toBe(true)
    fail = true
    const status = await buildLaunchStatus(deps({ flags }))
    expect(status.flags.find((f) => f.key === 'cloud.terminal')?.enabled).toBe(false)
  })

  test('a development build has no release; the legal versions are the newest the service publishes', async () => {
    const versions: Record<AcceptedDocument, readonly LegalVersion[]> = { ...LEGAL_VERSIONS, terms: [...LEGAL_VERSIONS.terms, { version: '2027-03-01', requiresReacceptance: true }] }
    const status = await buildLaunchStatus(deps({ config: { version: 'dev' }, versions }))
    expect(status.release).toBeNull()
    expect(status.legalVersions.terms).toBe('2027-03-01')
  })

  test('jobs that never finished have no last run', async () => {
    const status = await buildLaunchStatus(deps({ db: countsDb({ 'launch.status.external': [{ orgs: 0, users: 0 }] }) }))
    expect(status).toMatchObject({ externalOrgs: 0, externalUsers: 0, abuseDetectorLastRunAt: null, retentionJobLastRunAt: null })
  })

  test('the counts run in the system task launch.status, only read, and leave out the synthetic, load-test and staff organisations', async () => {
    const db = countsDb(COUNTS)
    await buildLaunchStatus(deps({ db, config: { identity: { ...testConfig().identity, staffEmailDomains: ['nexgile.test', 'nexgile.example'] } } }))
    expect(db.tasks).toEqual(['launch.status'])
    expect(db.queries.map((q) => q.name)).toEqual(['launch.status.external', 'launch.status.last_runs'])
    for (const q of db.queries) expect(q.text).not.toMatch(/\b(insert|update|delete|truncate)\b/i)
    const external = db.queries[0]!
    expect(external.values).toEqual(['{"nexgile.test","nexgile.example"}', 'nexgile-synthetic', 'nexgile-load-%'])
    expect(external.text).toContain("m.role = 'owner'")
    expect(external.text).toContain('o.deleted_at is null')
    expect(external.text).toContain('u.deleted_at is null')
    expect(db.queries[1]!.values).toEqual(['{"abuse.detect","privacy.retention"}'])
    expect(db.queries[1]!.text).toContain("status = 'done'")
  })
})

describe('GET /internal/v1/ops/launch-status', () => {
  const app = (config: Partial<PlatformConfig> = { operatorToken: OPERATOR_TOKEN }) =>
    buildTestApp({ config: { ...config, version: SHA, identity: { ...testConfig().identity, staffEmailDomains: ['nexgile.test'] } }, deps: { db: countsDb(COUNTS), flags: flagService() } })
  const headers = (o: { token?: string | null; operator?: string | null } = {}) => {
    const h: Record<string, string> = {}
    if (o.token !== null) h.authorization = `Bearer ${o.token ?? OPERATOR_TOKEN}`
    if (o.operator !== null) h['x-nexgile-operator'] = o.operator ?? 'launch-check'
    return h
  }

  test('answers the status with the operator token and the operator header on the internal listener, not to be cached', async () => {
    const a = app()
    const res = await a.request(LAUNCH_STATUS_PATH, { listener: 'internal', headers: headers() })
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    const body = LaunchStatus.parse(await res.json())
    expect(body).toMatchObject({ env: 'test', release: SHA, externalOrgs: 4, externalUsers: 11, abuseDetectorLastRunAt: '2026-12-02T09:55:00.000Z' })
    expect(body.flags.length).toBe(FLAGS.length)
  })

  test('401 without the token or with another one; 400 with the token but without a valid operator name', async () => {
    const a = app()
    const call = async (h: Record<string, string>) => {
      const res = await a.request(LAUNCH_STATUS_PATH, { listener: 'internal', headers: h })
      return { status: res.status, code: ((await res.json()) as { error?: { code?: string } }).error?.code }
    }
    expect(await call(headers({ token: null }))).toEqual({ status: 401, code: 'unauthenticated' })
    expect(await call(headers({ token: null, operator: null }))).toEqual({ status: 401, code: 'unauthenticated' })
    expect(await call(headers({ token: 'not-the-operator-token' }))).toEqual({ status: 401, code: 'unauthenticated' })
    expect(await call(headers({ operator: null }))).toEqual({ status: 400, code: 'bad_request' })
    expect(await call(headers({ operator: 'Not A Name!' }))).toEqual({ status: 400, code: 'bad_request' })
  })

  test('the public listener does not have the path, even with the token (404)', async () => {
    const res = await app().request(LAUNCH_STATUS_PATH, { headers: headers() })
    expect(res.status).toBe(404)
  })

  test('without PLATFORM_OPERATOR_TOKEN the route is not bound at all (404)', async () => {
    const res = await app({ operatorToken: null }).request(LAUNCH_STATUS_PATH, { listener: 'internal', headers: headers() })
    expect(res.status).toBe(404)
  })

  test('flags that cannot be read answer 503, not a status', async () => {
    const a = buildTestApp({ config: { operatorToken: OPERATOR_TOKEN }, deps: { db: countsDb(COUNTS), flags: flagService('failing') } })
    const res = await a.request(LAUNCH_STATUS_PATH, { listener: 'internal', headers: headers() })
    expect(res.status).toBe(503)
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('unavailable')
  })
})
