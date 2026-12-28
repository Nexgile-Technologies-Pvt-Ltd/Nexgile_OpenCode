/** Agents of other platforms in the program (OPN-3): who follows the tasks that they have taken, and where they call when one has gone on (docs/agents/other-agents.md). */
import type { A2aConnector, FollowTimes } from '@nexgile/agent-runtime/connectors/a2a'
import { TaskFollower } from '@nexgile/agent-runtime/connectors/a2a'
import type { Clock, DurableEngine } from '@nexgile/agent-runtime/contracts'
import type { StoredStops } from '@nexgile/agent-runtime/stops'
import { getRun, type Store } from '@nexgile/agent-runtime/store'
import type { Log } from './log.ts'
import type { Part } from './parts.ts'
import type { Settings } from './settings.ts'
import type { TrySystems } from './try-systems.ts'

/** Below it, the area and the number of the task: `finance.0197…`. */
export const CALLS_PATH = '/api/v1/agent-calls'
/** Where another agent tells that a task has gone on. It says nothing there that anybody reads: the Runtime only looks at once. */
export const callsAt = ({ address: { origin, path } }: Pick<Settings, 'address'>) => (areaId: string, talkId: string): string => `${origin}${path}${CALLS_PATH}/${areaId}.${talkId}`

interface Base {
  store: Store
  clock: Clock
  engine: Pick<DurableEngine, 'signal'>
  stops: Pick<StoredStops, 'covering'>
  agents: A2aConnector
  trySystems: Pick<TrySystems, 'agentsOf' | 'has'>
  log: Log
}

export function createOtherAgents({ store, clock, engine, stops, agents, trySystems, log }: Base, times?: Partial<FollowTimes>): { tasks: TaskFollower; part: Part } {
  /** A try can have an agent of its own, that was made for it. */
  const agentsFor = async (areaId: string, { runId, connection }: { runId: string; connection: string }): Promise<Pick<A2aConnector, 'stateOf' | 'giveUp'>> => {
    if (!trySystems.has(areaId, connection)) return agents
    const run = await store.inArea(areaId, (tx) => getRun(tx, runId), 'other_agents.run')
    return (run?.isTry && (await trySystems.agentsOf({ areaId, caseId: run.caseId }, connection))) || agents
  }
  const tasks = new TaskFollower(
    {
      store, clock, engine, log,
      agents: {
        stateOf: async (areaId, talk, signal) => (await agentsFor(areaId, talk)).stateOf(areaId, talk, signal),
        giveUp: async (areaId, talk, signal) => (await agentsFor(areaId, talk)).giveUp(areaId, talk, signal),
      },
      stopped: (question) => stops.covering(question),
    },
    times,
  )
  return { tasks, part: { name: 'other_agents', start: async () => tasks.start(), stop: () => tasks.stop() } }
}
