/**
 * DBR-7: `test_case_rules` in the SQL of others: when a link of a test case to a rule counts (testing/rules.ts).
 */
import type { OrgTx, SqlFragment } from '@nexgile/db'

/** The rule `f` and the document `d` of each link `l`. */
export const RULE_OF = (tx: OrgTx): SqlFragment => tx.fragment`
  join feature_rules f on f.org_id = l.org_id and f.id = l.rule_id
  join spec_documents d on d.org_id = f.org_id and d.id = f.document_id`

/** Whether the rule `f` is in the text of a live feature `d` of the project of the link `l`. */
export const IS_THERE = (tx: OrgTx): SqlFragment => tx.fragment`f.gone_at is null and f.project_id = l.project_id and d.deleted_at is null and d.kind = 'feature'`

/** That the case `c` checks nothing that is known: no criterion, and no rule linked or proposed for it. */
export const WITHOUT_RULE = (tx: OrgTx): SqlFragment => tx.fragment`
  not exists (select 1 from test_case_criteria cc where cc.org_id = c.org_id and cc.case_id = c.id)
  and not exists (select 1 from test_case_rules l ${RULE_OF(tx)} where l.org_id = c.org_id and l.case_id = c.id and l.status <> 'declined' and ${IS_THERE(tx)})`

/** The links that say what a case checks: accepted, of a live case `c` and a rule that is there. */
export const ACCEPTED_LINKS = (tx: OrgTx): SqlFragment => tx.fragment`
  test_case_rules l ${RULE_OF(tx)} join test_cases c on c.org_id = l.org_id and c.id = l.case_id and c.deleted_at is null and l.status = 'accepted' and ${IS_THERE(tx)}`
