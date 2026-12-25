/** The package `orders`, active in the area `finance`: its workflow `returns` has one step, and needs no model and no business system. */
import { packageOf, workflow } from '@nexgile/agent-runtime/triggers/testing'
import type { Program } from '../program.ts'
import { installedRelease } from './installed-release.ts'

const active = new WeakMap<Program, Promise<string>>()

/** Installs and activates it once for each program. */
export function ordersIn(program: Program): Promise<string> {
  let made = active.get(program)
  if (!made) active.set(program, (made = activate(program, workflow())))
  return made
}

/** Installs these files as a new version of `orders`, and makes it the active one. */
export async function activate(program: Program, files: Record<string, string>, areaId = 'finance'): Promise<string> {
  const releaseId = await installedRelease(program, { files: packageOf(files) }, areaId)
  const result = await program.runtime.releases.activate({ areaId, releaseId, actor: { kind: 'person', id: 'test' }, reason: 'For a test' })
  if (result.kind === 'refused') throw new Error(result.message)
  return releaseId
}
