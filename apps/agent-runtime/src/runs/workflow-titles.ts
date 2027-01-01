import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { CALL_PACKAGE, CALL_TITLES, CALL_WORKFLOW } from '@nexgile/agent-runtime/schedules'
import { lookedFor } from '@nexgile/agent-spec/signs'
import type { Titled } from '@nexgile/agent-runtime/store'
import { errorWords } from '../log.ts'
import type { Runtime } from '../runtime.ts'

/** A list does not wait longer for its titles: people look at it most when the store of the packages is slow or away. */
const LONGEST_MS = 1_000

/** The packages that runs use now, the active ones first. Of those that cannot be read in a second there is none. */
export async function packagesForTitles({ releases, log }: Pick<Runtime, 'releases' | 'log'>, area: string): Promise<AgentPackage[]> {
  const { promise: tooLate, resolve } = Promise.withResolvers<AgentPackage[]>()
  const timer = setTimeout(() => resolve([]), LONGEST_MS)
  const inUse = releases.inUse(area).catch((err: unknown) => {
    log.warn('list_shown_without_titles', { area, ...errorWords(err) })
    return []
  })
  return Promise.race([inUse, tooLate]).finally(() => clearTimeout(timer))
}

export type TitleOf = (packageName: string, id: string) => string | null

/**
 * The titles of workflows and tools, as the active release has them, or an older one with an open run. Null for what none of these has any more,
 * and for all of them when the packages cannot be read now: then a list calls it by its id.
 */
export function titlesIn(packages: readonly AgentPackage[]): { workflow: TitleOf; tool: TitleOf; agent: TitleOf; package: (packageName: string) => string | null } {
  const titleIn = (...parts: Array<(pkg: AgentPackage) => Record<string, { title: string }>>): TitleOf => (packageName, id) => {
    // no package has it: a schedule calls a web address by itself (STP-6)
    if (packageName === CALL_PACKAGE) return CALL_TITLES.workflow
    // the active ones come first
    for (const pkg of packages) if (pkg.manifest.name === packageName) for (const part of parts) if (Object.hasOwn(part(pkg), id)) return part(pkg)[id]!.title
    return null
  }
  return {
    workflow: titleIn((pkg) => pkg.workflows), tool: titleIn((pkg) => pkg.reads, (pkg) => pkg.actions), agent: titleIn((pkg) => pkg.agents),
    package: (packageName) => packageName === CALL_PACKAGE ? CALL_TITLES.package : packages.find(({ manifest }) => manifest.name === packageName)?.manifest.title ?? null,
  }
}

/** Everything with a title in which this stands. People look for the name that they see in a list, and the tables know only its id. */
export function titledAs(packages: readonly AgentPackage[], search: string): Titled[] {
  const [titles, looked] = [titlesIn(packages), lookedFor(search)]
  const found: Titled[] = []
  const look = (packageName: string, of: Titled['of'], id: string, title: string | null): void => {
    if (title !== null && lookedFor(title).includes(looked)) found.push({ package: packageName, of, id })
  }
  for (const name of new Set(packages.map(({ manifest }) => manifest.name))) {
    const own = packages.filter(({ manifest }) => manifest.name === name)
    const idsOf = (...parts: Array<(pkg: AgentPackage) => object>): string[] => [...new Set(own.flatMap((pkg) => parts.flatMap((part) => Object.keys(part(pkg)))))]
    look(name, 'package', name, titles.package(name))
    for (const id of idsOf((pkg) => pkg.agents)) look(name, 'agent', id, titles.agent(name, id))
    for (const id of idsOf((pkg) => pkg.workflows)) look(name, 'workflow', id, titles.workflow(name, id))
    for (const id of idsOf((pkg) => pkg.reads, (pkg) => pkg.actions)) look(name, 'tool', id, titles.tool(name, id))
  }
  look(CALL_PACKAGE, 'package', CALL_PACKAGE, CALL_TITLES.package)
  look(CALL_PACKAGE, 'workflow', CALL_WORKFLOW, CALL_TITLES.workflow)
  return found
}

/** The titles of workflows for the list of starts. */
export const workflowTitles = async (runtime: Pick<Runtime, 'releases' | 'log'>, area: string): Promise<TitleOf> => titlesIn(await packagesForTitles(runtime, area)).workflow
