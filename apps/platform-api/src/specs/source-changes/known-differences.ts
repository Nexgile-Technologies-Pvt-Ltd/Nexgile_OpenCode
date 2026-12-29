/**
 * QAL-2: the difference that is known between a place and the lines of code that a source of it names (docs/specs/sources.md): nobody has
 * said yet which side is right, or somebody said that the code is wrong. These lines, as they are now, are no proof of the text.
 *
 * Once somebody said which side is wrong, the source waits for nobody (`isDecided`): the code gets another change, or the text gets other
 * words. When the answer is taken back it waits again, and when the code is changed it waits for its new lines.
 */
import type { OrgTx } from '@nexgile/db'
import type { RequirementSource } from '@nexgile/platform-client'
import { knownDifferencesShown } from './switch.ts'

export type KnownDifference = NonNullable<RequirementSource['difference']>

/** What is known of the source `r` of a statement: the differences of the default branch between its place and the lines that it names. More conditions may follow. */
export const DIFFERENCES_OF_SOURCE = (tx: OrgTx) => tx.fragment`
    select kd.id, kd.number, kd.state, ky.line_from, ky.line_to from requirement_source_code kc
      join spec_project_repositories kr on kr.org_id = kc.org_id and kr.id = kc.repository_id
      join drift_difference_places kx on kx.org_id = kc.org_id and kx.document_id = r.document_id and kx.anchor = r.anchor and kx.gone_at is null
      join drift_differences kd on kd.org_id = kx.org_id and kd.id = kx.difference_id and not kd.before_merge
      join drift_difference_places ky on ky.org_id = kd.org_id and ky.difference_id = kd.id and ky.kind = 'code' and ky.gone_at is null and ky.repository_id = kr.git_repository_id
        and ky.path = coalesce(kc.now_path, kc.path) and ky.line_from <= coalesce(kc.now_line_to, kc.line_to) and ky.line_to >= coalesce(kc.now_line_from, kc.line_from)
    where kc.org_id = r.org_id and kc.source_id = r.id`

/** By the source. Of several the one whose code is wrong, then the newest. */
export async function knownDifferences(tx: OrgTx, sourceIds: readonly string[]): Promise<Map<string, KnownDifference>> {
  if (sourceIds.length === 0) return new Map()
  const rows = await tx.named('specs.sources.known_differences')<{ id: string } & KnownDifference>`
    select distinct on (r.id) r.id, k.number, k.state
    from requirement_sources r cross join lateral (${DIFFERENCES_OF_SOURCE(tx)} and kc.state <> 'gone' and kd.state in ('open', 'asked', 'code_wrong')) k
    where r.org_id = ${tx.orgId} and r.id = any(${`{${sourceIds.join(',')}}`}::uuid[]) and r.anchor_gone_at is null
    order by r.id, k.state = 'code_wrong' desc, k.number desc`
  return new Map(rows.map(({ id, ...difference }) => [id, difference]))
}

/** Whether somebody said already what becomes of the lines that a push changed below the source `r`: "The code is wrong", or "The text is". */
export const isDecided = (tx: OrgTx) =>
  knownDifferencesShown(tx.orgId) ? tx.fragment`(r.kind = 'code' and exists (${DIFFERENCES_OF_SOURCE(tx)} and kc.state = 'changed' and kd.state in ('code_wrong', 'text_wrong')))` : tx.fragment`false`
