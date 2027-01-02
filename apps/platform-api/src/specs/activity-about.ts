/**
 * The names of what the lines of a project's activity are about (#1865, docs/specs/versions.md): "Kim deleted a test run" has to say which.
 *
 * A row of `spec_activity` holds an id and never a name, because names change and not everybody may open everything. So the names are read here,
 * with the page of the feed and in the transaction of the reader: a file that they may not open, a folder below a page that is closed to them, or
 * somebody else's own view, stays without one.
 * What was deleted for good has the name that it had then in the row (`object_name`).
 *
 * `NAMED` holds each kind of thing that has a name. A kind that has none, or that the page names by itself from the entry (a person, a document's
 * text), is in `UNNAMED` with its reason, and `__tests__/activity-about.test.ts` fails for a kind that is in neither.
 */
import type { OrgTx, SqlFragment } from '@nexgile/db'
import { hiddenFolders, untoldDeletions } from '../knowledge/readers/folders.ts'
import type { ShownActivity } from './activity.ts'

export interface ActivityAbout {
  /** The name it has now; of what was deleted, the one it had. */
  name: string
  /** The number by which people and the addresses of its pages know it: the 3 of `THM-3`, of `DEM` 4.2, of a difference. */
  number?: string
  /** It was deleted, so it has no page any more. */
  isGone?: true
}

export interface Named {
  from: SqlFragment
  name: SqlFragment
  number?: SqlFragment
  isGone?: SqlFragment
  /** What the reader may not see of a table whose rows everybody reads. */
  only?: SqlFragment
  /** The project of a row, when the table has no column of that name. */
  project?: SqlFragment
}

/** Whose transaction it is. */
export const READER = (tx: OrgTx) =>
  tx.fragment`case when current_setting('app.service_token', true) = 'on' then null else coalesce(nullif(current_setting('app.user_id', true), ''), nullif(current_setting('app.reader_id', true), ''))::uuid end`

/** By the object types of the feed; `t` is the row. The audit log of the organisation reads the names from here too (audit/named-in-specs.ts). */
export const NAMED: Readonly<Record<string, (tx: OrgTx, projectId: string) => Named>> = {
  // a programme that a project is in, or a project of a programme; the project itself needs no name in its own history. The key is in its address
  spec_project: (tx, projectId) => ({ from: tx.fragment`spec_projects`, name: tx.fragment`t.name`, number: tx.fragment`t.key`, project: tx.fragment`${projectId}::uuid`, only: tx.fragment`t.id <> ${projectId}` }),
  programme_release: (tx) => ({ from: tx.fragment`programme_releases`, name: tx.fragment`t.name`, project: tx.fragment`t.programme_id` }),
  spec: (tx) => ({ from: tx.fragment`specs`, name: tx.fragment`t.title`, isGone: tx.fragment`t.deleted_at is not null` }),
  spec_document: (tx) => ({ from: tx.fragment`spec_documents`, name: tx.fragment`t.title`, isGone: tx.fragment`t.deleted_at is not null` }),
  work_item: (tx) => ({ from: tx.fragment`work_items`, name: tx.fragment`t.title` }),
  test_case: (tx) => ({ from: tx.fragment`test_cases`, name: tx.fragment`t.title`, number: tx.fragment`t.number::text`, isGone: tx.fragment`t.deleted_at is not null` }),
  test_bug: (tx) => ({ from: tx.fragment`test_bugs`, name: tx.fragment`t.title`, number: tx.fragment`t.number::text`, isGone: tx.fragment`t.deleted_at is not null` }),
  test_run: (tx) => ({ from: tx.fragment`test_runs`, name: tx.fragment`t.name`, isGone: tx.fragment`t.deleted_at is not null` }),
  test_data: (tx) => ({ from: tx.fragment`test_data_sets`, name: tx.fragment`t.name` }),
  ai_test_set: (tx) => ({ from: tx.fragment`ai_test_sets`, name: tx.fragment`t.name` }),
  open_point: (tx) => ({ from: tx.fragment`open_points`, name: tx.fragment`t.title`, number: tx.fragment`t.number::text` }),
  change_request: (tx) => ({ from: tx.fragment`change_requests`, name: tx.fragment`t.title`, number: tx.fragment`t.number::text` }),
  release: (tx) => ({ from: tx.fragment`spec_releases`, name: tx.fragment`t.name`, isGone: tx.fragment`t.deleted_at is not null` }),
  spec_term: (tx) => ({ from: tx.fragment`spec_terms`, name: tx.fragment`t.term` }),
  phase: (tx) => ({ from: tx.fragment`spec_project_phases`, name: tx.fragment`t.name` }),
  spec_design_category: (tx) => ({ from: tx.fragment`spec_design_categories`, name: tx.fragment`t.name` }),
  saved_view: (tx) => ({ from: tx.fragment`spec_saved_views`, name: tx.fragment`t.name`, only: tx.fragment`(t.shared or t.owner_user_id = ${READER(tx)})` }),
  demand_list: (tx) => ({ from: tx.fragment`demand_lists`, name: tx.fragment`t.name` }),
  demand: (tx) => ({
    from: tx.fragment`demands`,
    name: tx.fragment`coalesce(nullif(t.title, ''), t.body)`,
    number: tx.fragment`nullif(t.number, '')`,
    project: tx.fragment`(select l.project_id from demand_lists l where l.org_id = t.org_id and l.id = t.list_id)`,
  }),
  feedback_item: (tx) => ({ from: tx.fragment`feedback_items`, name: tx.fragment`coalesce(nullif(t.title, ''), t.body)`, number: tx.fragment`t.number::text` }),
  feedback_theme: (tx) => ({ from: tx.fragment`feedback_themes`, name: tx.fragment`t.title`, number: tx.fragment`t.number::text` }),
  feedback_sender: (tx) => ({ from: tx.fragment`feedback_senders`, name: tx.fragment`t.name` }),
  // a deleted file gives its name back at once (`deleted:<id>`), and has it aside for the days in which it can be brought back
  knowledge_file: (tx) => ({ from: tx.fragment`knowledge_files`, name: tx.fragment`case when t.status = 'deleted' then t.deleted_from ->> 'name' else t.name end`, isGone: tx.fragment`t.status = 'deleted'` }),
  knowledge_folder: (tx) => ({ from: tx.fragment`knowledge_folders`, name: tx.fragment`t.name` }),
  knowledge_source: (tx) => ({ from: tx.fragment`knowledge_sources`, name: tx.fragment`t.name` }),
  // a file or a page that the reader may not open is not in the list of deleted things for them either
  knowledge_deletion: (tx) => ({
    from: tx.fragment`knowledge_deletions`,
    name: tx.fragment`t.name`,
    isGone: tx.fragment`true`,
    only: tx.fragment`(t.kind = 'folder' or exists (select 1 from knowledge_files f where f.org_id = t.org_id and f.deletion_id = t.id and f.deleted_from ->> 'name' = t.name))`,
  }),
  parity_plan: (tx) => ({ from: tx.fragment`parity_plans`, name: tx.fragment`t.name` }),
  cutover_plan: (tx) => ({ from: tx.fragment`cutover_plans`, name: tx.fragment`t.name` }),
  product_merge: (tx) => ({ from: tx.fragment`product_merges`, name: tx.fragment`t.name` }),
  old_system: (tx) => ({ from: tx.fragment`old_systems`, name: tx.fragment`t.name` }),
  old_spec_plan: (tx) => ({ from: tx.fragment`old_spec_plans`, name: tx.fragment`t.name` }),
  lost_program: (tx) => ({ from: tx.fragment`lost_programs`, name: tx.fragment`t.name` }),
  config_table: (tx) => ({ from: tx.fragment`config_tables`, name: tx.fragment`t.name`, isGone: tx.fragment`t.removed_at is not null` }),
  usage_list: (tx) => ({ from: tx.fragment`usage_lists`, name: tx.fragment`t.name` }),
  spec_code_import: (tx) => ({ from: tx.fragment`code_imports`, name: tx.fragment`t.name` }),
  question_set: (tx) => ({ from: tx.fragment`question_sets`, name: tx.fragment`t.title` }),
  project_request: (tx) => ({ from: tx.fragment`project_requests`, name: tx.fragment`t.title`, number: tx.fragment`t.number::text` }),
  shared_requirement: (tx) => ({ from: tx.fragment`shared_requirements`, name: tx.fragment`t.title` }),
  urgent_fix: (tx) => ({ from: tx.fragment`urgent_fixes`, name: tx.fragment`t.body` }),
  spec_drawing: (tx) => ({ from: tx.fragment`spec_drawings`, name: tx.fragment`t.title`, only: tx.fragment`(t.created_by = ${READER(tx)} or exists (select 1 from spec_drawing_versions v where v.org_id = t.org_id and v.drawing_id = t.id and v.kept_at is not null))` }),
  spec_attachment: (tx) => ({ from: tx.fragment`spec_attachments`, name: tx.fragment`t.name`, isGone: tx.fragment`t.deleted_at is not null` }),
  automation: (tx) => ({ from: tx.fragment`automations`, name: tx.fragment`t.name` }),
  skill_proposal: (tx) => ({ from: tx.fragment`skill_proposals`, name: tx.fragment`t.name` }),
  tracker_project: (tx) => ({ from: tx.fragment`tracker_projects`, name: tx.fragment`t.name` }),
  spec_project_repository: (tx) => ({
    from: tx.fragment`spec_project_repositories`,
    name: tx.fragment`(select r.full_name from repositories r where r.org_id = t.org_id and r.id = t.git_repository_id)`,
  }),
}

/** The kinds that stay without a name of their own, and why. */
export const UNNAMED: Readonly<Record<string, string>> = {
  programme_week: 'a week of a programme has a day and no name',
  user: 'the entry names the person',
  member: 'the entry names the person',
  guest: 'only who invites guests may know which guest it was',
  guest_invitation: 'an address to which it was sent is only for who invites guests',
  // of a document or a spec, to which the line leads
  approval: 'the line names the document that was approved',
  spec_comment: 'the line leads to the document it is on',
  spec_comment_thread: 'the line leads to the document it is on',
  spec_suggestion: 'the line leads to the document it is for',
  spec_document_version: 'the line leads to its document',
  requirement_source: 'the line leads to the document of the requirement',
  feature_rule: 'the line leads to the document of the rule',
  spec_rule_change: 'the line names the spec that changes the rule',
  spec_overlap: 'the line names the spec that says the same as another',
  spec_impact_report: 'the line names the spec that it looks at',
  spec_agent_job: 'the line leads to what the agent writes',
  spec_export: 'the line leads to the spec that goes into the repository',
  spec_import: 'the line leads to the spec that comes from the repository',
  spec_template: 'a template is known by the kind of document, and the line leads to the templates',
  test_execution: 'the line names the test case by its key',
  // known by a number, or there is one in a project
  drift_difference: 'the line has its number',
  drift_check: 'it is of a pull request, and has a number there',
  rule_check: 'rules that were sent to somebody have no name',
  rule_sample: 'a sample has a number and no name',
  old_system_publication: 'an edition of the rules has a number and no name',
  expert_interview: 'questions to somebody have no name',
  measurement_import: 'an import of measurements has no name',
  word_change: 'a change of words in all texts has no name',
  value_change: 'the line says on which page a value changed',
  outside_action_list: 'the line says how many entries; what the list is made from can be a file that not everybody may open',
  code_sort: 'there is one at a time, and it has no name',
  past_work: 'a project has one, and it has no name',
  rule_reasons: 'a project has one comparison, and it has no name',
  recovery_run: 'there is one at a time, and it has no name',
  feature_recheck: 'there is one at a time, and it has no name',
  platform_upgrade: 'the line says what it is',
  product_fork: 'the line says what it is',
  repository_creation: 'the repository is not there yet',
  work_item_statuses: 'the statuses of a project have no name',
  work_item_status_proposal: 'the line names the work item by its key',
}

export const NAMED_TYPES: readonly string[] = Object.keys(NAMED)

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** A name in a line of a list, as long as the longest title there is, a work item's: the page shows it whole. A feedback item without a title has its words. */
const NAME_CHARS = 300

/** The names of what these entries are about, by the id of the entry. */
export async function namesOfActivity(tx: OrgTx, projectId: string, entries: readonly Pick<ShownActivity, 'id' | 'objectType' | 'objectId'>[]): Promise<Map<string, ActivityAbout>> {
  const ids = new Map<string, Set<string>>()
  for (const { objectType, objectId } of entries) {
    if (!Object.hasOwn(NAMED, objectType) || !UUID.test(objectId)) continue
    ids.set(objectType, (ids.get(objectType) ?? new Set()).add(objectId.toLowerCase()))
  }
  let all: SqlFragment | null = null
  for (const [type, of] of ids) {
    const { from, name, number, isGone, only, project } = NAMED[type]!(tx, projectId)
    const one = tx.fragment`
      select ${type}::text as type, t.id::text as id, left(${name}, ${NAME_CHARS}) as name, ${number ?? tx.fragment`null::text`} as number, ${isGone ?? tx.fragment`false`} as "isGone"
      from ${from} t where t.org_id = ${tx.orgId} and ${project ?? tx.fragment`t.project_id`} = ${projectId} and t.id = any(${`{${[...of].join(',')}}`}::uuid[]) and ${only ?? tx.fragment`true`}`
    all = all ? tx.fragment`${all} union all ${one}` : one
  }
  const found = new Map<string, ActivityAbout>()
  if (all) {
    const rows = await tx.named('specs.activity.names')<{ type: string; id: string; name: string | null; number: string | null; isGone: boolean }>`${all}`
    // the rows of folders are there for everybody, and what is below a closed page is no news for others: neither here nor in the tree
    const folders = ids.has('knowledge_folder') ? await hiddenFolders(tx, projectId) : new Map<string, string | null>()
    const untold = new Set([...[...folders.keys()].map((id) => `knowledge_folder:${id}`), ...(await untoldDeletions(tx, [...(ids.get('knowledge_deletion') ?? [])])).map((id) => `knowledge_deletion:${id}`)])
    for (const row of rows) if (row.name?.trim() && !untold.has(`${row.type}:${row.id}`)) found.set(`${row.type}:${row.id}`, { name: row.name.trim(), ...(row.number ? { number: row.number } : {}), ...(row.isGone ? { isGone: true as const } : {}) })
  }
  return new Map(entries.flatMap((entry) => {
    const about = found.get(`${entry.objectType}:${entry.objectId.toLowerCase()}`)
    return about ? [[entry.id, about]] : []
  }))
}

/** The names that things had when they were deleted for good, by their ids: the line of the deletion holds it, and these are older ones. */
export async function keptNames(tx: OrgTx, projectId: string, entries: readonly Pick<ShownActivity, 'objectType' | 'objectId'>[]): Promise<Map<string, string>> {
  const ids = [...new Set(entries.filter((e) => Object.hasOwn(NAMED, e.objectType) && UUID.test(e.objectId)).map((e) => e.objectId))]
  if (ids.length === 0) return new Map()
  const rows = await tx.named('specs.activity.kept_names')<{ id: string; name: string }>`
    select distinct on (a.object_id) a.object_id as id, a.object_name as name from spec_activity a
    where a.org_id = ${tx.orgId} and a.project_id = ${projectId} and a.object_name is not null and a.object_id = any(${`{${ids.join(',')}}`}::text[])
    order by a.object_id, a.id desc`
  return new Map(rows.map((row) => [row.id, row.name]))
}
