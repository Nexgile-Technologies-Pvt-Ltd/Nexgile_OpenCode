/**
 * DSI-7: the routes of test sets (packages/platform-client/src/schemas/specs-ai-tests.ts). Whoever reads the project's tests reads
 * them, whoever writes tests imports, also with a token, so that the script that ran the cases can hand over what came out; an
 * owner or admin deletes a set. The files are read before the import opens its transaction. A refusal names columns and rows, never
 * what a cell says.
 */
import { AI_TEST_LIMITS, type SPECS_AI_TEST_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { personalDataOn, personalDataPolicy } from '../../knowledge/personal-data/policy.ts'
import { OWN_AUDIT, READS, traceProject, WRITES } from '../../specs/http.ts'
import { allowedTestsActions, testsProjectResource } from '../authz.ts'
import { cleanerOf } from '../imports/service.ts'
import { testsActorOf, testsEnv } from '../routes.ts'
import { runExportFileName } from '../run-csv.ts'
import { readTable } from '../../specs/table-text/thread.ts'
import { AiFileRefused, readAiCases, readAiRun } from './file.ts'
import { countResult, deleteResult, deleteTestSet, exportCases, importResult, importTestSet, renameTestSet, testSetDetail } from './service.ts'
import { casesPage, groupsByPosition, listSets, readSet } from './store.ts'

const FILES: RateLimitRule = { key: 'user', limit: AI_TEST_LIMITS.filesPerMinute, windowSeconds: 60 }

/** What a file is refused for, as the answer of the route. */
async function orRefused<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (err) {
    if (err instanceof AiFileRefused) throw new ApiError('validation_failed', undefined, { details: { reason: err.fault, ...err.at } })
    throw err
  }
}

export function aiTestHandlers(deps: AppDeps): Handlers<typeof SPECS_AI_TEST_ROUTES> {
  const bytesOf = async (body: ReadableStream<Uint8Array> | null | undefined) => new Uint8Array(await new Response(body ?? null).arrayBuffer())
  return {
    'specs.aiTestSets.list': {
      authz: { action: 'tests.read', orgFrom: 'params.orgId', resource: testsProjectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        traceProject(ctx, params.projectId)
        const { tx } = orgScope(ctx)
        return { items: await listSets(tx, params.projectId), allowed: await allowedTestsActions(tx, ctx.principal, params.projectId) }
      },
    },
    'specs.aiTestSets.import': {
      authz: { action: 'tests.write', orgFrom: 'params.orgId', resource: testsProjectResource, transaction: 'authz-only' },
      rateLimit: FILES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, query, bodyStream }) {
        traceProject(ctx, params.projectId)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        const actor = testsActorOf(ctx)
        const inOrg = { userId: actor.userId, name: 'specs.aiTestSets.import' }
        const bytes = await bytesOf(bodyStream)
        const policy = personalDataOn(params.orgId) ? await deps.db.withOrg(params.orgId, (tx) => personalDataPolicy(tx), inOrg) : null
        return orRefused(async () => {
          const read = await readAiCases(await readTable('aiTable', bytes, query.sheet, 'cases'), cleanerOf(policy))
          return deps.db.withOrg(params.orgId, (tx) => importTestSet(tx, testsEnv(deps, ctx), actor, params.projectId, read, query), inOrg)
        })
      },
    },
    'specs.aiTestSets.get': {
      authz: { action: 'tests.read', orgFrom: 'params.orgId', resource: testsProjectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        traceProject(ctx, params.projectId)
        const { tx } = orgScope(ctx)
        return testSetDetail(tx, ctx.principal, params.projectId, params.setId)
      },
    },
    'specs.aiTestSets.rename': {
      authz: { action: 'tests.write', orgFrom: 'params.orgId', resource: testsProjectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        traceProject(ctx, params.projectId)
        return renameTestSet(orgScope(ctx).tx, testsEnv(deps, ctx), testsActorOf(ctx), params.projectId, params.setId, body.name, body.was)
      },
    },
    'specs.aiTestSets.remove': {
      authz: { action: 'tests.manage', orgFrom: 'params.orgId', resource: testsProjectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        traceProject(ctx, params.projectId)
        await deleteTestSet(orgScope(ctx).tx, testsEnv(deps, ctx), testsActorOf(ctx), params.projectId, params.setId)
        return { deleted: true as const }
      },
    },
    'specs.aiTestSets.cases': {
      authz: { action: 'tests.read', orgFrom: 'params.orgId', resource: testsProjectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        traceProject(ctx, params.projectId)
        const { tx } = orgScope(ctx)
        return casesPage(tx, await readSet(tx, params.projectId, params.setId), query)
      },
    },
    'specs.aiTestSets.export': {
      // a file answer: the decision has its own transaction, and the export reads and records in one of its own
      authz: { action: 'tests.read', orgFrom: 'params.orgId', resource: testsProjectResource, transaction: 'authz-only' },
      rateLimit: FILES,
      audit: { none: 'specs.ai_test_set.exported is recorded by the handler, in the transaction that reads the cases' },
      async handle(ctx, { params, query }) {
        traceProject(ctx, params.projectId)
        const actor = testsActorOf(ctx)
        const out = await deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const file = await exportCases(tx, params.projectId, params.setId, query.version)
            await deps.auditSink.record(
              {
                action: 'specs.ai_test_set.exported',
                orgId: tx.orgId,
                actor: { type: actor.source === 'person' ? 'user' : 'api_token', id: actor.userId },
                target: { type: 'ai_test_set', id: params.setId },
                outcome: 'success',
                details: { projectId: params.projectId, setId: params.setId, version: file.version, cases: file.cases },
                requestId: ctx.requestId,
                ip: ctx.clientIp,
                userAgent: actor.meta?.userAgent ?? null,
              },
              tx,
            )
            return file
          },
          { userId: actor.userId, name: 'specs.aiTestSets.export' },
        )
        ctx.responseHeaders.set('Cache-Control', 'private, no-store')
        ctx.responseHeaders.set('X-Content-Type-Options', 'nosniff')
        return { body: out.csv, contentType: 'text/csv; charset=utf-8', fileName: runExportFileName(`${out.name} v${out.version}`) }
      },
    },
    'specs.aiTestSets.importResult': {
      authz: { action: 'tests.write', orgFrom: 'params.orgId', resource: testsProjectResource, transaction: 'authz-only' },
      rateLimit: FILES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, query, bodyStream }) {
        traceProject(ctx, params.projectId)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        const actor = testsActorOf(ctx)
        const inOrg = { userId: actor.userId, name: 'specs.aiTestSets.importResult' }
        const bytes = await bytesOf(bodyStream)
        const of = await deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const set = await readSet(tx, params.projectId, params.setId)
            const version = query.version ?? set.version
            return { version, groups: await groupsByPosition(tx, set.id, version) }
          },
          inOrg,
        )
        if (of.groups.length === 0) throw new ApiError('validation_failed', 'The test set has no such version.', { details: { reason: 'version_unknown' } })
        return orRefused(async () => {
          const read = readAiRun(await readTable('aiTable', bytes, query.sheet, 'run'), of.groups)
          return deps.db.withOrg(params.orgId, (tx) => importResult(tx, testsEnv(deps, ctx), actor, params.projectId, params.setId, of.version, read, of.groups.length, query), inOrg)
        })
      },
    },
    'specs.aiTestSets.count': {
      authz: { action: 'tests.write', orgFrom: 'params.orgId', resource: testsProjectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        traceProject(ctx, params.projectId)
        const { tx } = orgScope(ctx)
        await countResult(tx, testsEnv(deps, ctx), testsActorOf(ctx), params.projectId, params.setId, params.resultId)
        return testSetDetail(tx, ctx.principal, params.projectId, params.setId)
      },
    },
    'specs.aiTestSets.removeResult': {
      authz: { action: 'tests.write', orgFrom: 'params.orgId', resource: testsProjectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        traceProject(ctx, params.projectId)
        await deleteResult(orgScope(ctx).tx, testsEnv(deps, ctx), testsActorOf(ctx), params.projectId, params.setId, params.resultId)
        return { deleted: true as const }
      },
    },
  }
}
