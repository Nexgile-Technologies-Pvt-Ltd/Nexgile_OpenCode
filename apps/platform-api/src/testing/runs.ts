/**
 * Test runs and their results (TST-3 steps 1 to 3): make a run of a project's Active cases, change its details, add
 * cases, start it, end it, delete it; give its executions to testers; record a result. Each function runs on a
 * transaction of one organisation (the route's `orgScope(ctx).tx`), locks the run it changes, writes the executions'
 * history (`test_execution_events`) and records the change with `recordSpecsEvent` (activity and audit, object types
 * `test_run` and `test_execution`) in the same transaction. Refusals and no-ops write nothing.
 *
 * Rules (docs/specs/tests.md#test-runs):
 *
 * - A run takes Active, live cases of its project only: the others (Draft, Deprecated, deleted, or not a case of the
 *   project) answer 422 `cases_not_active` naming each with its reason, unless `skipInactive` leaves them out and the
 *   answer names them (`skipped`). At most 500 executions a run (422 `limit_reached`, `executions_per_run`). A case
 *   already in the run is left as it is: adding never removes or resets an execution.
 * - A run for one variant (SCP-10) takes the cases that are for it: the others named are left out, and the answer names them
 *   (`other_variant`).
 * - Each execution copies its case's number, title, preconditions and steps when it is made.
 * - Rights: `tests.write` makes runs, changes a run's name and environment, adds cases, starts a run, and records
 *   results on executions of the caller or of nobody. The run's owner or `tests.manage` (`RunRights.manage`) also
 *   changes the owner, gives executions to testers, records on another tester's execution and ends the run (403
 *   otherwise). Deleting a run is `tests.manage` (the route). A tester or owner must be able to write the project's tests
 *   (422 `invalid_test_run`, rule `not_a_writer`).
 * - Results: every result but Pass and Untested needs a comment (422 `comment_required`); Untested clears the comment,
 *   the times and who recorded it, and deletes the execution's evidence (its `test_execution` attachments) in the same
 *   transaction. The first result recorded on a Draft run starts it.
 * - A Completed run is locked: any change of it or of its executions answers 409 `run_completed`. Ending a run that is
 *   not in progress answers 409 `run_not_in_progress` (`details.status`).
 * - A change names the `version` it was read at (409 `version_conflict` with the row as it is now in `details.current`).
 *
 * A tester given executions (by a create, an add or an assignment, never their own doing) is told once per batch
 * through PLT-12 (`specs.test_run.assigned`). Names, steps and comments never reach an audit row, a log line or a
 * notification: they carry ids, counts, results and field names.
 */
import type { OrgTx } from '@nexgile/db'
import {
  checkResultComment,
  checkTestRunFields,
  resultNeedsComment,
  testCaseKey,
  TEST_RUN_LIMITS,
  type AddTestRunCasesBody,
  type AssignTestExecutionsBody,
  type CreateTestRunBody,
  type SkippedTestCase,
  type SpecVariantMark,
  type TestCaseStatus,
  type TestExecutionField,
  type TestResultCounts,
  type TestResultSource,
  type UpdateTestExecutionBody,
  type UpdateTestRunBody,
} from '@nexgile/platform-client'
import { VariantIndex } from '@nexgile/spec-model/variant-marks'
import { findSecretsInContent } from '@nexgile/shared/artifacts/secret-check'
import { ApiError } from '../http/errors.ts'
import { enforceText } from '../knowledge/personal-data/texts.ts'
import { eventActor, recordSpecsEvent } from '../specs/activity.ts'
import type { Principal } from '../http/context.ts'
import type { SpecsActor } from '../specs/authz.ts'
import { chooseVariant, chosenVariant, isFor, projectVariants, type ChosenVariant } from '../specs/variants/store.ts'
import { allowedTestsActions, mayOnTests } from './authz.ts'
import { countsOf, emptyCounts, executionCount, executionJson, readExecution, readRun, runAnswerJson, type ExecutionRow, type RunRow } from './run-store.ts'
import { requireRuleTests } from './rule-tests.ts'
import { sightRules } from './rule-sightings.ts'
import type { TestsActor, TestsEnv } from './service.ts'
import { textArray, uuidArray } from './store.ts'

/** What the caller may do beyond `tests.write`: `manage` is `tests.manage` on the run's project. */
export interface RunRights {
  manage: boolean
}

/** The window a burst of assignments to one tester shares one notification in (as work items and cases). */
const NOTIFY_WINDOW_MS = 5 * 60_000

const invalid = (field: string, rule: string, extra: Record<string, unknown> = {}) => new ApiError('invalid_test_run', undefined, { details: { field, rule, ...extra } })

function checkFields(input: Parameters<typeof checkTestRunFields>[0]): void {
  const first = checkTestRunFields(input)[0]
  if (first) throw new ApiError('invalid_test_run', undefined, { details: first })
}

/** The `source_ref` of a row an actor makes: the MCP client's name for source `mcp` (HND-01), null otherwise. */
function clientRefOf(actor: Pick<SpecsActor, 'source' | 'clientName'>): string | null {
  return actor.source === 'mcp' && actor.clientName ? actor.clientName.slice(0, 300) : null
}

/** How a result was recorded: an automation's change counts as the agent's. */
export function resultSourceOf(source: SpecsActor['source']): TestResultSource {
  return source === 'automation' ? 'agent' : source
}

/** Whether the actor is the run's owner or holds `tests.manage`. */
export const mayManageRun = (run: Pick<RunRow, 'ownerId'>, actor: Pick<SpecsActor, 'userId'>, rights: RunRights): boolean => rights.manage || run.ownerId === actor.userId

const forbidden = (message: string) => new ApiError('forbidden', message)
const runCompleted = () => new ApiError('run_completed')

/** A Postgres uuid[] literal that may hold nulls. */
function nullableUuidArray(ids: ReadonlyArray<string | null>): string {
  return `{${ids.map((id) => (id === null ? 'NULL' : uuidArray([id]).slice(1, -1))).join(',')}}`
}

async function checkWriter(tx: OrgTx, projectId: string, userId: string, field: string): Promise<void> {
  if (!(await mayOnTests(tx, userId, projectId, 'tests.write'))) throw invalid(field, 'not_a_writer')
}

// ---- history, activity, notifications ----

interface Change {
  field: TestExecutionField
  old: unknown
  new: unknown
}

async function writeExecutionEvents(tx: OrgTx, row: Pick<ExecutionRow, 'id' | 'projectId' | 'runId'>, actor: { source: SpecsActor['source'] | 'system'; userId: string | null; sourceRef: string | null }, changes: readonly Change[], at: Date): Promise<void> {
  for (const ch of changes) {
    await tx.named('tests.execution_event_insert')`
      insert into test_execution_events (id, org_id, project_id, run_id, execution_id, actor_user_id, source, source_ref, field, old, new, at)
      values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${row.projectId}, ${row.runId}, ${row.id}, ${actor.userId}::uuid, ${actor.source}, ${actor.sourceRef},
              ${ch.field}, ${ch.old === null || ch.old === undefined ? null : JSON.stringify(ch.old)}::text::jsonb,
              ${ch.new === null || ch.new === undefined ? null : JSON.stringify(ch.new)}::text::jsonb, ${at})`
  }
}

async function displayName(tx: OrgTx, userId: string): Promise<string | null> {
  const [row] = await tx.named('tests.actor_name')<{ name: string | null }>`select display_name as name from users where id = ${userId}`
  return row?.name ? row.name.slice(0, 200) : null
}

async function projectKeyOf(tx: OrgTx, projectId: string): Promise<string> {
  const [row] = await tx.named('tests.project_key')<{ key: string }>`select key from spec_projects where org_id = ${tx.orgId} and id = ${projectId}`
  if (!row) throw new ApiError('not_found')
  return row.key
}

/** `specs.test_run.assigned` to each tester given executions, unless they did it themselves; one per tester and batch. */
async function notifyTesters(tx: OrgTx, env: TestsEnv, actor: TestsActor, run: Pick<RunRow, 'id' | 'projectId'>, testerIds: Iterable<string | null>): Promise<void> {
  const to = [...new Set(testerIds)].filter((id): id is string => id !== null && id !== actor.userId)
  if (!env.notifier || to.length === 0) return
  const projectKey = await projectKeyOf(tx, run.projectId)
  const actorName = await displayName(tx, actor.userId)
  const window = Math.floor(env.now() / NOTIFY_WINDOW_MS)
  for (const testerId of to.sort()) {
    await env.notifier.notify(tx, {
      type: 'specs.test_run.assigned',
      orgId: tx.orgId,
      recipients: [testerId],
      payload: { projectId: run.projectId, projectKey, runId: run.id, actorName },
      actorId: actor.userId,
      dedupeKey: `test-run:${run.id}:assigned:${testerId}:${window}`,
    })
  }
}

async function recordAssigned(tx: OrgTx, env: TestsEnv, actor: TestsActor, run: Pick<RunRow, 'id' | 'projectId'>, count: number, changed: number, testerId: string | null): Promise<void> {
  await recordSpecsEvent(tx, env, {
    projectId: run.projectId,
    verb: 'specs.test_executions.assigned',
    objectType: 'test_run',
    objectId: run.id,
    ...eventActor(actor),
    data: { projectId: run.projectId, runId: run.id, count, changed, testerId },
    meta: actor.meta,
  })
}

async function versionConflict(tx: OrgTx, row: RunRow): Promise<ApiError> {
  return new ApiError('version_conflict', 'The test run was changed since you opened it.', { details: { current: await runAnswerJson(tx, row) } })
}

// ---- picking cases ----

interface Picked {
  active: Array<{ id: string; number: number }>
  inactive: SkippedTestCase[]
  /** Active, but not for the run's variant. */
  others: SkippedTestCase[]
}

/** The cases `ids` name, split into the Active, live cases of the project (for the run's variant, when it has one) and the others (with why), in the order given. */
async function pickCases(tx: OrgTx, projectId: string, ids: readonly string[], variant: ChosenVariant | null): Promise<Picked> {
  const unique = [...new Set(ids)]
  const rows =
    unique.length === 0
      ? []
      : await tx.named('tests.run_cases')<{ id: string; number: number; status: TestCaseStatus; mark: SpecVariantMark | null; deleted: boolean }>`
          select id, number, status, variant_mark as mark, deleted_at is not null as deleted from test_cases
          where org_id = ${tx.orgId} and project_id = ${projectId} and id = any(${uuidArray(unique)}::uuid[])`
  const byId = new Map(rows.map((r) => [r.id, r]))
  const out: Picked = { active: [], inactive: [], others: [] }
  for (const id of unique) {
    const r = byId.get(id)
    if (!r) out.inactive.push({ caseId: id, key: null, reason: 'deleted' })
    else if (r.deleted) out.inactive.push({ caseId: id, key: testCaseKey(r.number), reason: 'deleted' })
    else if (r.status === 'active' && variant && !isFor(r.mark, variant)) out.others.push({ caseId: id, key: testCaseKey(r.number), reason: 'other_variant' })
    else if (r.status === 'active') out.active.push({ id: r.id, number: r.number })
    else out.inactive.push({ caseId: id, key: testCaseKey(r.number), reason: r.status === 'draft' ? 'draft' : 'deprecated' })
  }
  return out
}

/** The variant of a run that was made before; null once the project has no such variant any more: then the run takes every case. */
const runVariant = async (tx: OrgTx, projectId: string, codes: readonly string[]): Promise<ChosenVariant | null> => {
  const { dimensions } = await projectVariants(tx, projectId)
  return new VariantIndex(dimensions).chosen(codes) ? chooseVariant(dimensions, codes, 'variant') : null
}

function refuseInactive(picked: Picked, skip: boolean | undefined): SkippedTestCase[] {
  if (picked.inactive.length > 0 && !skip) {
    throw new ApiError('cases_not_active', `${picked.inactive.length} of these test cases are not Active: a run takes Active cases only.`, { details: { cases: picked.inactive } })
  }
  return [...picked.inactive, ...picked.others]
}

/**
 * Executions of `cases` in the run, each copying its case now (a case that stopped being Active since it was picked is
 * left out), with the tester of each. Returns the cases added (a case the run has already is not).
 */
async function insertExecutions(tx: OrgTx, run: Pick<RunRow, 'id' | 'projectId'>, cases: ReadonlyArray<{ id: string; testerId: string | null }>, at: Date): Promise<Array<{ caseId: string; testerId: string | null }>> {
  if (cases.length === 0) return []
  return tx.named('tests.execution_insert')<{ caseId: string; testerId: string | null }>`
    insert into test_executions (id, org_id, project_id, run_id, case_id, case_number, case_version, case_title, case_preconditions, case_steps, tester_id, created_at, updated_at)
    select x.id, c.org_id, c.project_id, ${run.id}, c.id, c.number, c.version, c.title, c.preconditions, c.steps, x.tester, ${at}, ${at}
    from unnest(${uuidArray(cases.map(() => Bun.randomUUIDv7()))}::uuid[], ${uuidArray(cases.map((c) => c.id))}::uuid[], ${nullableUuidArray(cases.map((c) => c.testerId))}::uuid[]) as x(id, case_id, tester)
    join test_cases c on c.org_id = ${tx.orgId} and c.id = x.case_id and c.project_id = ${run.projectId} and c.status = 'active' and c.deleted_at is null
    order by c.number
    on conflict (org_id, run_id, case_id) do nothing
    returning case_id as "caseId", tester_id as "testerId"`
}

// ---- runs ----

/** A new Draft run owned by the actor, with an execution of each Active case named. */
export async function createTestRun(tx: OrgTx, env: TestsEnv, actor: TestsActor, projectId: string, body: CreateTestRunBody): Promise<{ run: RunRow; skipped: SkippedTestCase[] }> {
  checkFields({ name: body.name, environment: body.environment, system: body.system, systemName: body.systemName })
  if (body.system !== undefined) requireRuleTests(env, tx.orgId, actor.userId)
  const variant = body.variant ? await chosenVariant(tx, projectId, body.variant, 'body.variant') : null
  const picked = await pickCases(tx, projectId, body.caseIds, variant)
  const skipped = refuseInactive(picked, body.skipInactive)
  const testers = new Map<string, string | null>()
  for (const [i, t] of (body.testers ?? []).entries()) {
    if (!picked.active.some((c) => c.id === t.caseId) && !skipped.some((s) => s.caseId === t.caseId)) throw invalid(`body.testers.${i}.caseId`, 'not_in_run')
    testers.set(t.caseId, t.testerId)
  }
  const people = new Set([body.testerId ?? null, ...testers.values()].filter((id): id is string => id !== null))
  for (const userId of people) await checkWriter(tx, projectId, userId, body.testerId === userId ? 'body.testerId' : 'body.testers')

  const id = Bun.randomUUIDv7()
  const at = new Date(env.now())
  await tx.named('tests.run_insert')`
    insert into test_runs (id, org_id, project_id, name, environment, system, system_name, variant, status, owner_id, created_by, created_at, updated_at)
    values (${id}, ${tx.orgId}, ${projectId}, ${body.name.trim()}, ${(body.environment ?? '').trim()}, ${body.system ?? null}, ${body.system === 'other' ? (body.systemName ?? '').trim() : null}, ${variant ? textArray(variant.codes) : null}::text[], 'draft', ${actor.userId}, ${actor.userId}, ${at}, ${at})`
  const run = { id, projectId }
  const added = await insertExecutions(
    tx,
    run,
    picked.active.map((c) => ({ id: c.id, testerId: testers.has(c.id) ? (testers.get(c.id) ?? null) : (body.testerId ?? null) })),
    at,
  )
  await recordSpecsEvent(tx, env, {
    projectId,
    verb: 'specs.test_run.created',
    objectType: 'test_run',
    objectId: id,
    ...eventActor(actor),
    data: { projectId, runId: id, cases: added.length, skipped: skipped.length },
    meta: actor.meta,
  })
  await notifyTesters(
    tx,
    env,
    actor,
    run,
    added.map((a) => a.testerId),
  )
  const row = await readRun(tx, id)
  if (!row) throw new Error('tests: the new run was not found')
  return { run: row, skipped }
}

async function lockedRun(tx: OrgTx, runId: string): Promise<RunRow> {
  const row = await readRun(tx, runId, { forUpdate: true })
  if (!row) throw new ApiError('not_found')
  return row
}

/**
 * A run's name, environment, system or owner (the owner: the run's owner or `tests.manage`). Not once it is completed.
 * RUL-8: with another system, its results say other things of the rules (rule-sightings.ts).
 */
export async function updateTestRun(tx: OrgTx, env: TestsEnv, actor: TestsActor, runId: string, body: UpdateTestRunBody, rights: RunRights): Promise<RunRow> {
  const row = await lockedRun(tx, runId)
  const system = body.system ?? row.system
  const systemName = system === 'other' ? (body.systemName === undefined ? row.systemName : (body.systemName?.trim() ?? null)) : null
  checkFields({ name: body.name, environment: body.environment, system, systemName })
  if (row.status === 'completed') throw runCompleted()
  if (row.version !== body.version) throw await versionConflict(tx, row)
  const fields: Array<'name' | 'environment' | 'system' | 'owner'> = []
  const name = body.name?.trim()
  const environment = body.environment?.trim()
  if (name !== undefined && name !== row.name) fields.push('name')
  if (environment !== undefined && environment !== row.environment) fields.push('environment')
  if (system !== row.system || systemName !== row.systemName) {
    requireRuleTests(env, tx.orgId, actor.userId)
    fields.push('system')
  }
  if (body.ownerId !== undefined && body.ownerId !== row.ownerId) {
    if (!mayManageRun(row, actor, rights)) throw forbidden("Only the run's owner or a project admin may give the run to someone else.")
    await checkWriter(tx, row.projectId, body.ownerId, 'body.ownerId')
    fields.push('owner')
  }
  if (fields.length === 0) return row
  const at = new Date(env.now())
  await tx.named('tests.run_update')`
    update test_runs set
      name = case when ${fields.includes('name')}::boolean then ${name ?? null}::text else name end,
      environment = case when ${fields.includes('environment')}::boolean then ${environment ?? null}::text else environment end,
      system = case when ${fields.includes('system')}::boolean then ${system}::text else system end,
      system_name = case when ${fields.includes('system')}::boolean then ${systemName}::text else system_name end,
      owner_id = case when ${fields.includes('owner')}::boolean then ${body.ownerId ?? null}::uuid else owner_id end,
      version = version + 1, updated_at = ${at}
    where org_id = ${tx.orgId} and id = ${row.id}`
  await recordSpecsEvent(tx, env, {
    projectId: row.projectId,
    verb: 'specs.test_run.updated',
    objectType: 'test_run',
    objectId: row.id,
    ...eventActor(actor),
    data: { projectId: row.projectId, runId: row.id, fields },
    meta: actor.meta,
  })
  if (fields.includes('system')) await sightRules(tx, env, actor, { runId: row.id })
  return (await readRun(tx, row.id)) as RunRow
}

/**
 * More Active cases in a run that is not completed. A case the run has already keeps its execution (`already`); the
 * others named are refused or skipped as a create's. A tester for the new executions needs the run's owner or
 * `tests.manage`.
 */
export async function addTestRunCases(
  tx: OrgTx,
  env: TestsEnv,
  actor: TestsActor,
  runId: string,
  body: AddTestRunCasesBody,
  rights: RunRights,
): Promise<{ run: RunRow; added: number; already: number; skipped: SkippedTestCase[] }> {
  const row = await lockedRun(tx, runId)
  if (row.status === 'completed') throw runCompleted()
  const picked = await pickCases(tx, row.projectId, body.caseIds, row.variant && (await runVariant(tx, row.projectId, row.variant)))
  const skipped = refuseInactive(picked, body.skipInactive)
  const testerId = body.testerId ?? null
  if (testerId) {
    if (!mayManageRun(row, actor, rights)) throw forbidden("Only the run's owner or a project admin may give executions to a tester.")
    await checkWriter(tx, row.projectId, testerId, 'body.testerId')
  }
  const inRun = new Set(
    picked.active.length === 0
      ? []
      : (
          await tx.named('tests.run_has_cases')<{ caseId: string }>`
            select case_id as "caseId" from test_executions where org_id = ${tx.orgId} and run_id = ${row.id} and case_id = any(${uuidArray(picked.active.map((c) => c.id))}::uuid[])`
        ).map((r) => r.caseId),
  )
  const fresh = picked.active.filter((c) => !inRun.has(c.id))
  const max = env.limits?.executionsPerRun ?? TEST_RUN_LIMITS.executionsPerRun
  const now = await executionCount(tx, row.id)
  if (now + fresh.length > max) {
    env.logger?.info('Test run limit reached', { event: 'specs.limit_reached', limit: 'executions_per_run' })
    throw new ApiError('limit_reached', `A test run holds at most ${max} test cases.`, { details: { limit: 'executions_per_run', max, current: now } })
  }
  const at = new Date(env.now())
  const added = await insertExecutions(
    tx,
    row,
    fresh.map((c) => ({ id: c.id, testerId })),
    at,
  )
  if (added.length > 0) {
    await tx.named('tests.run_touch')`update test_runs set version = version + 1, updated_at = ${at} where org_id = ${tx.orgId} and id = ${row.id}`
    await recordSpecsEvent(tx, env, {
      projectId: row.projectId,
      verb: 'specs.test_run.updated',
      objectType: 'test_run',
      objectId: row.id,
      ...eventActor(actor),
      data: { projectId: row.projectId, runId: row.id, fields: ['cases'], added: added.length },
      meta: actor.meta,
    })
    await notifyTesters(
      tx,
      env,
      actor,
      row,
      added.map((a) => a.testerId),
    )
  }
  return { run: (await readRun(tx, row.id)) as RunRow, added: added.length, already: inRun.size, skipped }
}

async function markStarted(tx: OrgTx, env: TestsEnv, actor: TestsActor, row: Pick<RunRow, 'id' | 'projectId'>, by: 'start' | 'first_result', at: Date): Promise<void> {
  await tx.named('tests.run_start')`
    update test_runs set status = 'in_progress', started_at = ${at}, version = version + 1, updated_at = ${at}
    where org_id = ${tx.orgId} and id = ${row.id} and status = 'draft'`
  await recordSpecsEvent(tx, env, {
    projectId: row.projectId,
    verb: 'specs.test_run.started',
    objectType: 'test_run',
    objectId: row.id,
    ...eventActor(actor),
    data: { projectId: row.projectId, runId: row.id, by },
    meta: actor.meta,
  })
}

/** Start a Draft run (a run in progress is left as it is; a completed one answers 409 `run_completed`). */
export async function startTestRun(tx: OrgTx, env: TestsEnv, actor: TestsActor, runId: string): Promise<RunRow> {
  const row = await lockedRun(tx, runId)
  if (row.status === 'completed') throw runCompleted()
  if (row.status === 'in_progress') return row
  await markStarted(tx, env, actor, row, 'start', new Date(env.now()))
  return (await readRun(tx, row.id)) as RunRow
}

/** End a run in progress (its owner or `tests.manage`): Completed, results locked. Answers the counts at the end. */
export async function endTestRun(tx: OrgTx, env: TestsEnv, actor: TestsActor, runId: string, rights: RunRights): Promise<{ run: RunRow; counts: TestResultCounts }> {
  const row = await lockedRun(tx, runId)
  if (!mayManageRun(row, actor, rights)) throw forbidden("Only the run's owner or a project admin may end the run.")
  if (row.status !== 'in_progress') throw new ApiError('run_not_in_progress', undefined, { details: { status: row.status } })
  const counts = (await countsOf(tx, [row.id])).get(row.id) ?? emptyCounts()
  const at = new Date(env.now())
  await tx.named('tests.run_end')`
    update test_runs set status = 'completed', completed_at = ${at}, completed_by = ${actor.userId}, version = version + 1, updated_at = ${at}
    where org_id = ${tx.orgId} and id = ${row.id}`
  await recordSpecsEvent(tx, env, {
    projectId: row.projectId,
    verb: 'specs.test_run.completed',
    objectType: 'test_run',
    objectId: row.id,
    ...eventActor(actor),
    data: { projectId: row.projectId, runId: row.id, untested: counts.untested, pass: counts.pass, fail: counts.fail, blocked: counts.blocked, skipped: counts.skipped, invalid: counts.invalid },
    meta: actor.meta,
  })
  return { run: (await readRun(tx, row.id)) as RunRow, counts }
}

/** Delete a run (soft; `tests.manage`, checked by the route): it leaves every list, and its evidence is deleted with it. */
export async function deleteTestRun(tx: OrgTx, env: TestsEnv, actor: TestsActor, runId: string): Promise<void> {
  const row = await lockedRun(tx, runId)
  const at = new Date(env.now())
  await tx.named('tests.run_delete')`update test_runs set deleted_at = ${at}, version = version + 1, updated_at = ${at} where org_id = ${tx.orgId} and id = ${row.id}`
  await tx.named('tests.run_delete_evidence')`
    update spec_attachments set deleted_at = ${at}
    where org_id = ${tx.orgId} and target_type = 'test_execution' and deleted_at is null
      and target_id in (select id from test_executions where org_id = ${tx.orgId} and run_id = ${row.id})`
  await recordSpecsEvent(tx, env, {
    projectId: row.projectId,
    verb: 'specs.test_run.deleted',
    objectType: 'test_run',
    objectId: row.id,
    ...eventActor(actor),
    data: { projectId: row.projectId, runId: row.id, executions: await executionCount(tx, row.id) },
    objectName: row.name,
    meta: actor.meta,
  })
  // RUL-8: what only this run showed of a rule is not seen any more
  if (row.system === 'old') await sightRules(tx, env, actor, { runId: row.id })
}

/**
 * One tester (or nobody) for up to 500 executions of the run, all or nothing: an id that is not an execution of the
 * run answers 404 with `details.missing` and nothing changes. The run's owner or `tests.manage`; not once completed.
 */
export async function assignTestExecutions(tx: OrgTx, env: TestsEnv, actor: TestsActor, runId: string, body: AssignTestExecutionsBody, rights: RunRights): Promise<{ changed: number }> {
  const run = await lockedRun(tx, runId)
  if (!mayManageRun(run, actor, rights)) throw forbidden("Only the run's owner or a project admin may give executions to a tester.")
  if (run.status === 'completed') throw runCompleted()
  const ids = [...new Set(body.ids)]
  const rows = await tx.named('tests.assign_rows')<{ id: string; testerId: string | null }>`
    select id, tester_id as "testerId" from test_executions where org_id = ${tx.orgId} and run_id = ${run.id} and id = any(${uuidArray(ids)}::uuid[])
    order by id for no key update`
  const missing = ids.filter((id) => !rows.some((r) => r.id === id))
  if (missing.length > 0) throw new ApiError('not_found', 'Some of these executions are not in the run: nothing was changed.', { details: { missing } })
  if (body.testerId) await checkWriter(tx, run.projectId, body.testerId, 'body.testerId')
  const changing = rows.filter((r) => r.testerId !== body.testerId)
  if (changing.length > 0) {
    const at = new Date(env.now())
    await tx.named('tests.assign_update')`
      update test_executions set tester_id = ${body.testerId}::uuid, version = version + 1, updated_at = ${at}
      where org_id = ${tx.orgId} and id = any(${uuidArray(changing.map((r) => r.id))}::uuid[])`
    for (const r of changing) {
      await writeExecutionEvents(tx, { id: r.id, projectId: run.projectId, runId: run.id }, { source: actor.source, userId: actor.userId, sourceRef: clientRefOf(actor) }, [{ field: 'tester', old: r.testerId, new: body.testerId }], at)
    }
    await recordAssigned(tx, env, actor, run, ids.length, changing.length, body.testerId)
    await notifyTesters(tx, env, actor, run, [body.testerId])
  }
  return { changed: changing.length }
}

// ---- results ----

/**
 * A result's comment as it may be stored, as every comment on a test case and a bug: 422 `secret_in_comment` for one that looks
 * like it holds a credential (a log often does), 422 `personal_data_refused` for what the organisation's rules refuse, and what
 * they always hide is hidden (DSI-6).
 */
async function resultComment(tx: OrgTx, env: TestsEnv, executionId: string, comment: string): Promise<string> {
  const [secret] = findSecretsInContent(comment)
  if (secret) {
    env.logger?.info('Test result comment refused', { event: 'specs.tests.comment_refused', reason: 'secret', execution_id: executionId })
    throw new ApiError('secret_in_comment', `The comment looks like it holds a credential (${secret.label}); the result was not saved.`, { details: { rule: secret.rule } })
  }
  return enforceText(tx, comment, TEST_RUN_LIMITS.commentChars)
}

/**
 * A result (with its comment), a comment, or a tester of one execution, with the `version` read. See the file comment
 * for who may and the result rules. `startedAt`, when given with the first result, is when the tester began (the
 * panel opened), kept between the execution's creation and now; the result's time otherwise. RUL-8: on the old system it
 * says something of the rules the case tests (rule-sightings.ts); `sight: false` leaves that to the caller, who records many.
 * `ownWords: true` is for a comment that the platform wrote itself: it is stored as it is.
 */
export async function updateTestExecution(tx: OrgTx, env: TestsEnv, actor: TestsActor, executionId: string, body: UpdateTestExecutionBody, rights: RunRights, opts: { sight?: boolean; ownWords?: boolean } = {}): Promise<ExecutionRow> {
  const row = await readExecution(tx, executionId, { forUpdate: true })
  if (!row) throw new ApiError('not_found')
  if (row.runStatus === 'completed') throw runCompleted()
  if (row.version !== body.version) throw new ApiError('version_conflict', 'The execution was changed since you opened it.', { details: { current: executionJson(row) } })
  const manage = mayManageRun({ ownerId: row.runOwnerId }, actor, rights)

  const testerChanged = body.testerId !== undefined && body.testerId !== row.testerId
  if (testerChanged && !manage) throw forbidden("Only the run's owner or a project admin may give an execution to a tester.")
  const recording = body.result !== undefined || body.comment !== undefined
  if (recording && !manage && row.testerId !== null && row.testerId !== actor.userId) throw forbidden("Only its tester, the run's owner or a project admin may record a result here.")

  const result = body.result ?? row.result
  let comment = row.comment
  if (result === 'untested') {
    if (body.comment !== undefined && body.comment.trim() !== '') throw invalid('body.comment', 'untested')
    comment = ''
  } else if (body.comment !== undefined) {
    comment = body.comment.trim()
    const problem = checkResultComment(comment)
    if (problem) throw new ApiError('invalid_test_run', undefined, { details: problem })
  }
  if (resultNeedsComment(result) && comment === '') throw new ApiError('comment_required', undefined, { details: { result } })
  if (testerChanged && body.testerId) await checkWriter(tx, row.projectId, body.testerId, 'body.testerId')
  if (comment !== '' && comment !== row.comment && !opts.ownWords) comment = await resultComment(tx, env, row.id, comment)

  const resultChanged = result !== row.result
  const commentChanged = comment !== row.comment
  if (!resultChanged && !commentChanged && !testerChanged) return row

  const at = new Date(env.now())
  const recorded = resultChanged && result !== 'untested'
  const first = recorded && !row.startedAt
  const hinted = body.startedAt ? Math.min(at.getTime(), Math.max(new Date(row.createdAt).getTime(), new Date(body.startedAt).getTime())) : at.getTime()
  const startedAt = result === 'untested' ? null : first ? new Date(hinted) : row.startedAt
  const finishedAt = result === 'untested' ? null : recorded ? at : row.finishedAt
  await tx.named('tests.execution_update')`
    update test_executions set
      result = ${result},
      comment = ${comment},
      tester_id = case when ${testerChanged}::boolean then ${body.testerId ?? null}::uuid else tester_id end,
      started_at = ${startedAt}::timestamptz,
      finished_at = ${finishedAt}::timestamptz,
      recorded_by = case when ${result === 'untested'}::boolean then null when ${recorded}::boolean then ${actor.userId}::uuid else recorded_by end,
      recorded_source = case when ${result === 'untested'}::boolean then null when ${recorded}::boolean then ${resultSourceOf(actor.source)}::text else recorded_source end,
      version = version + 1, updated_at = ${at}
    where org_id = ${tx.orgId} and id = ${row.id}`

  let evidenceDeleted = 0
  if (resultChanged && result === 'untested') {
    const gone = await tx.named('tests.execution_evidence_delete')<{ id: string }>`
      update spec_attachments set deleted_at = ${at}
      where org_id = ${tx.orgId} and target_type = 'test_execution' and target_id = ${row.id} and deleted_at is null
      returning id`
    evidenceDeleted = gone.length
  }

  const changes: Change[] = []
  if (resultChanged) changes.push({ field: 'result', old: row.result, new: result })
  if (commentChanged) changes.push({ field: 'comment', old: { chars: [...row.comment].length }, new: { chars: [...comment].length } })
  if (testerChanged) changes.push({ field: 'tester', old: row.testerId, new: body.testerId ?? null })
  if (evidenceDeleted > 0) changes.push({ field: 'evidence', old: { count: evidenceDeleted }, new: { count: 0 } })
  await writeExecutionEvents(tx, row, { source: actor.source, userId: actor.userId, sourceRef: clientRefOf(actor) }, changes, at)

  if (recorded && row.runStatus === 'draft') await markStarted(tx, env, actor, { id: row.runId, projectId: row.projectId }, 'first_result', at)
  if (resultChanged || commentChanged) {
    await recordSpecsEvent(tx, env, {
      projectId: row.projectId,
      verb: 'specs.test_execution.recorded',
      objectType: 'test_execution',
      objectId: row.id,
      ...eventActor(actor),
      data: {
        projectId: row.projectId,
        runId: row.runId,
        executionId: row.id,
        caseId: row.caseId,
        case: testCaseKey(row.caseNumber),
        resultFrom: row.result,
        resultTo: result,
        source: resultSourceOf(actor.source),
        comment_chars: [...comment].length,
        ...(evidenceDeleted > 0 ? { evidence_deleted: evidenceDeleted } : {}),
      },
      meta: actor.meta,
    })
  }
  if (resultChanged && row.runSystem === 'old' && opts.sight !== false) await sightRules(tx, env, actor, { runId: row.runId, executionId: row.id })
  if (testerChanged) {
    const run = { id: row.runId, projectId: row.projectId }
    await recordAssigned(tx, env, actor, run, 1, 1, body.testerId ?? null)
    await notifyTesters(tx, env, actor, run, [body.testerId ?? null])
  }
  return (await readExecution(tx, row.id)) as ExecutionRow
}

/**
 * A person who leaves the project, or whose new role there may no longer write tests, stops being the tester of its
 * Untested executions in runs that are not completed (a recorded result keeps its tester). History source `system`,
 * no notification. Returns how many executions changed.
 */
// ---- evidence (TST-3.2) ----

/**
 * The execution an evidence file goes to or leaves, locked with its run, and whether the caller may change its evidence:
 * as for a result, `tests.write` and its tester, nobody's, or the run's owner or `tests.manage` (a token never has it).
 * Null when it is not an execution of a live run of the organisation (404). A Completed run is the caller's to refuse
 * (409 `run_completed`).
 */
export async function evidenceTarget(tx: OrgTx, principal: Principal, userId: string, executionId: string): Promise<{ row: ExecutionRow; writer: boolean; mayChange: boolean } | null> {
  const row = await readExecution(tx, executionId, { forUpdate: true })
  if (!row) return null
  const allowed = await allowedTestsActions(tx, principal, row.projectId)
  if (!allowed.includes('tests.write')) return { row, writer: false, mayChange: false }
  const manage = mayManageRun({ ownerId: row.runOwnerId }, { userId }, { manage: allowed.includes('tests.manage') })
  return { row, writer: true, mayChange: manage || row.testerId === null || row.testerId === userId }
}

/** 409 `run_completed`: the results of a Completed run, and their evidence, are locked. */
export const evidenceLocked = (): ApiError => runCompleted()

/**
 * One history row for an evidence file that became ready (`added`) or was deleted from the execution: the count of its
 * ready files before and after. Called in the transaction that changed the file, after the change.
 */
export async function recordEvidenceChange(tx: OrgTx, executionId: string, actor: { userId: string | null; source: SpecsActor['source'] | 'system' }, added: boolean, at: Date): Promise<void> {
  const [row] = await tx.named('tests.execution_evidence_count')<{ id: string; projectId: string; runId: string; n: number }>`
    select e.id, e.project_id as "projectId", e.run_id as "runId",
           (select count(*)::int from spec_attachments a
            where a.org_id = e.org_id and a.target_type = 'test_execution' and a.target_id = e.id and a.status = 'ready' and a.deleted_at is null) as n
    from test_executions e where e.org_id = ${tx.orgId} and e.id = ${executionId}`
  if (!row) return
  const before = added ? Math.max(0, row.n - 1) : row.n + 1
  await writeExecutionEvents(tx, row, { source: actor.source, userId: actor.userId, sourceRef: null }, [{ field: 'evidence', old: { count: before }, new: { count: row.n } }], at)
}

export async function releaseUntestedExecutions(tx: OrgTx, env: Pick<TestsEnv, 'now'>, projectId: string, userId: string): Promise<number> {
  const rows = await tx.named('tests.release_rows')<{ id: string; runId: string }>`
    select e.id, e.run_id as "runId" from test_executions e join test_runs r on r.org_id = e.org_id and r.id = e.run_id
    where e.org_id = ${tx.orgId} and e.project_id = ${projectId} and e.tester_id = ${userId} and e.result = 'untested'
      and r.status <> 'completed' and r.deleted_at is null
    order by e.id for no key update of e`
  if (rows.length === 0) return 0
  const at = new Date(env.now())
  await tx.named('tests.release_update')`
    update test_executions set tester_id = null, version = version + 1, updated_at = ${at}
    where org_id = ${tx.orgId} and id = any(${uuidArray(rows.map((r) => r.id))}::uuid[])`
  for (const r of rows) await writeExecutionEvents(tx, { id: r.id, projectId, runId: r.runId }, { source: 'system', userId: null, sourceRef: null }, [{ field: 'tester', old: userId, new: null }], at)
  return rows.length
}
