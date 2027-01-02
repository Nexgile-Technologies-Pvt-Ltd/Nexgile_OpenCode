/**
 * DFT-2: what a pull request's comment and check say of the differences that its checks found (../summary.ts).
 *
 * Only a repository's private page names them. Whoever reads it may be nobody of the project: a line has the difference's
 * number and link, the question in the agent's words, the code of that same repository, and how it stands; never what a document
 * says, who decided or why.
 */
import type { OrgTx } from '@nexgile/db'
import type { DifferenceState } from '@nexgile/platform-client'
import type { DriftCheckRow } from '../store.ts'
import { differenceUrl } from './address.ts'
import type { DifferenceRow } from './store.ts'

/** Differences of one pull request that are read to be shown: a check writes down 20. */
const SHOWN_MAX = 100

export interface ShownDifference {
  number: number
  url: string
  question: string
  state: DifferenceState
  endedWhy: DifferenceRow['endedWhy']
  beforeMerge: boolean
  /** The documents' sides, each once. */
  sides: Array<'requirement' | 'design'>
  /** Its code in the repository of the pull request. */
  code: { path: string; line: number; value: string | null } | null
}

/** The differences that the checks of a pull request found, by number; one that turned out to be another stands as that one. */
export async function differencesOfPullRequest(tx: OrgTx, publicUrl: string, check: Pick<DriftCheckRow, 'projectId' | 'repositoryId' | 'prNumber'>): Promise<ShownDifference[]> {
  const rows = await tx.named('drift.differences.of_comment')<Omit<ShownDifference, 'url' | 'code' | 'sides'> & { slug: string; key: string; sides: string[]; path: string | null; line: number | null; value: string | null }>`
    select distinct on (d.number) d.number, d.question, d.state, d.ended_why as "endedWhy", d.before_merge as "beforeMerge", d.sides, o.slug, p.key, x.path, x.line_from as line, x.value
    from drift_difference_findings f
    join drift_differences found on found.org_id = f.org_id and found.id = f.difference_id
    join drift_differences d on d.org_id = f.org_id and d.id = case when found.same_as is null then found.id else found.same_as end
    join spec_projects p on p.org_id = d.org_id and p.id = d.project_id
    join organizations o on o.id = d.org_id
    left join drift_difference_places x on x.org_id = d.org_id and x.difference_id = d.id and x.kind = 'code' and x.repository_id = ${check.repositoryId}
    where f.org_id = ${tx.orgId} and f.project_id = ${check.projectId} and f.found_by = 'pull_request' and f.repository_id = ${check.repositoryId} and f.pr_number = ${check.prNumber}
    order by d.number, x.position limit ${SHOWN_MAX}`
  return rows.map(({ slug, key, path, line, value, sides, ...d }) => ({
    ...d,
    url: differenceUrl(publicUrl, slug, key, d.number),
    sides: (['requirement', 'design'] as const).filter((s) => sides.includes(s)),
    code: path !== null && line !== null ? { path, line, value } : null,
  }))
}
