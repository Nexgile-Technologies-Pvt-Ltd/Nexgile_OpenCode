/** OLD-4: which rules of a feature the old files of the project's comparisons speak of, for the list of its rules. What they say has `about.ts`. */
import type { OrgTx } from '@nexgile/db'
import type { OldSpecDifferenceKind } from '@nexgile/platform-client'
import { uuidArray } from '../work-items/rules.ts'

/**
 * By the rule's id: how an old file differs from it (the newest comparison first), or `same`. A rule that was looked for in no
 * old file with the words it has now is not there. Read as the platform: that there is a difference, and of which kind, is for
 * everybody who reads the feature, and nothing else of the file is read.
 */
export async function handbookOfRules(tx: OrgTx, documentId: string): Promise<Map<string, OldSpecDifferenceKind | 'same'>> {
  const rules = await tx.named('specs.old_specs.rules_here')<{ id: string; textKey: string }>`
    select id, text_key as "textKey" from feature_rules where org_id = ${tx.orgId} and document_id = ${documentId} and gone_at is null`
  if (rules.length === 0) return new Map()
  const ids = uuidArray(rules.map((r) => r.id))
  const words = new Map(rules.map((r) => [r.id, r.textKey]))
  const looked = await tx.named('specs.old_specs.rules_looked')<{ ruleId: string; textKey: string; state: 'same' | 'only_code' }>`
    select rule_id as "ruleId", text_key as "textKey", state from old_spec_rules where org_id = ${tx.orgId} and rule_id = any(${ids}::uuid[]) and state in ('same', 'only_code') order by id`
  const differs = await tx.readFilesAs('platform', () => tx.named('specs.old_specs.rules_differ')<{ ruleId: string; kind: 'value' | 'condition' | 'period' }>`
    select x.rule_id as "ruleId", coalesce(x.difference, 'condition') as kind from old_spec_findings x join old_spec_files o on o.org_id = x.org_id and o.id = x.plan_file_id join knowledge_files f on f.org_id = o.org_id and f.id = o.file_id and f.status <> 'deleted'
    where x.org_id = ${tx.orgId} and x.rule_id = any(${ids}::uuid[]) and x.code_state is distinct from 'found' order by x.id`)
  // a difference says more than that another file has the rule too
  return new Map([
    ...looked.filter((k) => words.get(k.ruleId) === k.textKey).toSorted((a, b) => (a.state === b.state ? 0 : a.state === 'only_code' ? -1 : 1)).map((k) => [k.ruleId, k.state] as const),
    ...differs.map((d) => [d.ruleId, d.kind] as const),
  ])
}
