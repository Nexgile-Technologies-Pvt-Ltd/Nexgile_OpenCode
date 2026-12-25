/** The file of a rule with a decision table (STU-9): what it says, and its text after a change of the table. */
import { readPackage, writeFile, type PackageFiles } from '@nexgile/agent-spec/files'
import { filePath, OwnerSchema, PACKAGE_LIMITS, type Rule, type Table } from '@nexgile/agent-spec/schema'
import { withNames, type NewNames } from '@nexgile/agent-spec/tables'
import { textOf } from '../code/code-store'
import { ownerOf } from '../edit/new-things'

export type TableRule = Rule & { table: Table }

export interface RuleFile {
  rule: TableRule
  /** Empty for a table that no version has yet. */
  text: string
}
export const isNew = ({ text }: Pick<RuleFile, 'text'>): boolean => text === ''

/** A rule that decides with a table and has no column and no row yet. Nobody has approved it. */
export function newTable(id: string, { title, saidBy, files, day }: { title: string; /** The person or the group of people who said how it is decided. */ saidBy: string; files: PackageFiles; day: string }): RuleFile {
  const none = () => ({ type: 'object' as const, properties: {} })
  const owner = OwnerSchema.safeParse(ownerOf(files))
  const rule: TableRule = {
    id, title, input: none(), output: none(), table: { rows: [] },
    state: 'draft', source: { kind: 'person', ref: saidBy }, owner: owner.success ? owner.data : 'role:owner', valid: { from: day, until: null },
  }
  return { rule, text: '' }
}

/** The same id with a number behind it, which no rule of these files has. */
export function otherId(id: string, files: PackageFiles): string {
  for (let number = 2; ; number++) {
    const next = `${id.slice(0, PACKAGE_LIMITS.id - `-${number}`.length).replace(/-+$/, '')}-${number}`
    if (!files.has(pathOfRule(next))) return next
  }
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
 * The rule with another table, and with what its columns say now. Nobody approved that one, so it is a draft, and its owner approves it again (docs/agents/map-review.md). Only
 * the changed lines of the file are different.
 */
export function withTable({ rule, text }: RuleFile, table: Table, sides: Partial<Pick<Rule, 'input' | 'output'>> = {}, rows: NewNames['rows'] = new Map()): RuleFile {
  const { approved: _approved, ...rest } = rule
  const next: TableRule = { ...rest, ...sides, table, state: 'draft' }
  // Rows are found in the file by their ids. A row with another id gets it first, so that the comment above it stays with it
  const before = isNew({ text }) ? undefined : rows.size === 0 ? text : write(withNames(rule, { input: new Map(), output: new Map(), rows }), text)
  return { rule: next, text: write(next, before) }
}

function write(rule: TableRule, before: string | undefined): string {
  const written = writeFile('rules', rule.id, rule, before)
  if (!written.ok) throw new Error(written.problems.map(({ message }) => message).join(' '))
  return written.text
}
