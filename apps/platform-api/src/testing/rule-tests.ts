/**
 * RUL-8: what stands beside the rules of a feature document of their tests (docs/specs/tests.md, "Cases for the rules of a
 * feature"): how many cases are linked to each rule (rules.ts), which limits have no case on one of their sides, and what the
 * runs on the old system showed (rule-sightings.ts); and the switch `specs.rule_tests`, which every part of RUL-8 asks. What
 * was linked and seen stays while it is off.
 */
import type { OrgTx } from '@nexgile/db'
import { testCaseKey, type FeatureRuleSeen, type FeatureRuleTests, type TestCaseStatus, type TestLimitSide } from '@nexgile/platform-client'
import { casesMissing } from '@nexgile/spec-model/rule-limits'
import { ApiError } from '../http/errors.ts'
import { ACCEPTED_LINKS, FITS } from './rule-rows.ts'

export const RULE_TESTS_FLAG = 'specs.rule_tests'
/** The kill switch of the links between cases and rules (rules.ts): no link is made, decided or shown; those there are count on. */
export const TEST_CASE_RULES_FLAG = 'specs.test_case_rules'

type Who = { orgId: string; userId?: string }
export interface RuleTestsEnv {
  /** The kill switches; on without them (tests). */
  ruleTests?: (who: Who) => boolean
  caseRules?: (who: Who) => boolean
}
const whoOf = (orgId: string, userId?: string): Who => ({ orgId, ...(userId ? { userId } : {}) })
export const caseRulesOn = (env: RuleTestsEnv, orgId: string, userId?: string): boolean => env.caseRules?.(whoOf(orgId, userId)) ?? true
export const ruleTestsOn = (env: RuleTestsEnv, orgId: string, userId?: string): boolean => env.ruleTests?.(whoOf(orgId, userId)) ?? true
export function requireRuleTests(env: RuleTestsEnv, orgId: string, userId?: string): void {
  if (!ruleTestsOn(env, orgId, userId)) throw new ApiError('feature_disabled', undefined, { details: { flag: RULE_TESTS_FLAG } })
}
/** For cases that are made with their rules: the links need their own switch too. */
export function requireRuleCases(env: RuleTestsEnv, orgId: string, userId?: string): void {
  requireRuleTests(env, orgId, userId)
  if (!caseRulesOn(env, orgId, userId)) throw new ApiError('feature_disabled', undefined, { details: { flag: TEST_CASE_RULES_FLAG } })
}

interface CaseOfRuleRow {
  ruleId: string
  limit: string | null
  side: TestLimitSide | null
  status: TestCaseStatus
}
interface SightingRow {
  ruleId: string
  result: 'pass' | 'fail'
  seenAt: Date
  executionId: string
  runId: string
  runName: string | null
  caseNumber: number
  deprecated: boolean
  point: number | null
}

/** What the runs on the old system showed of one rule: each case by its newest result there. `runs`: whether to say which. */
function seenOf(rows: readonly SightingRow[], runs: boolean): FeatureRuleSeen | null {
  // a test that was wrong is deprecated: what it did not find says nothing any more
  const telling = rows.filter((r) => r.result === 'pass' || !r.deprecated)
  const failed = telling.filter((r) => r.result === 'fail')
  const says = (failed.length > 0 ? failed : telling)[0]
  if (!says) return null
  return {
    state: failed.length > 0 ? 'differs' : 'seen',
    at: new Date(says.seenAt).toISOString(),
    passed: telling.length - failed.length,
    failed: failed.length,
    execution: says.runName === null || !runs ? null : { id: says.executionId, runId: says.runId, runName: says.runName, caseKey: testCaseKey(says.caseNumber) },
    point: runs ? (failed.find((r) => r.point !== null)?.point ?? null) : null,
  }
}

/** The tests of each rule in the text of a feature (its rows read up to the text by the caller), by the rule's id. */
export async function testsOfRules(tx: OrgTx, documentId: string, rules: ReadonlyArray<{ id: string; text: string }>, may: { runs: boolean }): Promise<Map<string, FeatureRuleTests>> {
  const links = await tx.named('tests.rules.cases_of')<CaseOfRuleRow>`
    select l.rule_id as "ruleId", l.limit_value as "limit", l.side, c.status from ${ACCEPTED_LINKS(tx)}
    where l.org_id = ${tx.orgId} and f.document_id = ${documentId} and c.status <> 'deprecated'`
  const sightings = await tx.named('tests.rules.seen')<SightingRow>`
    select * from (
      select distinct on (s.rule_id, e.case_id) s.rule_id as "ruleId", s.result, s.seen_at as "seenAt", e.id as "executionId", e.run_id as "runId", t.name as "runName",
             e.case_number as "caseNumber", c.status = 'deprecated' as deprecated, p.number as point
      -- a case that does not test the rule any more, or not with the words it has now, says nothing about it
      from ${ACCEPTED_LINKS(tx)} join rule_sightings s on s.org_id = f.org_id and s.rule_id = f.id and s.rule_key = f.text_key and s.result <> 'none' and ${FITS(tx)}
      join test_executions e on e.org_id = s.org_id and e.id = s.execution_id and e.case_id = c.id
      left join test_runs t on t.org_id = e.org_id and t.id = e.run_id
      left join open_points p on p.org_id = s.org_id and p.id = s.open_point_id
      where l.org_id = ${tx.orgId} and f.document_id = ${documentId}
      order by s.rule_id, e.case_id, s.seen_at desc, e.id desc
    ) x order by "seenAt" desc, "executionId" desc`
  return new Map(
    rules.map((rule) => {
      const mine = links.filter((l) => l.ruleId === rule.id)
      return [
        rule.id,
        {
          cases: mine.length,
          active: mine.filter((l) => l.status === 'active').length,
          limits: mine.length === 0 ? [] : casesMissing([rule], mine).limits.slice(0, 50).map(({ limit, sides }) => ({ limit: limit.slice(0, 200), sides })),
          seen: seenOf(sightings.filter((s) => s.ruleId === rule.id), may.runs),
        },
      ]
    }),
  )
}
