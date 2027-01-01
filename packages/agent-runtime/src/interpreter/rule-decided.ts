/**
 * What the record says about a rule that has decided. Version 2 is for tables in which several rows may fit, version 3 for tables with variants,
 * and version 1 for all others.
 */
import { type CheckedRule, type RuleResult, rowsForRecord } from '@nexgile/agent-spec/tables'
import type { RulesInUse } from '../agent-step/own-tools.ts'
import type { Json, JsonObject, RunEvent, RunScope } from '../contracts/index.ts'

type Decided = Extract<RunEvent, { type: 'rule.decided' }>

/** Of a rule that code decided. Whoever hides values of the case gives `hide`. */
export function ruleDecidedBy({ rule, way }: CheckedRule, at: Pick<Decided, 'step' | 'rule'>, input: JsonObject, { output, row, rows, variant }: Extract<RuleResult, { ok: true }>, hide: <T extends Json>(value: T) => T = (value) => value): Decided {
  const said = { type: 'rule.decided' as const, step: at.step, rule: at.rule, row: row ?? null, input, output: hide(output as JsonObject) }
  const fitting = rowsForRecord(rule, rows)
  const several = fitting && { rows: fitting.rows, gives: fitting.gives && hide(fitting.gives as JsonObject[]) }
  if (variant !== undefined) return { ...said, v: 3, by: 'table', person: null, variant, ...(several ?? { rows: null, gives: null }) }
  if (several) return { ...said, v: 2, by: 'table', person: null, ...several }
  return { ...said, v: 1, by: way.by, person: null }
}

export function personDecided(at: Pick<Decided, 'step' | 'rule'>, person: string | null, input: JsonObject, output: JsonObject): Decided {
  return { type: 'rule.decided', ...at, v: 1, by: 'person', row: null, person, input, output }
}

/**
 * Why the variant that would decide must not, as a sentence for people and for models, or null. Nothing decides in its place: the basis says what
 * holds elsewhere, and somebody has said that it does not hold here.
 */
export async function whyNotVariant(rules: Pick<RulesInUse, 'whyNotVariant'>, scope: RunScope, { rule, way }: CheckedRule, { variant }: RuleResult): Promise<string | null> {
  const decides = way.by === 'table' && typeof variant === 'string' ? way.variants?.byId.get(variant) : undefined
  if (!decides) return null
  const why = await rules.whyNotVariant(scope, rule.id, { id: decides.id, ...decides.standing })
  return why === null ? null : `The variant "${decides.title}" of the rule "${rule.id}" cannot be used. ${why}`
}
