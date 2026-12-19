/**
 * The test case routes (TST-1 step 4, `packages/platform-client/src/schemas/specs-tests.ts`): list, create and bulk
 * changes in a project, the criteria counts of a spec (the requirements page), and by id: read, change, delete,
 * history, discussion and the list of its files. A case's files are SPC-17's attachments with target `test_case`: they
 * are uploaded, read and deleted by specs/attachments.ts, and listed here (`specs.testCases.attachments`).
 *
 * Who may do what is PLT-04's `tests.read`, `tests.comment`, `tests.write` and `tests.manage`, given by the resolvers
 * of authz.ts from the caller's role on the project: 404 without a role (or for a case of another organisation, or a
 * deleted one), 403 with a role that lacks the action. Personal API tokens and OAuth tokens work on every route but
 * delete (a person's session only), narrowed by their scopes. Bulk delete also needs `tests.manage`, checked here.
 *
 * Each change writes its own history, activity and audit rows (service.ts), so the routes declare `audit: { none }`.
 * Rate limits: SPC-01's, 600 reads and 120 writes a minute per person; comments also 30 a minute.
 */
import { TEST_LIMITS, type SPECS_TESTS_ROUTES } from '@nexgile/platform-client'
import type { OrgTx } from '@nexgile/db'
import { orgScope } from '../authz/authorize.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { RequestContext } from '../http/context.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import { cut } from '../modules/identity/store.ts'
import { createSpecsNotifier } from '../notifications/producers.ts'
import { attachmentsOfTestCase } from '../specs/attachments.ts'
import { OWN_AUDIT, READS, traceProject, WRITES } from '../specs/http.ts'
import { allowedTestsActions, testCaseResource, testsProjectResource } from './authz.ts'
import { addTestCaseComment, bulkTestCases, createTestCase, deleteTestCase, updateTestCase, type TestsActor, type TestsEnv } from './service.ts'
import { caseJson, commentJson, criteriaTextOf, criterionCounts, eventJson, listCases, listComments, listEvents, readCase, type CaseRow } from './store.ts'

type R = typeof SPECS_TESTS_ROUTES

/** Where a change writes besides its rows, for one request. */
export function testsEnv(deps: AppDeps, ctx: RequestContext): TestsEnv {
  return {
    audit: deps.auditSink,
    now: deps.now,
    notifier: createSpecsNotifier(deps.notifier),
    rateLimits: deps.rateLimitStore,
    logger: ctx.log,
    onActivityJob: (subscriber) => deps.metrics.specsActivityJobsEnqueued.inc({ subscriber }),
  }
}

/**
 * Who the request acts for: a person in the web app (source `person`), or a program with one of their tokens
 * (source `api`: a personal API token, or an OAuth client, whose name the history shows).
 */
export function testsActorOf(ctx: RequestContext): TestsActor {
  const meta = { requestId: ctx.requestId, ip: ctx.clientIp, userAgent: cut(ctx.headers.get('user-agent'), 512) }
  const p = ctx.principal
  if (p.kind === 'user') return { userId: p.userId, source: 'person', meta }
  if (p.kind === 'api_token') return { userId: p.userId, source: 'api', meta }
  if (p.kind === 'oauth') return { userId: p.userId, source: 'api', clientName: p.clientName, meta }
  throw new ApiError('unauthenticated')
}

/** The signed-in person or the token's owner (for "me" in a list's filter). */
const viewerOf = (ctx: RequestContext): string | null => {
  const p = ctx.principal
  return p.kind === 'user' || p.kind === 'api_token' || p.kind === 'oauth' ? p.userId : null
}

/** The live case the route names, with its project on the request span (404 when it went away since `authorize()`). */
async function located(ctx: RequestContext, tx: OrgTx, caseId: string): Promise<CaseRow> {
  const row = await readCase(tx, caseId)
  if (!row) throw new ApiError('not_found')
  traceProject(ctx, row.projectId)
  return row
}

async function answer(ctx: RequestContext, tx: OrgTx, row: CaseRow) {
  return { testCase: await caseJson(tx, row), allowed: await allowedTestsActions(tx, ctx.principal, row.projectId) }
}

const readProject = { action: 'tests.read', orgFrom: 'params.orgId', resource: testsProjectResource } as const
const readCaseAuthz = { action: 'tests.read', orgFrom: 'params.orgId', resource: testCaseResource } as const

export function testsHandlers(deps: AppDeps): Handlers<R> {
  return {
    'specs.testCases.list': {
      authz: readProject,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const { tx } = orgScope(ctx)
        traceProject(ctx, params.projectId)
        const page = await listCases(tx, params.projectId, query, viewerOf(ctx))
        return { ...page, allowed: await allowedTestsActions(tx, ctx.principal, params.projectId) }
      },
    },

    'specs.testCases.create': {
      authz: { action: 'tests.write', orgFrom: 'params.orgId', resource: testsProjectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        traceProject(ctx, params.projectId)
        const row = await createTestCase(tx, testsEnv(deps, ctx), testsActorOf(ctx), params.projectId, body)
        return answer(ctx, tx, row)
      },
    },

    'specs.testCases.bulk': {
      authz: { action: 'tests.write', orgFrom: 'params.orgId', resource: testsProjectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        traceProject(ctx, params.projectId)
        const actor = testsActorOf(ctx)
        // deleting is an admin's (tests.manage), and only in the web app: a token's scopes never give it
        if (body.delete) {
          const actions = await allowedTestsActions(tx, ctx.principal, params.projectId)
          if (!actions.includes('tests.manage')) throw new ApiError('forbidden', 'Only a project admin may delete test cases.')
        }
        return bulkTestCases(tx, testsEnv(deps, ctx), actor, params.projectId, body)
      },
    },

    'specs.testCases.criteria': {
      authz: readProject,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const { tx } = orgScope(ctx)
        traceProject(ctx, params.projectId)
        const [spec] = await tx.named('tests.criteria_spec')<{ id: string; slug: string }>`
          select id, slug from specs where org_id = ${tx.orgId} and project_id = ${params.projectId} and id = ${query.specId} and deleted_at is null`
        if (!spec) throw new ApiError('not_found')
        const texts = (await criteriaTextOf(tx, [spec.id])).get(spec.id) ?? new Map<string, string>()
        const criteria = [...texts].slice(0, TEST_LIMITS.criteriaListed).map(([id, text]) => ({ id: [...id].slice(0, 128).join(''), text: [...text].slice(0, TEST_LIMITS.criterionTextChars).join('') }))
        return { specId: spec.id, specSlug: spec.slug, counts: await criterionCounts(tx, spec.id), criteria }
      },
    },

    'specs.testCases.get': {
      authz: readCaseAuthz,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        return answer(ctx, tx, await located(ctx, tx, params.caseId))
      },
    },

    'specs.testCases.update': {
      authz: { action: 'tests.write', orgFrom: 'params.orgId', resource: testCaseResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        await located(ctx, tx, params.caseId)
        const { row } = await updateTestCase(tx, testsEnv(deps, ctx), testsActorOf(ctx), params.caseId, body)
        return answer(ctx, tx, row)
      },
    },

    'specs.testCases.delete': {
      authz: { action: 'tests.manage', orgFrom: 'params.orgId', resource: testCaseResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        await located(ctx, tx, params.caseId)
        await deleteTestCase(tx, testsEnv(deps, ctx), testsActorOf(ctx), params.caseId)
        return { deleted: true as const }
      },
    },

    'specs.testCases.history': {
      authz: readCaseAuthz,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const { tx } = orgScope(ctx)
        const row = await located(ctx, tx, params.caseId)
        const page = await listEvents(tx, row.id, query)
        return { items: page.items.map(eventJson), nextCursor: page.nextCursor }
      },
    },

    'specs.testCases.attachments': {
      authz: readCaseAuthz,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const row = await located(ctx, tx, params.caseId)
        return { items: await attachmentsOfTestCase(tx, row.id) }
      },
    },

    'specs.testCases.comments': {
      authz: readCaseAuthz,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const { tx } = orgScope(ctx)
        const row = await located(ctx, tx, params.caseId)
        const page = await listComments(tx, 'test_case', row.id, query)
        return { items: page.items.map(commentJson), nextCursor: page.nextCursor }
      },
    },

    'specs.testCases.comment': {
      authz: { action: 'tests.comment', orgFrom: 'params.orgId', resource: testCaseResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        await located(ctx, tx, params.caseId)
        const comment = await addTestCaseComment(tx, testsEnv(deps, ctx), testsActorOf(ctx), params.caseId, body)
        return { comment: commentJson(comment) }
      },
    },
  }
}
