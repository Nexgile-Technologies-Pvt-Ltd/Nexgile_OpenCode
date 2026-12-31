/**
 * The version from which the Monday is updated while it goes on (END-4, #2214), and to which it goes back: the newest one of
 * packages/agent-runtime/upgrades.json that knows every part. It runs from its image, and the new one from the sources of this folder.
 */
import { imageOf, olderVersions } from '../../agent-runtime/older.ts'
import { docker } from './container.ts'
import type { Version } from './installation.ts'

export interface LastVersion extends Version {
  name: string
  /** The parts that an area can have in it. A newer one has more, and they are turned on after the update. */
  parts: string[]
}

const ASK = 'import { AREA_PARTS } from "/app/packages/agent-spec/src/parts/index.ts"; console.log(JSON.stringify(Object.keys(AREA_PARTS)))'

export async function lastVersion(): Promise<LastVersion> {
  const older = olderVersions().findLast(({ everyPart, back }) => everyPart && back)
  if (!older) throw new Error('packages/agent-runtime/upgrades.json names no version with every part.')
  const version = imageOf(older)
  const { status, stdout, stderr } = await docker('run', '--rm', '--network', 'none', '--entrypoint', 'bun', version.image, '-e', ASK)
  if (status !== 0) throw new Error(`${older.name} does not say which parts it has: ${stderr.slice(0, 500)}`)
  const parts = JSON.parse(stdout) as string[]
  return { ...version, name: older.name, parts }
}
