/** What an operator sees of the agents of an area: who answers for each, whether it may work, what it did today, and what is wrong. */
import { needsOf, type ShownIdentity } from '@nexgile/agent-runtime/identity'
import { askersIn, cannotSearch, cannotSearchAny, groupAskersIn, isOpenTo } from '@nexgile/agent-runtime/knowledge-bases'
import { dayOf } from '@nexgile/agent-runtime/ledger'
import type { ModelSettings } from '@nexgile/agent-runtime/models'
import type { OpenStop } from '@nexgile/agent-runtime/stops'
import { type AreaTx, basesOfGroup, type Cost, type Costs, countDoorUse, countOpenRunsOfWorkflows, countUnknownOfAgents, type DoorUse, getArea, listBases, sumCosts } from '@nexgile/agent-runtime/store'
import { type Action, toolOf } from '@nexgile/agent-spec/schema'
import type { Runtime } from '../runtime.ts'
import { type AgentInUse, agentsInUse } from './in-use.ts'
import { readUsedLimits, type UsedLimits } from './limits.ts'

/** The worst one first. */
export const AGENT_PROBLEMS = [
  /** An action of which nobody can say whether it happened. */
  'unknown_results',
  /** Nobody answers for it any more, or its last day is over: its runs wait. */
  'paused',
  /** Whoever answers for it has no access to the area any more. */
  'sponsor_gone',
  /** Nobody was named who answers for it. */
  'no_sponsor',
  /** It uses a connection that nobody has given it. */
  'no_access',
  /** People who may write to it may not search in a knowledge base of the area in which it searches with their rights: it answers them from none of its documents. */
  'base_closed',
  /** The area has no model for its role. */
  'no_model',
  /** Nothing is left of a limit. */
  'limit_full',
  /** At least 80 % of a limit is used. */
  'limit_near',
  /** It used a model today that has no price, so its cost is not whole. */
  'no_price',
] as const
export type AgentProblem = (typeof AGENT_PROBLEMS)[number]

/** `partly_stopped`: a tool, a connection or one of several workflows is stopped. */
export type AgentState = 'active' | 'partly_stopped' | 'stopped'

export interface AgentOverview {
  one: AgentInUse
  identity: ShownIdentity | null
  state: AgentState
  stops: OpenStop[]
  today: Pick<Cost, 'runs' | 'costUsd' | 'callsWithoutPrice'>
  /** Of each of its workflows, by the id. */
  openRuns: ReadonlyMap<string, number>
  problems: AgentProblem[]
  /** Of `base_closed`: the knowledge bases, and the roles of the people who may write to it and not search there. */
  closedBases: Array<{ base: string; roles: string[] }>
  /**
   * A program of another kit works as this agent through the open door (ADK-7): it has a key that is valid now, or it came in the last
   * 24 hours. Null: it is an agent of this Runtime alone.
   */
  door: Pick<DoorUse, 'keys' | 'runs' | 'runsWithoutCase'> | null
}

/** How far back the use of the open door is counted. */
export const DOOR_USE_MS = 24 * 3_600_000

export interface AreaOverview {
  timeZone: string
  /** Today in the time zone of the area. */
  day: string
  agents: AgentOverview[]
  /** Of all workflows of the area. */
  openRuns: number
  limits: UsedLimits
}


/** The actions of the agent itself. */
export const actionsOf = ({ agent, pkg }: AgentInUse): Action[] =>
  agent.tools.map(toolOf).flatMap(({ kind, id }) => (kind === 'action' && pkg.actions[id] ? [pkg.actions[id]] : []))

type ModelsOfArea = Readonly<Record<string, Pick<ModelSettings['areas'][string][string], 'connection' | 'model'> & { next?: ReadonlyArray<Pick<ModelSettings['areas'][string][string], 'connection' | 'model'>> }>>

/** Which of these stops hold this agent, and whether anything is left that it can do. */
export function stoppedBy(one: AgentInUse, stops: readonly OpenStop[], models: ModelsOfArea, accounts: Readonly<Record<string, string>> = {}): Pick<AgentOverview, 'state' | 'stops'> {
  const { agent, pkg, release, workflows } = one
  const tools = agent.tools.map(toolOf)
  const names = new Set(tools.flatMap(({ kind, id }) => {
    const name = (kind === 'read' ? pkg.reads[id] : kind === 'action' ? pkg.actions[id] : undefined)?.connection
    return name === undefined ? [] : [name, accounts[name] ?? name]
  }))
  const model = Object.hasOwn(models, agent.model) ? models[agent.model]! : null
  const isWorkflowStopped = (id: string) => stops.some((stop) => stop.covers === 'workflow' && stop.id === id)
  const holds = ({ covers, id, allowsReserve }: OpenStop): AgentState => {
    switch (covers) {
      case 'area': case 'runtime': return 'stopped'
      case 'agent': return id === agent.id ? 'stopped' : 'active'
      case 'release': return id === release.id ? 'stopped' : 'active'
      case 'workflow':
        if (!workflows.some((workflow) => workflow.id === id)) return 'active'
        return workflows.every((workflow) => isWorkflowStopped(workflow.id)) ? 'stopped' : 'partly_stopped'
      case 'tool': return tools.some((tool) => tool.id === id) ? 'partly_stopped' : 'active'
      case 'model': case 'connection': {
        if (model && id === model[covers]) {
          // The list of the role, or without one the reserve of the main role
          const others = model.next ?? (agent.model === 'main' && models.reserve ? [models.reserve] : [])
          return allowsReserve && others.some((one) => one[covers] !== id) ? 'partly_stopped' : 'stopped'
        }
        return covers === 'connection' && names.has(id!) ? 'partly_stopped' : 'active'
      }
      // one run says nothing about the others
      case 'run': return 'active'
    }
  }
  const holding = stops.map((stop) => ({ stop, state: holds(stop) })).filter(({ state }) => state !== 'active')
  return { stops: holding.map(({ stop }) => stop), state: holding.some(({ state }) => state === 'stopped') ? 'stopped' : holding.length > 0 ? 'partly_stopped' : 'active' }
}

/** By `keyOf` an agent: the bases in which people who may write to it may not search, with their roles. A base that is not there yet is a matter of its release. */
async function closedFor(store: Runtime['store'], area: string, packages: ReadonlySet<AgentInUse['pkg']>): Promise<Map<string, Array<{ base: string; roles: string[] }>>> {
  const groups = [...packages].flatMap((pkg) => groupAskersIn(pkg).flatMap(({ group, askers }) => askers.flatMap((asker) => (asker.kind === 'agent' ? [{ group, asker, name: pkg.manifest.name }] : []))))
  const searched = [...packages].flatMap((pkg) => [...askersIn(pkg)].flatMap(([base, askers]) => askers.flatMap((asker) => (asker.kind === 'agent' ? [{ base, asker, key: keyOf(pkg.manifest.name, asker.id) }] : []))))
  const found = new Map<string, Array<{ base: string; roles: string[] }>>()
  if (searched.length + groups.length === 0) return found
  const add = (key: string, base: string, roles: string[]) => {
    const known = found.get(key) ?? []
    if (roles.length > 0 && !known.some((one) => one.base === base)) found.set(key, [...known, { base, roles }])
  }
  await store.inArea(area, async (tx) => {
    for (const row of searched.length === 0 ? [] : await listBases(tx, [...new Set(searched.map(({ base }) => base))])) {
      for (const { asker, key } of searched.filter(({ base }) => base === row.id)) add(key, row.id, cannotSearch([asker], row))
    }
    // of several bases that are searched as one, one is enough
    for (const { group, asker, name } of groups) {
      const open = (await basesOfGroup(tx, group)).filter((base) => isOpenTo(base, name))
      const roles = open.length === 0 ? [] : cannotSearchAny([asker], open)
      for (const { id } of open) add(keyOf(name, asker.id), id, roles)
    }
  }, 'agents.bases')
  return found
}

const NOTHING = { runs: 0, costUsd: '0', callsWithoutPrice: 0 }
const keyOf = (name: string, id: string): string => `${name}/${id}`

interface Numbers {
  timeZone: string
  day: string
  costs: Costs
  open: Map<string, number>
  unknown: Map<string, number>
  limits: UsedLimits
  door: Map<string, DoorUse>
}

async function numbersOf(tx: AreaTx, now: Date): Promise<Numbers> {
  const { timeZone } = (await getArea(tx))!
  const day = dayOf(now, timeZone)
  return {
    timeZone, day,
    costs: await sumCosts(tx, { from: day, to: day, timeZone }),
    open: new Map((await countOpenRunsOfWorkflows(tx)).map((row) => [keyOf(row.package, row.workflow), row.open])),
    unknown: new Map((await countUnknownOfAgents(tx)).map((row) => [keyOf(row.package, row.agent), row.unknown])),
    limits: await readUsedLimits(tx, now, timeZone),
    door: new Map((await countDoorUse(tx, { now, since: new Date(now.getTime() - DOOR_USE_MS) })).map((row) => [keyOf(row.package, row.agent), row])),
  }
}

/** Every agent of the area with its state at this moment. */
export async function overviewOf(runtime: Pick<Runtime, 'store' | 'releases' | 'identities' | 'switches' | 'settings' | 'areaSettings' | 'clock'>, area: string): Promise<AreaOverview> {
  const [agents, { identities }, stops, numbers] = await Promise.all([
    agentsInUse(runtime, area),
    runtime.identities.list(area),
    runtime.switches.list(area),
    runtime.store.inArea(area, (tx) => numbersOf(tx, runtime.clock.now()), 'agents.numbers'),
  ])
  const closed = await closedFor(runtime.store, area, new Set(agents.map(({ pkg }) => pkg)))
  const isForTests = runtime.settings.areas.some(({ id, forTests }) => id === area && forTests)
  // another copy of the Runtime may have changed a model a moment ago
  await runtime.areaSettings.look()
  const models: ModelsOfArea = runtime.areaSettings.of(area, 'models')
  const answering = new Map(identities.filter(({ kind }) => kind === 'agent').map((row) => [keyOf(row.package, row.id), row]))
  const costs = new Map(numbers.costs.agents.map((row) => [keyOf(row.package, row.agent), row]))
  const needs = new Map<AgentInUse['pkg'], Map<string, string[]>>()
  const connectionsOf = ({ pkg, agent }: AgentInUse): string[] => {
    let ofPackage = needs.get(pkg)
    if (!ofPackage) needs.set(pkg, (ofPackage = new Map(needsOf(pkg).filter(({ kind }) => kind === 'agent').map(({ id, connections }) => [id, connections]))))
    return ofPackage.get(agent.id) ?? []
  }

  const problemsOf = (one: AgentInUse, identity: ShownIdentity | null): AgentProblem[] => {
    const key = keyOf(one.release.package, one.agent.id)
    const found = new Set<AgentProblem>()
    if (numbers.unknown.has(key)) found.add('unknown_results')
    if (identity && identity.state !== 'active') found.add(identity.state)
    // in an area for tests nobody needs an identity
    if (!isForTests) {
      if (!identity) found.add('no_sponsor')
      else if (connectionsOf(one).some((name) => !Object.hasOwn(identity.connections, name))) found.add('no_access')
    }
    if (closed.has(key)) found.add('base_closed')
    if (!Object.hasOwn(models, one.agent.model)) found.add('no_model')
    const limits = actionsOf(one).flatMap((action) => numbers.limits.of(one, action))
    if (limits.some(({ isFull }) => isFull)) found.add('limit_full')
    else if (limits.some(({ isNear }) => isNear)) found.add('limit_near')
    if ((costs.get(key)?.callsWithoutPrice ?? 0) > 0) found.add('no_price')
    return AGENT_PROBLEMS.filter((code) => found.has(code))
  }

  return {
    timeZone: numbers.timeZone, day: numbers.day, limits: numbers.limits,
    openRuns: [...numbers.open.values()].reduce((sum, open) => sum + open, 0),
    agents: agents.map((one) => {
      const key = keyOf(one.release.package, one.agent.id)
      const identity = answering.get(key) ?? null
      const door = numbers.door.get(key)
      return {
        one, identity, ...stoppedBy(one, stops, models, identity?.connections),
        today: costs.get(key) ?? NOTHING,
        openRuns: new Map(one.workflows.map(({ id }) => [id, numbers.open.get(keyOf(one.release.package, id)) ?? 0])),
        problems: problemsOf(one, identity),
        closedBases: closed.get(key) ?? [],
        door: door ? { keys: door.keys, runs: door.runs, runsWithoutCase: door.runsWithoutCase } : null,
      }
    }),
  }
}
