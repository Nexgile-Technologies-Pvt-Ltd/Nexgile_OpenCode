/**
 * MCH-10 (#2335): which workspaces may run where, by the rules of the pools (docs/cloud/own-machines.md, "Pools"). Pure; ./pools.ts reads the rows.
 *
 * - A pool with the rule `onlyHere` has the workspaces of its repositories and people for itself: they run on its machines and nowhere else. When two pools
 *   name the same repository, either is right; a workspace whose repositories belong to different pools has no place at all.
 * - `all` with `onlyHere` keeps every workspace out of our cloud. Which of the organisation's machines takes it stays a choice, unless a pool names it.
 * - Every other rule only says where a workspace runs when nobody chooses, and who is offered the pool.
 *
 * A workspace for Windows or macOS (MCH-11, #2336) never runs in our cloud, whatever the rules say: there is Linux only.
 *
 * The rules hold whether or not `cloud.own_machines` is on: a switch that is turned off must not send code to our cloud that may not go there.
 */
import type { MachineSystem, PlaceRule, PoolUsedBy, PoolWhenFull } from '@nexgile/platform-client'

export interface PoolRule {
  id: string
  name: string
  usedBy: PoolUsedBy
  onlyHere: boolean
  whenFull: PoolWhenFull
  repositoryIds: ReadonlySet<string>
  userIds: ReadonlySet<string>
}

/** A workspace, as far as the rules look at it. */
export interface Work {
  repositoryIds: readonly string[]
  /** Whose it is. Null for one of the organisation's agents: the rules for people do not ask who happens to be its owner. */
  userId: string | null
  /** What it runs on. */
  system: MachineSystem
}

/** Where a workspace lies: a machine with its pool, or our cloud. */
export type Place = 'cloud' | { poolId: string | null }

export interface Places {
  /** What a rule says of it, and which kind of rule; null: it may run everywhere. */
  rule: PlaceRule | null
  /** Pools of which each wants it for itself. There is no place for it. */
  conflict: PoolRule[] | null
  cloud: boolean
  /** The machines that are in no pool. */
  loose: boolean
  /** The pools that it may run in, by name. */
  pools: PoolRule[]
  /** Where it runs when nobody chooses; null: in our cloud, where there is one. */
  usual: PoolRule | null
}

const byName = (a: PoolRule, b: PoolRule) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1)

/** The rules by name: a change of a pool asks the same ones about every workspace of the organisation. */
const sorted = new WeakMap<readonly PoolRule[], PoolRule[]>()
function inOrder(rules: readonly PoolRule[]): PoolRule[] {
  let pools = sorted.get(rules)
  if (!pools) sorted.set(rules, (pools = [...rules].sort(byName)))
  return pools
}

export function placesFor(rules: readonly PoolRule[], work: Work): Places {
  const pools = inOrder(rules)
  const names = (p: PoolRule) => p.usedBy === 'listed' && (work.repositoryIds.some((id) => p.repositoryIds.has(id)) || (work.userId !== null && p.userIds.has(work.userId)))
  // each one that somebody wants for itself has to be satisfied: the repositories one by one, then the person
  const wants: Array<{ rule: PlaceRule; pools: PoolRule[] }> = []
  for (const id of work.repositoryIds) wants.push({ rule: 'repository', pools: pools.filter((p) => p.onlyHere && p.usedBy === 'listed' && p.repositoryIds.has(id)) })
  if (work.userId !== null) wants.push({ rule: 'person', pools: pools.filter((p) => p.onlyHere && p.usedBy === 'listed' && p.userIds.has(work.userId!)) })
  const bound = wants.filter((w) => w.pools.length > 0)
  if (bound.length > 0) {
    const both = bound[0]!.pools.filter((p) => bound.every((w) => w.pools.includes(p)))
    const rule = bound[0]!.rule
    if (both.length === 0) return { rule, conflict: [...new Set(bound.flatMap((w) => w.pools))].sort(byName), cloud: false, loose: false, pools: [], usual: null }
    return { rule, conflict: null, cloud: false, loose: false, pools: both, usual: both[0]! }
  }
  const offered = pools.filter((p) => p.usedBy !== 'listed' || names(p))
  const everyone = pools.find((p) => p.onlyHere && p.usedBy === 'all') ?? null
  const usual = offered.find(names) ?? everyone ?? offered.find((p) => p.usedBy === 'all') ?? null
  return { rule: everyone ? 'everyone' : null, conflict: null, cloud: everyone === null && work.system === 'linux', loose: true, pools: offered, usual }
}

/** Whether a workspace that lies there may start there. Only a rule for itself says no: who is offered a pool today is no question to one that is there. */
export function mayStayAt(rules: readonly PoolRule[], work: Work, place: Place): boolean {
  if (place === 'cloud' && work.system !== 'linux') return false
  const places = placesFor(rules, work)
  if (places.rule === null) return true
  if (places.rule === 'everyone') return place !== 'cloud'
  return place !== 'cloud' && place.poolId !== null && places.pools.some((p) => p.id === place.poolId)
}
