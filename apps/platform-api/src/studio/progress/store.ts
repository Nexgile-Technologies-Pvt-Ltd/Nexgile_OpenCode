/** What is there of a project, in numbers (docs/agents/projects.md, "The five steps"). What follows from it is in service.ts. */
import type { OrgTx } from '@nexgile/db'
import type { StudioReleaseState } from '@nexgile/platform-client'
import { uuidList } from '../lists.ts'

export interface ProgressRow {
  id: string
  title: string
  version: number
  updatedAt: Date
  createdBy: string | null
  createdByName: string | null
  updatedBy: string | null
  updatedByName: string | null
  /** Agents and workflows in the newest version. */
  parts: number
  /** Entries of the business map in the newest version. */
  entries: number
  /** Those of them that somebody approved for what their files say now. */
  approved: number
  /** Drafts of the map that wait outside the package. */
  waiting: number
  tries: number
}

/** The project with this id, or the ones that changed last. None that is deleted. */
export function progressRows(tx: OrgTx, { project, limit }: { project: string | null; limit: number }): Promise<ProgressRow[]> {
  // The map takes a new version over when somebody looks at it. A file that changed since then says something that nobody approved.
  return tx.named('studio.progress.projects')<ProgressRow>`
    with chosen as (
      select p.id, p.title, p.version, p.updated_at, p.created_by from studio_projects p
      where p.org_id = ${tx.orgId} and p.deleted_at is null and case when ${project === null} then p.branch_of is null else p.id = ${project}::uuid end order by p.updated_at desc, p.id limit ${limit}
    )
    select p.id, p.title, p.version, p.updated_at as "updatedAt", p.created_by as "createdBy", c.display_name as "createdByName", v.created_by as "updatedBy", u.display_name as "updatedByName",
      f.parts, f.entries, e.approved, e.waiting, t.tries
    from chosen p join studio_versions v on v.org_id = ${tx.orgId} and v.project_id = p.id and v.version = p.version
      left join users c on c.id = p.created_by left join users u on u.id = v.created_by
      cross join lateral (
        select count(*) filter (where f.path like 'agents/%.yaml' or f.path like 'workflows/%.yaml')::int as parts, count(*) filter (where f.path like 'ontology/%/%.yaml')::int as entries
        from studio_files f where f.org_id = ${tx.orgId} and f.project_id = p.id and f.to_version is null) f
      cross join lateral (
        select count(*) filter (where e.in_package and e.state = 'approved' and exists (
            select 1 from studio_maps m join studio_files f on f.org_id = m.org_id and f.project_id = m.project_id and f.to_version is null and f.from_version <= m.version
            where m.org_id = e.org_id and m.project_id = e.project_id and f.path = 'ontology/' || e.kind || 's/' || e.entry_id || '.yaml')
            -- a decision table counts when each of its variants is approved too: they stand in one file
            and not exists (select 1 from studio_map_entries x where e.kind = 'rule' and x.org_id = e.org_id and x.project_id = e.project_id and x.kind = 'variant' and split_part(x.entry_id, '.', 1) = e.entry_id
              and x.in_package and x.state <> 'approved'))::int as approved,
          count(*) filter (where not e.in_package and e.state <> 'removed' and e.kind <> 'variant')::int as waiting
        from studio_map_entries e where e.org_id = ${tx.orgId} and e.project_id = p.id) e
      cross join lateral (select count(*)::int as tries from studio_tries t where t.org_id = ${tx.orgId} and t.project_id = p.id and t.ended = 'done') t
    order by p.updated_at desc, p.id`
}

export async function countProjects(tx: OrgTx): Promise<number> {
  const [row] = await tx.named('studio.progress.count')<{ n: number }>`select count(*)::int as n from studio_projects where org_id = ${tx.orgId} and branch_of is null and deleted_at is null`
  return row!.n
}

export interface ReleaseOfProject {
  projectId: string
  id: string
  version: string
  state: Extract<StudioReleaseState, 'asked' | 'approved' | 'published'>
  digest: string
}

/** Of each project the open request for the real work (one that only signs a published version again is none), and the last release that nobody took back: the open one first. */
export function releasesOf(tx: OrgTx, projects: readonly string[]): Promise<ReleaseOfProject[]> {
  return tx.named('studio.progress.releases')<ReleaseOfProject>`
    select distinct on (r.project_id, r.state = 'published') r.project_id as "projectId", r.id, r.version, r.state, r.digest from studio_releases r
    where r.org_id = ${tx.orgId} and r.project_id = any(${uuidList(tx, projects)}) and not r.for_tests and (r.state = 'published' or (r.state in ('asked', 'approved') and r.again_of is null))
    order by r.project_id, r.state = 'published', r.published_at desc nulls last, r.id desc`
}

/** Every release with one of these projects that a Runtime can have now, by its digest. */
export function digestsOf(tx: OrgTx, projects: readonly string[]): Promise<Array<{ projectId: string; digest: string }>> {
  return tx.named('studio.progress.digests')<{ projectId: string; digest: string }>`
    select distinct r.project_id as "projectId", r.digest from studio_releases r
    where r.org_id = ${tx.orgId} and r.project_id = any(${uuidList(tx, projects)}) and r.state in ('published', 'taken_back')`
}

/** The id of the newest report about these files. */
export async function newestReportId(tx: OrgTx, projectId: string, digest: string): Promise<string | null> {
  const [row] = await tx.named('studio.progress.report')<{ id: string }>`
    select id from studio_test_reports where org_id = ${tx.orgId} and project_id = ${projectId} and digest = ${digest} order by id desc limit 1`
  return row?.id ?? null
}

export interface ReportResult {
  result: string | null
  /** When its first test ran, with every model there. */
  testedAt: string | null
  /** It counts for so many days. Null: for ever. */
  days: number | null
}

/** What a report says in short. The database reads it, so that no 10 MB come here. */
export async function resultOf(tx: OrgTx, id: string): Promise<ReportResult> {
  const [row] = await tx.named('studio.progress.report_result')<ReportResult>`
    select j->>'result' as result, (j->'rules'->>'max_age_days')::int as days,
      (select part->>'first_run_at' from json_array_elements(j->'parts') part where part->>'reserve_for' is null limit 1) as "testedAt"
    from (select convert_from(report, 'UTF8')::json as j from studio_test_reports where org_id = ${tx.orgId} and id = ${id}) as one`
  return row ?? { result: null, testedAt: null, days: null }
}
