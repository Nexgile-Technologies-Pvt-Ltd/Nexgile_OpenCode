/** What the record says about a rule that has decided. Version 2 is for tables in which several rows may fit, and version 1 for all others. */
import { type CheckedRule, type RuleResult, rowsForRecord } from '@nexgile/agent-spec/tables'
import type { Json, JsonObject, RunEvent } from '../contracts/index.ts'

type Decided = Extract<RunEvent, { type: 'rule.decided' }>

/** Of a rule that code decided. Whoever hides values of the case gives `hide`. */
export function ruleDecidedBy({ rule, way }: CheckedRule, at: Pick<Decided, 'step' | 'rule'>, input: JsonObject, { output, row, rows }: Extract<RuleResult, { ok: true }>, hide: <T extends Json>(value: T) => T = (value) => value): Decided {
  const said = { type: 'rule.decided' as const, step: at.step, rule: at.rule, row: row ?? null, input, output: hide(output as JsonObject) }
  const fitting = rowsForRecord(rule, rows)
  if (fitting) return { ...said, v: 2, by: 'table', person: null, rows: fitting.rows, gives: fitting.gives && hide(fitting.gives as JsonObject[]) }
  return { ...said, v: 1, by: way.by, person: null }
}

export function personDecided(at: Pick<Decided, 'step' | 'rule'>, person: string | null, input: JsonObject, output: JsonObject): Decided {
  return { type: 'rule.decided', ...at, v: 1, by: 'person', row: null, person, input, output }
}
