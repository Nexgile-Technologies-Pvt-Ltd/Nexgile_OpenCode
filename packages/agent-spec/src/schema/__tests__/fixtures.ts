/** The example packages of fixtures/, for the tests of this folder. */
import { readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { filesOf } from '../../../scripts/check-folder.ts'
import { readPackage } from '../../files/index.ts'
import type { AgentPackage } from '../index.ts'

export const fixtureRoot = resolve(import.meta.dir, '../../../fixtures/v1')
export const fixtureNames = readdirSync(fixtureRoot)

export function fixture(name: string): AgentPackage {
  const result = readPackage(filesOf(join(fixtureRoot, name)))
  if (!result.ok) throw new Error(result.problems.map(({ file, line, message }) => `${file}:${line} ${message}`).join('\n'))
  return result.package.model
}
