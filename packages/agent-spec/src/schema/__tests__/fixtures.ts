/** The example packages of fixtures/, for the tests of this folder. */
import { readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { filesOf } from '../../../scripts/check-folder.ts'
import { readPackage } from '../../files/index.ts'
import type { AgentPackage } from '../index.ts'

export const fixtureRoot = resolve(import.meta.dir, '../../../fixtures/v1')
/** By their names: a folder lists its files in an order of its own on each system. */
export const fixtureNames = readdirSync(fixtureRoot).sort()

export function fixture(name: string): AgentPackage {
  const result = readPackage(filesOf(join(fixtureRoot, name)))
  if (!result.ok) throw new Error(result.problems.map(({ file, line, message }) => `${file}:${line} ${message}`).join('\n'))
  return result.package.model
}

/** The example "refund" with a rule that ends: in the files it holds until somebody changes it, so that it still works next year for whoever tries it. */
export function refundUntil(until: string): AgentPackage {
  const pkg = fixture('refund')
  const rule = pkg.rules['refund-allowed']!
  return { ...pkg, rules: { ...pkg.rules, 'refund-allowed': { ...rule, valid: { ...rule.valid!, until } } } }
}
