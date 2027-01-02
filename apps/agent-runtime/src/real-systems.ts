/** Whoever reads that an area is for tests starts something lightly. Nothing keeps an administrator from giving it the account of the real bank. */
import { choicesOf } from '@nexgile/agent-runtime/connection-choices'
import { StoredOthers } from '@nexgile/agent-runtime/others'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { choicesNow } from './area-settings/connection-choices.ts'
import type { Runtime } from './runtime.ts'
import { isSaidForTests } from './said-for-tests.ts'

/** What is asked about: a workflow of an active release, or the connection that a schedule calls by itself (null: it only reads there). `chosen`: what its starts say, where the area has several connections under one name. */
export type Started = { package: string; workflow: string; chosen?: Readonly<Record<string, string>> | null } | { connection: string | null }

/**
 * For each: the connections of this area for tests through which it can change something outside, and that the settings do not call ones for tests
 * (`connections.<name>.test`). Where a start can choose between several, each of them counts. In an area for real work nobody has to be told, so the
 * answer is empty there, and nothing is read.
 */
export async function realSystems(runtime: Pick<Runtime, 'areaSettings' | 'releases' | 'settings' | 'store'>, area: string, all: readonly Started[]): Promise<string[][]> {
  if (all.length === 0 || !isSaidForTests(runtime.settings, area)) return all.map(() => [])
  const { areaSettings, releases, settings, store } = runtime
  const connections = areaSettings.of(area, 'connections')
  const choices = choicesNow(settings, areaSettings)(area)
  const others = new StoredOthers({ store, releases })
  const isReal = (name: string): boolean => Object.hasOwn(connections, name) && connections[name]!.test !== true
  const active = all.some((one) => 'workflow' in one) ? new Map((await releases.inUse(area, { active: true })).map((pkg): [string, AgentPackage] => [pkg.manifest.name, pkg])) : new Map<string, AgentPackage>()
  return Promise.all(all.map(async (one) => {
    if ('connection' in one) return one.connection !== null && isReal(one.connection) ? [one.connection] : []
    const pkg = active.get(one.package)
    if (!pkg || !Object.hasOwn(pkg.workflows, one.workflow)) return []
    const changed = (await others.changedBy(area, pkg, one.workflow)).flatMap(({ package: of, connection }) => {
      const those = choicesOf(choices, of).get(connection)
      if (!those) return [connection]
      const key = of === one.package && one.chosen && Object.hasOwn(one.chosen, connection) ? one.chosen[connection] : undefined
      return Object.entries(those.choices).flatMap(([name, { connection: leadsTo }]) => (key === undefined || key === name ? [leadsTo] : []))
    })
    return [...new Set(changed)].filter(isReal).sort()
  }))
}
