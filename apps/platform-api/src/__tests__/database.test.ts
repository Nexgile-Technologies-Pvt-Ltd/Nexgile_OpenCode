/** The database glue of platform-api without PostgreSQL: metrics and log events, 503 mapping, audit rows, startup errors. */
import { describe, expect, test } from 'bun:test'
import { DbPoolTimeoutError, DbStatementTimeoutError, DbUnavailableError, type AuditEventInput, type AuditWriter } from '@nexgile/db'
import { HEALTH_ROUTES } from '@nexgile/platform-client'
import type { AuditEvent } from '../audit.ts'
import { auditActor, createDbMetrics, createDbObserver, dbAuditHook, MigrationsMissingError, notConnectedDb, registerDatabaseReadiness, SLOW_QUERY_MS } from '../database.ts'
import { ReadinessRegistry } from '../modules/health/readiness.ts'
import { createCapturingLogger, createLogger } from '../observability/logger.ts'
import { MetricsRegistry } from '../observability/metrics.ts'
import { fakeDb, FAKE_DB_MESSAGE } from '../../test/helpers/fake-db.ts'
import { publicHandler, thingsCreate } from '../../test/helpers/routes.ts'
import { buildTestApp } from '../../test/helpers/test-app.ts'

describe('db observer', () => {
  test('each Db.system() call increments db_system_access_total{task} and logs db_system at debug', () => {
    const registry = new MetricsRegistry()
    const metrics = createDbMetrics(registry)
    const { logger, entries } = createCapturingLogger()
    const observer = createDbObserver(metrics, logger)
    observer.onSystemAccess!('jobs.claim')
    observer.onSystemAccess!('jobs.claim')
    observer.onSystemAccess!('retention.sweep')
    expect(metrics.systemAccess.get({ task: 'jobs.claim' })).toBe(2)
    expect(registry.render()).toContain('db_system_access_total{task="jobs.claim"} 2')
    expect(registry.render()).toContain('db_system_access_total{task="retention.sweep"} 1')
    expect(entries().filter((e) => e.event === 'db_system').map((e) => [e.level, e.task])).toEqual([
      ['debug', 'jobs.claim'],
      ['debug', 'jobs.claim'],
      ['debug', 'retention.sweep'],
    ])
  })

  test('queries feed the duration histogram; one over 500 ms logs db_slow_query with the name only', () => {
    const registry = new MetricsRegistry()
    const { logger, entries } = createCapturingLogger()
    const observer = createDbObserver(createDbMetrics(registry), logger)
    observer.onQuery!('orgs.list', 3, false)
    observer.onQuery!('orgs.slow', SLOW_QUERY_MS + 120, false)
    const text = registry.render()
    expect(text).toContain('db_query_duration_seconds_count{name="orgs.list"} 1')
    expect(text).toContain('db_query_duration_seconds_bucket{name="orgs.list",le="0.005"} 1')
    const slow = entries().filter((e) => e.event === 'db_slow_query')
    expect(slow).toHaveLength(1)
    expect(slow[0]).toMatchObject({ level: 'warn', query: 'orgs.slow', duration_ms: 620 })
  })

  test('pool changes set db_pool_in_use and db_pool_waiting', () => {
    const registry = new MetricsRegistry()
    const metrics = createDbMetrics(registry)
    const observer = createDbObserver(metrics, createCapturingLogger().logger)
    observer.onPool!('app', 3, 2)
    observer.onPool!('system', 1, 0)
    expect(metrics.poolInUse.get({ pool: 'app' })).toBe(3)
    expect(metrics.poolWaiting.get({ pool: 'app' })).toBe(2)
    expect(registry.render()).toContain('db_pool_waiting{pool="system"} 0')
  })
})

describe('database errors in requests', () => {
  const route = { ...HEALTH_ROUTES, 'things.create': thingsCreate }
  const appThrowing = (err: Error) =>
    buildTestApp({ routes: route, extraHandlers: () => ({ 'things.create': publicHandler({ handle: async () => Promise.reject(err) }) }) })
  const post = (app: ReturnType<typeof buildTestApp>) =>
    app.request('/api/v1/things', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:8080' }, body: JSON.stringify({ name: 'x' }) })

  test('a pool timeout answers 503 unavailable with a db_pool_timeout line', async () => {
    const app = appThrowing(new DbPoolTimeoutError('things.insert', 5001))
    const res = await post(app)
    expect(res.status).toBe(503)
    expect(res.headers.get('retry-after')).toBe('1')
    const body = (await res.json()) as { error: { code: string } }
    expect(body.error.code).toBe('unavailable')
    const line = app.logs().find((e) => e.event === 'db_pool_timeout')
    expect(line).toMatchObject({ level: 'warn', query: 'things.insert', route: 'things.create' })
    expect(app.logs().some((e) => e.event === 'request_failed')).toBe(false)
  })

  test('a statement timeout answers 503 with a db_statement_timeout line naming the query', async () => {
    const app = appThrowing(new DbStatementTimeoutError('things.slow_report'))
    const res = await post(app)
    expect(res.status).toBe(503)
    expect(app.logs().find((e) => e.event === 'db_statement_timeout')).toMatchObject({ query: 'things.slow_report' })
  })

  test('a lost connection answers 503 with db_unavailable', async () => {
    const app = appThrowing(new DbUnavailableError('connection', 'The database connection failed', 'things.insert'))
    expect((await post(app)).status).toBe(503)
    expect(app.logs().some((e) => e.event === 'db_unavailable')).toBe(true)
  })

  test('another database error stays a 500 internal', async () => {
    const app = appThrowing(Object.assign(new Error('duplicate key value violates unique constraint'), { errno: '23505' }))
    const res = await post(app)
    expect(res.status).toBe(500)
    expect(app.logs().some((e) => e.event === 'request_failed')).toBe(true)
  })
})

describe('the database readiness check', () => {
  test('ok when ping resolves, failed when it rejects, timeout after 2 s', async () => {
    const ok = new ReadinessRegistry(100)
    registerDatabaseReadiness(ok, fakeDb())
    expect(await ok.evaluate()).toEqual({ ready: true, checks: { database: 'ok' } })
    const failed = new ReadinessRegistry(100)
    registerDatabaseReadiness(failed, fakeDb({ ping: () => Promise.reject(new DbUnavailableError('connection', 'x')) }))
    expect(await failed.evaluate()).toEqual({ ready: false, checks: { database: 'failed' } })
    const slow = new ReadinessRegistry(100)
    registerDatabaseReadiness(slow, fakeDb({ ping: () => Bun.sleep(1000) }))
    expect(await slow.evaluate()).toEqual({ ready: false, checks: { database: 'timeout' } })
  })

  test('/readyz of the unit-test app reports the fake database ok', async () => {
    const app = buildTestApp()
    registerDatabaseReadiness(app.deps.readiness, app.deps.db)
    const res = await app.request('/readyz')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ status: 'ready', checks: { database: 'ok' } })
  })
})

describe('audit rows', () => {
  const event = (overrides: Partial<AuditEvent> = {}): AuditEvent => ({
    action: 'orgs.rename',
    outcome: 'success',
    status: 200,
    routeId: 'orgs.rename',
    requestId: 'req-1',
    principal: { kind: 'anonymous' },
    clientIp: '203.0.113.5',
    ...overrides,
  })

  function capture(): { writer: AuditWriter; rows: AuditEventInput[] } {
    const rows: AuditEventInput[] = []
    return { rows, writer: { record: async (e) => (rows.push(e), 'id') } }
  }

  test('an event becomes one audit_events row and one audit log line', async () => {
    const { writer, rows } = capture()
    const { logger, entries } = createCapturingLogger()
    const org = '0192f1a0-0000-7000-8000-000000000001'
    await dbAuditHook(writer, logger).record(event({ target: { org_id: org, workspace_id: 'ws_1' }, details: { renamed: true } }))
    expect(rows).toEqual([
      {
        orgId: org,
        actorType: 'anonymous',
        actorId: null,
        action: 'orgs.rename',
        targetType: 'workspace',
        targetId: 'ws_1',
        outcome: 'success',
        requestId: 'req-1',
        ip: '203.0.113.5',
        details: { route: 'orgs.rename', status: 200, renamed: true },
      },
    ])
    expect(entries().filter((e) => e.event === 'audit')).toHaveLength(1)
  })

  test('the organisation alone as target; no target is a platform row', async () => {
    const { writer, rows } = capture()
    const hook = dbAuditHook(writer, createCapturingLogger().logger)
    const org = '0192f1a0-0000-7000-8000-000000000002'
    await hook.record(event({ target: { org_id: org } }))
    await hook.record(event({ outcome: 'denied', status: 403 }))
    await hook.record(event({ target: { org_id: 'not-a-uuid' } }))
    expect(rows.map((r) => [r.orgId, r.targetType, r.targetId, r.outcome])).toEqual([
      [org, 'organization', org, 'success'],
      [null, null, null, 'denied'],
      [null, null, null, 'success'],
    ])
  })

  test('actors of each principal kind', () => {
    expect(auditActor({ kind: 'anonymous' })).toEqual({ actorType: 'anonymous', actorId: null, orgId: null })
    expect(auditActor({ kind: 'operator', name: 'ops' })).toEqual({ actorType: 'operator', actorId: 'ops', orgId: null })
    expect(auditActor({ kind: 'user', userId: 'u1' } as never)).toEqual({ actorType: 'user', actorId: 'u1', orgId: null })
    expect(auditActor({ kind: 'api_token', tokenId: 't1', orgId: 'o1' } as never)).toEqual({ actorType: 'api_token', actorId: 't1', orgId: 'o1' })
    expect(auditActor({ kind: 'runner', runnerInstanceId: 'r1', orgId: 'o2' } as never)).toEqual({ actorType: 'runner', actorId: 'r1', orgId: 'o2' })
  })
})

describe('fakes and startup errors', () => {
  test('the fake Db answers ping and refuses everything else', async () => {
    const db = fakeDb()
    await db.ping()
    expect(() => db.withOrg('x', async () => 1)).toThrow(FAKE_DB_MESSAGE)
    expect(() => db.system('jobs.claim', async () => 1)).toThrow(FAKE_DB_MESSAGE)
    await db.close()
    expect(db.closed).toBe(true)
  })

  test('the default Db of createDeps refuses with DbUnavailableError', async () => {
    const db = notConnectedDb()
    await expect(db.ping()).rejects.toBeInstanceOf(DbUnavailableError)
    await expect(db.withOrg('x', async () => 1)).rejects.toBeInstanceOf(DbUnavailableError)
  })

  test('a missing migration names the files and the command', () => {
    expect(new MigrationsMissingError(['0002_next.sql']).message).toBe('The database is missing 1 migration of this release (0002_next.sql): run bun run db:migrate')
    expect(new MigrationsMissingError(['0002_a.sql', '0003_b.sql']).message).toBe('The database is missing 2 migrations of this release (0002_a.sql, 0003_b.sql): run bun run db:migrate')
  })
})

describe('the logger and connection strings', () => {
  test('a database URL password never reaches a log line', () => {
    const lines: string[] = []
    const logger = createLogger({ env: 'test', version: 'dev', level: 'debug', format: 'json', write: (l) => lines.push(l) })
    const url = 'postgres://nexgile_app:Sup3r-Secret-pw@db.internal:5432/nexgile?sslmode=require'
    logger.error(`could not connect to ${url}`, { event: 'x', err: new Error(`connect ${url} failed`), detail: url, nested: { target: url } })
    const text = lines.join('\n')
    expect(text).not.toContain('Sup3r-Secret-pw')
    expect(text).toContain('db.internal')
  })
})
