/**
 * RUL-1: the letters in the ids of a feature's rules (`RO` in `REQ-RO-001`): which ones the other documents of a project
 * have, and the ones a new page starts with. Only reads; the numbers and what is taken are written in `rule-ids.ts`,
 * which knows the editor's documents too, and what makes a document must not need those.
 */
import type { OrgTx } from '@nexgile/db'
import type { SpecLanguage } from '@nexgile/spec-model/ears-languages'
import { rulePrefixFor } from '@nexgile/spec-model/feature-rule-ids'

export interface NumberedDocument {
  projectId: string
  /** Null for a document that does not exist yet (a proposal). */
  documentId: string | null
  title: string
}

/** Every prefix that another document of the project uses, or took. */
export async function prefixesOfOthers(tx: OrgTx, doc: NumberedDocument): Promise<Set<string>> {
  const rows = await tx.named('specs.rule_ids.prefixes')<{ prefix: string }>`
    select p.prefix from feature_rule_prefixes p where p.org_id = ${tx.orgId} and p.project_id = ${doc.projectId} and p.document_id is distinct from ${doc.documentId}::uuid
    union
    select distinct m[1] from spec_documents d cross join lateral regexp_matches(upper(d.markdown), '(?:^|[^A-Z0-9-])REQ-([A-Z][A-Z0-9-]*)-[0-9]{1,6}(?![A-Z0-9-])', 'g') as m
    where d.org_id = ${tx.orgId} and d.project_id = ${doc.projectId} and d.id is distinct from ${doc.documentId}::uuid and d.kind in ('feature', 'requirements', 'bugfix') and strpos(upper(d.markdown), 'REQ-') > 0`
  return new Set(rows.map((r) => r.prefix))
}

/**
 * DPH-2: the letters for the ids of a feature that is made now (`RO`, or `RO2` while another has them), with the small
 * words of `language` left out. They are its own once its page holds an id with them: the caller has the project locked.
 */
export async function freeRulePrefix(tx: OrgTx, doc: NumberedDocument, language: SpecLanguage): Promise<string> {
  const others = await prefixesOfOthers(tx, doc)
  return rulePrefixFor({ title: doc.title, ids: [], taken: (p) => others.has(p), language })
}
