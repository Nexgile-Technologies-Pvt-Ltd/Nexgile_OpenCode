/**
 * Bugs (TST-5 steps 2 to 4 and 7): filed from a result, an execution, a run or on their own; changed with the bug's
 * `version`; promoted to work items; resolved by themselves when the work is done. Each function runs on a transaction
 * of one organisation (the route's `orgScope(ctx).tx`, `withOrg` for an MCP tool or the resolution's job), writes one
 * `test_bug_events` row per field it changes, and records the change with `recordSpecsEvent` (activity and audit,
 * object type `test_bug`) in the same transaction. Refusals and no-ops write neither.
 * - Fields: a description of 1 to 20,000 characters (422 `invalid_test_bug`, rule `required`), a title of at most 300
 *   on one line, a decline reason of at most 2,000 (required to decline). At most 20,000 live bugs a project (422
 *   `limit_reached`, `bugs_per_project`).
 * - The assignee must be a project member who may write tests (422 `invalid_test_bug`, rule `not_a_writer`); a new
 *   assignee other than the one acting is told through PLT-12 (`specs.test_bug.assigned`), and whoever had an open bug
 *   that is somebody else's or nobody's now (`specs.test_bug.unassigned`).
 * - Filed from an execution, a bug keeps its run, its case and the execution's evidence files at that moment (links to
 *   the same attachments, not copies). Filed with a result (`recordResult`), the result and the bug are one change:
 *   either both are saved or neither; a bug goes only with a result other than Pass and Untested.
 * - Promotion: linking a work item of the project, or making one of type `bug` from the bug (which needs
 *   `specs.workItem.write` besides `tests.write`: 403 otherwise, and nothing is made), moves an Unresolved bug to
 *   Planned. At most 20 work items a bug (422 `limit_reached`, `work_items_per_bug`). Removing the last link moves a
 *   Planned bug back to Unresolved.
 * - Resolution (`startTestBugs`): when a linked work item is done, canceled or deleted, or a link is removed, an
 *   Unresolved or Planned bug whose live linked items (not canceled, not deleted) are all Done becomes Resolved with
 *   source `automation` and a comment that a retest is still needed. A Declined bug never changes by itself, and a bug
 *   with no live linked item is left as it is.
 * Titles, descriptions, reasons and comments never reach an audit row, a log line or a notification: they carry ids,
 * keys, statuses and field names.
 */
import type { Db, OrgTx } from '@nexgile/db'
import {
  checkTestBugFields,
  testBugKey,
  testBugTitle,
  testCaseKey,
  TEST_BUG_LIMITS,
  TEST_LIMITS,
  WORK_ITEM_LIMITS,
  type CreateTestBugBody,
  type LinkTestBugWorkItemBody,
  type TestBugField,
  type TestBugLinkOrigin,
  type TestBugStatus,
  type TestEventSource,
  type UpdateTestBugBody,
  type UpdateTestExecutionBody,
  type WorkItemDescription,
} from '@nexgile/platform-client'
import { findSecretsInContent } from '@nexgile/shared/artifacts/secret-check'
import type { Action } from '../authz/actions.ts'
import { callerOf, scopesOf } from '../authz/authorize.ts'
import { scopesCover } from '../authz/scopes.ts'
import type { Principal } from '../http/context.ts'
import { ApiError } from '../http/errors.ts'
import type { Logger } from '../observability/logger.ts'
import { enforceText } from '../knowledge/personal-data/texts.ts'
import { eventActor, onSpecsActivity, recordSpecsEvent, type SpecsActivityEntry, type SpecsEventSource, type SpecsRequestMeta } from '../specs/activity.ts'
import { attachmentsOfTestExecution } from '../specs/attachments.ts'
import { effectiveAccess, findLiveProject, specsActionsOf } from '../specs/authz.ts'
import { findItem, type WorkItemRow } from '../specs/work-items/records.ts'
import { createWorkItem } from '../specs/work-items/service.ts'
import { mayOnTests } from './authz.ts'
import { bugLinks, liveBugCount, readBug, type BugRow } from './bug-store.ts'
import { changeLineTests, linesOf } from './line-tests.ts'
import { readExecution, readRun, type ExecutionRow } from './run-store.ts'
import { updateTestExecution, type RunRights } from './runs.ts'
import { checkTestComment, checkTestMentions, clientRefOf, displayName, NOTIFY_WINDOW_MS, linksNow, projectKeyOf, type TestsActor, type TestsEnv } from './service.ts'
import { readCase, takeNumber, uuidArray, type CommentRow } from './store.ts'

const invalid = (field: string, rule: string, extra: Record<string, unknown> = {}) => new ApiError('invalid_test_bug', undefined, { details: { field, rule, ...extra } })

function checkFields(input: { title?: string; description?: string; declinedReason?: string }, prefix = 'body'): void {
  const first = checkTestBugFields(input, prefix)[0]
  if (first) throw new ApiError('invalid_test_bug', undefined, { details: first })
}

type BugWords = { title?: string; description?: string; declinedReason?: string }

/**
 * A bug's own words as they may be stored: they start with a result's comment, often with a log, and can go to a tracker outside.
 * So what holds for that comment holds for them: 422 `invalid_test_bug` (rule `secret`) for one that looks like it holds a
 * credential, 422 `personal_data_refused` for what the organisation's rules refuse, and what they always hide is hidden (DSI-6).
 */
async function bugWords<T extends BugWords>(tx: OrgTx, env: TestsEnv, words: T, prefix = 'body'): Promise<T> {
  const out: BugWords = { ...words }
  for (const [field, max] of [['title', TEST_BUG_LIMITS.titleChars], ['description', TEST_BUG_LIMITS.descriptionChars], ['declinedReason', TEST_BUG_LIMITS.declinedReasonChars]] as const) {
    const text = words[field]
    if (!text?.trim()) continue
    if (findSecretsInContent(text).length > 0) {
      env.logger?.info('Bug refused', { event: 'specs.tests.bug_refused', reason: 'secret', field })
      throw invalid(`${prefix}.${field}`, 'secret')
    }
    out[field] = await enforceText(tx, text, max)
  }
  return out as T
}

async function checkBugAssignee(tx: OrgTx, projectId: string, userId: string, field: string): Promise<void> {
  if (!(await mayOnTests(tx, userId, projectId, 'tests.write'))) throw invalid(field, 'not_a_writer')
}

/** Whether the caller may make work items in the project (`specs.workItem.write`, narrowed by a token's scopes). */
export async function mayWriteWorkItems(tx: OrgTx, principal: Principal, projectId: string): Promise<boolean> {
  const caller = callerOf(principal)
  if (!caller) return false
  const project = await findLiveProject(tx, projectId)
  if (!project) return false
  const { role, who } = await effectiveAccess(tx, caller, project)
  if (!role || !specsActionsOf(role, who).includes('workItem.write')) return false
  const scopes = scopesOf(principal)
  return !scopes || scopesCover(scopes, 'specs.workItem.write' as Action)
}

// ---- history, activity, notifications ----

interface Change {
  field: TestBugField
  old: unknown
  new: unknown
}

/** Text fields go into the history by their length, never their text. */
function historyValue(field: TestBugField, value: unknown): unknown {
  if ((field === 'title' || field === 'description') && typeof value === 'string') return { chars: [...value].length }
  return value
}

async function writeBugEvents(tx: OrgTx, row: Pick<BugRow, 'id' | 'projectId'>, actor: { source: TestEventSource; userId: string | null; sourceRef: string | null }, changes: readonly Change[], at: Date): Promise<void> {
  for (const ch of changes) {
    const old = historyValue(ch.field, ch.old)
    const value = historyValue(ch.field, ch.new)
    await tx.named('tests.bug_event_insert')`
      insert into test_bug_events (id, org_id, project_id, bug_id, actor_user_id, source, source_ref, field, old, new, at)
      values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${row.projectId}, ${row.id}, ${actor.userId}::uuid, ${actor.source}, ${actor.sourceRef},
              ${ch.field}, ${old === null || old === undefined ? null : JSON.stringify(old)}::text::jsonb,
              ${value === null || value === undefined ? null : JSON.stringify(value)}::text::jsonb, ${at})`
  }
}

type BugVerb = 'specs.test_bug.created' | 'specs.test_bug.updated' | 'specs.test_bug.resolved' | 'specs.test_bug.deleted'

interface BugEventExtra {
  status?: { from?: TestBugStatus; to: TestBugStatus }
  found?: { runId: string | null; executionId: string | null; caseId: string | null }
  workItem?: { id: string; origin: TestBugLinkOrigin }
}

/** Who a bug's activity row names: a person (directly or through a program), or the automation that resolved it. */
interface BugEventActor {
  source: SpecsEventSource
  userId: string | null
  sourceRef?: string
  chainDepth?: number
  meta?: SpecsRequestMeta
}

async function recordBug(
  tx: OrgTx,
  env: TestsEnv,
  verb: BugVerb,
  row: Pick<BugRow, 'id' | 'projectId' | 'number'>,
  actor: BugEventActor,
  fields: readonly TestBugField[],
  extra: BugEventExtra = {},
): Promise<void> {
  const { status, found, workItem } = extra
  await recordSpecsEvent(tx, env, {
    projectId: row.projectId,
    verb,
    objectType: 'test_bug',
    objectId: row.id,
    source: actor.source,
    actorUserId: actor.userId,
    ...(actor.sourceRef ? { sourceRef: actor.sourceRef.slice(0, 200) } : {}),
    ...(actor.chainDepth ? { chainDepth: actor.chainDepth } : {}),
    data: {
      projectId: row.projectId,
      bugId: row.id,
      bug: testBugKey(row.number),
      fields: [...new Set(fields)],
      ...(status?.from && status.from !== status.to ? { statusFrom: status.from } : {}),
      ...(status && status.from !== status.to ? { statusTo: status.to } : {}),
      ...(found?.runId ? { runId: found.runId } : {}),
      ...(found?.executionId ? { executionId: found.executionId } : {}),
      ...(found?.caseId ? { caseId: found.caseId } : {}),
      ...(workItem ? { workItemId: workItem.id, workItemOrigin: workItem.origin } : {}),
    },
    meta: actor.meta,
  })
}

/**
 * `specs.test_bug.assigned` to a new assignee, unless they set it themselves (or a program acting for them did), and
 * `specs.test_bug.unassigned` to whoever had it, while there is still something to do (`open`).
 */
async function notifyAssigned(tx: OrgTx, env: TestsEnv, actor: TestsActor, row: Pick<BugRow, 'id' | 'projectId' | 'number'>, from: string | null, to: string | null, open = true): Promise<void> {
  if (!env.notifier || to === from) return
  const toNew = to !== null && to !== actor.userId
  const toFormer = from !== null && from !== actor.userId && open
  if (!toNew && !toFormer) return
  const projectKey = await projectKeyOf(tx, row.projectId)
  const window = Math.floor(env.now() / NOTIFY_WINDOW_MS)
  const payload = { projectId: row.projectId, projectKey, bugId: row.id, bugKey: testBugKey(row.number), actorName: await displayName(tx, actor.userId) }
  if (toNew) {
    await env.notifier.notify(tx, { type: 'specs.test_bug.assigned', orgId: tx.orgId, recipients: [to], payload, actorId: actor.userId, dedupeKey: `test-bug:${row.id}:assigned:${window}` })
  }
  if (toFormer) {
    const now = to === actor.userId ? {} : to ? { to: 'somebody' as const, toName: await displayName(tx, to) } : { to: 'nobody' as const }
    await env.notifier.notify(tx, { type: 'specs.test_bug.unassigned', orgId: tx.orgId, recipients: [from], payload: { ...payload, ...now }, actorId: actor.userId, dedupeKey: `test-bug:${row.id}:unassigned:${window}` })
  }
}

// ---- create ----

/** Where a new bug was found: the execution (with its run, case and evidence now), or a run, of the project. */
async function foundIn(tx: OrgTx, projectId: string, body: Pick<CreateTestBugBody, 'runId' | 'executionId'>, prefix: string): Promise<{ runId: string | null; executionId: string | null; caseId: string | null; evidence: string[] }> {
  if (body.executionId) {
    const e = await readExecution(tx, body.executionId)
    if (!e || e.projectId !== projectId) throw invalid(`${prefix}.executionId`, 'not_in_project')
    if (body.runId && body.runId !== e.runId) throw invalid(`${prefix}.runId`, 'not_the_execution_run')
    const evidence = (await attachmentsOfTestExecution(tx, e.id)).map((a) => a.id).slice(0, TEST_BUG_LIMITS.evidencePerBug)
    return { runId: e.runId, executionId: e.id, caseId: e.caseId, evidence }
  }
  if (body.runId) {
    const run = await readRun(tx, body.runId)
    if (!run || run.projectId !== projectId) throw invalid(`${prefix}.runId`, 'not_in_project')
    return { runId: run.id, executionId: null, caseId: null, evidence: [] }
  }
  return { runId: null, executionId: null, caseId: null, evidence: [] }
}

/**
 * A new Unresolved bug of the project, reported by the actor. `prefix` names the body's fields in a refusal
 * (`body.fileBug` with a result); `sourceRef` is what the bug and its history keep as the reference of a program's
 * change (the MCP client's name otherwise; `agent-chat:<chat>:<answer>` for the agent's `file_bug`). `ownWords`: the platform
 * wrote the text, from words that were checked when a person wrote them.
 */
export async function createTestBug(tx: OrgTx, env: TestsEnv, actor: TestsActor, projectId: string, written: CreateTestBugBody, opts: { prefix?: string; sourceRef?: string; ownWords?: boolean } = {}): Promise<BugRow> {
  const prefix = opts.prefix ?? 'body'
  const ref = opts.sourceRef ?? clientRefOf(actor)
  checkFields({ title: written.title ?? '', description: written.description }, prefix)
  const body = opts.ownWords ? written : await bugWords(tx, env, written, prefix)
  // one create at a time per project: the count below stays exact
  await tx.named('tests.bug_create_lock')`select pg_advisory_xact_lock(hashtextextended(${`test_bugs:${projectId}`}, 0))`
  if ((await liveBugCount(tx, projectId)) >= TEST_BUG_LIMITS.bugsPerProject) {
    env.logger?.info('Bug limit reached', { event: 'specs.limit_reached', limit: 'bugs_per_project' })
    throw new ApiError('limit_reached', `A project holds at most ${TEST_BUG_LIMITS.bugsPerProject} bugs.`, { details: { limit: 'bugs_per_project', max: TEST_BUG_LIMITS.bugsPerProject } })
  }
  if (body.assigneeId) await checkBugAssignee(tx, projectId, body.assigneeId, `${prefix}.assigneeId`)
  const found = await foundIn(tx, projectId, body, prefix)

  const number = await takeNumber(tx, projectId, 'bug')
  const id = Bun.randomUUIDv7()
  const at = new Date(env.now())
  await tx.named('tests.bug_insert')`
    insert into test_bugs (id, org_id, project_id, number, title, description, status, assignee_id, reporter_id, run_id, execution_id, case_id,
                           evidence_ids, source, source_ref, created_by, created_at, updated_at)
    values (${id}, ${tx.orgId}, ${projectId}, ${number}, ${(body.title ?? '').trim()}, ${body.description.trim()}, 'unresolved', ${body.assigneeId ?? null}::uuid,
            ${actor.userId}::uuid, ${found.runId}::uuid, ${found.executionId}::uuid, ${found.caseId}::uuid, ${uuidArray(found.evidence)}::uuid[],
            ${actor.source}, ${ref}, ${actor.userId}::uuid, ${at}, ${at})`
  const row = { id, projectId, number }
  const fields: TestBugField[] = ['description', 'status']
  if (body.title?.trim()) fields.push('title')
  if (body.assigneeId) fields.push('assignee')
  await writeBugEvents(tx, row, { source: actor.source, userId: actor.userId, sourceRef: ref }, [{ field: 'created', old: null, new: { status: 'unresolved', fields, evidence: found.evidence.length } }], at)
  await recordBug(tx, env, 'specs.test_bug.created', row, eventActorOf(actor), fields, { status: { to: 'unresolved' }, found })
  await notifyAssigned(tx, env, actor, row, null, body.assigneeId ?? null)
  const out = await readBug(tx, id)
  if (!out) throw new Error('tests: the new bug was not found')
  return out
}

const eventActorOf = (actor: TestsActor): BugEventActor => ({
  source: actor.source,
  userId: actor.userId,
  ...(actor.sourceRef ? { sourceRef: actor.sourceRef } : {}),
  ...(actor.chainDepth ? { chainDepth: actor.chainDepth } : {}),
  ...(actor.meta ? { meta: actor.meta } : {}),
})

/**
 * `PATCH …/test-executions/:executionId` with `fileBug` (**Report & file bug**): the result as TST-3 records it, and a
 * bug filed from the execution in the same transaction (its evidence as it is once the result is saved). A bug goes
 * only with a result other than Pass and Untested: 422 `invalid_test_bug` (`body.fileBug`, rule `result`) otherwise.
 */
export async function recordResult(tx: OrgTx, env: TestsEnv, actor: TestsActor, executionId: string, body: UpdateTestExecutionBody, rights: RunRights): Promise<{ execution: ExecutionRow; bug: BugRow | null }> {
  const { fileBug, ...change } = body
  if (fileBug) {
    const now = await readExecution(tx, executionId)
    if (!now) throw new ApiError('not_found')
    const result = change.result ?? now.result
    if (result === 'pass' || result === 'untested') throw invalid('body.fileBug', 'result', { result })
    checkFields({ title: fileBug.title ?? '', description: fileBug.description }, 'body.fileBug')
  }
  const execution = await updateTestExecution(tx, env, actor, executionId, change, rights)
  if (!fileBug) return { execution, bug: null }
  // the description that the form took from the comment is what was stored of the comment
  const description = fileBug.description.trim() === change.comment?.trim() ? execution.comment : fileBug.description
  const bug = await createTestBug(tx, env, actor, execution.projectId, { ...fileBug, description, executionId: execution.id }, { prefix: 'body.fileBug' })
  return { execution, bug }
}

/** Holds several bugs, in one order for everybody. */
export async function lockBugs(tx: OrgTx, ids: readonly string[]): Promise<void> {
  if (ids.length > 0) await tx.named('tests.bugs_lock')`select id from test_bugs where org_id = ${tx.orgId} and id = any(${uuidArray(ids)}::uuid[]) order by id for no key update`
}

// ---- update ----

async function versionConflict(tx: OrgTx, row: BugRow): Promise<ApiError> {
  const { bugJson } = await import('./bug-store.ts')
  return new ApiError('version_conflict', 'The bug was changed since you opened it.', { details: { current: await bugJson(tx, row) } })
}

export async function updateTestBug(tx: OrgTx, env: TestsEnv, actor: TestsActor, bugId: string, written: UpdateTestBugBody): Promise<{ row: BugRow; changed: TestBugField[] }> {
  const row = await readBug(tx, bugId, { forUpdate: true })
  if (!row) throw new ApiError('not_found')
  if (row.version !== written.version) throw await versionConflict(tx, row)
  checkFields({ title: written.title, description: written.description, declinedReason: written.declinedReason })
  const body = await bugWords(tx, env, written)

  const title = body.title !== undefined ? body.title.trim() : row.title
  const description = body.description !== undefined ? body.description.trim() : row.description
  const status = body.status ?? row.status
  let declinedReason = body.declinedReason !== undefined ? body.declinedReason.trim() : row.declinedReason
  if (status === 'declined' && declinedReason === '') throw invalid('body.declinedReason', 'required')
  if (status !== 'declined') declinedReason = ''
  const assigneeChanged = body.assigneeId !== undefined && body.assigneeId !== row.assigneeId
  if (assigneeChanged && body.assigneeId) await checkBugAssignee(tx, row.projectId, body.assigneeId, 'body.assigneeId')

  const changes: Change[] = []
  if (title !== row.title) changes.push({ field: 'title', old: row.title, new: title })
  if (description !== row.description) changes.push({ field: 'description', old: row.description, new: description })
  if (status !== row.status) changes.push({ field: 'status', old: row.status, new: status })
  else if (status === 'declined' && declinedReason !== row.declinedReason) changes.push({ field: 'status', old: row.status, new: status })
  if (assigneeChanged) changes.push({ field: 'assignee', old: row.assigneeId, new: body.assigneeId ?? null })
  if (changes.length === 0) return { row, changed: [] }

  const at = new Date(env.now())
  await tx.named('tests.bug_update')`
    update test_bugs set
      title = ${title}, description = ${description}, status = ${status}, declined_reason = ${declinedReason},
      assignee_id = case when ${assigneeChanged}::boolean then ${body.assigneeId ?? null}::uuid else assignee_id end,
      resolved_at = case when ${status === 'resolved'}::boolean then coalesce(resolved_at, ${at}::timestamptz) else null end,
      version = version + 1, updated_at = ${at}
    where org_id = ${tx.orgId} and id = ${row.id}`
  await writeBugEvents(tx, row, { source: actor.source, userId: actor.userId, sourceRef: clientRefOf(actor) }, changes, at)
  const fields = changes.map((c) => c.field)
  const verb: BugVerb = status === 'resolved' && row.status !== 'resolved' ? 'specs.test_bug.resolved' : 'specs.test_bug.updated'
  await recordBug(tx, env, verb, row, eventActorOf(actor), fields, { status: { from: row.status, to: status } })
  if (assigneeChanged) await notifyAssigned(tx, env, actor, row, row.assigneeId, body.assigneeId ?? null, status === 'unresolved' || status === 'planned')
  return { row: (await readBug(tx, row.id)) as BugRow, changed: fields }
}

/** Delete a bug (soft; `tests.manage`, checked by the route): it leaves every list, its number is never used again. */
export async function deleteTestBug(tx: OrgTx, env: TestsEnv, actor: TestsActor, bugId: string): Promise<BugRow> {
  const row = await readBug(tx, bugId, { forUpdate: true })
  if (!row) throw new ApiError('not_found')
  const at = new Date(env.now())
  await tx.named('tests.bug_delete')`update test_bugs set deleted_at = ${at}, updated_at = ${at} where org_id = ${tx.orgId} and id = ${row.id}`
  await writeBugEvents(tx, row, { source: actor.source, userId: actor.userId, sourceRef: clientRefOf(actor) }, [{ field: 'deleted', old: null, new: true }], at)
  await recordBug(tx, env, 'specs.test_bug.deleted', row, eventActorOf(actor), ['deleted'])
  return row
}

// ---- promotion: work items ----

async function orgSlugOf(tx: OrgTx): Promise<string> {
  const [row] = await tx.named('tests.org_slug')<{ slug: string }>`select slug from organizations where id = ${tx.orgId}`
  return row?.slug ?? ''
}

/** Cut a text to at most `max` UTF-8 bytes on a code point boundary, with an ellipsis when it was cut. */
function cutBytes(text: string, max: number): string {
  const enc = new TextEncoder()
  if (enc.encode(text).length <= max) return text
  let out = ''
  let bytes = 0
  for (const ch of text) {
    const n = enc.encode(ch).length
    if (bytes + n > max - 3) break
    out += ch
    bytes += n
  }
  return `${out}…`
}

/**
 * The description of a work item made from a bug: its purpose says what went wrong, the steps that found it, what was
 * expected and what happened, with a link back to the bug; its acceptance line asks for the retest.
 */
async function workItemDescription(tx: OrgTx, row: BugRow): Promise<Pick<WorkItemDescription, 'purpose' | 'acceptance'>> {
  const key = testBugKey(row.number)
  const projectKey = await projectKeyOf(tx, row.projectId)
  const link = `/o/${encodeURIComponent(await orgSlugOf(tx))}/specs/${encodeURIComponent(projectKey)}/tests/bugs/${row.number}`
  const parts = [`Made from bug [${key}](${link}).`, '', '## What went wrong', '', row.description]
  const execution = row.executionId ? await readExecution(tx, row.executionId) : null
  const oneLine = (s: string) => s.replace(/(?:(?<!\s)[^\S\n]+)?\n\s*/g, ' ')
  let acceptance = `${key} no longer happens when it is retested.`
  if (execution) {
    const caseKey = testCaseKey(execution.caseNumber)
    acceptance = `${caseKey} passes when it is run again.`
    parts.push('', `## Steps (${caseKey}: ${oneLine(execution.caseTitle)})`, '')
    if (execution.casePreconditions.trim()) parts.push(`Preconditions: ${oneLine(execution.casePreconditions)}`, '')
    execution.caseSteps.forEach((s, i) => parts.push(`${i + 1}. ${oneLine(s.action)}`))
    parts.push('', '## Expected', '')
    execution.caseSteps.forEach((s, i) => parts.push(`${i + 1}. ${oneLine(s.expected) || '(none written)'}`))
    parts.push('', '## Actual', '', `Result: ${execution.result}${execution.comment ? `. ${execution.comment}` : ''}`)
  }
  return { purpose: cutBytes(parts.join('\n'), WORK_ITEM_LIMITS.sectionBytes), acceptance: [acceptance] }
}

/**
 * The case that failed checks the line of the item that asks for it to pass: without the link the item would say of that line that
 * it has no test. A case that is gone, deprecated or in as many items as it may be stays named by the line's words alone.
 */
async function linkFailedCase(tx: OrgTx, env: TestsEnv, actor: TestsActor, row: BugRow, made: WorkItemRow): Promise<void> {
  const execution = row.executionId ? await readExecution(tx, row.executionId) : null
  const failed = execution ? await readCase(tx, execution.caseId) : null
  const text = made.acceptance[0]
  if (!failed || failed.status === 'deprecated' || !text) return
  if ((await linksNow(tx, failed.id)).workItems.length >= TEST_LIMITS.workItemsPerCase) return
  await changeLineTests(tx, env, actor, row.projectId, made.id, async () => linesOf(made), { criterion: null, text }, { add: [failed.id], remove: [] })
}

/** Unresolved → Planned when the bug gets a work item (other statuses stay). */
async function setStatus(tx: OrgTx, row: BugRow, to: TestBugStatus, at: Date): Promise<void> {
  await tx.named('tests.bug_status')`
    update test_bugs set status = ${to}, declined_reason = case when ${to === 'declined'}::boolean then declined_reason else '' end,
      resolved_at = case when ${to === 'resolved'}::boolean then ${at}::timestamptz else null end, version = version + 1, updated_at = ${at}
    where org_id = ${tx.orgId} and id = ${row.id}`
}

/**
 * **Promote to work item**: link a work item of the project, or make one of type `bug` in its backlog (`mayCreate`:
 * the caller's `specs.workItem.write`). An Unresolved bug becomes Planned. Linking an item the bug has already changes
 * nothing, and two people who press **Create a work item** at one moment make one: `seen` holds what stood beside the
 * button, so the second is told that there is one now.
 */
export async function linkBugWorkItem(tx: OrgTx, env: TestsEnv, actor: TestsActor, bugId: string, body: LinkTestBugWorkItemBody, mayCreate: boolean): Promise<BugRow> {
  const row = await readBug(tx, bugId, { forUpdate: true })
  if (!row) throw new ApiError('not_found')
  if (body.create && !mayCreate) throw new ApiError('forbidden', 'You cannot make work items in this project.')
  const links = await bugLinks(tx, row.id)
  const seen = body.seen
  if (seen && links.some((l) => !seen.includes(l.workItemId))) {
    throw new ApiError('conflict', 'Somebody has made or linked a work item for this bug in the meantime.', { details: { reason: 'made_meanwhile' } })
  }
  let item: { id: string; number: number; origin: TestBugLinkOrigin }
  if (body.workItem) {
    const found = await findItem(tx, body.workItem)
    if (!found || found.projectId !== row.projectId) throw invalid('body.workItem', 'not_in_project')
    if (links.some((l) => l.workItemId === found.id)) return row
    const [n] = await tx.named('tests.bug_item_number')<{ number: number }>`select number from work_items where org_id = ${tx.orgId} and id = ${found.id}`
    item = { id: found.id, number: n?.number ?? 1, origin: 'linked' }
  } else {
    item = { id: '', number: 0, origin: 'created' }
  }
  if (links.length >= TEST_BUG_LIMITS.workItemsPerBug) {
    throw new ApiError('limit_reached', `A bug is planned in at most ${TEST_BUG_LIMITS.workItemsPerBug} work items.`, { details: { limit: 'work_items_per_bug', max: TEST_BUG_LIMITS.workItemsPerBug } })
  }
  if (body.create) {
    const title = [...`${testBugKey(row.number)}: ${testBugTitle(row)}`].slice(0, WORK_ITEM_LIMITS.titleChars).join('')
    const made = await createWorkItem(tx, env, actor, row.projectId, { title, type: 'bug', description: await workItemDescription(tx, row) }, { sourceRef: `test-bug:${row.id}` })
    item = { id: made.id, number: made.number, origin: 'created' }
    await linkFailedCase(tx, env, actor, row, made)
  }

  const at = new Date(env.now())
  await tx.named('tests.bug_link_insert')`
    insert into test_bug_work_items (org_id, project_id, bug_id, work_item_id, work_item_number, origin, linked_by, linked_at)
    values (${tx.orgId}, ${row.projectId}, ${row.id}, ${item.id}, ${item.number}, ${item.origin}, ${actor.userId}::uuid, ${at})`
  const to: TestBugStatus = row.status === 'unresolved' ? 'planned' : row.status
  if (to !== row.status) await setStatus(tx, row, to, at)
  else await tx.named('tests.bug_touch')`update test_bugs set version = version + 1, updated_at = ${at} where org_id = ${tx.orgId} and id = ${row.id}`
  const changes: Change[] = [{ field: 'workItems', old: null, new: { added: item.id, origin: item.origin } }]
  if (to !== row.status) changes.push({ field: 'status', old: row.status, new: to })
  await writeBugEvents(tx, row, { source: actor.source, userId: actor.userId, sourceRef: clientRefOf(actor) }, changes, at)
  await recordBug(tx, env, 'specs.test_bug.updated', row, eventActorOf(actor), changes.map((c) => c.field), { status: { from: row.status, to }, workItem: { id: item.id, origin: item.origin } })
  return (await readBug(tx, row.id)) as BugRow
}

/** Remove a work item from the bug. The last link gone, a Planned bug is Unresolved again; otherwise the resolution is checked again. */
export async function unlinkBugWorkItem(tx: OrgTx, env: TestsEnv, actor: TestsActor, bugId: string, workItemId: string): Promise<BugRow> {
  const row = await readBug(tx, bugId, { forUpdate: true })
  if (!row) throw new ApiError('not_found')
  const gone = await tx.named('tests.bug_link_delete')<{ origin: TestBugLinkOrigin }>`
    delete from test_bug_work_items where org_id = ${tx.orgId} and bug_id = ${row.id} and work_item_id = ${workItemId} returning origin`
  if (gone.length === 0) throw new ApiError('not_found')
  const at = new Date(env.now())
  const left = await bugLinks(tx, row.id)
  const to: TestBugStatus = row.status === 'planned' && left.length === 0 ? 'unresolved' : row.status
  if (to !== row.status) await setStatus(tx, row, to, at)
  else await tx.named('tests.bug_touch')`update test_bugs set version = version + 1, updated_at = ${at} where org_id = ${tx.orgId} and id = ${row.id}`
  const changes: Change[] = [{ field: 'workItems', old: { removed: workItemId }, new: null }]
  if (to !== row.status) changes.push({ field: 'status', old: row.status, new: to })
  await writeBugEvents(tx, row, { source: actor.source, userId: actor.userId, sourceRef: clientRefOf(actor) }, changes, at)
  await recordBug(tx, env, 'specs.test_bug.updated', row, eventActorOf(actor), changes.map((c) => c.field), { status: { from: row.status, to }, workItem: { id: workItemId, origin: gone[0]!.origin } })
  await settleBug(tx, env, row.id, { chainDepth: 0 })
  return (await readBug(tx, row.id)) as BugRow
}

// ---- resolution ----

/** The comment a bug resolved by itself gets (source `automation`): the fix still needs a retest. */
export function resolvedComment(keys: readonly string[]): string {
  return `Resolved by itself: every linked work item is done (${keys.join(', ')}). Retest the fix to confirm it, and set the bug back to Unresolved if it still fails.`
}

/**
 * An Unresolved or Planned bug whose live linked work items (not canceled, not deleted) are all Done becomes Resolved
 * (source `automation`), with a comment that a retest is needed. True when it changed.
 */
export async function settleBug(tx: OrgTx, env: TestsEnv, bugId: string, cause: { chainDepth: number }): Promise<boolean> {
  const row = await readBug(tx, bugId, { forUpdate: true })
  if (!row || (row.status !== 'unresolved' && row.status !== 'planned')) return false
  const live = (await bugLinks(tx, row.id)).filter((l) => l.status !== null && l.status !== 'canceled')
  if (live.length === 0 || live.some((l) => l.status !== 'done')) return false
  const at = new Date(env.now())
  await setStatus(tx, row, 'resolved', at)
  const system = { source: 'automation' as const, userId: null, sourceRef: null }
  await writeBugEvents(tx, row, system, [{ field: 'status', old: row.status, new: 'resolved' }], at)
  const keys = live.map((l) => `${l.projectKey}-${l.workItemNumber}`)
  await tx.named('tests.bug_system_comment')`
    insert into test_comments (id, org_id, project_id, target_type, target_id, author_user_id, source, source_ref, body, mentions, created_at)
    values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${row.projectId}, 'test_bug', ${row.id}, null, 'automation', null, ${resolvedComment(keys)}, '{}'::uuid[], ${at})`
  await recordBug(tx, env, 'specs.test_bug.resolved', row, { source: 'automation', userId: null, chainDepth: cause.chainDepth + 1 }, ['status'], { status: { from: row.status, to: 'resolved' } })
  return true
}

/**
 * The bugs planned in a work item, settled after the item changed (done, canceled, deleted). How many changed.
 * `activityId` is the change's row of the project's activity: a bug linked to the item after it (its link's own
 * activity row is newer) is left out. The job runs a few seconds after the change, and an item that was already Done
 * when it was linked moves its bug to Planned without resolving it; the item's next move to Done does.
 */
export async function settleBugsOfItem(tx: OrgTx, env: TestsEnv, workItemId: string, cause: { chainDepth: number; activityId?: string }): Promise<number> {
  const rows = await tx.named('tests.bugs_of_item')<{ bugId: string }>`
    select l.bug_id as "bugId" from test_bug_work_items l join test_bugs b on b.org_id = l.org_id and b.id = l.bug_id
    where l.org_id = ${tx.orgId} and l.work_item_id = ${workItemId} and b.deleted_at is null and b.status in ('unresolved', 'planned')
      and (${cause.activityId ?? null}::bigint is null or not exists (
        select 1 from spec_activity a
        where a.org_id = l.org_id and a.project_id = b.project_id and a.id > ${cause.activityId ?? null}::bigint
          and a.verb = 'specs.test_bug.updated' and a.object_type = 'test_bug' and a.object_id = l.bug_id::text
          and a.data->>'workItemId' = ${workItemId}))
    order by b.number`
  await lockBugs(tx, rows.map((r) => r.bugId))
  let changed = 0
  for (const r of rows) if (await settleBug(tx, env, r.bugId, cause)) changed++
  return changed
}

/** The work item verbs that can resolve a bug: a status change (Done among them), a cancel, a delete. */
export const BUG_RESOLUTION_VERBS = ['specs.work_item.updated', 'specs.work_item.canceled', 'specs.work_item.deleted'] as const
export const BUG_RESOLUTION_SUBSCRIBER = 'tests.bug-resolution'

/** What the resolution's job needs: the database, and where a change writes besides its rows. */
export interface TestBugsEnv {
  db: Pick<Db, 'withOrg'>
  env: (orgId: string) => TestsEnv
  logger: Pick<Logger, 'warn'>
  /** The organisation's `specs.tests` (the kill switch): while off, a work item's change resolves nothing. */
  enabled?: (orgId: string) => boolean
}

/** The resolution's job for one activity row (exported for its tests). */
export async function onWorkItemActivity(deps: TestBugsEnv, entry: SpecsActivityEntry): Promise<void> {
  if (entry.objectType !== 'work_item') return
  const data = (entry.data ?? {}) as { statusTo?: unknown }
  // an update that did not change the status cannot resolve anything
  if (entry.verb === 'specs.work_item.updated' && typeof data.statusTo !== 'string') return
  if (deps.enabled && !deps.enabled(entry.orgId)) return
  try {
    await deps.db.withOrg(entry.orgId, (tx) => settleBugsOfItem(tx, deps.env(entry.orgId), entry.objectId, { chainDepth: entry.chainDepth ?? 0, activityId: entry.id }))
  } catch (err) {
    deps.logger.warn('Bugs could not be resolved after a work item changed', { event: 'specs.tests.bug_resolution_failed', activity_id: entry.id, error_name: err instanceof Error ? err.name : typeof err })
    throw err
  }
}

/** Registers the resolution (main.ts, both roles: the job is enqueued in the work item's transaction). Returns a function that removes it. */
export function startTestBugs(deps: TestBugsEnv): () => void {
  return onSpecsActivity(BUG_RESOLUTION_SUBSCRIBER, BUG_RESOLUTION_VERBS, (entry) => onWorkItemActivity(deps, entry))
}

// ---- comments ----

/**
 * A comment on a bug: TST-1's comment rules (no credential, 10 mentions of people who may read the tests, 30 a minute),
 * and each person mentioned is told (`specs.test_bug.mentioned`).
 */
export async function addTestBugComment(tx: OrgTx, env: TestsEnv, actor: TestsActor, bugId: string, input: { body: string }): Promise<CommentRow> {
  const { body, mentions } = await checkTestComment(tx, env, actor, input, { kind: 'bug', id: bugId })
  const row = await readBug(tx, bugId, { forUpdate: true })
  if (!row) throw new ApiError('not_found')
  await checkTestMentions(tx, row.projectId, mentions)
  const [{ n }] = (await tx.named('tests.bug_comment_count')<{ n: number }>`
    select count(*)::int as n from test_comments where org_id = ${tx.orgId} and target_type = 'test_bug' and target_id = ${row.id}`) as [{ n: number }]
  if (n >= TEST_BUG_LIMITS.commentsPerBug) throw new ApiError('limit_reached', 'This bug has as many comments as it may.', { details: { limit: 'comments_per_bug', max: TEST_BUG_LIMITS.commentsPerBug } })
  const id = Bun.randomUUIDv7()
  const at = new Date(env.now())
  await tx.named('tests.bug_comment_insert')`
    insert into test_comments (id, org_id, project_id, target_type, target_id, author_user_id, source, source_ref, body, mentions, created_at)
    values (${id}, ${tx.orgId}, ${row.projectId}, 'test_bug', ${row.id}, ${actor.userId}::uuid, ${actor.source}, ${clientRefOf(actor)}, ${body}, ${uuidArray(mentions)}::uuid[], ${at})`
  await recordSpecsEvent(tx, env, {
    projectId: row.projectId,
    verb: 'specs.test_bug.commented',
    objectType: 'test_bug',
    objectId: row.id,
    ...eventActor(actor),
    data: { projectId: row.projectId, bugId: row.id, bug: testBugKey(row.number), commentId: id, source: actor.source, body_chars: [...body].length, mentions: mentions.length },
    meta: actor.meta,
  })
  const authorName = await displayName(tx, actor.userId)
  // as on a test case: each person mentioned is told, once in a few minutes, and never the one who wrote the comment
  const others = mentions.filter((m) => m !== actor.userId)
  if (env.notifier && others.length > 0) {
    const projectKey = await projectKeyOf(tx, row.projectId)
    const window = Math.floor(env.now() / NOTIFY_WINDOW_MS)
    for (const userId of others) {
      await env.notifier.notify(tx, {
        type: 'specs.test_bug.mentioned',
        orgId: tx.orgId,
        recipients: [userId],
        payload: { projectId: row.projectId, projectKey, bugId: row.id, bugKey: testBugKey(row.number), actorName: authorName },
        actorId: actor.userId,
        dedupeKey: `test-bug:${row.id}:mentioned:${userId}:${window}`,
      })
    }
  }
  return { id, authorUserId: actor.userId, authorName, source: actor.source, sourceRef: clientRefOf(actor), body, mentions, createdAt: at }
}
