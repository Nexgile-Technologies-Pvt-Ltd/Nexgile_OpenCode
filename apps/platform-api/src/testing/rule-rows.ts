/**
 * DBR-7: `test_case_rules` in the SQL of others: when a link of a test case to a rule counts (testing/rules.ts), and whether
 * the rule still says what the case was linked to (RUL-8).
 */
import type { OrgTx, SqlFragment } from '@nexgile/db'

/** The rule `f` and the document `d` of each link `l`. */
export const RULE_OF = (tx: OrgTx): SqlFragment => tx.fragment`
  join feature_rules f on f.org_id = l.org_id and f.id = l.rule_id
  join spec_documents d on d.org_id = f.org_id and d.id = f.document_id`

/** Whether the rule `f` is in the text of a feature `d` of the project of the link `l`: a live one, or one that is retired (IMP-11). */
const IS_IN_TEXT = (tx: OrgTx): SqlFragment => tx.fragment`f.gone_at is null and f.project_id = l.project_id and d.deleted_at is null and d.kind = 'feature'`

/** Whether the rule `f` of the link `l` says what it did when a person last looked; a link from before that was kept fits. */
export const FITS = (tx: OrgTx): SqlFragment => tx.fragment`coalesce(l.rule_key, f.text_key) = f.text_key`

/** Whether the rule `f` holds: it is in the text of a live feature `d` of the project of the link `l`. */
export const IS_THERE = (tx: OrgTx): SqlFragment => tx.fragment`${IS_IN_TEXT(tx)} and d.retired_at is null`

/** That the case `c` checks nothing that is known: no criterion, and no rule linked or proposed for it. A rule of a retired feature is known. */
export const WITHOUT_RULE = (tx: OrgTx): SqlFragment => tx.fragment`
  not exists (select 1 from test_case_criteria cc where cc.org_id = c.org_id and cc.case_id = c.id)
  and not exists (select 1 from test_case_rules l ${RULE_OF(tx)} where l.org_id = c.org_id and l.case_id = c.id and l.status <> 'declined' and ${IS_IN_TEXT(tx)})`

/** The links that say what a case checks: accepted, of a live case `c` and a rule that is there; of a `retired` feature too, when it is asked about itself. */
export const ACCEPTED_LINKS = (tx: OrgTx, opts: { retired?: boolean } = {}): SqlFragment => tx.fragment`
  test_case_rules l ${RULE_OF(tx)} join test_cases c on c.org_id = l.org_id and c.id = l.case_id and c.deleted_at is null and l.status = 'accepted' and ${opts.retired ? IS_IN_TEXT(tx) : IS_THERE(tx)}`
