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
  /** Its addresses, as `GET /api/v1/areas/:area/runs`. A newer one has more, and before the update nobody finds anything there. */
  routes: string[]
}

const ASK = `
import { AREA_PARTS } from "/app/packages/agent-spec/src/parts/index.ts"
import { ROUTES } from "/app/apps/agent-runtime/src/routes/index.ts"
console.log(JSON.stringify({ parts: Object.keys(AREA_PARTS), routes: ROUTES.map(({ method, path }) => method + " " + path) }))`

export async function lastVersion(): Promise<LastVersion> {
  const older = olderVersions().findLast(({ everyPart, back }) => everyPart && back)
  if (!older) throw new Error('packages/agent-runtime/upgrades.json names no version with every part.')
  const version = imageOf(older)
  const { status, stdout, stderr } = await docker('run', '--rm', '--network', 'none', '--entrypoint', 'bun', version.image, '-e', ASK)
  if (status !== 0) throw new Error(`${older.name} does not say which parts and addresses it has: ${stderr.slice(0, 500)}`)
  return { ...version, name: older.name, ...(JSON.parse(stdout) as Pick<LastVersion, 'parts' | 'routes'>) }
}
