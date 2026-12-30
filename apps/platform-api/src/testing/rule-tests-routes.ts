/**
 * RUL-8's own routes (`packages/platform-client/src/schemas/specs-rule-tests.ts`, docs/specs/tests.md): the cases of a run
 * as a table and its results from one, for a script or a tool that tests the system that runs today, and the environments
 * that the dialog of Run with agent offers. The rules of a case and the system of a run are fields of theirs (routes.ts).
 *
 * All three answer 403 `feature_disabled` while `specs.rule_tests` is off. A file is read before the transaction that
 * records it, and what is wrong with it is said without a value of it.
 */
import type { SPECS_RULE_TESTS_ROUTES } from '@nexgile/platform-client'
import type { Handlers } from '../http/bind-routes.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import type { RateLimitRule } from '../http/middleware/rate-limit.ts'
import { OWN_AUDIT, traceProject, WRITES } from '../specs/http.ts'
import { EXPORTS } from '../specs/work-items/view-routes.ts'
import { allowedTestsActions, testRunResource, testsProjectResource } from './authz.ts'
import { readTable } from '../specs/table-text/thread.ts'
import { importResults, ruleNamesOf, runCasesCsv } from './results-csv.ts'
import { ResultsFault, type ResultsFile } from './results-file.ts'
import { FILE_READS, testsActorOf, testsEnv } from './routes.ts'
import { caseRulesOn, requireRuleTests } from './rule-tests.ts'
import { runExportFileName } from './run-csv.ts'
import { allExecutions, readRun } from './run-store.ts'
import { readTestAccountsFile } from './test-accounts.ts'
import { environmentsAnswer } from './test-environments.ts'

/** A file of a script that runs again after each fix. */
const IMPORTS: readonly RateLimitRule[] = [WRITES, { key: 'user', limit: 60, windowSeconds: 3600 }]

export function ruleTestHandlers(deps: AppDeps): Handlers<typeof SPECS_RULE_TESTS_ROUTES> {
  return {
    'specs.testRuns.importResults': {
      authz: { action: 'tests.write', orgFrom: 'params.orgId', resource: testRunResource, transaction: 'authz-only' },
      rateLimit: IMPORTS,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, bodyStream }) {
        const actor = testsActorOf(ctx)
        const env = testsEnv(deps, ctx)
        requireRuleTests(env, params.orgId, actor.userId)
        const bytes = new Uint8Array(await new Response(bodyStream ?? null).arrayBuffer())
        let file: ResultsFile
        try {
          file = await readTable('testResults', bytes)
        } catch (err) {
          if (err instanceof ResultsFault) throw new ApiError('validation_failed', undefined, { details: { reason: err.fault, ...(err.column ? { column: err.column } : {}) } })
          throw err
        }
        return deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const run = await readRun(tx, params.runId)
            if (!run) throw new ApiError('not_found')
            traceProject(ctx, run.projectId)
            const allowed = await allowedTestsActions(tx, ctx.principal, run.projectId)
            return importResults(tx, env, actor, run.id, file, { manage: allowed.includes('tests.manage') })
          },
          { name: 'specs.testRuns.importResults', userId: actor.userId },
        )
      },
    },

    'specs.testRuns.exportCases': {
      // a file answer: the decision has its own transaction, and the export reads and records in one of its own
      authz: { action: 'tests.read', orgFrom: 'params.orgId', resource: testRunResource, transaction: 'authz-only' },
      rateLimit: EXPORTS,
      audit: { none: 'specs.test_run.exported is recorded by the handler, in the transaction that reads the cases' },
      async handle(ctx, { params }) {
        const actor = testsActorOf(ctx)
        requireRuleTests(testsEnv(deps, ctx), params.orgId, actor.userId)
        const out = await deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const run = await readRun(tx, params.runId)
            if (!run) throw new ApiError('not_found')
            traceProject(ctx, run.projectId)
            const executions = await allExecutions(tx, run.id)
            await deps.auditSink.record(
              {
                action: 'specs.test_run.exported',
                orgId: tx.orgId,
                actor: { type: actor.source === 'person' ? 'user' : 'api_token', id: actor.userId },
                target: { type: 'test_run', id: run.id },
                outcome: 'success',
                details: { projectId: run.projectId, runId: run.id, rows: executions.length },
                requestId: ctx.requestId,
                ip: ctx.clientIp,
                userAgent: actor.meta?.userAgent ?? null,
              },
              tx,
            )
            return { csv: runCasesCsv(executions, caseRulesOn(testsEnv(deps, ctx), params.orgId, actor.userId) ? await ruleNamesOf(tx, run.id) : new Map()), fileName: runExportFileName(`${run.name} cases`) }
          },
          { userId: actor.userId, name: 'specs.testRuns.exportCases' },
        )
        ctx.responseHeaders.set('Cache-Control', 'private, no-store')
        ctx.responseHeaders.set('X-Content-Type-Options', 'nosniff')
        return { body: out.csv, contentType: 'text/csv; charset=utf-8', fileName: out.fileName }
      },
    },

    'specs.testAccounts.environments': {
      authz: { action: 'tests.write', orgFrom: 'params.orgId', resource: testsProjectResource, transaction: 'authz-only' },
      rateLimit: FILE_READS,
      audit: null,
      async handle(ctx, { params }) {
        traceProject(ctx, params.projectId)
        const actor = testsActorOf(ctx)
        requireRuleTests(testsEnv(deps, ctx), params.orgId, actor.userId)
        return environmentsAnswer(await readTestAccountsFile(deps, params.orgId, params.projectId, actor.userId))
      },
    },
  }
}
