/**
 * The routes of test data (OLD-8; paths, bodies and answers in packages/platform-client/src/schemas/specs-test-data.ts) and the jobs
 * behind them.
 *
 * Who sees a set is the `test_data_set` resolver's (`testing/authz.ts`): a set that is not ready, or for editors only, is there for
 * those who write tests alone. Real data is brought in by an owner of the organisation, where the organisation allows it, and its rows
 * go to a person who is signed in and never to a program: a token may belong to an agent. Every change writes its own activity and audit
 * row, a download an audit row. While the switch `specs.test_data` is off (`flags/registry.ts`), nothing is made or changed.
 */
import { isOwner, type SPECS_TEST_DATA_ROUTES, TEST_DATA_LIMITS, type TestCaseData, type TestDataSetDetail, type TestDataSetList } from '@nexgile/platform-client'
import type { OrgTx } from '@nexgile/db'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import type { JobPlaces, JobRegistry } from '../../jobs/registry.ts'
import { OWN_AUDIT, READS, traceProject, WRITES } from '../../specs/http.ts'
import { EXPORTS } from '../../specs/work-items/view-routes.ts'
import { allowedTestsActions, testCaseResource, testDataSetResource, testsProjectResource } from '../authz.ts'
import { testsActorOf, testsEnv, testsJobEnv } from '../routes.ts'
import { readCase } from '../store.ts'
import { WORK_ATTEMPTS, WORK_JOB } from './object-class.ts'
import { chosenRows, csvFile, csvOf, fileNameOf, pageOf, rowsAt, sqlFile, sqlOf } from './rows.ts'
import { createSet, decide, keepSet, removeSet, setDataOfCase, setPlan, sweepTestData, TEST_DATA_FLAG, updateSet, workOnSet, type TestDataEnv } from './service.ts'
import { caseCounts, dataOfCase, detailJson, realTestDataAllowed, requireSet, setJson, setsOfProject, tableJson, tablesOf, type SetRow } from './store.ts'
import { createUploadWorker } from './work.ts'

/** A new set may bring 50 MB with it. */
const CREATES: readonly RateLimitRule[] = [WRITES, { key: 'user', limit: TEST_DATA_LIMITS.setsPerHour, windowSeconds: 3600 }]
const SWEEP_JOB = 'specs.test_data.sweep'
const SWEEP_EVERY_SECONDS = 15 * 60
/** 50 MB of rows need a gigabyte of memory, so one set at a time is worked on, and the others wait in the queue. */
const WORK_PLACES: JobPlaces = { most: () => 1 }

const NO_WORK: TestDataEnv['work'] = {
  run: () => Promise.reject(new Error('uploaded rows are worked on by the job only')),
}

export function testDataEnv(deps: AppDeps, ctx?: RequestContext, work: TestDataEnv['work'] = NO_WORK): TestDataEnv {
  return { db: deps.db, objects: deps.objects, tests: ctx ? testsEnv(deps, ctx) : testsJobEnv(deps), enabled: (orgId) => deps.flags.isEnabled(TEST_DATA_FLAG, { orgId }), work }
}

const isPerson = (ctx: RequestContext): boolean => ctx.principal.kind === 'user'
const isOwnerHere = (ctx: RequestContext): boolean => isPerson(ctx) && isOwner(orgScope(ctx).standing)

function personFor(ctx: RequestContext, set: Pick<SetRow, 'way'>): void {
  if (set.way === 'real' && !isPerson(ctx)) throw new ApiError('forbidden', 'Real data is shown to a person who is signed in, not to a program.', { details: { reason: 'people_only' } })
}

export function testDataHandlers(deps: AppDeps): Handlers<typeof SPECS_TEST_DATA_ROUTES> {
  const found = async (ctx: RequestContext, tx: OrgTx, setId: string): Promise<SetRow> => {
    const set = await requireSet(tx, setId)
    traceProject(ctx, set.projectId)
    return set
  }
  const answer = async (ctx: RequestContext, tx: OrgTx, set: SetRow): Promise<TestDataSetDetail> => {
    const allowed = await allowedTestsActions(tx, ctx.principal, set.projectId)
    const isAuthor = isPerson(ctx) && set.createdBy === testsActorOf(ctx).userId
    return detailJson(tx, set, { edit: allowed.includes('tests.write'), delete: isPerson(ctx) && (allowed.includes('tests.manage') || (isAuthor && allowed.includes('tests.write'))) })
  }
  const located = async (ctx: RequestContext, tx: OrgTx, caseId: string) => {
    const row = await readCase(tx, caseId)
    if (!row) throw new ApiError('not_found')
    traceProject(ctx, row.projectId)
    return row
  }
  /** What a test case uses, without the sets that the caller may not see. */
  const used = async (ctx: RequestContext, tx: OrgTx, caseId: string, projectId: string) => {
    const mayWrite = (await allowedTestsActions(tx, ctx.principal, projectId)).includes('tests.write')
    const sets = new Map((await setsOfProject(tx, projectId, { all: mayWrite })).map((s) => [s.id, s]))
    const items = (await dataOfCase(tx, caseId)).filter((i) => sets.has(i.setId))
    const tables = await tablesOf(tx, [...new Set(items.map((i) => i.setId))])
    return { mayWrite, items: items.flatMap((i) => tables.filter((t) => t.setId === i.setId && t.position === i.table).map((table) => ({ set: sets.get(i.setId)!, table, rows: i.rows }))) }
  }
  const caseAnswer = async (ctx: RequestContext, tx: OrgTx, caseId: string, projectId: string): Promise<TestCaseData> => {
    const { mayWrite, items } = await used(ctx, tx, caseId, projectId)
    const out: TestCaseData['items'] = []
    for (const { set, table, rows } of items) {
      const isHidden = set.way === 'real' && !isPerson(ctx)
      out.push({
        setId: set.id,
        setName: set.name,
        way: set.way,
        keepUntil: set.keepUntil,
        table: table.position,
        tableName: table.name,
        columns: table.columns,
        rows: isHidden ? [] : await chosenRows(tx, deps.objects, set, table, rows),
      })
    }
    return { items: out, mayWrite }
  }
  const downloaded = async (ctx: RequestContext, tx: OrgTx, projectId: string, target: { type: 'test_data' | 'test_case'; id: string }, details: { way: SetRow['way']; format: 'csv' | 'sql'; tables: number; rows: number }) => {
    const actor = testsActorOf(ctx)
    await deps.auditSink.record(
      {
        action: 'specs.test_data.downloaded',
        orgId: tx.orgId,
        actor: { type: actor.source === 'person' ? 'user' : 'api_token', id: actor.userId },
        target,
        outcome: 'success',
        details: { projectId, ...details },
        requestId: ctx.requestId,
        ip: ctx.clientIp,
        userAgent: actor.meta?.userAgent ?? null,
      },
      tx,
    )
  }
  const asFile = (ctx: RequestContext) => {
    ctx.responseHeaders.set('Cache-Control', 'private, no-store')
    ctx.responseHeaders.set('X-Content-Type-Options', 'nosniff')
  }
  const TYPES = { csv: 'text/csv; charset=utf-8', sql: 'application/sql; charset=utf-8' } as const

  return {
    'specs.testData.list': {
      authz: { action: 'tests.read', orgFrom: 'params.orgId', resource: testsProjectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }): Promise<TestDataSetList> {
        const { tx } = orgScope(ctx)
        traceProject(ctx, params.projectId)
        const allowed = await allowedTestsActions(tx, ctx.principal, params.projectId)
        const mayWrite = allowed.includes('tests.write')
        const sets = await setsOfProject(tx, params.projectId, { all: mayWrite })
        const ids = sets.map((s) => s.id)
        const [tables, cases] = [await tablesOf(tx, ids), await caseCounts(tx, ids)]
        return {
          items: sets.map((s) => setJson(s, tables, cases.get(s.id) ?? 0)),
          enabled: deps.flags.isEnabled(TEST_DATA_FLAG, { orgId: params.orgId }),
          mayWrite,
          mayManage: isPerson(ctx) && allowed.includes('tests.manage'),
          real: !(await realTestDataAllowed(tx)) ? 'off' : isOwnerHere(ctx) ? 'allowed' : 'owners_only',
        }
      },
    },

    'specs.testData.create': {
      authz: { action: 'tests.write', orgFrom: 'params.orgId', resource: testsProjectResource },
      rateLimit: CREATES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        traceProject(ctx, params.projectId)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        if (body.way !== 'made_up' && !isPerson(ctx)) throw new ApiError('forbidden', 'A person who is signed in uploads files for test data.', { details: { reason: 'people_only' } })
        if (body.way === 'real') {
          if (!(await realTestDataAllowed(tx))) throw new ApiError('forbidden', 'This organisation does not allow real data in tests. An owner can change that in the settings.', { details: { reason: 'real_data_off' } })
          if (!isOwnerHere(ctx)) throw new ApiError('forbidden', 'Only an owner of the organisation brings in real data.', { details: { reason: 'owners_only' } })
        }
        const { set, uploads } = await createSet(tx, testDataEnv(deps, ctx), testsActorOf(ctx), params.projectId, body)
        return { set: await answer(ctx, tx, set), uploads }
      },
    },

    'specs.testData.get': {
      authz: { action: 'tests.read', orgFrom: 'params.orgId', resource: testDataSetResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        return answer(ctx, tx, await found(ctx, tx, params.setId))
      },
    },

    'specs.testData.update': {
      authz: { action: 'tests.write', orgFrom: 'params.orgId', resource: testDataSetResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        await found(ctx, tx, params.setId)
        return answer(ctx, tx, await updateSet(tx, testDataEnv(deps, ctx), testsActorOf(ctx), params.setId, body, { isOwner: isOwnerHere(ctx) }))
      },
    },

    'specs.testData.delete': {
      authz: { action: 'tests.write', orgFrom: 'params.orgId', resource: testDataSetResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        await found(ctx, tx, params.setId)
        const set = await requireSet(tx, params.setId, { lock: true })
        if (!(await answer(ctx, tx, set)).may.delete) throw new ApiError('forbidden', 'The person who made a set of test data deletes it, or an admin of the project.')
        await removeSet(tx, testDataEnv(deps, ctx), set, testsActorOf(ctx), 'person')
        return {}
      },
    },

    'specs.testData.rows': {
      authz: { action: 'tests.read', orgFrom: 'params.orgId', resource: testDataSetResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const { tx } = orgScope(ctx)
        ctx.responseHeaders.set('Cache-Control', 'private, no-store')
        const set = await found(ctx, tx, params.setId)
        personFor(ctx, set)
        const table = (await tablesOf(tx, [set.id])).find((t) => t.position === params.table)
        if (!table) throw new ApiError('not_found')
        const items = await pageOf(tx, deps.objects, set, table, query.from, query.limit)
        const next = query.from + items.length
        return { table: tableJson(table), items, next: items.length > 0 && next < table.rows ? next : null }
      },
    },

    'specs.testData.download': {
      // the file is read after the handler: the decision has its own transaction, and so has what is read here
      authz: { action: 'tests.read', orgFrom: 'params.orgId', resource: testDataSetResource, transaction: 'authz-only' },
      rateLimit: EXPORTS,
      audit: { none: 'specs.test_data.downloaded is recorded by the handler, in the transaction that finds the file' },
      async handle(ctx, { params, query }) {
        const { set, tables, table } = await deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const set = await found(ctx, tx, params.setId)
            personFor(ctx, set)
            const tables = await tablesOf(tx, [set.id])
            if (tables.length === 0) throw new ApiError('conflict', 'This test data has no rows yet.', { details: { reason: 'state', state: set.state } })
            const table = tables.find((t) => t.position === (query.table ?? (tables.length === 1 ? 0 : -1)))
            if (query.format === 'csv' && !table) throw query.table === undefined ? new ApiError('validation_failed', 'Say which table: a CSV file holds one.', { details: { field: 'query.table' } }) : new ApiError('not_found')
            const chosen = query.format === 'csv' ? [table!] : tables
            await downloaded(ctx, tx, set.projectId, { type: 'test_data', id: set.id }, { way: set.way, format: query.format, tables: chosen.length, rows: chosen.reduce((sum, t) => sum + t.rows, 0) })
            return { set, tables, table: table! }
          },
          { userId: testsActorOf(ctx).userId, name: 'specs.testData.download' },
        )
        asFile(ctx)
        const names = query.format === 'sql' || tables.length === 1 ? [set.name] : [set.name, table.name]
        return {
          body: query.format === 'sql' ? sqlFile(deps.objects, params.orgId, set, tables) : await csvFile(deps.objects, params.orgId, set, table),
          contentType: TYPES[query.format],
          fileName: fileNameOf(set, names, query.format),
        }
      },
    },

    'specs.testData.setPlan': {
      authz: { action: 'tests.write', orgFrom: 'params.orgId', resource: testDataSetResource },
      rateLimit: WRITES,
      audit: { none: 'a draft that nobody kept yet; specs.test_data.created and specs.test_data.kept stand around it' },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        await found(ctx, tx, params.setId)
        return answer(ctx, tx, await setPlan(tx, testDataEnv(deps, ctx), params.setId, body))
      },
    },

    'specs.testData.decide': {
      authz: { action: 'tests.write', orgFrom: 'params.orgId', resource: testDataSetResource },
      rateLimit: WRITES,
      audit: { none: 'nothing is made of the files before a person keeps the set: specs.test_data.kept' },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        await found(ctx, tx, params.setId)
        return answer(ctx, tx, await decide(tx, testDataEnv(deps, ctx), params.setId, body))
      },
    },

    'specs.testData.keep': {
      // the rows of a draft are written to the object storage first
      authz: { action: 'tests.write', orgFrom: 'params.orgId', resource: testDataSetResource, transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const actor = testsActorOf(ctx)
        await keepSet(testDataEnv(deps, ctx), actor, params.orgId, params.setId, body.version)
        return deps.db.withOrg(params.orgId, async (tx) => answer(ctx, tx, await found(ctx, tx, params.setId)), { userId: actor.userId, name: 'specs.testData.keep' })
      },
    },

    'specs.testData.ofCase': {
      authz: { action: 'tests.read', orgFrom: 'params.orgId', resource: testCaseResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        ctx.responseHeaders.set('Cache-Control', 'private, no-store')
        const row = await located(ctx, tx, params.caseId)
        return caseAnswer(ctx, tx, row.id, row.projectId)
      },
    },

    'specs.testData.setOfCase': {
      authz: { action: 'tests.write', orgFrom: 'params.orgId', resource: testCaseResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        const row = await located(ctx, tx, params.caseId)
        await setDataOfCase(tx, testDataEnv(deps, ctx), testsActorOf(ctx), { caseId: row.id, projectId: row.projectId }, body)
        return caseAnswer(ctx, tx, row.id, row.projectId)
      },
    },

    'specs.testData.downloadOfCase': {
      authz: { action: 'tests.read', orgFrom: 'params.orgId', resource: testCaseResource, transaction: 'authz-only' },
      rateLimit: EXPORTS,
      audit: { none: 'specs.test_data.downloaded is recorded by the handler, in the transaction that reads the rows' },
      async handle(ctx, { params, query }) {
        const file = await deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const row = await located(ctx, tx, params.caseId)
            const { items } = await used(ctx, tx, row.id, row.projectId)
            const chosen = query.format === 'sql' ? items : items.slice(query.item ?? 0, (query.item ?? 0) + 1)
            if (chosen.length === 0) throw new ApiError('not_found')
            for (const { set } of chosen) personFor(ctx, set)
            const tables: Array<{ name: string; columns: string[]; rows: string[][] }> = []
            for (const { table, rows } of chosen) {
              const read = await rowsAt(deps.objects, tx.orgId, table, rows)
              tables.push({ name: table.name, columns: table.columns, rows: rows.flatMap((n) => (read.has(n) ? [read.get(n)!] : [])) })
            }
            const way = chosen.find((i) => i.set.way === 'real')?.set.way ?? chosen[0]!.set.way
            await downloaded(ctx, tx, row.projectId, { type: 'test_case', id: row.id }, { way, format: query.format, tables: tables.length, rows: tables.reduce((sum, t) => sum + t.rows.length, 0) })
            const names = [`TC-${row.number}`, ...(query.format === 'csv' ? [tables[0]!.name] : [])]
            return { body: query.format === 'sql' ? sqlOf(tables) : csvOf(tables[0]!.columns, tables[0]!.rows), fileName: fileNameOf({ way }, names, query.format) }
          },
          { userId: testsActorOf(ctx).userId, name: 'specs.testData.downloadOfCase' },
        )
        asFile(ctx)
        return { ...file, contentType: TYPES[query.format] }
      },
    },
  }
}

/** main.ts: the jobs of the worker role. */
export function registerTestDataJobs(registry: JobRegistry, deps: () => AppDeps): void {
  if (registry.has(WORK_JOB)) return
  const worker = createUploadWorker()
  const id = '01a2273d-97a2-7000-9e62-918f72541c90'
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
  registry.register(WORK_JOB, {
    samplePayload: { orgId: id, setId: id, version: 2 },
    maxAttempts: WORK_ATTEMPTS,
    places: WORK_PLACES,
    async handler(payload, ctx) {
      const { orgId, setId, version } = payload
      if (typeof orgId !== 'string' || !UUID.test(orgId) || typeof setId !== 'string' || !UUID.test(setId) || typeof version !== 'number') throw new Error('the payload names no set')
      await workOnSet(testDataEnv(deps(), undefined, worker), orgId, setId, version, ctx)
    },
  })
  registry.register(SWEEP_JOB, {
    samplePayload: {},
    schedule: { everySeconds: SWEEP_EVERY_SECONDS },
    maxAttempts: 3,
    async handler(_payload, ctx) {
      await sweepTestData(testDataEnv(deps()), ctx.log)
    },
  })
}
