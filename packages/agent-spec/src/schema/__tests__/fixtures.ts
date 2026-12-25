/** The example packages of fixtures/, for the tests of this folder. */
import { readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { readFolder } from '../../../scripts/check-folder.ts'
import type { AgentPackage } from '../index.ts'

export const fixtureRoot = resolve(import.meta.dir, '../../../fixtures/v1')
export const fixtureNames = readdirSync(fixtureRoot)

export function fixture(name: string): AgentPackage {
  const { value, unreadable } = readFolder(join(fixtureRoot, name))
  if (unreadable.length > 0) throw new Error(unreadable.join('\n'))
  return value
}
