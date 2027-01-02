/** The database glue of platform-api without PostgreSQL: metrics and log events, 503 mapping, startup errors (audit rows: src/audit/__tests__). */
import { describe, expect, test } from 'bun:test'
import { DbDeadlockError, DbNewShapeError, DbPoolTimeoutError, DbStatementTimeoutError, DbUnavailableError, type Db } from '@nexgile/db'
import { HEALTH_ROUTES } from '@nexgile/platform-client'
import { createDbMetrics, createDbObserver, MigrationsMissingError, notConnectedDb, registerDatabaseReadiness, reportVectorSupport, NAMED_QUERIES, NAMED_QUERY_MS, SLOW_QUERY_MS } from '../database.ts'
import { toolErrorOf } from '../mcp/errors.ts'
import { ReadinessRegistry } from '../modules/health/readiness.ts'
import { ObjectStoreUnavailableError } from '../modules/storage/index.ts'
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
    expect(text).toContain('db_query_duration_seconds_count{name="orgs.slow"} 1')
    expect(text).toContain('db_query_duration_seconds_bucket{name="other",le="0.005"} 1')
    const slow = entries().filter((e) => e.event === 'db_slow_query')
    expect(slow).toHaveLength(1)
    expect(slow[0]).toMatchObject({ level: 'warn', query: 'orgs.slow', duration_ms: 620 })
  })

  test('only a query that was slow once has a name in the metric, and not more than 300 of them', () => {
    const registry = new MetricsRegistry()
    const metrics = createDbMetrics(registry)
    const observer = createDbObserver(metrics, createCapturingLogger().logger)
    for (let i = 0; i < 1000; i++) observer.onQuery!(`fast.q${i}`, 4, false)
    observer.onQuery!('items.list', NAMED_QUERY_MS, false)
    observer.onQuery!('items.list', 3, false)
    expect(registry.render()).toContain('db_query_duration_seconds_count{name="other"} 1000')
    expect(registry.render()).toContain('db_query_duration_seconds_count{name="items.list"} 2')
    // a database that is slow as a whole
    for (let i = 0; i < 1000; i++) observer.onQuery!(`fast.q${i}`, 900, false)
    expect(registry.render().match(/^db_query_duration_seconds_count/gm)).toHaveLength(NAMED_QUERIES + 1)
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

  test('a pool that was replaced is an error line with its name', () => {
    const { logger, entries } = createCapturingLogger()
    const observer = createDbObserver(createDbMetrics(new MetricsRegistry()), logger)
    observer.onPoolReplaced!('app', 'silent')
    observer.onPoolReplaced!('system', 'no_changes')
    expect(entries()).toEqual([
      expect.objectContaining({ level: 'error', event: 'db_pool_replaced', pool: 'app', why: 'silent', msg: 'The database went silent on an open connection; the pool has new connections' }),
      expect.objectContaining({ level: 'error', event: 'db_pool_replaced', pool: 'system', why: 'no_changes', msg: 'The database takes no changes, as the copy of another server does; the pool has new connections' }),
    ])
  })

  test('that the statements of Specs are planned anew for a while is a warning with the name of the one that took far too long', () => {
    const { logger, entries } = createCapturingLogger()
    createDbObserver(createDbMetrics(new MetricsRegistry()), logger).onPlansAnew!('specs.rule_certainty.checkable', 12_433.4)
    expect(entries()).toEqual([expect.objectContaining({ level: 'warn', event: 'db_plans_anew', query: 'specs.rule_certainty.checkable', duration_ms: 12_433 })])
  })

  test('that one statement gets a plan for its values from here on is said with its name and both times', () => {
    const { logger, entries } = createCapturingLogger()
    createDbObserver(createDbMetrics(new MetricsRegistry()), logger).onPlanAnew!('specs.home.stage_requirements', 1_748.6, 36.2)
    expect(entries()).toEqual([expect.objectContaining({ level: 'info', event: 'db_plan_anew', query: 'specs.home.stage_requirements', kept_ms: 1_749, anew_ms: 36 })])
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

  test('a change that the database ended because it and another one waited for each other answers 503: the next try goes through', async () => {
    const app = appThrowing(new DbDeadlockError('things.insert', { errno: '40P01', where: 'while updating tuple (0,1) in relation "things"' }))
    const res = await post(app)
    expect([res.status, res.headers.get('retry-after')]).toEqual([503, '1'])
    expect(app.logs().find((e) => e.event === 'db_deadlock')).toMatchObject({ level: 'warn', query: 'things.insert', route: 'things.create', waited_at: 'while updating tuple (0,1) in relation "things"' })
    expect(app.logs().some((e) => e.event === 'request_failed')).toBe(false)
  })

  test('a table that got a column during an update answers 503: nothing was written, and the next try goes through', async () => {
    const app = appThrowing(new DbNewShapeError('things.insert', { errno: '0A000' }))
    const res = await post(app)
    expect([res.status, res.headers.get('retry-after')]).toEqual([503, '1'])
    expect(app.logs().find((e) => e.event === 'db_new_shape')).toMatchObject({ level: 'warn', query: 'things.insert', route: 'things.create' })
    expect(app.logs().some((e) => e.event === 'request_failed')).toBe(false)
  })

  test('a lost connection answers 503 with db_unavailable', async () => {
    const app = appThrowing(new DbUnavailableError('connection', 'The database connection failed', 'things.insert'))
    expect((await post(app)).status).toBe(503)
    expect(app.logs().some((e) => e.event === 'db_unavailable')).toBe(true)
  })

  test('a full disk answers 503, says so, and stands in the log under a name of its own', async () => {
    const said = { code: 'unavailable', message: 'There is no room left to save this. Everything can still be read. The people who run this service have to make room.', details: { reason: 'disk_full' } }
    const app = appThrowing(new DbUnavailableError('disk_full', 'The disk of the database is full', 'things.insert'))
    const res = await post(app)
    expect([res.status, res.headers.get('retry-after')]).toEqual([503, '60'])
    expect(await res.json()).toMatchObject({ error: said })
    expect(app.logs().find((e) => e.event === 'db_disk_full')).toMatchObject({ level: 'warn', query: 'things.insert', route: 'things.create' })
    // the folder of the files says it too, by the code of the machine
    const files = appThrowing(new ObjectStoreUnavailableError('put', 'objects', 'ENOSPC'))
    expect(await (await post(files)).json()).toMatchObject({ error: said })
    expect(files.logs().find((e) => e.event === 'storage_unavailable')).toMatchObject({ level: 'warn', op: 'put', code: 'ENOSPC' })
  })

  test('a database that takes no changes answers 503 with a reason, so that a page can say that everything can still be read', async () => {
    const cause = Object.assign(new Error('cannot execute INSERT in a read-only transaction'), { errno: '25006' })
    const app = appThrowing(new DbUnavailableError('connection', 'The database takes no changes now', 'things.insert', { cause }))
    const res = await post(app)
    expect([res.status, res.headers.get('retry-after')]).toEqual([503, '5'])
    expect(await res.json()).toMatchObject({ error: { code: 'unavailable', message: 'Nothing can be changed or saved at the moment. Everything can still be read. Try again shortly.', details: { reason: 'no_changes' } } })
    expect(app.logs().find((e) => String(e.event).startsWith('db_'))).toMatchObject({ event: 'db_no_changes', level: 'warn', query: 'things.insert', route: 'things.create' })
  })

  test('a text with U+0000 and a day in the year 0, which PostgreSQL cannot keep, are a 400 of the request and not a 500 (#1123, #2215)', async () => {
    for (const [errno, message] of [['22021', 'invalid byte sequence for encoding "UTF8": 0x00'], ['22P05', 'unsupported Unicode escape sequence'], ['22008', 'date/time field value out of range: "0000-01-01"'], ['22007', 'invalid input syntax for type date: "x"'], ['22009', 'time zone displacement out of range: "+275760-09-13T00:00:00.000Z"']] as const) {
      const refused = Object.assign(new Error(message), { errno })
      const app = appThrowing(refused)
      const res = await post(app)
      expect([res.status, ((await res.json()) as { error: { code: string } }).error.code]).toEqual([400, 'validation_failed'])
      expect(app.logs().some((e) => e.event === 'request_failed')).toBe(false)
      expect(app.logs().find((e) => e.event === 'value_not_storable')).toMatchObject({ level: 'warn', route: 'things.create', state: errno })
      expect(toolErrorOf(refused)?.structuredContent).toMatchObject({ code: 'invalid_input' })
    }
  })

  test('something that is put in a place which somebody deleted in the same moment is a 409, for a person and for an agent', async () => {
    const refused = Object.assign(new Error('insert or update on table "things" violates foreign key constraint "things_box_fkey"'), { errno: '23503', constraint: 'things_box_fkey', detail: 'Key (box_id)=(7) is not present in table "boxes".' })
    const app = appThrowing(refused)
    const res = await post(app)
    expect(res.status).toBe(409)
    expect(await res.json()).toMatchObject({ error: { code: 'conflict', message: 'Something that this belongs to was deleted a moment ago. Load it again.', details: { reason: 'gone_meanwhile' } } })
    expect(app.logs().find((e) => e.event === 'row_gone')).toMatchObject({ level: 'warn', route: 'things.create', constraint: 'things_box_fkey' })
    expect(app.logs().some((e) => e.event === 'request_failed')).toBe(false)
    expect(toolErrorOf(refused)?.structuredContent).toMatchObject({ code: 'conflict' })

    // a row that cannot go because others name it: whoever wrote that statement forgot them
    const named = appThrowing(Object.assign(new Error('update or delete on table "boxes" violates foreign key constraint "things_box_fkey" on table "things"'), { errno: '23503' }))
    expect((await post(named)).status).toBe(500)
    expect(named.logs().some((e) => e.event === 'request_failed')).toBe(true)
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

describe('pgvector at startup (LNG-1.1)', () => {
  const started = async (row: { created: string | null; offered: string | null } | Error) => {
    const lines: Array<{ level: string; msg: string; fields: Record<string, unknown> }> = []
    const log = (level: string) => (msg: string, fields?: Record<string, unknown>) => void lines.push({ level, msg, fields: fields ?? {} })
    const tasks: string[] = []
    const system = (async (task: string, fn: (tx: unknown) => Promise<unknown>) => {
      tasks.push(task)
      return fn({ sql: async () => (row instanceof Error ? Promise.reject(row) : [row]) })
    }) as unknown as Db['system']
    const can = await reportVectorSupport({ ...fakeDb(), system }, { info: log('info'), warn: log('warn') })
    expect(tasks).toEqual(['migrations'])
    expect(lines).toHaveLength(1)
    // what the service goes by: only a database that says so can search by meaning
    expect(can).toBe(lines[0]!.fields.event === 'vector_ready')
    return lines[0]!
  }

  test('a database with it: one info line with the version', async () => {
    expect(await started({ created: '0.8.7', offered: '1.0.0' })).toEqual({ level: 'info', msg: 'The database has pgvector', fields: { event: 'vector_ready', vector_version: '0.8.7' } })
  })

  test('one without it: a warning that names the step and the guide, and the start goes on', async () => {
    const line = await started({ created: null, offered: '0.8.7' })
    expect(line).toMatchObject({ level: 'warn', fields: { event: 'vector_missing', vector_state: 'not_created', vector_version: '0.8.7' } })
    expect(line.msg).toContain('run CREATE EXTENSION vector in it (docs/cloud/database.md, "Search by meaning")')
    expect((await started({ created: null, offered: null })).msg).toContain('install pgvector 0.8.0 or later')
  })

  test('a failed look is a warning as well, never an error of the start', async () => {
    expect(await started(new Error('no connection'))).toMatchObject({ level: 'warn', fields: { event: 'vector_unknown' } })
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
    const all = Array.from({ length: 851 }, (_, at) => `${String(at + 1).padStart(4, '0')}_x.sql`)
    expect(new MigrationsMissingError(all).message).toBe('The database is missing 851 migrations of this release (0001_x.sql, 0002_x.sql … 0851_x.sql): run bun run db:migrate')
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
