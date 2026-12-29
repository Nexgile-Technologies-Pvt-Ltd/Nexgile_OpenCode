/**
 * QAL-2: the difference that is known between a rule and the lines of code it rests on, for whoever reads the rule's sources. The lines
 * are no proof of the rule then, so nobody says of them that the rule is "still right" (`specs/requirement-sources.ts`).
 *
 * It is one of the project's differences that is not settled (nobody decided, or what somebody said is wrong was not changed yet) with
 * the rule on one side and, on the other, code in the same file that stands in these lines or is written in them. One of a pull request that is
 * not merged says nothing of the default branch.
 */
import type { OrgTx } from '@nexgile/db'
import { UNSETTLED_DIFFERENCE_STATES, type SourceDifference } from '@nexgile/platform-client'
import { uuidArray } from '../../modules/storage/lifecycle.ts'
import { seesAllSql, textArray } from './store.ts'

type Fragment = ReturnType<OrgTx['fragment']>

/**
 * Whether the difference `d` is about the source `r` of a rule and its lines `k`, for a statement that has the three. Somebody with a role
 * on a part of the project sees no side that is code: for them any difference of the rule with the code counts.
 */
const isAbout = (tx: OrgTx, r: Fragment, k: Fragment): Fragment => tx.fragment`(d.project_id = ${r}.project_id and not d.before_merge and 'code' = any(d.sides)
    and exists (select 1 from drift_difference_places x where x.org_id = d.org_id and x.difference_id = d.id and x.document_id = ${r}.document_id and x.anchor = ${r}.anchor and x.gone_at is null)
    and (not ${seesAllSql(tx)} or exists (
      select 1 from drift_difference_places y join spec_project_repositories yc on yc.org_id = y.org_id and yc.id = ${k}.repository_id and yc.git_repository_id = y.repository_id
      where y.org_id = d.org_id and y.difference_id = d.id and y.kind = 'code' and y.gone_at is null and y.path in (${k}.path, coalesce(${k}.now_path, ${k}.path))
        and ((y.line_from <= coalesce(${k}.now_line_to, ${k}.line_to) and y.line_to >= coalesce(${k}.now_line_from, ${k}.line_from)) or strpos(coalesce(${k}.now_lines, ${k}.lines, ''), nullif(btrim(y.says), '')) > 0))))`

/**
 * Whether somebody said already which side is wrong, of the source `r` with its lines `k`: it is looked at, and waits for the change. The
 * difference is opened again when that does not come (`states.ts`), and the source waits for a person again with it.
 */
export const isAnsweredSql = (tx: OrgTx, r: Fragment, k: Fragment): Fragment =>
  tx.fragment`exists (select 1 from drift_differences d where d.org_id = ${r}.org_id and d.state in ('code_wrong', 'text_wrong') and ${isAbout(tx, r, k)})`

/** By source, for sources of the kind `code`; the first one that was found, when there are several. */
export async function differencesOfSources(tx: OrgTx, sourceIds: readonly string[]): Promise<Map<string, SourceDifference>> {
  if (sourceIds.length === 0) return new Map()
  const rows = await tx.named('drift.differences.of_sources')<{ sourceId: string } & SourceDifference>`
    select distinct on (r.id) r.id as "sourceId", p.key as "projectKey", d.number, d.question, d.state
    from requirement_sources r
      join requirement_source_code k on k.org_id = r.org_id and k.source_id = r.id
      join drift_differences d on d.org_id = r.org_id and d.state = any(${textArray(tx, UNSETTLED_DIFFERENCE_STATES)}) and ${isAbout(tx, tx.fragment`r`, tx.fragment`k`)}
      join spec_projects p on p.org_id = d.org_id and p.id = d.project_id
    where r.org_id = ${tx.orgId} and r.id = any(${uuidArray(sourceIds)}::uuid[])
    order by r.id, d.number`
  return new Map(rows.map(({ sourceId, ...difference }) => [sourceId, difference]))
}
