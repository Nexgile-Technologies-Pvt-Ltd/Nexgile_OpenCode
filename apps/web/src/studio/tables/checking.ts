/**
 * What the worker of a decision table answers (STU-9): what is wrong with it, and what it decides for some cases. It runs beside the page, so
 * that typing never waits for a table with many rows. Of a table with variants, each of them is looked at as a whole table.
 */
import type { Json } from '@nexgile/agent-spec/expr'
import type { Table, Variant } from '@nexgile/agent-spec/schema'
import { checkRule, checkTable, evaluateRule, inputOf, readDraft, sidesOf, tableOf, type DraftCheck, type RuleResult, type TableDraft } from '@nexgile/agent-spec/tables'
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
  /** The part that is looked at for overlaps and gaps: a variant, or null for the basis. */
  part?: string | null
  /** Each part is looked at as a whole table, and `parts` says how it went. */
  each?: true
}

export type TableFindings = Omit<DraftCheck, 'checked'>
/** What the check found in one part of a table: how many things, and whether it saw everything. */
export interface PartFound {
  things: number
  isFinished: boolean
}
export interface TableAnswer {
  findings: TableFindings
  /** One for each case. Null while a cell of the table is not right: then nobody knows what it decides. */
  results: RuleResult[] | null
  /** What the basis alone says about the same cases. Null for a table without variants. */
  basis?: RuleResult[] | null
  /** By the id of the variant. The basis is not in here: its question is the usual one. */
  parts?: ReadonlyMap<string, PartFound> | null
}

export function answerTable({ rule, draft, cases, part = null, each }: TableQuestion): TableAnswer {
  const { checked, ...findings } = readDraft(rule, draft, cases || each ? { work: 0 } : { variant: part })
  if (each) return { findings, results: null, parts: findings.table?.variants ? partsOf({ ...sidesOf(rule, draft), table: findings.table }) : null }
  if (!cases || !checked) return { findings, results: null }
  const decide = (by: NonNullable<typeof checked>) => cases.map(({ input, at }) => evaluateRule(by, input, { id: 'try', caseId: 'try', startedAt: at, timeZone: 'UTC' }))
  const { table } = findings
  const alone = table?.variants ? checkRule({ id: rule.id, ...sidesOf(rule, draft), table: tableOf({ ...rule, table }, null) }).checked : null
  return { findings, results: decide(checked), basis: alone && decide(alone) }
}

function partsOf(rule: Pick<TableRule, 'input' | 'output'> & { table: Table }): Map<string, PartFound> {
  return new Map((rule.table.variants?.of ?? []).map((variant: Variant) => {
    const { overlaps, gaps, emptyGives, never, spellings, isMore, isFinished } = checkTable({ ...rule, input: inputOf(rule, variant), table: tableOf(rule, variant) })
    return [variant.id, { things: overlaps.length + isMore.overlaps + (emptyGives === null ? gaps.length : 0) + never.length + spellings.length, isFinished }]
  }))
}
