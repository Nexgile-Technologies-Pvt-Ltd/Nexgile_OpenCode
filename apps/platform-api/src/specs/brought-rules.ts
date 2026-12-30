/**
 * DPH-1: the criteria that a change brought to the page of its feature (finished-requirements.ts) belong to the criteria of
 * the change from the moment the text of the feature has them: each gets a link with its own (`spec_rule_changes`, as a person
 * makes one with **Changes this rule**), live since the change was finished. So the connection map leads from the one to the
 * other, and the next finish of the change knows what is there.
 */
import type { OrgTx } from '@nexgile/db'
import type { SuggestionSourceRef } from '@nexgile/platform-client'
import { requirementsOfChange } from '@nexgile/spec-model/change-requirements'
import { ruleKey, type FeatureRuleKind } from '@nexgile/spec-model/feature-rules'
import { parseStableCriterionId } from '@nexgile/spec-model/requirement-ids'
import { criterionWords } from './rule-change-rows.ts'

/** A rule of the page as it is read now. */
export interface ReadRule {
  id: string
  ref: string | null
  text: string
  kind: FeatureRuleKind
  requirementId: string | null
}

/** Links the rules that came, or were said anew (`changed`), with the criteria of the changes that brought them. */
export async function linkBroughtRequirements(tx: OrgTx, doc: { id: string; projectId: string }, rules: readonly ReadRule[], changed: ReadonlySet<string>, at: Date): Promise<void> {
  const titles = new Map(rules.flatMap((r) => (r.kind === 'requirement' && r.ref ? [[r.ref, r] as const] : [])))
  if (titles.size === 0 || !rules.some((r) => r.kind !== 'rule' && changed.has(r.id))) return
  // the text says it, so it was accepted, also when that is not written down yet
  const brought = await tx.named('specs.brought_rules.suggestions')<{ specId: string; author: string | null; requirements: NonNullable<SuggestionSourceRef['requirements']> }>`
    select g.source_ref->>'finishedSpecId' as "specId", g.author_user_id as author, g.source_ref->'requirements' as requirements from spec_suggestions g
    where g.org_id = ${tx.orgId} and g.document_id = ${doc.id} and g.status in ('pending', 'accepted') and g.source = 'automation' and g.source_ref ? 'finishedSpecId'
    order by g.created_at desc, g.id desc`
  if (brought.length === 0) return
  const seen = new Set<string>()
  const links: Array<{ id: string; spec_id: string; criterion_id: string; criterion_text: string; rule_id: string; created_by: string | null }> = []
  const live = new Map<string, string[]>()
  const own = new Map<string, ReturnType<typeof requirementsOfChange>>()
  for (const { specId, author, requirements } of brought) {
    for (const { id, ref } of requirements) {
      const title = titles.get(ref)
      if (!title || seen.has(`${specId} ${id}`)) continue
      seen.add(`${specId} ${id}`)
      const criteria = rules.filter((r) => r.requirementId === title.id && changed.has(r.id))
      if (criteria.length === 0 && !changed.has(title.id)) continue
      if (!own.has(specId)) {
        const [spec] = await tx.named('specs.brought_rules.change')<{ markdown: string }>`
          select d.markdown from spec_documents d join specs s on s.org_id = d.org_id and s.id = d.spec_id and s.deleted_at is null
          where d.org_id = ${tx.orgId} and d.spec_id = ${specId} and d.kind = 'requirements' and d.deleted_at is null`
        own.set(specId, spec ? requirementsOfChange(spec.markdown) : [])
      }
      const from = own.get(specId)!.find((r) => r.id === id)
      const said = new Map(from?.criteria.map((c) => [ruleKey(c.text), c]) ?? [])
      const numbered = new Map(from?.criteria.map((c) => [c.number, c]) ?? [])
      const came = changed.has(title.id) ? [title.id] : []
      for (const rule of criteria) {
        const criterion = said.get(ruleKey(rule.text)) ?? numbered.get((rule.ref && parseStableCriterionId(rule.ref)?.item) || 0)
        if (!criterion) continue
        came.push(rule.id)
        // the second of two criteria with one number cannot be named
        if (!criterion.id.includes('~')) links.push({ id: Bun.randomUUIDv7(), spec_id: specId, criterion_id: criterion.id, criterion_text: criterionWords(criterion.text), rule_id: rule.id, created_by: author })
      }
      live.set(specId, [...(live.get(specId) ?? []), ...came])
    }
  }
  if (links.length > 0) {
    await tx.named('specs.brought_rules.link')`
      insert into spec_rule_changes (id, org_id, project_id, spec_id, criterion_id, criterion_text, rule_id, action, status, landed_at, source, source_ref, created_by, created_at, updated_at)
      select w.id, ${tx.orgId}, ${doc.projectId}, w.spec_id, w.criterion_id, w.criterion_text, w.rule_id, 'change', 'active', case when s.finished_at is not null then ${at}::timestamptz end, 'automation', 'finished', w.created_by, ${at}, ${at}
      from jsonb_to_recordset(${links}::jsonb) as w(id uuid, spec_id uuid, criterion_id text, criterion_text text, rule_id uuid, created_by uuid)
      join specs s on s.org_id = ${tx.orgId} and s.id = w.spec_id
      on conflict (org_id, spec_id, criterion_id, rule_id) where criterion_gone_at is null do nothing`
    // a rule that the same criterion replaces, whose line went before this one came
    await tx.named('specs.brought_rules.heirs')`
      update feature_rules old set replaced_by = w.rule_id, updated_at = ${at}
      from jsonb_to_recordset(${links}::jsonb) as w(spec_id uuid, criterion_id text, rule_id uuid)
      join spec_rule_changes c on c.org_id = ${tx.orgId} and c.spec_id = w.spec_id and c.criterion_id = w.criterion_id and c.action = 'replace' and c.status = 'active' and c.criterion_gone_at is null
      where old.org_id = ${tx.orgId} and old.document_id = ${doc.id} and old.id = c.rule_id and old.retired_at is not null and old.replaced_by is null and old.id <> w.rule_id`
  }
  for (const [specId, ids] of live) {
    if (ids.length === 0) continue
    const came = { ids }
    await tx.named('specs.brought_rules.live')`
      update feature_rules r set live_since = s.finished_at, live_spec_id = s.id from specs s
      where r.org_id = ${tx.orgId} and r.document_id = ${doc.id} and r.id = any(array(select x::uuid from jsonb_array_elements_text(${came}::jsonb->'ids') x)) and s.org_id = r.org_id and s.id = ${specId} and s.finished_at is not null`
  }
}
