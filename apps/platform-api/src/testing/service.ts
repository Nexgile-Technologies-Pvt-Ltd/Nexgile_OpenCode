/**
 * Changing test cases (TST-1 step 3): create, update (with the case's `version`), delete (soft), bulk changes and
 * comments. Each function runs on a transaction of one organisation (the route's `orgScope(ctx).tx`, or `withOrg` for
 * an MCP tool), writes one `test_case_events` row per field it changes, and records the change with
 * `recordSpecsEvent` (activity and audit, object type `test_case`, so the project's event stream carries
 * `test_case.changed` and SAG-04's triggers can follow it) in the same transaction. Refusals and no-ops write neither.
 *
 * - Field limits: `checkTestCaseFields` (422 `invalid_test_case` naming the field); at most 5,000 live cases a project
 *   (422 `limit_reached`, `details.limit` `cases_per_project`).
 * - The default assignee must be a member of the project who may write test cases (422 `invalid_test_case`, rule
 *   `not_a_writer`). A new default assignee other than the one acting is told through PLT-12
 *   (`specs.test_case.assigned`), as a work item's assignee is.
 * - Labels are the project's work item labels, by name; a name the project does not have yet is added to it
 *   (SPC-10's `labelIds`). Work items must be of the same project, criteria of a live spec of the project (422
 *   `invalid_test_case`, rule `not_in_project`).
 * - RUL-8: a case that the agent drafted for rules of a feature is made with the links to them (`rules.ts`).
 * - Comments: SPC-05's limits (4,000 characters, no credential: 422 `secret_in_comment`; 10 mentions: 422
 *   `too_many_mentions`; mentioned people must be able to read the project's tests: 422 `mention_not_member`), 30 a
 *   minute per person, and each person mentioned is told (`specs.test_case.mentioned`).
 *
 * Markdown fields and steps go into the history without their text (their length, the number of steps): a case's
 * text never reaches an audit row, a log line or a notification.
 */
import type { OrgTx } from '@nexgile/db'
import {
  checkTestCaseFields,
  commentMentions,
  criterionRef,
  parseCriterionRef,
  testCaseKey,
  TEST_LIMITS,
  WORK_ITEM_REF_PATTERN,
  type BulkTestCasesAnswer,
  type BulkTestCasesBody,
  type CreateTestCaseBody,
  type SpecVariantMark,
  type TestActorSource,
  type TestCaseBefore,
  type TestCaseCriterion,
  type TestCaseField,
  type TestCaseStatus,
  type TestEventSource,
  type UpdateTestCaseBody,
} from '@nexgile/platform-client'
import { findSecretsInContent } from '@nexgile/shared/artifacts/secret-check'
import { ApiError } from '../http/errors.ts'
import type { RateLimitStore } from '../http/middleware/rate-limit.ts'
import { enforceText } from '../knowledge/personal-data/texts.ts'
import type { SpecsNotifier } from '../notifications/producers.ts'
import { tellTogether } from '../notifications/together.ts'
import type { Logger } from '../observability/logger.ts'
import { eventActor, recordSpecsEvent, type SpecsEventContext, type SpecsRequestMeta } from '../specs/activity.ts'
import { partRoleOn } from '../specs/areas/reach.ts'
import type { SpecsActor } from '../specs/authz.ts'
import { wordingKey } from '../specs/rule-certainty.ts'
import { findItem } from '../specs/work-items/records.ts'
import { historyText } from '../specs/work-items/rules.ts'
import { COMMENT_RATE, labelIds } from '../specs/work-items/service.ts'
import { markOf } from '../specs/variants/store.ts'
import { mayOnTests } from './authz.ts'
import type { RuleTestsEnv } from './rule-tests.ts'
import { releaseUntestedExecutions } from './runs.ts'
import { caseJson, criteriaOf, criteriaTextOf, labelsOf, liveCaseCount, readCase, specOfSlug, takeNumber, textArray, uuidArray, type CaseRow, type CommentRow } from './store.ts'

/** Where a test change writes besides its rows: the audit sink, the clock, the notifier, the comment rate limit. */
export interface TestsEnv extends SpecsEventContext, RuleTestsEnv {
  now: () => number
  notifier?: SpecsNotifier
  rateLimits?: Pick<RateLimitStore, 'hit'>
  logger?: Pick<Logger, 'info' | 'warn'>
  /** Tests lower the limits. */
  limits?: Partial<{ casesPerProject: number; executionsPerRun: number }>
}

/** Who makes a change: a person, or a program acting for one (`source`), with the request for the audit row. */
export type TestsActor = SpecsActor & { meta?: SpecsRequestMeta }

/** The window a burst of edits shares one notification in (as work items). */
export const NOTIFY_WINDOW_MS = 5 * 60_000

const invalid = (field: string, rule: string, extra: Record<string, unknown> = {}) =>
  new ApiError('invalid_test_case', undefined, { details: { field, rule, ...extra } })

function checkFields(input: Parameters<typeof checkTestCaseFields>[0]): void {
  const problems = checkTestCaseFields(input)
  const first = problems[0]
  if (first) throw new ApiError('invalid_test_case', undefined, { details: { ...first, problems: problems.slice(0, 20) } })
}

/**
 * The `source_ref` of a row an actor makes: the MCP client's name for source `mcp` (HND-01); for a case an Ask the agent
 * answer proposed (TST-2, source `agent`), its chat (`agent-chat:<chat id>`); null otherwise. TST-5's bugs use it too.
 */
export function clientRefOf(actor: Pick<SpecsActor, 'source' | 'clientName' | 'sourceRef'>): string | null {
  if (actor.source === 'mcp') return actor.clientName ? actor.clientName.slice(0, 300) : null
  if (actor.source === 'agent' && actor.sourceRef?.startsWith('agent-chat:')) return actor.sourceRef.slice(0, 300)
  return null
}

// ---- history ----

interface Change {
  field: TestCaseField | 'created'
  old: unknown
  new: unknown
}

/** A mark in the history: `DE, AT`, or `not DE` as the lines in documents have it. */
const markWords = (mark: SpecVariantMark | null): string | null => (mark ? `${mark.kind === 'not' ? 'not ' : ''}${mark.codes.join(', ')}` : null)

/** What the history keeps of a value: Markdown and steps without their text. */
function historyValue(field: Change['field'], value: unknown): unknown {
  if (value === undefined || value === null) return null
  if (field === 'description' || field === 'preconditions') return { chars: [...String(value)].length }
  if (field === 'steps') return { count: Array.isArray(value) ? value.length : 0 }
  return typeof value === 'string' ? historyText(value) : value
}

async function writeEvents(tx: OrgTx, row: Pick<CaseRow, 'id' | 'projectId'>, actor: { source: TestEventSource; userId: string | null; sourceRef: string | null }, changes: readonly Change[], at: Date): Promise<void> {
  for (const ch of changes) {
    const old = ch.field === 'created' ? ch.old : historyValue(ch.field, ch.old)
    const value = ch.field === 'created' ? ch.new : historyValue(ch.field, ch.new)
    await tx.named('tests.event_insert')`
      insert into test_case_events (id, org_id, project_id, case_id, actor_user_id, source, source_ref, field, old, new, at)
      values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${row.projectId}, ${row.id}, ${actor.userId}::uuid, ${actor.source}, ${actor.sourceRef},
              ${ch.field}, ${old === null || old === undefined ? null : JSON.stringify(old)}::text::jsonb,
              ${value === null || value === undefined ? null : JSON.stringify(value)}::text::jsonb, ${at})`
  }
}

type CaseVerb = 'specs.test_case.created' | 'specs.test_case.updated' | 'specs.test_case.deleted'

async function recordCase(tx: OrgTx, env: TestsEnv, verb: CaseVerb, row: Pick<CaseRow, 'id' | 'projectId' | 'number'>, actor: TestsActor, fields: readonly TestCaseField[], status?: { from?: TestCaseStatus; to: TestCaseStatus }): Promise<void> {
  await recordSpecsEvent(tx, env, {
    projectId: row.projectId,
    verb,
    objectType: 'test_case',
    objectId: row.id,
    ...eventActor(actor),
    data: {
      projectId: row.projectId,
      caseId: row.id,
      case: testCaseKey(row.number),
      fields: [...new Set(fields)],
      ...(status?.from && status.from !== status.to ? { statusFrom: status.from } : {}),
      ...(status && status.from !== status.to ? { statusTo: status.to } : {}),
    },
    meta: actor.meta,
  })
}

// ---- references: assignee, work items, criteria ----

export async function checkAssignee(tx: OrgTx, projectId: string, userId: string, field: string): Promise<void> {
  if (!(await mayOnTests(tx, userId, projectId, 'tests.write'))) throw invalid(field, 'not_a_writer')
}

/** The work items `refs` name (keys or ids), all of the project, in the order given; 422 naming the first that is not. None can be deleted before the case names it. */
async function workItemIds(tx: OrgTx, projectId: string, refs: readonly string[], field: string): Promise<Array<{ id: string; key: string }>> {
  const out: Array<{ id: string; key: string }> = []
  for (const [i, ref] of refs.entries()) {
    const found = WORK_ITEM_REF_PATTERN.test(ref) ? await findItem(tx, ref) : null
    if (!found || found.projectId !== projectId) throw invalid(`${field}.${i}`, 'not_in_project')
    if (out.some((o) => o.id === found.id)) continue
    const [row] = await tx.named('tests.work_item_key')<{ key: string }>`
      select p.key || '-' || w.number as key from work_items w join spec_projects p on p.org_id = w.org_id and p.id = w.project_id
      where w.org_id = ${tx.orgId} and w.id = ${found.id} for key share of w`
    if (!row) throw invalid(`${field}.${i}`, 'not_in_project')
    out.push({ id: found.id, key: row.key })
  }
  return out
}

/** The criteria `refs` name (`cart:2.3`), each of a live spec of the project; 422 naming the first that is not. */
async function criteriaIds(tx: OrgTx, projectId: string, refs: readonly string[], field: string): Promise<Array<{ specId: string; criterionId: string; ref: string }>> {
  const specs = new Map<string, string | null>()
  const out: Array<{ specId: string; criterionId: string; ref: string }> = []
  for (const [i, ref] of refs.entries()) {
    const parsed = parseCriterionRef(ref)
    if (!parsed) throw invalid(`${field}.${i}`, 'not_a_criterion')
    if (!specs.has(parsed.specSlug)) specs.set(parsed.specSlug, (await specOfSlug(tx, projectId, parsed.specSlug))?.id ?? null)
    const specId = specs.get(parsed.specSlug)
    if (!specId) throw invalid(`${field}.${i}`, 'not_in_project')
    out.push({ specId, criterionId: parsed.criterionId, ref: criterionRef(parsed.specSlug, parsed.criterionId) })
  }
  return out
}

async function setLabels(tx: OrgTx, caseId: string, ids: readonly string[]): Promise<void> {
  await tx.named('tests.labels_clear')`delete from test_case_labels where org_id = ${tx.orgId} and case_id = ${caseId}`
  if (ids.length > 0) {
    await tx.named('tests.labels_set')`
      insert into test_case_labels (org_id, case_id, label_id) select ${tx.orgId}, ${caseId}, unnest(${uuidArray(ids)}::uuid[]) on conflict do nothing`
  }
}

/** Links the case to the work items `ids` and to no other. A link that stays keeps the lines of the item that the case checks (WRK-3). */
async function setWorkItems(tx: OrgTx, caseId: string, ids: readonly string[]): Promise<void> {
  await tx.named('tests.work_items_clear')`delete from test_case_work_items where org_id = ${tx.orgId} and case_id = ${caseId} and work_item_id <> all(${uuidArray(ids)}::uuid[])`
  if (ids.length > 0) {
    await tx.named('tests.work_items_set')`
      insert into test_case_work_items (org_id, case_id, work_item_id) select ${tx.orgId}, ${caseId}, unnest(${uuidArray(ids)}::uuid[]) on conflict do nothing`
  }
}

/** Links the case to `criteria`, each with the key of the words it has now; one that was linked before keeps the words it was linked to. */
async function setCriteria(tx: OrgTx, caseId: string, criteria: ReadonlyArray<{ specId: string; criterionId: string }>): Promise<void> {
  const nameOf = (c: { specId: string; criterionId: string }) => `${c.specId}:${c.criterionId}`
  const before = await tx.named('tests.criteria_clear')<{ specId: string; criterionId: string; key: string | null }>`
    delete from test_case_criteria where org_id = ${tx.orgId} and case_id = ${caseId} returning spec_id as "specId", criterion_id as "criterionId", criterion_key as "key"`
  if (criteria.length === 0) return
  const kept = new Map(before.map((c) => [nameOf(c), c.key]))
  const texts = await criteriaTextOf(tx, [...new Set(criteria.filter((c) => !kept.has(nameOf(c))).map((c) => c.specId))])
  const keys = criteria.map((c) => {
    if (kept.has(nameOf(c))) return kept.get(nameOf(c)) ?? ''
    const text = texts.get(c.specId)?.get(c.criterionId)
    return text === undefined ? '' : wordingKey(text)
  })
  await tx.named('tests.criteria_set')`
    insert into test_case_criteria (org_id, case_id, spec_id, criterion_id, criterion_key)
    select ${tx.orgId}, ${caseId}, s, c, nullif(k, '')
    from unnest(${uuidArray(criteria.map((x) => x.specId))}::uuid[], ${textArray(criteria.map((x) => x.criterionId))}::text[], ${textArray(keys)}::text[]) as t(s, c, k)
    on conflict do nothing`
}

/**
 * The words of a spec's criteria that a case was drafted from, by their ids (`keys`): the case is linked to those, not to what the
 * criteria say when a person takes the draft over, so one that was worded anew in between marks the case.
 */
export async function setCriteriaWords(tx: OrgTx, caseId: string, specId: string, keys: Readonly<Record<string, string>>): Promise<void> {
  const ids = Object.keys(keys)
  if (ids.length === 0) return
  await tx.named('tests.criteria_words')`
    update test_case_criteria c set criterion_key = k.key from unnest(${textArray(ids)}::text[], ${textArray(Object.values(keys))}::text[]) as k(id, key)
    where c.org_id = ${tx.orgId} and c.case_id = ${caseId} and c.spec_id = ${specId} and c.criterion_id = k.id and c.criterion_key is distinct from k.key`
}

/** The keys of a case's work items and the refs of its criteria now (the history's before). */
export async function linksNow(tx: OrgTx, caseId: string): Promise<{ workItems: string[]; criteria: string[] }> {
  const items = await tx.named('tests.links_items')<{ key: string }>`
    select p.key || '-' || w.number as key from test_case_work_items cw
    join work_items w on w.org_id = cw.org_id and w.id = cw.work_item_id join spec_projects p on p.org_id = w.org_id and p.id = w.project_id
    where cw.org_id = ${tx.orgId} and cw.case_id = ${caseId} order by w.number`
  const criteria = await tx.named('tests.links_criteria')<{ ref: string }>`
    select s.slug || ':' || cc.criterion_id as ref from test_case_criteria cc join specs s on s.org_id = cc.org_id and s.id = cc.spec_id
    where cc.org_id = ${tx.orgId} and cc.case_id = ${caseId} order by 1`
  return { workItems: items.map((r) => r.key), criteria: criteria.map((r) => r.ref) }
}

const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && [...a].sort().every((x, i) => x === [...b].sort()[i])

// ---- notifications ----

export async function displayName(tx: OrgTx, userId: string): Promise<string | null> {
  const [row] = await tx.named('tests.actor_name')<{ name: string | null }>`select display_name as name from users where id = ${userId}`
  return row?.name ? row.name.slice(0, 200) : null
}

export async function projectKeyOf(tx: OrgTx, projectId: string): Promise<string> {
  const [row] = await tx.named('tests.project_key')<{ key: string }>`select key from spec_projects where org_id = ${tx.orgId} and id = ${projectId}`
  if (!row) throw new ApiError('not_found')
  return row.key
}

/** `specs.test_case.assigned` to a new default assignee, unless they set it themselves (or a program acting for them did). */
async function notifyAssigned(tx: OrgTx, env: TestsEnv, actor: TestsActor, row: Pick<CaseRow, 'id' | 'projectId' | 'number'>, from: string | null, to: string | null): Promise<void> {
  if (!env.notifier || !to || to === from || to === actor.userId) return
  const projectKey = await projectKeyOf(tx, row.projectId)
  const window = Math.floor(env.now() / NOTIFY_WINDOW_MS)
  await env.notifier.notify(tx, {
    type: 'specs.test_case.assigned',
    orgId: tx.orgId,
    recipients: [to],
    payload: { projectId: row.projectId, projectKey, caseId: row.id, caseKey: testCaseKey(row.number), actorName: await displayName(tx, actor.userId) },
    actorId: actor.userId,
    dedupeKey: `test-case:${row.id}:assigned:${window}`,
  })
}

// ---- create ----

/** A step with no action or no expected result: only TST-7's regression case of a bug without an execution has one, Draft. */
const blankStepAt = (steps: ReadonlyArray<{ action: string; expected: string }>): { index: number; part: 'action' | 'expected' } | null => {
  for (const [index, step] of steps.entries()) {
    if (!step.action.trim()) return { index, part: 'action' }
    if (!step.expected.trim()) return { index, part: 'expected' }
  }
  return null
}

/**
 * One create at a time per project: the count of its cases stays exact, and a file that is sent twice at once is imported once. Whoever makes
 * a work item and a test of it takes this before the item's number, so that no two wait for each other.
 */
export async function lockNewCases(tx: OrgTx, projectId: string): Promise<void> {
  await tx.named('tests.create_lock')`select pg_advisory_xact_lock(hashtextextended(${`test_cases:${projectId}`}, 0))`
}

/**
 * TST-1's create. `opts.blankSteps` (TST-7's Create regression test only) lets a Draft case keep a step without its
 * action or expected result for the person to fill in; such a case cannot be made Active until they are filled in.
 */
export async function createTestCase(tx: OrgTx, env: TestsEnv, actor: TestsActor, projectId: string, body: CreateTestCaseBody, opts: { blankSteps?: boolean } = {}): Promise<CaseRow> {
  const blankOk = opts.blankSteps === true && (body.status ?? 'draft') === 'draft'
  // a blank part passes the check as a placeholder: its length and characters are still checked
  const checked = blankOk ? body.steps.map((s) => ({ action: s.action.trim() ? s.action : '-', expected: s.expected.trim() ? s.expected : '-' })) : body.steps
  checkFields({ title: body.title, description: body.description, preconditions: body.preconditions, steps: checked })
  await lockNewCases(tx, projectId)
  const max = env.limits?.casesPerProject ?? TEST_LIMITS.casesPerProject
  if ((await liveCaseCount(tx, projectId)) >= max) {
    env.logger?.info('Test case limit reached', { event: 'specs.limit_reached', limit: 'cases_per_project' })
    throw new ApiError('limit_reached', `A project holds at most ${max} test cases.`, { details: { limit: 'cases_per_project', max } })
  }
  if (body.defaultAssigneeId) await checkAssignee(tx, projectId, body.defaultAssigneeId, 'body.defaultAssigneeId')
  const items = body.workItems?.length ? await workItemIds(tx, projectId, body.workItems, 'body.workItems') : []
  const criteria = body.criteria?.length ? await criteriaIds(tx, projectId, body.criteria, 'body.criteria') : []
  const labels = body.labels?.length ? await labelIds(tx, { audit: env.audit, now: env.now }, actor, projectId, body.labels) : []
  const variants = body.variants ? await markOf(tx, projectId, body.variants, 'body.variants.codes') : null

  const number = await takeNumber(tx, projectId, 'case')
  const id = Bun.randomUUIDv7()
  const at = new Date(env.now())
  const status = body.status ?? 'draft'
  const steps = body.steps.map((s) => ({ action: s.action.trim(), expected: s.expected.trim() }))
  await tx.named('tests.case_insert')`
    insert into test_cases (id, org_id, project_id, number, title, description, preconditions, steps, status, default_assignee_id, variant_mark, source, source_ref, created_by, created_at, updated_at)
    values (${id}, ${tx.orgId}, ${projectId}, ${number}, ${body.title.trim()}, ${body.description ?? ''}, ${body.preconditions ?? ''}, ${JSON.stringify(steps)}::text::jsonb,
            ${status}, ${body.defaultAssigneeId ?? null}::uuid, ${variants}::jsonb, ${actor.source}, ${clientRefOf(actor)}, ${actor.userId}::uuid, ${at}, ${at})`
  await setLabels(tx, id, labels)
  await setWorkItems(
    tx,
    id,
    items.map((i) => i.id),
  )
  await setCriteria(tx, id, criteria)

  const row = { id, projectId, number }
  const fields: TestCaseField[] = ['title', 'steps', 'status']
  if (body.description) fields.push('description')
  if (body.preconditions) fields.push('preconditions')
  if (body.defaultAssigneeId) fields.push('defaultAssignee')
  if (labels.length) fields.push('labels')
  if (items.length) fields.push('workItems')
  if (criteria.length) fields.push('criteria')
  if (variants) fields.push('variants')
  await writeEvents(tx, row, { source: actor.source, userId: actor.userId, sourceRef: clientRefOf(actor) }, [{ field: 'created', old: null, new: { status, fields } }], at)
  await recordCase(tx, env, 'specs.test_case.created', row, actor, fields, { to: status })
  await notifyAssigned(tx, env, actor, row, null, body.defaultAssigneeId ?? null)
  const out = await readCase(tx, id)
  if (!out) throw new Error('tests: the new case was not found')
  return out
}

// ---- update ----

/** 409 `version_conflict` carrying the case as it is now (`details.current`, the shape of `TestCase`). */
async function versionConflict(tx: OrgTx, row: CaseRow): Promise<ApiError> {
  return new ApiError('version_conflict', 'The test case was changed since you opened it.', { details: { current: await caseJson(tx, row) } })
}

export async function updateTestCase(tx: OrgTx, env: TestsEnv, actor: TestsActor, caseId: string, body: UpdateTestCaseBody): Promise<{ row: CaseRow; changed: TestCaseField[] }> {
  checkFields({ title: body.title, description: body.description, preconditions: body.preconditions, steps: body.steps })
  const row = await readCase(tx, caseId, { forUpdate: true })
  if (!row) throw new ApiError('not_found')
  if (row.version !== body.version) throw await versionConflict(tx, row)

  const changes: Change[] = []
  const title = body.title?.trim()
  if (title !== undefined && title !== row.title) changes.push({ field: 'title', old: row.title, new: title })
  if (body.description !== undefined && body.description !== row.description) changes.push({ field: 'description', old: row.description, new: body.description })
  if (body.preconditions !== undefined && body.preconditions !== row.preconditions) changes.push({ field: 'preconditions', old: row.preconditions, new: body.preconditions })
  const steps = body.steps?.map((s) => ({ action: s.action.trim(), expected: s.expected.trim() }))
  if (steps && JSON.stringify(steps) !== JSON.stringify(row.steps.map((s) => ({ action: s.action, expected: s.expected })))) changes.push({ field: 'steps', old: row.steps, new: steps })
  if (body.status !== undefined && body.status !== row.status) changes.push({ field: 'status', old: row.status, new: body.status })
  // TST-7: a regression case made with an empty step is Active only once every step has its action and expected result
  const blank = body.status === 'active' ? blankStepAt(steps ?? row.steps) : null
  if (blank) throw invalid(`steps.${blank.index}.${blank.part}`, 'step_incomplete', { caseId: row.id })
  if (body.defaultAssigneeId !== undefined && body.defaultAssigneeId !== row.defaultAssigneeId) {
    if (body.defaultAssigneeId) await checkAssignee(tx, row.projectId, body.defaultAssigneeId, 'body.defaultAssigneeId')
    changes.push({ field: 'defaultAssignee', old: row.defaultAssigneeId, new: body.defaultAssigneeId })
  }
  let labels: string[] | undefined
  if (body.labels !== undefined) {
    const before = ((await labelsOf(tx, [row.id])).get(row.id) ?? []).map((l) => l.name)
    if (!sameList(before.map((n) => n.toLowerCase()), body.labels.map((n) => n.toLowerCase()))) {
      labels = await labelIds(tx, { audit: env.audit, now: env.now }, actor, row.projectId, body.labels)
      changes.push({ field: 'labels', old: before, new: body.labels })
    }
  }
  const links = body.workItems !== undefined || body.criteria !== undefined ? await linksNow(tx, row.id) : null
  let items: Array<{ id: string; key: string }> | undefined
  if (body.workItems !== undefined && links) {
    const resolved = await workItemIds(tx, row.projectId, body.workItems, 'body.workItems')
    if (!sameList(links.workItems, resolved.map((i) => i.key))) {
      items = resolved
      changes.push({ field: 'workItems', old: links.workItems, new: resolved.map((i) => i.key) })
    }
  }
  let criteria: Array<{ specId: string; criterionId: string; ref: string }> | undefined
  if (body.criteria !== undefined && links) {
    const resolved = await criteriaIds(tx, row.projectId, body.criteria, 'body.criteria')
    if (!sameList(links.criteria, resolved.map((c) => c.ref))) {
      criteria = resolved
      changes.push({ field: 'criteria', old: links.criteria, new: resolved.map((c) => c.ref) })
    }
  }
  // somebody looked at criteria that have other words since: the case still fits them
  const fits: TestCaseCriterion[] = []
  if (body.criteriaFit?.length) {
    const linked = await criteriaOf(tx, row.id)
    for (const [i, ref] of body.criteriaFit.entries()) {
      const found = linked.find((c) => c.ref === ref)
      if (!found) throw invalid(`body.criteriaFit.${i}`, 'not_a_criterion')
      if (found.changed) fits.push(found)
    }
    const names = fits.map((c) => c.ref)
    if (names.length > 0) changes.push({ field: 'criteria', old: names, new: names })
  }
  let variants: SpecVariantMark | null | undefined
  if (body.variants !== undefined) {
    variants = body.variants && (await markOf(tx, row.projectId, body.variants, 'body.variants.codes'))
    if (!Bun.deepEquals(variants, row.variants)) changes.push({ field: 'variants', old: markWords(row.variants), new: markWords(variants) })
  }
  if (changes.length === 0) return { row, changed: [] }

  const at = new Date(env.now())
  const set = (f: TestCaseField) => changes.some((c) => c.field === f)
  await tx.named('tests.case_update')`
    update test_cases set
      title = case when ${set('title')}::boolean then ${title ?? null}::text else title end,
      description = case when ${set('description')}::boolean then ${body.description ?? null}::text else description end,
      preconditions = case when ${set('preconditions')}::boolean then ${body.preconditions ?? null}::text else preconditions end,
      steps = case when ${set('steps')}::boolean then ${steps ? JSON.stringify(steps) : null}::text::jsonb else steps end,
      status = case when ${set('status')}::boolean then ${body.status ?? null}::text else status end,
      default_assignee_id = case when ${set('defaultAssignee')}::boolean then ${body.defaultAssigneeId ?? null}::uuid else default_assignee_id end,
      variant_mark = case when ${set('variants')}::boolean then ${variants ?? null}::jsonb else variant_mark end,
      version = version + 1,
      updated_at = ${at}
    where org_id = ${tx.orgId} and id = ${row.id}`
  if (labels) await setLabels(tx, row.id, labels)
  if (items)
    await setWorkItems(
      tx,
      row.id,
      items.map((i) => i.id),
    )
  if (criteria) await setCriteria(tx, row.id, criteria)
  for (const c of fits) {
    await tx.named('tests.criterion_fits')`
      update test_case_criteria set criterion_key = ${wordingKey(c.text ?? '')}
      where org_id = ${tx.orgId} and case_id = ${row.id} and spec_id = ${c.specId} and criterion_id = ${c.criterionId}`
  }
  const fields = changes.map((c) => c.field as TestCaseField)
  await writeEvents(tx, row, { source: actor.source, userId: actor.userId, sourceRef: clientRefOf(actor) }, changes, at)
  await recordCase(tx, env, 'specs.test_case.updated', row, actor, fields, set('status') ? { from: row.status, to: body.status as TestCaseStatus } : undefined)
  if (set('defaultAssignee')) await notifyAssigned(tx, env, actor, row, row.defaultAssigneeId, body.defaultAssigneeId ?? null)
  const out = await readCase(tx, row.id)
  if (!out) throw new Error('tests: the changed case was not found')
  return { row: out, changed: fields }
}

/** What the history keeps of a line's words: enough to know which one it was. */
const cutLineName = (name: string): string => ([...name].length > 200 ? `${[...name].slice(0, 199).join('')}…` : name)

/** WRK-3: a line of a work item was linked to a case, taken off it, or said to fit as it is worded now (`changeLineTests`): a new version of the case, with the line's name in its history. */
export async function recordLinks(tx: OrgTx, env: TestsEnv, actor: TestsActor, row: CaseRow, criteria: { old: readonly string[]; new: readonly string[] }): Promise<void> {
  const at = new Date(env.now())
  await tx.named('tests.lines.case_version')`update test_cases set version = version + 1, updated_at = ${at} where org_id = ${tx.orgId} and id = ${row.id}`
  await writeEvents(tx, row, { source: actor.source, userId: actor.userId, sourceRef: clientRefOf(actor) }, [{ field: 'criteria', old: criteria.old.map(cutLineName), new: criteria.new.map(cutLineName) }], at)
  await recordCase(tx, env, 'specs.test_case.updated', row, actor, ['criteria'])
}

// ---- delete ----

export async function deleteTestCase(tx: OrgTx, env: TestsEnv, actor: TestsActor, caseId: string): Promise<CaseRow> {
  const row = await readCase(tx, caseId, { forUpdate: true })
  if (!row) throw new ApiError('not_found')
  const at = new Date(env.now())
  await tx.named('tests.case_delete')`update test_cases set deleted_at = ${at}, updated_at = ${at}, version = version + 1 where org_id = ${tx.orgId} and id = ${row.id}`
  await writeEvents(tx, row, { source: actor.source, userId: actor.userId, sourceRef: clientRefOf(actor) }, [{ field: 'deleted', old: null, new: true }], at)
  await recordCase(tx, env, 'specs.test_case.deleted', row, actor, ['deleted'])
  return row
}

// ---- bulk ----

/**
 * One change of up to 100 cases of the project, all or nothing: a case that is not a live case of the project answers
 * 404 `not_found` with the missing ids (`details.missing`) and nothing changes. Each case that changes gets its own
 * history rows and activity entry; a case already as asked is left out. Deleting needs `tests.manage` (the route).
 */
export async function bulkTestCases(tx: OrgTx, env: TestsEnv, actor: TestsActor, projectId: string, body: BulkTestCasesBody): Promise<BulkTestCasesAnswer> {
  const rows: CaseRow[] = []
  for (const id of [...body.ids].sort()) {
    const row = await readCase(tx, id, { forUpdate: true })
    if (row && row.projectId === projectId) rows.push(row)
  }
  const missing = body.ids.filter((id) => !rows.some((r) => r.id === id))
  // Undo (#1865): what somebody changed or deleted since stays as it is
  const versions = body.versions
  const kept = versions ? body.ids.filter((id) => missing.includes(id) || rows.find((r) => r.id === id)!.version !== versions[id]) : []
  if (missing.length > 0 && !versions) throw new ApiError('not_found', 'Some of these test cases are not there any more: nothing was changed.', { details: { missing } })
  // keep the order the person chose
  rows.sort((a, b) => body.ids.indexOf(a.id) - body.ids.indexOf(b.id))

  if (body.delete) {
    for (const row of rows) await deleteTestCase(tx, env, actor, row.id)
    await recordBulk(tx, env, actor, projectId, rows.length, rows.length, ['deleted'])
    return { changed: 0, deleted: rows.length }
  }
  if (body.defaultAssigneeId) await checkAssignee(tx, projectId, body.defaultAssigneeId, 'body.defaultAssigneeId')
  const add = body.labelsAdd?.length ? await labelIds(tx, { audit: env.audit, now: env.now }, actor, projectId, body.labelsAdd) : []
  const removeNames = new Set((body.labelsRemove ?? []).map((n) => n.toLowerCase()))
  const labelsNow = await labelsOf(
    tx,
    rows.map((r) => r.id),
  )
  const addNames = new Map((body.labelsAdd ?? []).map((n, i) => [n.toLowerCase(), { id: add[i] as string, name: n }]))
  let changed = 0
  const was: TestCaseBefore[] = []
  const fieldsSeen = new Set<TestCaseField>()
  const together = env.notifier ? tellTogether(env.notifier, ['caseId', 'caseKey']) : null
  for (const row of rows) {
    if (kept.includes(row.id)) continue
    const before = labelsNow.get(row.id) ?? []
    let after = before.filter((l) => !removeNames.has(l.name.toLowerCase()))
    for (const [lower, label] of addNames) if (!after.some((l) => l.name.toLowerCase() === lower)) after = [...after, { id: label.id, name: label.name, colour: '' }]
    if (after.length > TEST_LIMITS.labelsPerCase) throw invalid('body.labelsAdd', 'max_items', { max: TEST_LIMITS.labelsPerCase, caseId: row.id })
    const labelsChange = !sameList(
      before.map((l) => l.id),
      after.map((l) => l.id),
    )
    const update: UpdateTestCaseBody = {
      version: row.version,
      ...(body.status !== undefined ? { status: body.status } : {}),
      ...(body.defaultAssigneeId !== undefined ? { defaultAssigneeId: body.defaultAssigneeId } : {}),
      ...(labelsChange ? { labels: after.map((l) => l.name) } : {}),
    }
    if (Object.keys(update).length === 1) continue
    const result = await updateTestCase(tx, together ? { ...env, notifier: together.notifier } : env, actor, row.id, update)
    if (result.changed.length > 0) {
      changed++
      was.push({
        id: row.id,
        version: result.row.version,
        ...(body.status !== undefined ? { status: row.status } : {}),
        ...(body.defaultAssigneeId !== undefined ? { defaultAssigneeId: row.defaultAssigneeId } : {}),
        ...(labelsChange ? { labels: before.map((l) => l.name) } : {}),
      })
    }
    for (const f of result.changed) fieldsSeen.add(f)
  }
  await together?.send(tx)
  await recordBulk(tx, env, actor, projectId, rows.length, changed, [...fieldsSeen])
  return { changed, deleted: 0, before: was, ...(versions ? { kept } : {}) }
}

async function recordBulk(tx: OrgTx, env: TestsEnv, actor: TestsActor, projectId: string, count: number, changed: number, fields: TestCaseField[]): Promise<void> {
  await recordSpecsEvent(tx, env, {
    projectId,
    verb: 'specs.test_cases.bulk_updated',
    objectType: 'spec_project',
    objectId: projectId,
    ...eventActor(actor),
    data: { projectId, count, changed, fields },
    meta: actor.meta,
  })
}

// ---- comments ----

/**
 * A comment on a case: SPC-05's checks (see the file comment), then the row, the activity entry and a notice to each
 * person mentioned (never the author).
 */
/**
 * SPC-05's checks of a comment on a test case or a bug (TST-5) before its row is read: no credential (422
 * `secret_in_comment`), at most 10 mentions (422 `too_many_mentions`), 30 a minute per person (429). The trimmed body
 * and the people it mentions.
 */
export async function checkTestComment(tx: OrgTx, env: TestsEnv, actor: TestsActor, input: { body: string }, target: { kind: 'case' | 'bug'; id: string }): Promise<{ body: string; mentions: string[] }> {
  const body = input.body.trim()
  const found = findSecretsInContent(body)
  if (found.length > 0) {
    const first = found[0]!
    env.logger?.info(target.kind === 'case' ? 'Test case comment refused' : 'Bug comment refused', { event: 'specs.tests.comment_refused', reason: 'secret', [`${target.kind}_id`]: target.id })
    throw new ApiError('secret_in_comment', `The comment looks like it holds a credential (${first.label}); it was not posted.`, { details: { rule: first.rule } })
  }
  const mentions = commentMentions(body)
  if (mentions.length > TEST_LIMITS.mentionsPerComment) throw new ApiError('too_many_mentions', undefined, { details: { max: TEST_LIMITS.mentionsPerComment, count: mentions.length } })
  if (env.rateLimits) {
    const hit = await env.rateLimits.hit(`specs.tests.comment:user:${actor.userId}`, COMMENT_RATE.limit, COMMENT_RATE.windowSeconds)
    if (!hit.allowed) {
      const seconds = Math.max(1, Math.ceil((hit.resetAt - env.now()) / 1000))
      throw new ApiError('rate_limited', undefined, { headers: { 'Retry-After': String(seconds) }, details: { retryAfterSeconds: seconds } })
    }
  }
  // DSI-6: what the organisation's policy refuses is refused, what it masks is hidden
  return { body: await enforceText(tx, body, TEST_LIMITS.commentChars), mentions }
}

/** The people a comment mentions must be able to read the project's tests, or this case in their part of it (SGN-7) (422 `mention_not_member`). */
export async function checkTestMentions(tx: OrgTx, projectId: string, mentions: readonly string[], caseId?: string): Promise<void> {
  const outside: string[] = []
  for (const userId of mentions) if (!(await mayOnTests(tx, userId, projectId, 'tests.read')) && !(caseId && (await partRoleOn(tx, userId, { caseId })))) outside.push(userId)
  if (outside.length > 0) throw new ApiError('mention_not_member', 'A person mentioned cannot read the tests of this project.', { details: { userIds: outside } })
}

export async function addTestCaseComment(tx: OrgTx, env: TestsEnv, actor: TestsActor, caseId: string, input: { body: string }): Promise<CommentRow> {
  const { body, mentions } = await checkTestComment(tx, env, actor, input, { kind: 'case', id: caseId })
  const row = await readCase(tx, caseId, { forUpdate: true })
  if (!row) throw new ApiError('not_found')
  await checkTestMentions(tx, row.projectId, mentions, row.id)
  const [{ n }] = (await tx.named('tests.comment_count')<{ n: number }>`
    select count(*)::int as n from test_comments where org_id = ${tx.orgId} and target_type = 'test_case' and target_id = ${row.id}`) as [{ n: number }]
  if (n >= TEST_LIMITS.commentsPerCase) throw new ApiError('limit_reached', 'This test case has as many comments as it may.', { details: { limit: 'comments_per_case', max: TEST_LIMITS.commentsPerCase } })

  const id = Bun.randomUUIDv7()
  const at = new Date(env.now())
  const source: TestActorSource = actor.source
  await tx.named('tests.comment_insert')`
    insert into test_comments (id, org_id, project_id, target_type, target_id, author_user_id, source, source_ref, body, mentions, created_at)
    values (${id}, ${tx.orgId}, ${row.projectId}, 'test_case', ${row.id}, ${actor.userId}::uuid, ${source}, ${clientRefOf(actor)}, ${body}, ${uuidArray(mentions)}::uuid[], ${at})`
  await recordSpecsEvent(tx, env, {
    projectId: row.projectId,
    verb: 'specs.test_case.commented',
    objectType: 'test_case',
    objectId: row.id,
    ...eventActor(actor),
    data: { projectId: row.projectId, caseId: row.id, case: testCaseKey(row.number), commentId: id, source, body_chars: [...body].length, mentions: mentions.length },
    meta: actor.meta,
  })
  const others = mentions.filter((m) => m !== actor.userId)
  if (env.notifier && others.length > 0) {
    const projectKey = await projectKeyOf(tx, row.projectId)
    const actorName = await displayName(tx, actor.userId)
    const window = Math.floor(env.now() / NOTIFY_WINDOW_MS)
    for (const userId of others) {
      await env.notifier.notify(tx, {
        type: 'specs.test_case.mentioned',
        orgId: tx.orgId,
        recipients: [userId],
        payload: { projectId: row.projectId, projectKey, caseId: row.id, caseKey: testCaseKey(row.number), actorName },
        actorId: actor.userId,
        dedupeKey: `test-case:${row.id}:mentioned:${userId}:${window}`,
      })
    }
  }
  return { id, authorUserId: actor.userId, authorName: await displayName(tx, actor.userId), source, sourceRef: clientRefOf(actor), body, mentions, createdAt: at }
}

/**
 * A person who leaves the project, or whose new role there may no longer write test cases, stops being the default
 * assignee of its cases: SPC-10's unassign-on-leave, for test cases (SPC-01's member routes call it). History source
 * `system`, no notification. Returns how many cases changed. TST-3: they also stop being the tester of the project's
 * Untested executions in runs that are not completed (`releaseUntestedExecutions`).
 */
export async function clearDefaultAssigneeUnlessWriter(tx: OrgTx, env: Pick<TestsEnv, 'now'>, projectId: string, userId: string): Promise<number> {
  if (await mayOnTests(tx, userId, projectId, 'tests.write')) return 0
  await releaseUntestedExecutions(tx, env, projectId, userId)
  return clearDefaultAssignee(tx, env, projectId, userId)
}

async function clearDefaultAssignee(tx: OrgTx, env: Pick<TestsEnv, 'now'>, projectId: string, userId: string): Promise<number> {
  const rows = await tx.named('tests.assignee_cases')<{ id: string; number: number }>`
    select id, number from test_cases where org_id = ${tx.orgId} and project_id = ${projectId} and default_assignee_id = ${userId} and deleted_at is null order by id for no key update`
  if (rows.length === 0) return 0
  const at = new Date(env.now())
  await tx.named('tests.assignee_clear')`
    update test_cases set default_assignee_id = null, version = version + 1, updated_at = ${at}
    where org_id = ${tx.orgId} and id = any(${uuidArray(rows.map((r) => r.id))}::uuid[])`
  for (const r of rows) await writeEvents(tx, { id: r.id, projectId }, { source: 'system', userId: null, sourceRef: null }, [{ field: 'defaultAssignee', old: userId, new: null }], at)
  return rows.length
}
