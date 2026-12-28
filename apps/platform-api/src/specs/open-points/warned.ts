/**
 * IMP-7: which oddities the person or the agent who changes code is told of (docs/specs/oddities.md, Who is warned): those
 * a person accepted, kept, to be fixed or not decided yet. Not a candidate that nobody looked at, one that was dismissed,
 * or a fix that is done. The impact report asks by the files that are touched, a work item by the files it names.
 *
 * A place counts by its file. Both kinds follow their code through pushes: an oddity's by oddity-follow.ts, a rule's as evidence.
 * A place that a push took away warns of nothing.
 */
import type { OrgTx } from '@nexgile/db'
import { ODDITY_KINDS, type OpenPoint } from '@nexgile/platform-client'
import { RULES } from '../rule-certainty.ts'
import { pointRows, rulesFor, type OpenPointRow } from './store.ts'

export interface WarnedPlace {
  pointId: string
  gitRepositoryId: string | null
  repository: string
  path: string
  /** Null for the whole file. */
  lineFrom: number | null
  lineTo: number | null
  /** A push took it away: the lines, or the file (MAP-5). */
  isGone: boolean
}

/** The places of oddities in these files, in every project that is connected to their repository. */
export async function placesInFiles(tx: OrgTx, files: ReadonlyArray<{ repository: string; path: string }>): Promise<WarnedPlace[]> {
  if (files.length === 0) return []
  return tx.named('specs.oddities.in_files')<WarnedPlace>`
    select x.point_id as "pointId", c.git_repository_id as "gitRepositoryId", x.repository, x.path, x.line_from as "lineFrom", x.line_to as "lineTo", false as "isGone"
    from jsonb_to_recordset((${{ files }}::jsonb) -> 'files') as g(repository uuid, path text)
      join spec_project_repositories c on c.org_id = ${tx.orgId} and c.git_repository_id = g.repository
      join open_point_code x on x.org_id = c.org_id and x.repository_id = c.id and x.path = g.path and x.gone_at is null
      join open_points p on p.org_id = x.org_id and p.id = x.point_id and p.state in ('open', 'decided')
    order by x.point_id, x.position`
}

/** Every place of the oddities and the rules that look wrong of a project, and of other projects in the repositories it is connected to; also those that are gone. */
export async function placesAround(tx: OrgTx, projectId: string): Promise<WarnedPlace[]> {
  const mine = tx.fragment`(select git_repository_id from spec_project_repositories where org_id = ${tx.orgId} and project_id = ${projectId})`
  const own = await tx.named('specs.oddities.around')<WarnedPlace>`
    select x.point_id as "pointId", c.git_repository_id as "gitRepositoryId", x.repository, x.path, x.line_from as "lineFrom", x.line_to as "lineTo", x.gone_at is not null as "isGone"
    from open_points p join open_point_code x on x.org_id = p.org_id and x.point_id = p.id left join spec_project_repositories c on c.org_id = x.org_id and c.id = x.repository_id
    where p.org_id = ${tx.orgId} and p.kind = 'oddity' and p.state in ('open', 'decided') and (p.project_id = ${projectId} or c.git_repository_id in ${mine})
    order by p.id, x.position`
  const rules = await tx.named('specs.oddities.around_rules')<WarnedPlace>`
    with about as (
      select p.id, p.rule_id, p.project_id, f.document_id from open_points p join feature_rules f on f.org_id = p.org_id and f.id = p.rule_id and f.gone_at is null
      where p.org_id = ${tx.orgId} and p.kind = 'behaviour' and p.state in ('open', 'decided')
        and (p.project_id = ${projectId} or exists (select 1 from spec_project_repositories o where o.org_id = p.org_id and o.project_id = p.project_id and o.git_repository_id in ${mine}))
    )
    select a.id as "pointId", c.git_repository_id as "gitRepositoryId", x.repository, coalesce(x.now_path, x.path) as path, coalesce(x.now_line_from, x.line_from) as "lineFrom", coalesce(x.now_line_to, x.line_to) as "lineTo", x.state = 'gone' as "isGone"
    from about a join (${RULES(tx, tx.fragment`f.document_id in (select document_id from about)`)}) r on r.id = a.rule_id
      join requirement_sources s on s.org_id = ${tx.orgId} and s.document_id = r.document_id and s.anchor = r.anchor and s.kind = 'code' and s.removed_at is null and s.activated_at is not null and s.anchor_gone_at is null
      join requirement_source_code x on x.org_id = s.org_id and x.source_id = s.id and x.state in ('unchecked', 'checked', 'changed', 'gone')
      left join spec_project_repositories c on c.org_id = x.org_id and c.id = x.repository_id
    where a.project_id = ${projectId} or c.git_repository_id in ${mine}
    order by a.id, s.created_at, s.id`
  return [...own, ...rules]
}

export type Warned = OpenPointRow & Pick<OpenPoint, 'fix'>

/**
 * The points to tell of, among these and the newest about each of these rules: accepted, and not a fix that is done.
 */
export async function warnedOf(tx: OrgTx, which: { ids: readonly string[]; ruleIds: readonly string[] }): Promise<Warned[]> {
  if (which.ids.length === 0 && which.ruleIds.length === 0) return []
  const given = { ids: [...new Set(which.ids)], rules: [...new Set(which.ruleIds)], kinds: [...ODDITY_KINDS] }
  const rows = await pointRows(
    tx,
    tx.fragment`p.state in ('open', 'decided') and p.kind = any(array(select value from jsonb_array_elements_text((${given}::jsonb) -> 'kinds')))
      and (p.id = any(array(select value::uuid from jsonb_array_elements_text((${given}::jsonb) -> 'ids'))) or p.rule_id = any(array(select value::uuid from jsonb_array_elements_text((${given}::jsonb) -> 'rules'))))
      and (p.rule_id is null or not exists (select 1 from open_points n where n.org_id = p.org_id and n.rule_id = p.rule_id and n.number > p.number and n.project_id = p.project_id and n.state in ('open', 'decided')))`,
  )
  const about = await rulesFor(tx, rows)
  return rows.flatMap((r) => {
    const fix = about.get(r.id)?.fix ?? null
    return fix?.stage === 'done' ? [] : [{ ...r, fix }]
  })
}
