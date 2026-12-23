/**
 * DBR-7: `specs.testCases.importTools` and `specs.testCases.import` (packages/platform-client/src/schemas/specs-test-imports.ts).
 * Whoever writes the project's test cases imports them, a script of theirs too. The file is read before the import opens its
 * transaction, so that 50,000 rows hold no connection. A refusal names columns, sheets and rows, never what a cell says.
 */
import type { SPECS_TEST_IMPORT_ROUTES } from '@nexgile/platform-client'
import { TEST_IMPORT_LIMITS } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { personalDataOn, personalDataPolicy } from '../../knowledge/personal-data/policy.ts'
import { OWN_AUDIT, READS, traceProject } from '../../specs/http.ts'
import { testsProjectResource } from '../authz.ts'
import { testsActorOf, testsEnv } from '../routes.ts'
import { cleanerOf, importCases, readImport } from './service.ts'
import { toolMapping, toolsOf } from './store.ts'
import { TestImportRefused } from './table.ts'

/** Each reads a file of up to 10 MB. */
const FILES: RateLimitRule = { key: 'user', limit: TEST_IMPORT_LIMITS.filesPerMinute, windowSeconds: 60 }

export function testImportHandlers(deps: AppDeps): Handlers<typeof SPECS_TEST_IMPORT_ROUTES> {
  return {
    'specs.testCases.importTools': {
      authz: { action: 'tests.read', orgFrom: 'params.orgId', resource: testsProjectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        traceProject(ctx, params.projectId)
        return toolsOf(orgScope(ctx).tx, params.projectId)
      },
    },
    'specs.testCases.import': {
      authz: { action: 'tests.write', orgFrom: 'params.orgId', resource: testsProjectResource, transaction: 'authz-only' },
      rateLimit: FILES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, query, bodyStream }) {
        traceProject(ctx, params.projectId)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        const actor = testsActorOf(ctx)
        const inOrg = { userId: actor.userId, name: 'specs.testCases.import' }
        const bytes = new Uint8Array(await new Response(bodyStream ?? null).arrayBuffer())
        const policy = personalDataOn(params.orgId) ? await deps.db.withOrg(params.orgId, (tx) => personalDataPolicy(tx), inOrg) : null
        try {
          const read = await readImport(bytes, query, (tool) => deps.db.withOrg(params.orgId, (tx) => toolMapping(tx, params.projectId, tool), inOrg), cleanerOf(policy))
          const options = { isCheck: query.check === 'true', overwrite: query.overwrite === 'true', again: query.again === 'true' }
          return await deps.db.withOrg(params.orgId, (tx) => importCases(tx, testsEnv(deps, ctx), actor, params.projectId, read, options), inOrg)
        } catch (err) {
          if (err instanceof TestImportRefused) throw new ApiError('validation_failed', undefined, { details: { reason: err.fault, ...err.at } })
          throw err
        }
      },
    },
  }
}
