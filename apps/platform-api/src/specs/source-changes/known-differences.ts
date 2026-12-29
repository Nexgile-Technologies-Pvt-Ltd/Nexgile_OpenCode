/**
 * QAL-2: the difference that is known between a place and the lines of code that a source of it names (docs/specs/sources.md): nobody has
 * said yet which side is right, or somebody said that the code is wrong. These lines, as they are now, are no proof of the text.
 */
import type { OrgTx } from '@nexgile/db'
import type { RequirementSource } from '@nexgile/platform-client'

export type KnownDifference = NonNullable<RequirementSource['difference']>

/** By the source. Of several the one whose code is wrong, then the newest. */
export async function knownDifferences(tx: OrgTx, sourceIds: readonly string[]): Promise<Map<string, KnownDifference>> {
  if (sourceIds.length === 0) return new Map()
  const rows = await tx.named('specs.sources.known_differences')<{ id: string } & KnownDifference>`
    select distinct on (s.id) s.id, d.number, d.state
    from requirement_sources s
      join requirement_source_code c on c.org_id = s.org_id and c.source_id = s.id and c.state <> 'gone'
      join spec_project_repositories r on r.org_id = c.org_id and r.id = c.repository_id
      join drift_difference_places x on x.org_id = s.org_id and x.document_id = s.document_id and x.anchor = s.anchor and x.gone_at is null
      join drift_differences d on d.org_id = x.org_id and d.id = x.difference_id and d.state in ('open', 'asked', 'code_wrong') and not d.before_merge
      join drift_difference_places y on y.org_id = d.org_id and y.difference_id = d.id and y.kind = 'code' and y.gone_at is null and y.repository_id = r.git_repository_id
        and y.path = coalesce(c.now_path, c.path) and y.line_from <= coalesce(c.now_line_to, c.line_to) and y.line_to >= coalesce(c.now_line_from, c.line_from)
    where s.org_id = ${tx.orgId} and s.id = any(${`{${sourceIds.join(',')}}`}::uuid[]) and s.anchor_gone_at is null
    order by s.id, d.state = 'code_wrong' desc, d.number desc`
  return new Map(rows.map(({ id, ...difference }) => [id, difference]))
}
