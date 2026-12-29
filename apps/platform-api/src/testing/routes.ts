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
 * TST-3 adds test runs (runs.ts): the run list and create on a project, a run by id (read, change, delete, add cases,
 * start, end, its executions, assign testers, the CSV export) and an execution by id (read, record a result, its
 * evidence: TST-3.2), plus a case's executions in every run. Resolvers `test_run` and `test_execution` give the actions; what needs the run's
 * owner or `tests.manage` besides (`RunRights`) is checked in runs.ts with the caller's actions read here. Deleting a
 * run is `tests.manage`, a person's session only.
 *
 * TST-5 adds bugs (bugs.ts): the bug list and create on a project, a bug by id (read, change, delete, its work items,
 * history, discussion and files), and **Report & file bug**: `fileBug` on the execution's PATCH saves the result and
 * files a bug from it in one transaction (`recordResult`). Resolver `test_bug` gives the actions; making a work item
 * from a bug also needs `specs.workItem.write` (`mayWriteWorkItems`), and deleting a bug is `tests.manage`, a person's
 * session only.
 *
 * TST-4.2 adds Run with agent (agent-run.ts): a run's latest agent run, start (`tests.write`, kill switch
 * `specs.tests_agent`) and stop (its starter, the run's owner or `tests.manage`).
 *
 * #793 adds the test agent's test accounts in the project's settings (test-accounts.ts): reading the approval and the
 * keys set (`tests.read`); reading the agent workspace's file, approving it, taking the approval back, and setting or
 * deleting a `secret:` value (`tests.manage`, a person's session only). The file and the approval call the runner, so
 * they hold no transaction while it answers (`transaction: 'authz-only'`).
 *
 * Each change writes its own history, activity and audit rows (service.ts, runs.ts, bugs.ts), so the routes declare
 * `audit: { none }`; the export records `specs.test_run.exported` itself. Rate limits: SPC-01's, 600 reads and 120
 * writes a minute per person; comments also 30 a minute; WI-6's 10 exports a minute.
 */
import { TEST_LIMITS, testBugKey, type SPECS_TESTS_ROUTES, type TestsAction } from '@nexgile/platform-client'
import type { OrgTx } from '@nexgile/db'
import { orgScope } from '../authz/authorize.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { RequestContext } from '../http/context.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import { cut } from '../modules/identity/store.ts'
import { createSpecsNotifier } from '../notifications/producers.ts'
import { attachmentsOfTestBug, attachmentsOfTestCase, attachmentsOfTestExecution } from '../specs/attachments.ts'
import { OWN_AUDIT, READS, traceProject, WRITES } from '../specs/http.ts'
import { EXPORTS } from '../specs/work-items/view-routes.ts'
import { requireVariants } from '../specs/variants/flag.ts'
import { agentRunAnswer, startTestAgentRun, stopTestAgentRun, type AgentRunRouteDeps } from './agent-run.ts'
import { approveTestAccounts, deleteTestAccountSecret, readTestAccountsFile, revokeTestAccounts, setTestAccountSecret, testAccountsAnswer } from './test-accounts.ts'
import type { RateLimitRule } from '../http/middleware/rate-limit.ts'
import { allowedTestsActions, testBugResource, testCaseResource, testExecutionResource, testRunResource, testsProjectResource } from './authz.ts'
import { bugJson, listBugEvents, listBugs, readBug, type BugRow } from './bug-store.ts'
import { createRegressionCase } from './regression.ts'
import { addTestBugComment, createTestBug, deleteTestBug, linkBugWorkItem, mayWriteWorkItems, recordResult, unlinkBugWorkItem, updateTestBug, type TestBugsEnv } from './bugs.ts'
import { testImportHandlers } from './imports/routes.ts'
import { testRuleHandlers } from './rule-routes.ts'
import { testDataHandlers } from './test-data/routes.ts'
import { RULE_TESTS_FLAG, TEST_CASE_RULES_FLAG, type RuleTestsEnv } from './rule-tests.ts'
import { runExportFileName, testRunCsv } from './run-csv.ts'
import { allExecutions, caseExecutions, executionJson, listExecutions, listRuns, nextUntestedId, readExecution, readRun, runAnswerJson, type ExecutionRow, type RunRow } from './run-store.ts'
import { addTestRunCases, assignTestExecutions, createTestRun, deleteTestRun, endTestRun, mayManageRun, startTestRun, updateTestRun, type RunRights } from './runs.ts'
import { addTestCaseComment, bulkTestCases, createTestCase, deleteTestCase, updateTestCase, type TestsActor, type TestsEnv } from './service.ts'
import { caseJson, changedCounts, commentJson, criteriaTextOf, criterionCounts, eventJson, labelsInUse, listCases, listComments, listEvents, readCase, type CaseRow } from './store.ts'

type R = typeof SPECS_TESTS_ROUTES

/** The switches of RUL-8 and of the links between cases and rules, for the changes of cases, runs and results. */
const ruleTestsOf = (deps: Pick<AppDeps, 'flags'>): Required<RuleTestsEnv> => ({
  ruleTests: (who) => deps.flags.isEnabled('specs.tests', who) && deps.flags.isEnabled(RULE_TESTS_FLAG, who),
  caseRules: (who) => deps.flags.isEnabled(TEST_CASE_RULES_FLAG, who),
})

/** Where a change writes besides its rows, for one request. */
export function testsEnv(deps: AppDeps, ctx: RequestContext): TestsEnv {
  return {
    audit: deps.auditSink,
    now: deps.now,
    notifier: createSpecsNotifier(deps.notifier),
    rateLimits: deps.rateLimitStore,
    logger: ctx.log,
    onActivityJob: (subscriber) => deps.metrics.specsActivityJobsEnqueued.inc({ subscriber }),
    ...ruleTestsOf(deps),
  }
}

/** Where a job's change writes besides its rows (the bug resolution's job, Run with agent's turns). */
export function testsJobEnv(deps: AppDeps): TestsEnv {
  return {
    audit: deps.auditSink,
    now: deps.now,
    notifier: createSpecsNotifier(deps.notifier),
    rateLimits: deps.rateLimitStore,
    logger: deps.logger,
    onActivityJob: (subscriber) => deps.metrics.specsActivityJobsEnqueued.inc({ subscriber }),
    ...ruleTestsOf(deps),
  }
}

/** What the bug resolution's job needs (main.ts): the database, the same writes as a request, and the kill switch. */
export function testBugsEnvOf(deps: AppDeps): TestBugsEnv {
  return {
    db: deps.db,
    logger: deps.logger,
    env: () => testsJobEnv(deps),
    enabled: (orgId) => deps.flags.isEnabled('specs.tests', { orgId }),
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
const manageProject = { action: 'tests.manage', orgFrom: 'params.orgId', resource: testsProjectResource } as const
/** #793: reading the agent workspace's file may start it: 20 a minute per person. */
export const FILE_READS: RateLimitRule = { key: 'user', limit: 20, windowSeconds: 60 }
const readCaseAuthz = { action: 'tests.read', orgFrom: 'params.orgId', resource: testCaseResource } as const
const readRunAuthz = { action: 'tests.read', orgFrom: 'params.orgId', resource: testRunResource } as const
const writeRunAuthz = { action: 'tests.write', orgFrom: 'params.orgId', resource: testRunResource } as const

// ---- runs (TST-3) ----

/** The caller's actions on the project, and what `tests.manage` gives in runs.ts. */
async function rightsOf(ctx: RequestContext, tx: OrgTx, projectId: string): Promise<{ allowed: TestsAction[]; rights: RunRights }> {
  const allowed = await allowedTestsActions(tx, ctx.principal, projectId)
  return { allowed, rights: { manage: allowed.includes('tests.manage') } }
}

/** The live run the route names, with its project on the request span (404 when it went away since `authorize()`). */
async function locatedRun(ctx: RequestContext, tx: OrgTx, runId: string): Promise<RunRow> {
  const row = await readRun(tx, runId)
  if (!row) throw new ApiError('not_found')
  traceProject(ctx, row.projectId)
  return row
}

async function locatedExecution(ctx: RequestContext, tx: OrgTx, executionId: string): Promise<ExecutionRow> {
  const row = await readExecution(tx, executionId)
  if (!row) throw new ApiError('not_found')
  traceProject(ctx, row.projectId)
  return row
}

/** A run with the caller's actions and whether they may end it, assign its testers and record on anyone's execution. */
async function runAnswer(ctx: RequestContext, tx: OrgTx, row: RunRow) {
  const { allowed, rights } = await rightsOf(ctx, tx, row.projectId)
  const viewer = viewerOf(ctx)
  const mayManage = allowed.includes('tests.write') && viewer !== null && mayManageRun(row, { userId: viewer }, rights)
  return { run: await runAnswerJson(tx, row), allowed, mayManage }
}

/** An execution with what the caller may do on it, and the next Untested one of its tester. */
async function executionAnswer(ctx: RequestContext, tx: OrgTx, row: ExecutionRow) {
  const { allowed, rights } = await rightsOf(ctx, tx, row.projectId)
  const viewer = viewerOf(ctx)
  const open = row.runStatus !== 'completed' && allowed.includes('tests.write') && viewer !== null
  const manage = open && mayManageRun({ ownerId: row.runOwnerId }, { userId: viewer as string }, rights)
  return {
    execution: executionJson(row),
    allowed,
    mayRecord: manage || (open && (row.testerId === null || row.testerId === viewer)),
    mayAssign: manage,
    nextUntestedId: await nextUntestedId(tx, row),
  }
}

// ---- bugs (TST-5) ----

const readBugAuthz = { action: 'tests.read', orgFrom: 'params.orgId', resource: testBugResource } as const
const writeBugAuthz = { action: 'tests.write', orgFrom: 'params.orgId', resource: testBugResource } as const

/** The live bug the route names, with its project on the request span (404 when it went away since `authorize()`). */
async function locatedBug(ctx: RequestContext, tx: OrgTx, bugId: string): Promise<BugRow> {
  const row = await readBug(tx, bugId)
  if (!row) throw new ApiError('not_found')
  traceProject(ctx, row.projectId)
  return row
}

/** A bug with the caller's actions, and whether they may make a work item from it (Promote → Create). */
async function bugAnswer(ctx: RequestContext, tx: OrgTx, row: BugRow) {
  const allowed = await allowedTestsActions(tx, ctx.principal, row.projectId)
  const mayCreateWorkItem = allowed.includes('tests.write') && (await mayWriteWorkItems(tx, ctx.principal, row.projectId))
  return { bug: await bugJson(tx, row), allowed, mayCreateWorkItem }
}

export function testsHandlers(deps: AppDeps): Handlers<R> {
  const agentRunDeps = (ctx: RequestContext): AgentRunRouteDeps => ({
    config: deps.config.specsTestAgent,
    orgDailyCostUsd: deps.config.specsAgent.orgDailyCostUsd,
    flagEnabled: (key, who) => deps.flags.isEnabled(key, who),
    env: testsEnv(deps, ctx),
    nexgileEnv: deps.config.env,
  })
  return {
    ...testImportHandlers(deps),
    ...testRuleHandlers(deps),
    ...testDataHandlers(deps),

    'specs.testCases.list': {
      authz: readProject,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const { tx } = orgScope(ctx)
        traceProject(ctx, params.projectId)
        const page = await listCases(tx, params.projectId, query, viewerOf(ctx))
        const allowed = await allowedTestsActions(tx, ctx.principal, params.projectId)
        return query.cursor ? { ...page, allowed } : { ...page, labels: await labelsInUse(tx, params.projectId), allowed }
      },
    },

    'specs.testCases.create': {
      authz: { action: 'tests.write', orgFrom: 'params.orgId', resource: testsProjectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        traceProject(ctx, params.projectId)
        if (body.variants) requireVariants(deps.flags, params.orgId, viewerOf(ctx))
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
        const counts = await criterionCounts(tx, spec.id)
        const changed = await changedCounts(tx, spec.id, texts)
        return { specId: spec.id, specSlug: spec.slug, counts: counts.map((c) => ({ ...c, changed: changed.get(c.criterionId) ?? 0 })), criteria }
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
        if (body.variants) requireVariants(deps.flags, params.orgId, viewerOf(ctx))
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

    'specs.testCases.executions': {
      authz: readCaseAuthz,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const { tx } = orgScope(ctx)
        const row = await located(ctx, tx, params.caseId)
        return caseExecutions(tx, row.id, query)
      },
    },

    // ---- runs (TST-3) ----

    'specs.testRuns.list': {
      authz: readProject,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const { tx } = orgScope(ctx)
        traceProject(ctx, params.projectId)
        const page = await listRuns(tx, params.projectId, query, viewerOf(ctx))
        return { ...page, allowed: await allowedTestsActions(tx, ctx.principal, params.projectId) }
      },
    },

    'specs.testRuns.create': {
      authz: { action: 'tests.write', orgFrom: 'params.orgId', resource: testsProjectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        traceProject(ctx, params.projectId)
        if (body.variant) requireVariants(deps.flags, params.orgId, viewerOf(ctx))
        const { run, skipped } = await createTestRun(tx, testsEnv(deps, ctx), testsActorOf(ctx), params.projectId, body)
        return { ...(await runAnswer(ctx, tx, run)), skipped }
      },
    },

    'specs.testRuns.get': {
      authz: readRunAuthz,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        return runAnswer(ctx, tx, await locatedRun(ctx, tx, params.runId))
      },
    },

    'specs.testRuns.update': {
      authz: writeRunAuthz,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        const row = await locatedRun(ctx, tx, params.runId)
        const { rights } = await rightsOf(ctx, tx, row.projectId)
        return runAnswer(ctx, tx, await updateTestRun(tx, testsEnv(deps, ctx), testsActorOf(ctx), row.id, body, rights))
      },
    },

    'specs.testRuns.delete': {
      authz: { action: 'tests.manage', orgFrom: 'params.orgId', resource: testRunResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        await locatedRun(ctx, tx, params.runId)
        await deleteTestRun(tx, testsEnv(deps, ctx), testsActorOf(ctx), params.runId)
        return { deleted: true as const }
      },
    },

    'specs.testRuns.addCases': {
      authz: writeRunAuthz,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        const row = await locatedRun(ctx, tx, params.runId)
        const { rights } = await rightsOf(ctx, tx, row.projectId)
        const out = await addTestRunCases(tx, testsEnv(deps, ctx), testsActorOf(ctx), row.id, body, rights)
        return { ...(await runAnswer(ctx, tx, out.run)), added: out.added, already: out.already, skipped: out.skipped }
      },
    },

    'specs.testRuns.start': {
      authz: writeRunAuthz,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        await locatedRun(ctx, tx, params.runId)
        return runAnswer(ctx, tx, await startTestRun(tx, testsEnv(deps, ctx), testsActorOf(ctx), params.runId))
      },
    },

    'specs.testRuns.end': {
      authz: writeRunAuthz,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const row = await locatedRun(ctx, tx, params.runId)
        const { rights } = await rightsOf(ctx, tx, row.projectId)
        const out = await endTestRun(tx, testsEnv(deps, ctx), testsActorOf(ctx), row.id, rights)
        return runAnswer(ctx, tx, out.run)
      },
    },

    'specs.testRuns.executions': {
      authz: readRunAuthz,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const { tx } = orgScope(ctx)
        const row = await locatedRun(ctx, tx, params.runId)
        const page = await listExecutions(tx, row.id, query, viewerOf(ctx))
        const answer = await runAnswer(ctx, tx, row)
        return { ...page, allowed: answer.allowed, mayManage: answer.mayManage && row.status !== 'completed' }
      },
    },

    'specs.testRuns.assign': {
      authz: writeRunAuthz,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        const row = await locatedRun(ctx, tx, params.runId)
        const { rights } = await rightsOf(ctx, tx, row.projectId)
        return assignTestExecutions(tx, testsEnv(deps, ctx), testsActorOf(ctx), row.id, body, rights)
      },
    },

    'specs.testRuns.export': {
      // a file answer: the decision has its own transaction, and the export reads and records in one of its own
      authz: { ...readRunAuthz, transaction: 'authz-only' },
      rateLimit: EXPORTS,
      audit: { none: 'specs.test_run.exported is recorded by the handler, in the transaction that reads the executions' },
      async handle(ctx, { params, query }) {
        const actor = testsActorOf(ctx)
        const out = await deps.db.withOrg(
          params.orgId,
          async (tx) => {
            // the run may have been deleted since the decision
            const row = await locatedRun(ctx, tx, params.runId)
            const executions = await allExecutions(tx, row.id)
            await deps.auditSink.record(
              {
                action: 'specs.test_run.exported',
                orgId: tx.orgId,
                actor: { type: actor.source === 'person' ? 'user' : 'api_token', id: actor.userId },
                target: { type: 'test_run', id: row.id },
                outcome: 'success',
                details: { projectId: row.projectId, runId: row.id, rows: executions.length },
                requestId: ctx.requestId,
                ip: ctx.clientIp,
                userAgent: actor.meta?.userAgent ?? null,
              },
              tx,
            )
            return { csv: testRunCsv(executions, undefined, query.separator), fileName: runExportFileName(row.name) }
          },
          { userId: actor.userId, name: 'specs.testRuns.export' },
        )
        ctx.responseHeaders.set('Cache-Control', 'private, no-store')
        ctx.responseHeaders.set('X-Content-Type-Options', 'nosniff')
        return { body: out.csv, contentType: 'text/csv; charset=utf-8', fileName: out.fileName }
      },
    },

    // ---- Run with agent (TST-4.2) ----

    'specs.testRuns.agentRunGet': {
      authz: readRunAuthz,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const row = await locatedRun(ctx, tx, params.runId)
        const { allowed } = await rightsOf(ctx, tx, row.projectId)
        return agentRunAnswer(tx, agentRunDeps(ctx), row, { userId: viewerOf(ctx), allowed })
      },
    },

    'specs.testRuns.agentRun': {
      authz: writeRunAuthz,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        const row = await locatedRun(ctx, tx, params.runId)
        const { allowed, rights } = await rightsOf(ctx, tx, row.projectId)
        const d = agentRunDeps(ctx)
        await startTestAgentRun(tx, d, testsActorOf(ctx), row.id, body, rights)
        return agentRunAnswer(tx, d, row, { userId: viewerOf(ctx), allowed })
      },
    },

    'specs.testRuns.agentRunStop': {
      authz: writeRunAuthz,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const row = await locatedRun(ctx, tx, params.runId)
        const { allowed, rights } = await rightsOf(ctx, tx, row.projectId)
        const d = agentRunDeps(ctx)
        await stopTestAgentRun(tx, d.env, testsActorOf(ctx), row, rights)
        return agentRunAnswer(tx, d, row, { userId: viewerOf(ctx), allowed })
      },
    },

    // ---- the test agent's test accounts (#793) ----

    'specs.testAccounts.get': {
      authz: readProject,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        traceProject(ctx, params.projectId)
        const allowed = await allowedTestsActions(tx, ctx.principal, params.projectId)
        return testAccountsAnswer(tx, params.projectId, allowed.includes('tests.manage'))
      },
    },

    'specs.testAccounts.file': {
      authz: { ...manageProject, transaction: 'authz-only' },
      rateLimit: FILE_READS,
      audit: null,
      async handle(ctx, { params }) {
        traceProject(ctx, params.projectId)
        const actor = testsActorOf(ctx)
        return readTestAccountsFile(deps, params.orgId, params.projectId, actor.userId)
      },
    },

    'specs.testAccounts.approve': {
      authz: { ...manageProject, transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        traceProject(ctx, params.projectId)
        const actor = testsActorOf(ctx)
        // the file as it is now: the admin approves only what they reviewed
        const read = await readTestAccountsFile(deps, params.orgId, params.projectId, actor.userId)
        const digest = read.file?.digest
        if (!read.file || !digest) {
          throw new ApiError('test_accounts_nothing_to_approve', 'There is no .nexgile/browser.json with test accounts or sites to approve.', { details: { state: read.state } })
        }
        if (digest !== body.digest) {
          throw new ApiError('test_accounts_file_changed', "The project's .nexgile/browser.json changed since it was read: review what it allows now, then approve.", { details: { digest } })
        }
        const file = { ...read.file, digest }
        return deps.db.withOrg(
          params.orgId,
          async (tx) => {
            await approveTestAccounts(tx, testsEnv(deps, ctx), actor, params.projectId, file)
            return testAccountsAnswer(tx, params.projectId, true)
          },
          { userId: actor.userId, name: 'specs.testAccounts.approve' },
        )
      },
    },

    'specs.testAccounts.revoke': {
      authz: manageProject,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        traceProject(ctx, params.projectId)
        await revokeTestAccounts(tx, testsEnv(deps, ctx), testsActorOf(ctx), params.projectId)
        return testAccountsAnswer(tx, params.projectId, true)
      },
    },

    'specs.testAccounts.setSecret': {
      authz: manageProject,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        traceProject(ctx, params.projectId)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        await setTestAccountSecret(tx, testsEnv(deps, ctx), deps.keys, testsActorOf(ctx), params.projectId, params.key, body.value)
        return testAccountsAnswer(tx, params.projectId, true)
      },
    },

    'specs.testAccounts.deleteSecret': {
      authz: manageProject,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        traceProject(ctx, params.projectId)
        await deleteTestAccountSecret(tx, testsEnv(deps, ctx), testsActorOf(ctx), params.projectId, params.key)
        return testAccountsAnswer(tx, params.projectId, true)
      },
    },

    'specs.testExecutions.get': {
      authz: { action: 'tests.read', orgFrom: 'params.orgId', resource: testExecutionResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        return executionAnswer(ctx, tx, await locatedExecution(ctx, tx, params.executionId))
      },
    },

    'specs.testExecutions.attachments': {
      authz: { action: 'tests.read', orgFrom: 'params.orgId', resource: testExecutionResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const row = await locatedExecution(ctx, tx, params.executionId)
        return { items: await attachmentsOfTestExecution(tx, row.id) }
      },
    },

    'specs.testExecutions.update': {
      authz: { action: 'tests.write', orgFrom: 'params.orgId', resource: testExecutionResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        const row = await locatedExecution(ctx, tx, params.executionId)
        const { rights } = await rightsOf(ctx, tx, row.projectId)
        // TST-5: with `fileBug`, the result and the bug are saved together or not at all
        const out = await recordResult(tx, testsEnv(deps, ctx), testsActorOf(ctx), row.id, body, rights)
        const answer = await executionAnswer(ctx, tx, out.execution)
        return out.bug ? { ...answer, filedBug: { id: out.bug.id, key: testBugKey(out.bug.number) } } : answer
      },
    },

    // ---- bugs (TST-5) ----

    'specs.testBugs.list': {
      authz: readProject,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const { tx } = orgScope(ctx)
        traceProject(ctx, params.projectId)
        const page = await listBugs(tx, params.projectId, query, viewerOf(ctx))
        return { ...page, allowed: await allowedTestsActions(tx, ctx.principal, params.projectId) }
      },
    },

    'specs.testBugs.create': {
      authz: { action: 'tests.write', orgFrom: 'params.orgId', resource: testsProjectResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        traceProject(ctx, params.projectId)
        return bugAnswer(ctx, tx, await createTestBug(tx, testsEnv(deps, ctx), testsActorOf(ctx), params.projectId, body))
      },
    },

    'specs.testBugs.get': {
      authz: readBugAuthz,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        return bugAnswer(ctx, tx, await locatedBug(ctx, tx, params.bugId))
      },
    },

    'specs.testBugs.update': {
      authz: writeBugAuthz,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        await locatedBug(ctx, tx, params.bugId)
        const { row } = await updateTestBug(tx, testsEnv(deps, ctx), testsActorOf(ctx), params.bugId, body)
        return bugAnswer(ctx, tx, row)
      },
    },

    'specs.testBugs.delete': {
      authz: { action: 'tests.manage', orgFrom: 'params.orgId', resource: testBugResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        await locatedBug(ctx, tx, params.bugId)
        await deleteTestBug(tx, testsEnv(deps, ctx), testsActorOf(ctx), params.bugId)
        return { deleted: true as const }
      },
    },

    'specs.testBugs.linkWorkItem': {
      authz: writeBugAuthz,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        const row = await locatedBug(ctx, tx, params.bugId)
        const mayCreate = body.create === true && (await mayWriteWorkItems(tx, ctx.principal, row.projectId))
        return bugAnswer(ctx, tx, await linkBugWorkItem(tx, testsEnv(deps, ctx), testsActorOf(ctx), row.id, body, mayCreate))
      },
    },

    // TST-7: Create regression test, a Draft case made from the bug and linked to it
    'specs.testBugs.regressionCase': {
      authz: writeBugAuthz,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        await locatedBug(ctx, tx, params.bugId)
        // the bug's row is locked: two presses at once count against the 50 cases a bug one after the other
        const bug = await readBug(tx, params.bugId, { forUpdate: true })
        if (!bug) throw new ApiError('not_found')
        return answer(ctx, tx, await createRegressionCase(tx, testsEnv(deps, ctx), testsActorOf(ctx), bug))
      },
    },

    'specs.testBugs.unlinkWorkItem': {
      authz: writeBugAuthz,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const row = await locatedBug(ctx, tx, params.bugId)
        return bugAnswer(ctx, tx, await unlinkBugWorkItem(tx, testsEnv(deps, ctx), testsActorOf(ctx), row.id, params.workItemId))
      },
    },

    'specs.testBugs.history': {
      authz: readBugAuthz,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const { tx } = orgScope(ctx)
        const row = await locatedBug(ctx, tx, params.bugId)
        const page = await listBugEvents(tx, row.id, query)
        return { items: page.items.map(eventJson), nextCursor: page.nextCursor }
      },
    },

    'specs.testBugs.comments': {
      authz: readBugAuthz,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const { tx } = orgScope(ctx)
        const row = await locatedBug(ctx, tx, params.bugId)
        const page = await listComments(tx, 'test_bug', row.id, query)
        return { items: page.items.map(commentJson), nextCursor: page.nextCursor }
      },
    },

    'specs.testBugs.comment': {
      authz: { action: 'tests.comment', orgFrom: 'params.orgId', resource: testBugResource },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const { tx } = orgScope(ctx)
        await locatedBug(ctx, tx, params.bugId)
        const comment = await addTestBugComment(tx, testsEnv(deps, ctx), testsActorOf(ctx), params.bugId, body)
        return { comment: commentJson(comment) }
      },
    },

    'specs.testBugs.attachments': {
      authz: readBugAuthz,
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const row = await locatedBug(ctx, tx, params.bugId)
        return { items: await attachmentsOfTestBug(tx, row.id) }
      },
    },
  }
}
