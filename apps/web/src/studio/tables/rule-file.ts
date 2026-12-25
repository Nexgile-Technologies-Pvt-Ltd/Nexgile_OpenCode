/** The file of a rule with a decision table (STU-9): what it says, and its text after a change of the table. */
import { readPackage, writeFile, type PackageFiles } from '@nexgile/agent-spec/files'
import { filePath, type Rule, type Table } from '@nexgile/agent-spec/schema'
import { textOf } from '../code/code-store'

export type TableRule = Rule & { table: Table }

export interface RuleFile {
  rule: TableRule
  text: string
}

export const pathOfRule = (id: string): string => filePath('rules', id)
const hasTable = (rule: Rule | undefined): rule is TableRule => rule?.table !== undefined

/** Every rule with a table, by title. */
export const tablesOf = (rules: Readonly<Record<string, Rule>>): TableRule[] => Object.values(rules).filter(hasTable).sort((one, other) => one.title.localeCompare(other.title) || (one.id < other.id ? -1 : 1))

/** Null when these files have no such rule, when it has no table, or when nobody can read it. */
export function ruleIn(files: PackageFiles, id: string, rules: Readonly<Record<string, Rule>> = readRules(files, id)): RuleFile | null {
  const rule = Object.hasOwn(rules, id) ? rules[id] : undefined
  const text = textOf(files, pathOfRule(id))
  return hasTable(rule) && text !== undefined ? { rule, text } : null
}
function readRules(files: PackageFiles, id: string): Readonly<Record<string, Rule>> {
  const path = pathOfRule(id)
  const bytes = files.get(path)
  return bytes ? readPackage(new Map([[path, bytes]])).package.model.rules : {}
}

/**
 * The rule with another table. Nobody approved that one, so it is a draft, and its owner approves it again (docs/agents/map-review.md). Only
 * the changed lines of the file are different.
 */
export function withTable({ rule, text }: RuleFile, table: Table): RuleFile {
  const { approved: _approved, ...rest } = rule
  const next: TableRule = { ...rest, table, state: 'draft' }
  const written = writeFile('rules', rule.id, next, text)
  if (!written.ok) throw new Error(written.problems.map(({ message }) => message).join(' '))
  return { rule: next, text: written.text }
}
