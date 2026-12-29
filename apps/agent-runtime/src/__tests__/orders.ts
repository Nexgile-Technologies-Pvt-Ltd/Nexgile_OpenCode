/** The package `orders`, active in the area `finance`: its workflow `returns` has one step, and needs no model and no business system. */
import { packageOf, workflow } from '@nexgile/agent-runtime/triggers/testing'
import { hasFeature } from '../features.ts'
import type { Program } from '../program.ts'
import { installedRelease } from './installed-release.ts'
import { until } from './test-runs.ts'

const active = new WeakMap<Program, Promise<string>>()

/** Installs and activates it once for each program. */
export function ordersIn(program: Program): Promise<string> {
  let made = active.get(program)
  if (!made) active.set(program, (made = activate(program, workflow())))
  return made
}

/** Installs these files as a new version of `orders`, or of another package, and makes it the active one. */
export async function activate(program: Program, files: Record<string, string>, areaId = 'finance', name = 'orders'): Promise<string> {
  const releaseId = await installedRelease(program, { files: packageOf(files, name) }, areaId)
  const result = await program.runtime.releases.activate({ areaId, releaseId, actor: { kind: 'person', id: 'test' }, reason: 'For a test' })
  if (result.kind === 'refused') throw new Error(result.message)
  return releaseId
}

/** The one step of `returns`, for a test that repeats a run from it. */
export const FIRST_STEP = 'done'

/** The id of a run of `returns` that a person has started and that is over. In an area where nobody can repeat a run it is the name of none: its program may have no engine. */
export async function orderThatIsDone(program: Program): Promise<string> {
  if (!hasFeature(program.runtime.settings, 'finance', 'flows')) return 'none'
  await ordersIn(program)
  const result = await program.runtime.starts.start({ areaId: 'finance', package: 'orders', workflow: 'returns', input: { order: crypto.randomUUID() }, by: { kind: 'person', id: 'test' } })
  if (result.kind !== 'started') throw new Error(result.kind)
  await until('the order is taken', async () => (await program.runtime.engine.status(result.runId)) === 'done')
  return result.runId
}
