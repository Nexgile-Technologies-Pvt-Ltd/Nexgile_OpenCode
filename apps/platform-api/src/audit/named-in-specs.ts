/**
 * What the things of Specs are called that an entry of the audit log is about (QAL, #2522; docs/cloud/audit-log.md, "What an entry is about"): documents, tickets, tests,
 * open points, files of Knowledge and the rest, as `named.ts` has it for Studio, the people, the groups and the units.
 *
 * The kinds are those of a project's page "What happened" (`specs/activity-about.ts`) and the few that belong to the whole organisation. What people know
 * by its number has the number before its name: `TC-3 Pay by card`.
 *
 * Who reads the log may not open everything of Specs. Row-level security leaves out what is in an area, in somebody's private area, or in a file that only some may read. The rest is
 * asked here: a thing of a private project has a name for those who have a role in it, and for who looks after all projects.
 */
import type { OrgTx, SqlFragment } from '@nexgile/db'
import { memberMay, type Who } from '../authz/own-roles.ts'
import { memberAllows } from '../authz/policy.ts'
import { hiddenFolders, untoldDeletions } from '../knowledge/readers/folders.ts'
import { NAMED, READER, type Named } from '../specs/activity-about.ts'

/** The start of a number, as the pages write it. */
const BEFORE_NUMBER: Readonly<Record<string, string>> = { test_case: 'TC-', test_bug: 'BUG-', open_point: 'OP-', change_request: 'CR-', feedback_item: 'FB-', feedback_theme: 'THM-' }

/** A project itself, and what has no name on the page of a project: what belongs to the whole organisation, or is told there in other words. */
const BESIDE: Readonly<Record<string, (tx: OrgTx) => Named>> = {
  spec_project: (tx) => ({ from: tx.fragment`spec_projects`, name: tx.fragment`t.name`, isGone: tx.fragment`t.archived_at is not null`, project: tx.fragment`t.id` }),
  // "Requirements" is the title of each spec's document with the requirements
  spec_document: (tx) => ({
    from: tx.fragment`(select d.org_id, d.id, d.project_id, d.deleted_at, coalesce(s.title || ': ', '') || d.title as name from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id)`,
    name: tx.fragment`t.name`,
    isGone: tx.fragment`t.deleted_at is not null`,
  }),
  // joined, and not asked for each row: an organisation can have 100,000 tickets
  work_item: (tx) => ({
    from: tx.fragment`(select i.org_id, i.id, i.project_id, p.key || '-' || i.number || ' ' || i.title as name from work_items i join spec_projects p on p.org_id = i.org_id and p.id = i.project_id)`,
    name: tx.fragment`t.name`,
  }),
  demand: (tx) => ({
    from: tx.fragment`demands`,
    name: tx.fragment`ltrim(coalesce(t.number, '') || ' ' || coalesce(nullif(t.title, ''), t.body))`,
    project: tx.fragment`(select l.project_id from demand_lists l where l.org_id = t.org_id and l.id = t.list_id)`,
  }),
  knowledge_connection: (tx) => ({ from: tx.fragment`knowledge_connections`, name: tx.fragment`t.name`, project: tx.fragment`null::uuid` }),
  knowledge_label: (tx) => ({ from: tx.fragment`knowledge_labels`, name: tx.fragment`t.name`, project: tx.fragment`null::uuid` }),
  own_topic: (tx) => ({ from: tx.fragment`organization_topics`, name: tx.fragment`t.content ->> 'name'`, project: tx.fragment`null::uuid` }),
  repository_template: (tx) => ({ from: tx.fragment`repository_templates`, name: tx.fragment`t.full_name`, project: tx.fragment`null::uuid` }),
  publish_target: (tx) => ({ from: tx.fragment`publish_targets`, name: tx.fragment`t.name`, project: tx.fragment`null::uuid` }),
  // the one of a tracker itself has no name, and the entry is about the tracker
  tracker_mapping_set: (tx) => ({ from: tx.fragment`tracker_mappings`, name: tx.fragment`t.name`, project: tx.fragment`null::uuid`, only: tx.fragment`t.name is not null` }),
  // in `template_id` of an entry about the organisation
  approval_template: (tx) => ({ from: tx.fragment`approval_policy_templates`, name: tx.fragment`t.name`, project: tx.fragment`null::uuid` }),
  library_skill: (tx) => ({ from: tx.fragment`library_skills`, name: tx.fragment`t.name`, project: tx.fragment`null::uuid` }),
  // those that the reader may see: of a private one the rest have the number (RLS of `repositories`)
  repository: (tx) => ({ from: tx.fragment`repositories`, name: tx.fragment`t.full_name`, project: tx.fragment`null::uuid` }),
  // the quality requirements that an organisation wrote, in the first of their languages as on their page; one that came with the product has its word there
  quality_entry: (tx) => ({
    from: tx.fragment`(select q.org_id, case when q.entry_id ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then q.entry_id::uuid end as id, coalesce(q.content #>> '{name,en}', q.content #>> '{name,de}', q.content #>> '{name,fr}') as name from quality_entries q)`,
    name: tx.fragment`t.name`,
    project: tx.fragment`null::uuid`,
  }),
  // a standard is a file of Knowledge, for those who may open it
  design_standard: (tx) => ({
    from: tx.fragment`design_standards`,
    name: tx.fragment`(select f.name from knowledge_files f where f.org_id = t.org_id and f.id = t.file_id and f.status <> 'deleted')`,
    project: tx.fragment`null::uuid`,
  }),
}

/** What belongs to no project, or may belong to none: then everybody in the organisation knows of it. For anything else a row without a project is one that the reader may not see. */
const OF_THE_ORGANISATION: ReadonlySet<string> = new Set([
  'knowledge_connection', 'knowledge_label', 'own_topic', 'repository_template', 'publish_target', 'tracker_mapping_set', 'approval_template', 'library_skill', 'repository', 'quality_entry', 'design_standard', 'knowledge_file', 'knowledge_folder', 'knowledge_source', 'knowledge_deletion', 'spec_term',
])

/** What has a name in the log, by the `target_type` of an entry. Some entries have another word for the same thing, and are found by its number. */
export const NAMED_IN_SPECS: Readonly<Record<string, (tx: OrgTx, projectId: string) => Named>> = { ...NAMED, ...BESIDE }
export const KINDS_OF_SPECS: readonly string[] = Object.keys(NAMED_IN_SPECS)

const NAME_CHARS = 500

/** The role of a service token that reads the log: it counts with that, whoever made it and whether or not they are still here. Left out for a person, of whom the database knows what they may. */
export type OfAToken = Who | undefined

/**
 * The projects that the reader may open, private areas of theirs among them: `combineRoles` of specs/authz.ts says the same of one project. Nobody in particular opens those of everybody.
 * A role on a part of a project counts on the pages that are made for it (specs/areas/), and not here: the log names nothing of that project to them.
 */
export const openProjects = (tx: OrgTx, token?: OfAToken): SqlFragment => tx.fragment`
  select p.id from spec_projects p where p.org_id = ${tx.orgId} and (p.visibility = 'organisation' or p.kind in ('org_knowledge', 'private')
    or exists (select 1 from spec_project_members pm where pm.org_id = p.org_id and pm.project_id = p.id and pm.user_id = ${READER(tx)})
    or ${token ? tx.fragment`${memberAllows(token, 'specs.manage')}::boolean` : tx.fragment`exists (select 1 from memberships m where m.org_id = p.org_id and m.user_id = ${READER(tx)} and ${memberMay(tx, 'specs.manage')})`})`

/** What the things of Specs are called now: those with these ids, or all that the reader may see. What is in the bin has its name, and is gone. */
export function calledInSpecs(tx: OrgTx, ids: readonly string[] | null, token?: OfAToken): SqlFragment {
  let all: SqlFragment | null = null
  for (const kind of KINDS_OF_SPECS) {
    const { from, name, number, isGone, only, project } = NAMED_IN_SPECS[kind]!(tx, '')
    const before = number && BEFORE_NUMBER[kind] !== undefined ? tx.fragment`${BEFORE_NUMBER[kind]} || ${number} || ' ' || ` : tx.fragment``
    const one = tx.fragment`
      select t.id, left(${before}${name}, ${NAME_CHARS}) as name, ${isGone ?? tx.fragment`false`} as is_gone, ${project ?? tx.fragment`t.project_id`} as project_id, ${OF_THE_ORGANISATION.has(kind)} as is_for_all, ${kind}::text as kind
      from ${from} t where t.org_id = ${tx.orgId}${ids === null ? tx.fragment`` : tx.fragment` and t.id = any(${`{${ids.join(',')}}`}::uuid[])`} and ${only ?? tx.fragment`true`}`
    all = all ? tx.fragment`${all} union all ${one}` : one
  }
  return tx.fragment`select s.id, s.name, s.is_gone, s.project_id, s.kind from (${all!}) s where s.project_id in (${openProjects(tx, token)}) or s.project_id is null and s.is_for_all`
}

/** Of these rows the ones of Knowledge that the reader is not told of, although they read the row: a folder below a page that is closed to them, and what was deleted there. */
export async function untoldInSpecs(tx: OrgTx, rows: ReadonlyArray<{ id: string; kind: string | null; projectId: string | null }>): Promise<Set<string>> {
  const untold = new Set<string>()
  const folders = rows.filter(({ kind }) => kind === 'knowledge_folder')
  for (const projectId of new Set(folders.map((row) => row.projectId))) {
    const hidden = await hiddenFolders(tx, projectId)
    for (const { id, projectId: of } of folders) if (of === projectId && hidden.has(id)) untold.add(id)
  }
  for (const id of await untoldDeletions(tx, rows.filter(({ kind }) => kind === 'knowledge_deletion').map(({ id }) => id))) untold.add(id)
  return untold
}
