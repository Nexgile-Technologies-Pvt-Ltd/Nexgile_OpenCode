/**
 * QAL-2: the difference that is known between a place and the lines of code that a source of it names (docs/specs/sources.md): nobody has
 * said yet which side is right, or somebody said that the code is wrong. These lines, as they are now, are no proof of the text.
 *
 * Once somebody said which side is wrong, the source waits for nobody (`isDecided`): the code gets another change, or the text gets other
 * words. When the answer is taken back it waits again, and when the code is changed it waits for its new lines.
 */
import type { OrgTx } from '@nexgile/db'
import type { FeatureRuleCodeWrong, RequirementSource } from '@nexgile/platform-client'
import { sidesAgree } from '@nexgile/spec-model/differences'
import { deciderName } from '../decider-names.ts'
import { RULES } from '../rule-certainty.ts'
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

interface WrongRow {
  ruleId: string
  number: number
  item: string | null
  byName: string | null
  at: Date | null
  says: string | null
  value: string | null
  /** Another place of the difference is the one that is right. */
  right: { says: string | null; value: string | null } | null
}

/**
 * The rules of a feature whose code a person said is wrong, by the rule's id, until the code changed: the newest difference of each. A
 * place that says something else than the side that is right has to change itself, so its rule is not among them; nor is one whose lines of
 * code are all gone.
 */
export async function codeWrongOfRules(tx: OrgTx, documentId: string): Promise<Map<string, FeatureRuleCodeWrong>> {
  const rows = await tx.named('specs.feature_rules.code_wrong')<WrongRow>`
    select r.id as "ruleId", d.number, p.key || '-' || i.number as item, ${deciderName(tx, tx.fragment`u.display_name`, tx.fragment`d.decided_by`)} as "byName", d.decided_at as at,
           x.says, x.value, case when y.position is null or y.position = x.position then null else jsonb_build_object('says', y.says, 'value', y.value) end as right
    from (${RULES(tx, tx.fragment`f.document_id = ${documentId}`)}) r
      join drift_difference_places x on x.org_id = ${tx.orgId} and x.document_id = r.document_id and x.anchor = r.anchor and x.gone_at is null
      join drift_differences d on d.org_id = x.org_id and d.id = x.difference_id and d.state = 'code_wrong' and not d.before_merge
      left join drift_difference_places y on y.org_id = d.org_id and y.difference_id = d.id and y.position = d.right_position and y.gone_at is null
      left join work_items i on i.org_id = d.org_id and i.id = d.work_item_id left join spec_projects p on p.org_id = i.org_id and p.id = i.project_id
      left join users u on u.id = d.decided_by
    where not coalesce((select bool_and(c.gone_at is not null) from drift_difference_places c where c.org_id = d.org_id and c.difference_id = d.id and c.kind = 'code'), false)
    order by r.id, d.number desc`
  const out = new Map<string, FeatureRuleCodeWrong>()
  for (const r of rows) {
    if (out.has(r.ruleId) || (r.right !== null && sidesAgree([r.right, r]) === false)) continue
    out.set(r.ruleId, { difference: r.number, item: r.item, byName: r.byName, at: r.at === null ? null : new Date(r.at).toISOString() })
  }
  return out
}
