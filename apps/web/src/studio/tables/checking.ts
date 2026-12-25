/**
 * What the worker of a decision table answers (STU-9): what is wrong with it, and what it decides for some cases. It runs beside the page, so
 * that typing never waits for a table with many rows.
 */
import type { Json } from '@nexgile/agent-spec/expr'
import { evaluateRule, readDraft, type DraftCheck, type RuleResult, type TableDraft } from '@nexgile/agent-spec/tables'
import type { TableRule } from './rule-file'

export interface TriedCase {
  input: Json
  /** The moment at which the rule is asked: `today()` in a condition is this day. */
  at: string
}

export interface TableQuestion {
  rule: Pick<TableRule, 'id' | 'input' | 'output' | 'table'>
  draft: TableDraft
  /** Null: what is wrong with the table is asked, and not what it decides. */
  cases: readonly TriedCase[] | null
}

export type TableFindings = Omit<DraftCheck, 'checked'>
export interface TableAnswer {
  findings: TableFindings
  /** One for each case. Null while a cell of the table is not right: then nobody knows what it decides. */
  results: RuleResult[] | null
}

export function answerTable({ rule, draft, cases }: TableQuestion): TableAnswer {
  const { checked, ...findings } = readDraft(rule, draft, cases ? { work: 0 } : {})
  return { findings, results: cases && checked ? cases.map(({ input, at }) => evaluateRule(checked, input, { id: 'try', caseId: 'try', startedAt: at, timeZone: 'UTC' })) : null }
}
