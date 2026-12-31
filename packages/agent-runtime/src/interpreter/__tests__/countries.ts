/** The example `countries`: two tables with variants, one by the region of the customer and one by the plan. */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { readPackage } from '@nexgile/agent-spec/files'
import type { AgentPackage, Rule, Variant } from '@nexgile/agent-spec/schema'

const FOLDER = resolve(import.meta.dir, '../../../../agent-spec/fixtures/v1/countries')

/** The days of its rules begin in 2027, where the clock of the tests stands. */
export function countries(change: (rules: Record<string, Rule>) => void = () => {}): AgentPackage {
  const paths = readdirSync(FOLDER, { recursive: true, encoding: 'utf8' }).filter((path) => statSync(join(FOLDER, path)).isFile())
  const read = readPackage(new Map(paths.map((path) => [path.replaceAll('\\', '/'), new Uint8Array(readFileSync(join(FOLDER, path)))])))
  if (!read.ok) throw new Error(JSON.stringify(read.problems))
  const pkg = read.package.model
  const rules = structuredClone(pkg.rules)
  for (const rule of Object.values(rules)) rule.valid = { from: '2027-01-01', until: null }
  change(rules)
  return { ...pkg, rules }
}
export const variantOf = (rules: Record<string, Rule>, rule: string, variant: string): Variant => rules[rule]!.table!.variants!.of.find(({ id }) => id === variant)!
