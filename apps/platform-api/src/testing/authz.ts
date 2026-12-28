/**
 * Who may read, comment on, write and delete a project's tests (TST-1 step 2): PLT-04's resource-only actions
 * `tests.read`, `tests.comment`, `tests.write` and `tests.manage`, given only by the resolvers here, from SPC-01's
 * effective project role (an organisation owner or admin acts as at least the project's admin):
 *
 * - `tests.read`: every role on the project (Viewer, Commenter, Editor, Admin, Owner);
 * - `tests.comment`: Commenter and above;
 * - `tests.write`: Editor and above (create and edit cases; TST-3: make runs, add cases, record results);
 * - `tests.manage`: Admin and Owner (delete cases and runs; TST-3: end anyone's run, assign testers, record on
 *   anyone's execution, which a run's owner may do on their own run).
 *
 * The resolvers: `tests_project` (a project's id), `test_case` (the case's project; a deleted case is not found),
 * `test_run` (the run's project; a deleted run is not found), `test_execution` (its run's project, likewise) and
 * `test_bug` (TST-5: the bug's project; a deleted bug is not found) and `test_data_set` (OLD-8: the set's project; a set
 * that is not ready, or for editors only, is not found without `tests.write`, nor is one after its last day).
 * A caller without a role there, an archived project or an id the organisation does not have gets null (404), so
 * nothing's existence leaks. API token and OAuth scopes only narrow the actions (`specs:read` keeps `tests.read`,
 * `specs:write` `tests.write` and `tests.comment`; no scope keeps `tests.manage`).
 */
import type { OrgTx } from '@nexgile/db'
import { TESTS_ACTIONS, type TestsAction } from '@nexgile/platform-client'
import type { Action } from '../authz/actions.ts'
import { callerOf, defaultResourceGrants, scopesOf, type Caller, type ResourceGrantRegistry, type ResourceGrantResolver, type ResourceRef } from '../authz/authorize.ts'
import { scopesCover } from '../authz/scopes.ts'
import type { Principal } from '../http/context.ts'
import { effectiveAccess, findLiveProject, type SpecsRole } from '../specs/authz.ts'

export const TESTS_ACTION_NAMES = TESTS_ACTIONS
export type { TestsAction }

export const TESTS_PROJECT_RESOURCE = 'tests_project'
export const TEST_CASE_RESOURCE = 'test_case'
export const TEST_RUN_RESOURCE = 'test_run'
export const TEST_EXECUTION_RESOURCE = 'test_execution'
export const TEST_BUG_RESOURCE = 'test_bug'
export const TEST_DATA_SET_RESOURCE = 'test_data_set'

type TestsRowTable = 'test_cases' | 'test_runs' | 'test_executions' | 'test_bugs'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const COMMENTERS: readonly SpecsRole[] = ['owner', 'admin', 'editor', 'commenter']
const WRITERS: readonly SpecsRole[] = ['owner', 'admin', 'editor']
const MANAGERS: readonly SpecsRole[] = ['owner', 'admin']

/** The tests actions of a project role; null without a role (404). Pure: the reads are in the resolvers. */
export function testsActionsOf(role: SpecsRole | null): Set<TestsAction> | null {
  if (!role) return null
  const out = new Set<TestsAction>(['tests.read'])
  if (COMMENTERS.includes(role)) out.add('tests.comment')
  if (WRITERS.includes(role)) out.add('tests.write')
  if (MANAGERS.includes(role)) out.add('tests.manage')
  return out
}

/** The actions a token's scopes (API token or OAuth scope names) leave of `actions`; all of them for a session. */
export function narrowedTestsActions(principal: Principal, actions: ReadonlySet<TestsAction> | null): Set<TestsAction> | null {
  if (!actions) return null
  const scopes = scopesOf(principal)
  const out = new Set<TestsAction>()
  for (const a of actions) if (!scopes || scopesCover(scopes, a)) out.add(a)
  return out
}

/** The tests actions of a person (their id) or a caller on a live project of the organisation, or null (404). */
export async function testsActionsOn(tx: OrgTx, caller: string | Caller, projectId: string): Promise<Set<TestsAction> | null> {
  const project = await findLiveProject(tx, projectId)
  if (!project) return null
  const { role, areas } = await effectiveAccess(tx, typeof caller === 'string' ? { userId: caller } : caller, project)
  const actions = testsActionsOf(role)
  // SGN-7: a role for a part of the project reads and comments on its tests; which cases there are is for the whole project
  if (actions && areas) for (const a of ['tests.write', 'tests.manage'] as const) actions.delete(a)
  return actions
}

/** Whether `userId` may do `action` in the project (for code that is not a route: MCP tools, assignees, mentions). */
export async function mayOnTests(tx: OrgTx, userId: string, projectId: string, action: TestsAction): Promise<boolean> {
  return Boolean((await testsActionsOn(tx, userId, projectId))?.has(action))
}

/** The caller's actions on the project as answers list them (`allowed`), in the order of `TESTS_ACTIONS`. */
export async function allowedTestsActions(tx: OrgTx, principal: Principal, projectId: string): Promise<TestsAction[]> {
  const caller = callerOf(principal)
  if (!caller) return []
  const actions = narrowedTestsActions(principal, await testsActionsOn(tx, caller, projectId))
  return TESTS_ACTIONS.filter((a) => actions?.has(a))
}

/** The project of a live row of the organisation (null when it has none: 404). */
async function projectOfRow(tx: OrgTx, table: TestsRowTable, id: string): Promise<string | null> {
  if (!UUID.test(id)) return null
  type Row = { projectId: string }
  let rows: Row[]
  switch (table) {
    case 'test_cases':
      rows = await tx.named('tests.authz.case')<Row>`select project_id as "projectId" from test_cases where org_id = ${tx.orgId} and id = ${id} and deleted_at is null`
      break
    case 'test_runs':
      rows = await tx.named('tests.authz.run')<Row>`select project_id as "projectId" from test_runs where org_id = ${tx.orgId} and id = ${id} and deleted_at is null`
      break
    case 'test_executions':
      rows = await tx.named('tests.authz.execution')<Row>`
        select e.project_id as "projectId" from test_executions e join test_runs r on r.org_id = e.org_id and r.id = e.run_id
        where e.org_id = ${tx.orgId} and e.id = ${id} and r.deleted_at is null`
      break
    case 'test_bugs':
      rows = await tx.named('tests.authz.bug')<Row>`select project_id as "projectId" from test_bugs where org_id = ${tx.orgId} and id = ${id} and deleted_at is null`
      break
  }
  return rows[0]?.projectId ?? null
}

function asActions(set: Set<TestsAction> | null): ReadonlySet<Action> | null {
  return set as ReadonlySet<Action> | null
}

function rowResolver(type: string, table: TestsRowTable): ResourceGrantResolver {
  return {
    type,
    async resolve(tx, principal, ref) {
      const caller = callerOf(principal)
      if (!caller || ref.orgId !== tx.orgId) return null
      const projectId = await projectOfRow(tx, table, ref.id)
      return projectId ? asActions(narrowedTestsActions(principal, await testsActionsOn(tx, caller, projectId))) : null
    },
  }
}

export function testsResolvers(): ResourceGrantResolver[] {
  return [
    {
      type: TESTS_PROJECT_RESOURCE,
      async resolve(tx, principal, ref) {
        const caller = callerOf(principal)
        if (!caller || ref.orgId !== tx.orgId || !UUID.test(ref.id)) return null
        return asActions(narrowedTestsActions(principal, await testsActionsOn(tx, caller, ref.id)))
      },
    },
    rowResolver(TEST_CASE_RESOURCE, 'test_cases'),
    rowResolver(TEST_RUN_RESOURCE, 'test_runs'),
    rowResolver(TEST_EXECUTION_RESOURCE, 'test_executions'),
    rowResolver(TEST_BUG_RESOURCE, 'test_bugs'),
    {
      type: TEST_DATA_SET_RESOURCE,
      async resolve(tx, principal, ref) {
        const caller = callerOf(principal)
        if (!caller || ref.orgId !== tx.orgId || !UUID.test(ref.id)) return null
        const [set] = await tx.named('tests.authz.data_set')<{ projectId: string; isOpen: boolean }>`
          select project_id as "projectId", state = 'ready' and used_by = 'project' as "isOpen" from test_data_sets
          where org_id = ${tx.orgId} and id = ${ref.id} and (keep_until is null or keep_until >= (now() at time zone 'utc')::date)`
        const actions = set ? await testsActionsOn(tx, caller, set.projectId) : null
        // by the person's role: a token that only reads does not hide what its person sees
        return set && (set.isOpen || actions?.has('tests.write')) ? asActions(narrowedTestsActions(principal, actions)) : null
      },
    },
  ]
}

/** Register the tests resolvers in `registry` (each type once; a registry that has them is left as it is). */
export function registerTestsResolvers(registry: ResourceGrantRegistry = defaultResourceGrants): void {
  for (const resolver of testsResolvers()) if (!registry.get(resolver.type)) registry.register(resolver)
}

type Params<K extends string> = { params: { orgId: string } & Record<K, string> }

export const testsProjectResource = (i: Params<'projectId'>): ResourceRef => ({ type: TESTS_PROJECT_RESOURCE, id: i.params.projectId, orgId: i.params.orgId })
export const testCaseResource = (i: Params<'caseId'>): ResourceRef => ({ type: TEST_CASE_RESOURCE, id: i.params.caseId, orgId: i.params.orgId })
export const testRunResource = (i: Params<'runId'>): ResourceRef => ({ type: TEST_RUN_RESOURCE, id: i.params.runId, orgId: i.params.orgId })
export const testExecutionResource = (i: Params<'executionId'>): ResourceRef => ({ type: TEST_EXECUTION_RESOURCE, id: i.params.executionId, orgId: i.params.orgId })
export const testDataSetResource = (i: Params<'setId'>): ResourceRef => ({ type: TEST_DATA_SET_RESOURCE, id: i.params.setId, orgId: i.params.orgId })
export const testBugResource = (i: Params<'bugId'>): ResourceRef => ({ type: TEST_BUG_RESOURCE, id: i.params.bugId, orgId: i.params.orgId })
