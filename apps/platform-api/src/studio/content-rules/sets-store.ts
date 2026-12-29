/** What the page and the report about the ready sets for laws read from the database (SAF-8). The policies leave out what is shut to the reader. */
import type { OrgTx } from '@nexgile/db'
import type { StudioRuleProofs } from '@nexgile/platform-client'

export interface AreaProofsRow {
  runtimeId: string
  area: string
  proofs: StudioRuleProofs
}
/** Of the areas that told what their record holds. */
export const proofsOfAreas = (tx: OrgTx): Promise<AreaProofsRow[]> =>
  tx.named('studio.rule_sets.proofs')<AreaProofsRow>`select runtime_id as "runtimeId", area, proofs from studio_runtime_areas where org_id = ${tx.orgId} and proofs is not null`

export interface ProjectGroupsRow {
  id: string
  title: string
  version: string
  /** What each test that compares groups came to, from the numbers of the report with which the release was approved (../trend). */
  verdicts: string[]
}
/** The newest release for real work of each project. */
export const groupsOfProjects = (tx: OrgTx, limit: number): Promise<ProjectGroupsRow[]> =>
  tx.named('studio.rule_sets.projects')<ProjectGroupsRow>`
    select n.id, n.title, n.version, coalesce(t.numbers->'fairness', '[]'::jsonb) as verdicts
    from (select distinct on (r.project_id) r.project_id as id, p.title, r.version, r.report_id
      from studio_releases r join studio_projects p on p.org_id = r.org_id and p.id = r.project_id and p.deleted_at is null
      where r.org_id = ${tx.orgId} and r.state = 'published' and not r.for_tests order by r.project_id, r.published_at desc, r.id desc) n
      left join studio_test_numbers t on t.org_id = ${tx.orgId} and t.id = n.report_id
    order by n.title, n.id limit ${limit}`
