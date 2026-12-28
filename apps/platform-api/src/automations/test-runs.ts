/**
 * AUTO-3's **Test**: a person runs an automation once on a real record of one of its triggers' type, to try it before
 * turning it on. `testRecords` lists the records of the project a trigger fires for (the newest first, at most
 * `AUTOMATION_TEST_RECORDS_MAX`, words of the label to look for): documents of its kinds, work items of its spec and
 * labels, feedback items of its theme, knowledge files, pushes of its repository that reached an automation of the
 * organisation (a push is known only from the runs it started: GitHub's deliveries are not kept per organisation), or
 * (TST-6's Tests triggers) the project's test cases, its completed test runs and its bugs; for an approval trigger the
 * documents of its phases, and for the release trigger the frozen releases. A schedule or once trigger
 * needs no record.
 *
 * `testRun` starts the run as Run now does (`startRun`: the switches, the pauses, the run-as person's access and the
 * limits, also while the automation is off), with the record in the summary as its trigger would put it, `test: true`,
 * and `requestedBy` the person. A Test run neither counts towards nor is stopped by `maxRunsPerDay`, and what it writes
 * says "Test run" (suggestions and comments: `sourceRef.testRun`; a webhook: `X-Nexgile-Test-Run: true`; the agent's
 * first message says so). A record that is not the project's (or is deleted) answers 404; one the trigger's filters
 * leave out (a test run that has not ended), or a record for a trigger that takes none, 400 `validation_failed` naming
 * `body.recordId`.
 */
import type { OrgTx } from '@nexgile/db'
import {
  AUTOMATION_PHASES,
  AUTOMATION_TEST_RECORDS_MAX,
  buildsLabeledItems,
  documentKindsOf,
  testRecordTypeOf,
  type AutomationTestRecord,
  type AutomationTestRecordType,
  type AutomationTrigger,
} from '@nexgile/platform-client'
import { ApiError } from '../http/errors.ts'
import { readItem } from '../specs/work-items/records.ts'
import { missingOf } from './label-starts/checks.ts'
import { missingWords } from './label-starts/words.ts'
import { audit, lockedAutomation, personActor, refuseWhileDisabled, startRun, type AutomationsEnv } from './service.ts'
import type { AutomationRow, RunRow } from './store.ts'
import { approvalSummary, feedbackSummary, testsSummary } from './triggers/activity.ts'

const invalid = (path: string, message: string) => new ApiError('validation_failed', undefined, { details: [{ path, message }] })

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const COMMIT = /^[0-9a-f]{40}$/

/** What the record words of a type are, for the messages. */
const RECORD_WORDS: Record<AutomationTestRecordType, string> = {
  document: 'a document',
  work_item: 'a work item',
  feedback: 'a feedback item',
  knowledge_file: 'a knowledge file',
  push: 'a push',
  test_case: 'a test case',
  test_run: 'a test run',
  test_bug: 'a bug',
  release: 'a release',
}

/** Why a record of the project is not one the trigger fires for. */
const LEFT_OUT_WORDS: Partial<Record<AutomationTestRecordType, string>> = { test_run: 'it has not ended', release: 'it is not frozen' }

/** The trigger at `index` (400 when the automation has none there). */
function triggerAt(row: AutomationRow, index: number, path: string): AutomationTrigger {
  const trigger = row.triggers[index]
  if (!trigger) throw invalid(path, 'is not a trigger of this automation')
  return trigger
}

/** Words to look for as an ILIKE pattern (its wildcards escaped), or null for none. Pure. */
export function likePattern(q: string | undefined): string | null {
  const words = q?.trim()
  if (!words) return null
  return `%${words.replace(/[\\%_]/g, (c) => `\\${c}`)}%`
}

/**
 * The words a person typed into Test's search, each to be found in this order with anything between them: "email req"
 * finds the requirements of the spec "Email notices", which no single phrase of its label holds. Pure.
 */
export function wordsPattern(q: string | undefined): string | null {
  const words = (q ?? '').split(/\s+/).filter(Boolean)
  if (words.length === 0) return null
  return `%${words.map((w) => w.replace(/[\\%_]/g, (c) => `\\${c}`)).join('%')}%`
}

const arrayLiteral = (values: readonly string[] | undefined): string | null => (values && values.length > 0 ? `{${values.map((v) => `"${v.replace(/["\\]/g, '\\$&')}"`).join(',')}}` : null)

interface RecordRow extends Omit<AutomationTestRecord, 'at'> {
  at: Date | null
  /** A push's commit before it (null: unknown or a new branch). */
  before?: string | null
  /** TST-6: what its trigger's event says of a test case, test run or bug (`testsSummary`): its key, counts, links. */
  data?: Record<string, unknown> | null
}

interface Find {
  /** One record by id (with the filters unless `filters` is false). */
  id?: string
  like?: string | null
  /** Apply the trigger's filters (kinds, spec, labels, theme). */
  filters: boolean
  limit: number
}

/** The records of the project a trigger's Test may run on (see the file comment), newest first. */
async function findRecords(tx: OrgTx, row: AutomationRow, trigger: AutomationTrigger, type: AutomationTestRecordType, f: Find): Promise<RecordRow[]> {
  const projectId = row.projectId
  const id = f.id ?? null
  const like = f.like ?? null
  switch (type) {
    case 'document': {
      // an approval is about a phase: one of a spec's documents
      const kinds = !f.filters
        ? null
        : trigger.type === 'document_created' || trigger.type === 'document_edited'
          ? arrayLiteral(documentKindsOf(trigger, row.action))
          : trigger.type === 'review_requested' || trigger.type === 'phase_approved' || trigger.type === 'phase_reopened'
            ? arrayLiteral(trigger.phases?.length ? trigger.phases : AUTOMATION_PHASES)
            : null
      return tx.named('automations.test_documents')<RecordRow>`
        select d.id::text as id, left(coalesce(nullif(d.title, ''), d.name), 400) as label, d.kind, left(s.title, 300) as context, d.updated_at as at,
          case when s.id is not null then jsonb_build_object('specId', s.id, 'phase', d.kind) end as data
        from spec_documents d
        left join specs s on s.org_id = d.org_id and s.id = d.spec_id
        where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.deleted_at is null and s.deleted_at is null
          and (${id}::uuid is null or d.id = ${id}::uuid)
          and (${kinds}::text[] is null or d.kind = any(${kinds}::text[]))
          -- every requirements document has the same title, so the spec's title beside it is searched too, before and after it
          and (${like}::text is null or concat_ws(' ', s.title, coalesce(nullif(d.title, ''), d.name), s.title) ilike ${like})
        order by d.updated_at desc, d.id desc
        limit ${f.limit}`
    }
    case 'work_item': {
      const specId = f.filters && (trigger.type === 'work_item_created' || trigger.type === 'work_item_labeled') ? (trigger.specId ?? null) : null
      const labels = f.filters && trigger.type === 'work_item_created' ? arrayLiteral(trigger.labels?.map((l) => l.toLowerCase())) : null
      // CWK-6: every item could get the label, so none is left out for not having it
      const labeled = f.filters && trigger.type === 'work_item_labeled' ? trigger : null
      return tx.named('automations.test_work_items')<RecordRow>`
        select w.id::text as id, left(p.key || '-' || w.number::text || ' ' || w.title, 400) as label, w.status as kind, left(s.title, 300) as context, w.updated_at as at
        from work_items w
        join spec_projects p on p.org_id = w.org_id and p.id = w.project_id
        left join specs s on s.org_id = w.org_id and s.id = w.spec_id
        where w.org_id = ${tx.orgId} and w.project_id = ${projectId}
          and (${id}::uuid is null or w.id = ${id}::uuid)
          and (${specId}::uuid is null or w.spec_id = ${specId}::uuid)
          and (${labeled?.phaseId ?? null}::uuid is null or w.phase_id = ${labeled?.phaseId ?? null}::uuid)
          and (${arrayLiteral(labeled?.itemTypes)}::text[] is null or w.type = any(${arrayLiteral(labeled?.itemTypes)}::text[]))
          and (${labels}::text[] is null or exists (
            select 1 from work_item_label_links k join work_item_labels l on l.org_id = k.org_id and l.id = k.label_id
            where k.org_id = w.org_id and k.item_id = w.id and lower(l.name) = any(${labels}::text[])))
          and (${like}::text is null or (p.key || '-' || w.number::text || ' ' || w.title) ilike ${like})
        order by w.updated_at desc, w.id desc
        limit ${f.limit}`
    }
    case 'feedback': {
      const themeId = f.filters && trigger.type === 'feedback_created' ? (trigger.themeId ?? null) : null
      return tx.named('automations.test_feedback')<RecordRow>`
        select f.id::text as id, left('FB-' || f.number::text || ' ' || f.title, 400) as label, null::text as kind, left(t.title, 300) as context, f.updated_at as at,
          jsonb_build_object('number', f.number) as data
        from feedback_items f
        left join feedback_themes t on t.org_id = f.org_id and t.id = f.theme_id
        where f.org_id = ${tx.orgId} and f.project_id = ${projectId}
          and (${id}::uuid is null or f.id = ${id}::uuid)
          and (${themeId}::uuid is null or f.theme_id = ${themeId}::uuid)
          and (${like}::text is null or ('FB-' || f.number::text || ' ' || f.title) ilike ${like})
        order by f.updated_at desc, f.id desc
        limit ${f.limit}`
    }
    case 'knowledge_file':
      return tx.named('automations.test_knowledge_files')<RecordRow>`
        select k.id::text as id, left(k.name, 400) as label, null::text as kind, null::text as context, k.updated_at as at
        from knowledge_files k
        where k.org_id = ${tx.orgId} and k.project_id = ${projectId} and k.status <> 'deleted'
          and (${id}::uuid is null or k.id = ${id}::uuid)
          and (${like}::text is null or k.name ilike ${like})
        order by k.updated_at desc, k.id desc
        limit ${f.limit}`
    case 'push': {
      // the pushes of the trigger's repository that started a run of an automation of the organisation, each commit once
      const repositoryId = trigger.type === 'code_push' ? trigger.repositoryId : null
      if (!repositoryId) return []
      return tx.named('automations.test_pushes')<RecordRow>`
        select id, label, kind, context, at, before, data from (
          select distinct on (r.trigger_summary->>'commit')
            r.trigger_summary->>'commit' as id, left(r.trigger_summary->>'commit', 7) as label, null::text as kind,
            -- of a push to a release branch, the branch as well: its commit is not on the default one
            left(g.full_name, 300) || coalesce(' ' || left(r.trigger_summary->>'branch', 255), '') as context, r.created_at as at,
            case when r.trigger_summary->>'before' ~ '^[0-9a-f]{40}$' then r.trigger_summary->>'before' end as before,
            -- RPO-14: of a push to a release branch
            case when r.trigger_summary ? 'branch' then jsonb_strip_nulls(jsonb_build_object('branch', r.trigger_summary->>'branch', 'mainBranch', r.trigger_summary->>'mainBranch')) end as data
          from automation_runs r
          left join repositories g on g.org_id = r.org_id and g.id::text = r.trigger_summary->>'repositoryId'
          where r.org_id = ${tx.orgId} and not r.test
            and r.trigger_summary->>'type' = 'code_push' and r.trigger_summary->>'repositoryId' = ${repositoryId}
            and r.trigger_summary->>'commit' ~ '^[0-9a-f]{40}$'
            and (${id}::text is null or r.trigger_summary->>'commit' = ${id})
            and (${like}::text is null or r.trigger_summary->>'commit' ilike ${like})
          order by r.trigger_summary->>'commit', r.created_at desc
        ) pushes
        order by at desc, id
        limit ${f.limit}`
    }
    // TST-6: the project's live test cases, its completed test runs (with their results), its live bugs
    case 'test_case':
      return tx.named('automations.test_cases')<RecordRow>`
        select c.id::text as id, left('TC-' || c.number::text || ' ' || c.title, 400) as label, c.status as kind, null::text as context, c.updated_at as at,
          jsonb_build_object('case', 'TC-' || c.number::text) as data
        from test_cases c
        where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and c.deleted_at is null
          and (${id}::uuid is null or c.id = ${id}::uuid)
          and (${like}::text is null or ('TC-' || c.number::text || ' ' || c.title) ilike ${like})
        order by c.updated_at desc, c.id desc
        limit ${f.limit}`
    case 'test_run':
      return tx.named('automations.test_test_runs')<RecordRow>`
        select r.id::text as id, left(r.name, 400) as label, r.status as kind, left(nullif(r.environment, ''), 300) as context, coalesce(r.completed_at, r.updated_at) as at,
          coalesce((select jsonb_object_agg(x.result, x.n) from (
            select e.result, count(*)::int as n from test_executions e where e.org_id = r.org_id and e.run_id = r.id group by e.result
          ) x), '{}'::jsonb) as data
        from test_runs r
        where r.org_id = ${tx.orgId} and r.project_id = ${projectId} and r.deleted_at is null
          and (not ${f.filters}::boolean or r.status = 'completed')
          and (${id}::uuid is null or r.id = ${id}::uuid)
          and (${like}::text is null or r.name ilike ${like})
        order by coalesce(r.completed_at, r.updated_at) desc, r.id desc
        limit ${f.limit}`
    case 'test_bug':
      return tx.named('automations.test_bugs')<RecordRow>`
        select b.id::text as id, left('BUG-' || b.number::text || coalesce(' ' || nullif(b.title, ''), ''), 400) as label, b.status as kind, null::text as context, b.updated_at as at,
          jsonb_build_object('bug', 'BUG-' || b.number::text, 'runId', b.run_id, 'executionId', b.execution_id, 'caseId', b.case_id) as data
        from test_bugs b
        where b.org_id = ${tx.orgId} and b.project_id = ${projectId} and b.deleted_at is null
          and (${id}::uuid is null or b.id = ${id}::uuid)
          and (${like}::text is null or ('BUG-' || b.number::text || ' ' || b.title) ilike ${like})
        order by b.updated_at desc, b.id desc
        limit ${f.limit}`
    case 'release':
      return tx.named('automations.test_releases')<RecordRow>`
        select r.id::text as id, left(r.name, 400) as label, null::text as kind, null::text as context, coalesce(r.frozen_at, r.updated_at) as at, r.counts as data
        from spec_releases r
        where r.org_id = ${tx.orgId} and r.project_id = ${projectId} and r.deleted_at is null
          and (not ${f.filters}::boolean or r.state = 'frozen')
          and (${id}::uuid is null or r.id = ${id}::uuid)
          and (${like}::text is null or r.name ilike ${like})
        order by coalesce(r.frozen_at, r.updated_at) desc, r.id desc
        limit ${f.limit}`
  }
}

const recordJson = (r: RecordRow): AutomationTestRecord => ({ id: r.id, label: r.label, kind: r.kind, context: r.context, at: r.at ? new Date(r.at).toISOString() : null })

/** The records a Test of the trigger at `triggerIndex` may pick (none for a schedule or once trigger). */
export async function testRecords(tx: OrgTx, row: AutomationRow, query: { triggerIndex: number; q?: string | undefined }): Promise<{ type: AutomationTestRecordType | null; items: AutomationTestRecord[] }> {
  const trigger = triggerAt(row, query.triggerIndex, 'query.triggerIndex')
  const type = testRecordTypeOf(trigger)
  if (!type) return { type: null, items: [] }
  const rows = await findRecords(tx, row, trigger, type, { like: wordsPattern(query.q), filters: true, limit: AUTOMATION_TEST_RECORDS_MAX })
  return { type, items: rows.map(recordJson) }
}

type Summary = Record<string, string | number | boolean | null>

/** RPO-14: the release branch of a push, and the default one, as the push's own run names them. */
const pushedBranch = (data: RecordRow['data']): Summary =>
  Object.fromEntries((['branch', 'mainBranch'] as const).flatMap((k) => (typeof data?.[k] === 'string' ? [[k, data[k]] as const] : [])))

/** The event of each approval trigger, whose summary its Test carries as well. */
const APPROVAL_VERBS: Readonly<Partial<Record<AutomationTrigger['type'], string>>> = {
  review_requested: 'specs.phase.review_requested',
  phase_approved: 'specs.phase.approved',
  phase_reopened: 'specs.phase.reopened',
}

/** The run's summary for a record, as the trigger's own run would carry it (ids and codes only), with `test`. */
async function recordSummary(tx: OrgTx, row: AutomationRow, trigger: AutomationTrigger, triggerIndex: number, recordId: string | null): Promise<Summary> {
  const base: Summary = { type: trigger.type, triggerIndex, test: true }
  const type = testRecordTypeOf(trigger)
  if (!type) {
    if (recordId !== null) throw invalid('body.recordId', 'must be null: this trigger runs on no record')
    return base
  }
  if (recordId === null) throw invalid('body.recordId', `is required: pick ${RECORD_WORDS[type]} to test on`)
  const wellFormed = type === 'push' ? COMMIT.test(recordId) : UUID.test(recordId)
  const one = (filters: boolean) => (wellFormed ? findRecords(tx, row, trigger, type, { id: type === 'push' ? recordId : recordId.toLowerCase(), filters, limit: 1 }) : Promise.resolve([]))
  const found = (await one(true))[0]
  if (!found) {
    if ((await one(false))[0]) throw invalid('body.recordId', `is ${RECORD_WORDS[type]} this trigger does not fire for (${LEFT_OUT_WORDS[type] ?? 'its filters leave it out'})`)
    throw new ApiError('not_found', `This project has no such record: pick ${RECORD_WORDS[type]} of the project.`)
  }
  switch (type) {
    case 'document':
      return APPROVAL_VERBS[trigger.type]
        ? { ...base, objectType: 'approval', objectId: String(found.data?.specId ?? found.id), ...approvalSummary({ verb: APPROVAL_VERBS[trigger.type]!, objectId: found.id, documentId: found.id, data: found.data ?? {} }) }
        : { ...base, objectType: 'spec_document', objectId: found.id, documentId: found.id }
    case 'work_item': {
      // CWK-6: the item is built, as if the label were put on it
      if (trigger.type === 'work_item_labeled' && buildsLabeledItems(row)) {
        const item = await readItem(tx, found.id)
        const missing = item ? await missingOf(tx, item, row.runAsUserId) : []
        if (missing.length > 0) throw invalid('body.recordId', `is a work item that cannot be built yet. ${missingWords(missing).join(' ')}`)
      }
      return { ...base, objectType: 'work_item', objectId: found.id, ...(trigger.type === 'work_item_status' && found.kind ? { statusTo: found.kind } : {}) }
    }
    // FB-3: the item's key, as its trigger's own run carries it
    case 'feedback':
      return { ...base, objectType: 'feedback_item', objectId: found.id, ...feedbackSummary({ verb: 'specs.feedback.created', data: found.data ?? {} }) }
    case 'knowledge_file':
      return { ...base, objectType: 'knowledge_file', objectId: found.id }
    case 'push':
      return { ...base, repositoryId: trigger.type === 'code_push' ? trigger.repositoryId : null, commit: found.id, ...(found.before ? { before: found.before } : {}), ...pushedBranch(found.data) }
    // TST-6: the ids, keys and counts its trigger's own run would carry
    case 'test_case':
      return { ...base, objectType: 'test_case', objectId: found.id, ...testsSummary({ verb: 'specs.test_case.created', objectId: found.id, data: found.data ?? {} }) }
    case 'test_run':
      return { ...base, objectType: 'test_run', objectId: found.id, ...testsSummary({ verb: 'specs.test_run.completed', objectId: found.id, data: resultCounts(found.data) }) }
    case 'test_bug':
      return { ...base, objectType: 'test_bug', objectId: found.id, ...testsSummary({ verb: 'specs.test_bug.created', objectId: found.id, data: found.data ?? {} }) }
    case 'release':
      return { ...base, objectType: 'release', objectId: found.id, ...approvalSummary({ verb: 'specs.release.frozen', objectId: found.id, documentId: null, data: found.data ?? {} }) }
  }
}

/** A test run's results by kind, each of them (0 for one no execution has). */
function resultCounts(data: Record<string, unknown> | null | undefined): Record<string, number> {
  const out: Record<string, number> = {}
  for (const k of ['untested', 'pass', 'fail', 'blocked', 'skipped', 'invalid'] as const) out[k] = typeof data?.[k] === 'number' ? (data[k] as number) : 0
  return out
}

/** Test: one run of the automation on a record of the trigger at `triggerIndex`, by a person, marked `test`. */
export async function testRun(
  tx: OrgTx,
  env: AutomationsEnv,
  callerId: string,
  id: string,
  body: { triggerIndex: number; recordId: string | null },
): Promise<RunRow> {
  refuseWhileDisabled(env)
  const row = await lockedAutomation(tx, id)
  const trigger = triggerAt(row, body.triggerIndex, 'body.triggerIndex')
  const summary = await recordSummary(tx, row, trigger, body.triggerIndex, body.recordId)
  const { run } = await startRun(tx, env, row, { summary, chainDepth: 0, requestedBy: callerId, test: true })
  await audit(tx, env, 'automations.run_requested', personActor(callerId), { type: 'automation_run', id: run.id }, {
    project_id: row.projectId,
    automation_id: row.id,
    status: run.status,
    skipped_reason: run.skippedReason,
    test: true,
    trigger: trigger.type,
    trigger_index: body.triggerIndex,
  })
  return run
}
