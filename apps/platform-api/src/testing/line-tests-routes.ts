/**
 * WRK-3's routes (`packages/platform-client/src/schemas/specs-line-tests.ts`, docs/specs/tests.md#tests-in-a-work-item): the tests
 * of each line of what an item is done when, and linking a case to a line. Briefs for coding agents name the same tests.
 */
import type { OrgTx } from '@nexgile/db'
import type { SPECS_LINE_TEST_ROUTES } from '@nexgile/platform-client'
import type { Handlers } from '../http/bind-routes.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import { callerOf, orgScope, type Caller } from '../authz/authorize.ts'
import { effectiveAccess, findLiveProject } from '../specs/authz.ts'
import { OWN_AUDIT, READS, traceProject, WRITES } from '../specs/http.ts'
import { setBriefTests } from '../specs/work-items/brief.ts'
import { findItem, readItem, readItemsByIds } from '../specs/work-items/records.ts'
import { allowedTestsActions, mayOnTests, testsProjectResource } from './authz.ts'
import { changeLineTests, linesOf, lineTestsOf } from './line-tests.ts'
import { testsActorOf, testsEnv } from './routes.ts'

/** Whether somebody sees the runs of the project: they are the whole project's, so nobody with a part of it does (docs/adr/0027-project-areas.md). */
async function seesRuns(tx: OrgTx, caller: Caller, projectId: string): Promise<boolean> {
  const project = await findLiveProject(tx, projectId)
  return project !== null && !(await effectiveAccess(tx, caller, project)).areas
}

export function lineTestHandlers(deps: AppDeps): Handlers<typeof SPECS_LINE_TEST_ROUTES> {
  /** A run's steps, and with them how it was tried out, have a switch of their own (CWK-2). */
  const seesTries = (tx: OrgTx, caller: Caller) => deps.flags.isEnabled('specs.run_steps', { orgId: tx.orgId, userId: caller.userId })
  setBriefTests(async (tx, projectId, viewerId, items) => {
    if (!deps.flags.isEnabled('specs.tests', { orgId: tx.orgId, userId: viewerId }) || !(await mayOnTests(tx, viewerId, projectId, 'tests.read'))) return null
    // a project that has no test case works without them: nothing to say about its lines
    const [any] = await tx.named('tests.lines.any')`select 1 from test_cases where org_id = ${tx.orgId} and project_id = ${projectId} and deleted_at is null limit 1`
    if (!any) return null
    const read = await lineTestsOf(tx, items, await seesRuns(tx, { userId: viewerId }, projectId))
    return new Map([...Map.groupBy(read, (item) => item.key)].map(([key, of]) => [key, of.flatMap((item) => item.lines)]))
  })
  return {
    'specs.lineTests.list': {
      authz: { action: 'tests.read', orgFrom: 'params.orgId', resource: testsProjectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const { tx } = orgScope(ctx)
        traceProject(ctx, params.projectId)
        const ids: string[] = []
        for (const ref of new Set(query.item)) {
          const found = await findItem(tx, ref)
          if (found?.projectId === params.projectId && !ids.includes(found.id)) ids.push(found.id)
        }
        const rows = new Map((await readItemsByIds(tx, ids)).map((row) => [row.id, row]))
        const runs = await seesRuns(tx, callerOf(ctx.principal)!, params.projectId)
        const items = await lineTestsOf(tx, ids.flatMap((id) => (rows.has(id) ? [linesOf(rows.get(id)!)] : [])), runs, seesTries(tx, callerOf(ctx.principal)!), query.parts === 'true')
        return { items, runs, allowed: await allowedTestsActions(tx, ctx.principal, params.projectId) }
      },
    },

    'specs.lineTests.change': {
      authz: { action: 'tests.write', orgFrom: 'params.orgId', resource: testsProjectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        traceProject(ctx, params.projectId)
        const found = await findItem(tx, body.item)
        if (found?.projectId !== params.projectId) throw new ApiError('not_found')
        const read = async () => {
          const row = await readItem(tx, found.id)
          return row && linesOf(row)
        }
        await changeLineTests(tx, testsEnv(deps, ctx), testsActorOf(ctx), params.projectId, found.id, read, body.line, { add: body.add ?? [], remove: body.remove ?? [] })
        const item = await read()
        const runs = await seesRuns(tx, callerOf(ctx.principal)!, params.projectId)
        return { items: item ? await lineTestsOf(tx, [item], runs, seesTries(tx, callerOf(ctx.principal)!), body.parts === true) : [], runs, allowed: await allowedTestsActions(tx, ctx.principal, params.projectId) }
      },
    },
  }
}
