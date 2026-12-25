/** The package of a run's release. For its names alone: a run is shown without them when the store of the files is away. */
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { errorWords } from '../log.ts'
import type { Runtime } from '../runtime.ts'
import { namesOfPackage, NO_NAMES, type PackageNames } from './package-names.ts'

export async function packageOf({ releases, log }: Runtime, area: string, digest: string): Promise<AgentPackage | null> {
  try {
    return await releases.load(area, digest)
  } catch (err) {
    log.warn('run_shown_without_names', { area, ...errorWords(err) })
    return null
  }
}

export async function namesOfRun(runtime: Runtime, area: string, { release, workflow }: { release: string; workflow: string }): Promise<PackageNames> {
  const pack = await packageOf(runtime, area, release)
  return pack ? namesOfPackage(pack, workflow) : NO_NAMES
}
