import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { errorWords } from '../log.ts'
import type { Runtime } from '../runtime.ts'

/** A list does not wait longer for its titles: people look at it most when the store of the packages is slow or away. */
const LONGEST_MS = 1_000

export type WorkflowTitles = (packageName: string, workflow: string) => string | null

/**
 * The titles of workflows for the lists of runs and starts, as the active release has them, or an older one with an open run. Null for a workflow
 * that none of these has any more, and for all of them when the packages cannot be read now: then the list calls a workflow by its id.
 */
export async function workflowTitles({ releases, log }: Pick<Runtime, 'releases' | 'log'>, area: string): Promise<WorkflowTitles> {
  const { promise: tooLate, resolve } = Promise.withResolvers<AgentPackage[]>()
  const timer = setTimeout(() => resolve([]), LONGEST_MS)
  const inUse = releases.inUse(area).catch((err: unknown) => {
    log.warn('list_shown_without_titles', { area, ...errorWords(err) })
    return []
  })
  const packages = await Promise.race([inUse, tooLate]).finally(() => clearTimeout(timer))
  return (packageName, workflow) => {
    // the active ones come first
    const found = packages.find((one) => one.manifest.name === packageName && Object.hasOwn(one.workflows, workflow))
    return found?.workflows[workflow]?.title ?? null
  }
}
