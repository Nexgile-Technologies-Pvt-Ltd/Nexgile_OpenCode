/**
 * Who works with the models of a role (CNX-2, #2010): the agents of the active releases. A model that calls no tools cannot do the work of an agent that has
 * some, so an administrator gives it such a role only after they have read which agents those are, and said that they know. Their record says it too. Of a
 * model that nobody has tested yet, the list of its maker says whether it can (BLD-1).
 */
import type { SettingUsers } from '@nexgile/agent-runtime/area-settings'
import { answering, type ModelChoice, type ModelSettings, type PlaceOfModel, toolsOf } from '@nexgile/agent-runtime/models'
import { agentsWithTools } from '@nexgile/agent-runtime/releases'
import { listModelTests } from '@nexgile/agent-runtime/store'
import type { AgentPackage } from '@nexgile/agent-spec/schema'

export type ActiveReleases = (areaId: string) => Promise<ReadonlyArray<{ pkg: AgentPackage }>>

/** A sentence names no more agents than this. */
const MOST_NAMES = 10
const PLACES: Readonly<Record<PlaceOfModel, string>> = { first: '', easy: ' for easy requests', hard: ' for hard requests' }

export const modelUsers = (active: ActiveReleases) => async (areaId: string): Promise<SettingUsers<ModelChoice>> => {
  const releases = await active(areaId)
  return {
    // a release that is activated in this moment stands on the page a moment later, with the same words
    hold: async () => {},
    problems: async () => [],
    async doubts(tx, { key: role, before, after }, now) {
      if (!after) return []
      const agents = releases.flatMap(({ pkg }) => agentsWithTools(pkg, role).map((agent) => ({ agent, package: pkg.manifest.name })))
      if (agents.length === 0) return []
      const connections = now('modelConnections') as ModelSettings['connections']
      const nameOf = ({ place, chosen }: ReturnType<typeof answering>[number]): string => JSON.stringify([place, chosen.connection, chosen.model])
      const had = new Set(before ? answering(before).map(nameOf) : [])
      const fresh = answering(after).filter((one) => !had.has(nameOf(one)))
      const states = fresh.length === 0 ? [] : await listModelTests(tx)
      const found = await Promise.all(fresh.map(async (one) => ({ ...one, verdict: await toolsOf(states, connections[one.chosen.connection], one.chosen) })))
      return found.flatMap(({ place, chosen, verdict }) => {
        const who = place === 'first' ? agents : agents.filter(({ agent }) => !(after.levels?.notFor ?? []).includes(agent))
        if (verdict === null || verdict.calls || who.length === 0) return []
        const names = who.slice(0, MOST_NAMES).map((one) => `"${one.agent}" of ${one.package}`)
        const more = who.length - names.length
        const all = more > 0 ? `${names.join(', ')} and ${more} more` : names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]!
        return [{
          code: 'no_tools',
          message: `"${chosen.model}" on "${chosen.connection}"${PLACES[place]} ${verdict.page === undefined ? 'did not call the tool of its test' : 'calls no tools, as its maker said'} on ${verdict.at.toISOString().slice(0, 10)}. ${who.length === 1 ? 'An agent with this role has' : `${who.length} agents with this role have`} tools and cannot do the work without calling them: ${all}.`,
        }]
      })
    },
  }
}
