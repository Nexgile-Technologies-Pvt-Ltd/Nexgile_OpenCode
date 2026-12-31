/**
 * MCH-10 (#2335): on which machine of the organisation a workspace runs, or whether it runs in our cloud (docs/cloud/own-machines.md, "Pools"). The rules
 * are ./rules.ts; here they meet the machines as they are now.
 *
 * - `destination`: where a new workspace goes, by what somebody chose and by the rules. It is refused when the choice is against a rule.
 * - `take`: the machine there with the most room. When there is none, the pool says whether the workspace waits or goes to our cloud; one that no machine of the
 *   pool can ever take is refused at once.
 * - `needs`: the same for a workspace that is there already, before each start. One that lies in a place which a rule forbids does not start. One that never
 *   started lies nowhere yet, so the rules of now say where it goes.
 *
 * The caller holds the organisation's limit lock, so two at once do not both get the last place.
 */
import type { OrgTx } from '@nexgile/db'
import { isWaitedFor, RESOURCE_CLASS_SIZES, type PlaceProblem, type PlaceRule, type ResourceClassName, type WorkspacePlaces } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { placedWorkspaces, poolOf, rulesOf, type PlacedWorkspace } from './pools.ts'
import { mayStayAt, placesFor, type Places, type PoolRule, type Work } from './rules.ts'
import { machinesOf, problemWith, trustedWith, useOf, type MachineRow, type MachineUse } from './store.ts'

/** Who gets the workspace, and how large it is. */
export interface For {
  userId: string
  isAdmin: boolean
  size: ResourceClassName
}

/** Where a workspace goes. `pools`: each of them is right; `pool`: the one that it says it is for. */
export type Destination = { kind: 'cloud' } | { kind: 'loose' } | { kind: 'pool'; pool: PoolRule; pools: PoolRule[]; hasCloud: boolean }
/** `refused`: no waiting helps. It is no exception, because the limits of the plan are said first. */
export type Taken = { machine: MachineRow } | { waits: PlaceProblem } | { refused: ApiError } | 'cloud'

/** A machine as somebody sees it who wants a workspace on it. */
export interface Seen {
  m: MachineRow
  use: MachineUse
  problem: Exclude<PlaceProblem, 'none'> | null
}

/** Where a machine of each kind stands on the way to work: the nearest one is what a person hears. */
const NEAREST: ReadonlyArray<Exclude<PlaceProblem, 'none'>> = ['full', 'not_ready', 'clock', 'outdated', 'paused', 'away', 'too_small', 'not_trusted']
/** Why none of them takes one; null: one does. */
export const nearestProblem = (seen: readonly Seen[]): PlaceProblem | null => (seen.some((s) => s.problem === null) ? null : (NEAREST.find((p) => seen.some((s) => s.problem === p)) ?? 'none'))

/** The one with the most room; null: none takes it. */
export function bestOf(seen: readonly Seen[]): Seen | null {
  const room = (s: Seen) => ('memoryMiB' in s.m.facts ? s.m.facts.memoryMiB - s.use.memoryMiB : 0)
  return seen.filter((s) => s.problem === null).sort((a, b) => room(b) - room(a) || a.use.workspaces - b.use.workspaces || (a.m.id < b.m.id ? -1 : 1))[0] ?? null
}

/** The words of a refusal where a new workspace is wanted. Nobody is told a machine's name. */
const LOOSE_WORDS: Record<PlaceProblem, string> = {
  none: 'This organisation has no machine of its own yet.',
  away: "The organisation's machines are away. Try again when one is back, or choose our cloud.",
  paused: "The organisation's machines are paused.",
  full: "The organisation's machines are full. Stop or delete a workspace there, choose a smaller size, or choose our cloud.",
  too_small: "The organisation's machines are too small for a workspace of this size. Choose a smaller one.",
  not_trusted: "The organisation's machines are for trusted people only. An owner or admin says who that is.",
  clock: "The clock of the organisation's machine is wrong. An administrator has to set it.",
  outdated: "The program on the organisation's machine is too old. An administrator has to update it.",
  not_ready: "The organisation's machine is still getting ready. Try again in a few minutes.",
}
/** The same of a pool, whose name everybody may know. */
const POOL_WORDS: Record<PlaceProblem, (name: string) => string> = {
  none: (name) => `The pool "${name}" has no machine yet.`,
  away: (name) => `The machines of the pool "${name}" are away.`,
  paused: (name) => `The machines of the pool "${name}" are paused.`,
  full: (name) => `The machines of the pool "${name}" are full.`,
  too_small: (name) => `The machines of the pool "${name}" are too small for a workspace of this size. Choose a smaller one.`,
  not_trusted: (name) => `The machines of the pool "${name}" are for trusted people only. An owner or admin says who that is.`,
  clock: (name) => `The clock of the machine in the pool "${name}" is wrong. An administrator has to set it.`,
  outdated: (name) => `The program on the machine in the pool "${name}" is too old. An administrator has to update it.`,
  not_ready: (name) => `The machine of the pool "${name}" is still getting ready.`,
}
export const poolWords = (problem: PlaceProblem, name: string): string => POOL_WORDS[problem](name)

const listOf = (names: readonly string[]) => names.map((n) => `"${n}"`).join(names.length === 2 ? ' and ' : ', ')
const BOUND_WORDS: Record<PlaceRule, (names: string) => string> = {
  repository: (names) => `A repository of this workspace is worked on only on machines of the organisation, in the pool ${names}.`,
  person: (names) => `Workspaces of this person run only on machines of the organisation, in the pool ${names}.`,
  everyone: () => 'Workspaces of this organisation run only on its own machines.',
}

/** 409: a rule of a pool forbids the place. The names of the pools say where it may run instead. */
export function onlyOnMachines(places: Places): ApiError {
  if (places.conflict) {
    const pools = places.conflict.map((p) => p.name)
    return new ApiError('conflict', `The rules of the pools ${listOf(pools)} each want this workspace for themselves, so it has no place. Make one workspace for each.`, { details: { reason: 'pools_conflict', pools } })
  }
  const pools = places.pools.map((p) => p.name)
  return new ApiError('conflict', BOUND_WORDS[places.rule ?? 'everyone'](listOf(pools)), { details: { reason: 'only_on_machines', rule: places.rule, pools } })
}

const noMachine = (problem: PlaceProblem, words: string, pool?: PoolRule) => new ApiError('conflict', words, { details: { reason: 'no_machine', problem, ...(pool ? { pool: pool.name } : {}) } })

export interface PlacementDeps {
  now(): number
  /** Throws while `cloud.own_machines` is off for the organisation. */
  requireOn(orgId: string): void
  enabled(orgId: string): boolean
}

export class Placement {
  constructor(private readonly deps: PlacementDeps) {}

  /** The machines of these pools (null: those in none) as this person finds them. */
  async look(tx: OrgTx, pools: readonly PoolRule[] | null, of: For): Promise<Seen[]> {
    return (await this.lookAtAll(tx, of)).filter(({ m }) => (pools ? pools.some((p) => p.id === m.poolId) : m.poolId === null))
  }

  async lookAtAll(tx: OrgTx, of: For): Promise<Seen[]> {
    const now = this.deps.now()
    const machines = await machinesOf(tx)
    const [use, trusted] = [await useOf(tx, machines.map((m) => m.id)), await trustedWith(tx, of.userId)]
    return machines.map((m) => ({ m, use: use.get(m.id)!, problem: problemWith(m, use.get(m.id)!, { size: of.size, isTrusted: of.isAdmin || trusted.has(m.id), now }) }))
  }

  /** Where a new workspace of a person goes. `chosen`: what they asked for; without it the rules say. */
  async destination(tx: OrgTx, work: Work, chosen: { runsOn?: 'cloud' | 'own_machines' | undefined; poolId?: string | undefined }, hasCloud: boolean): Promise<Destination> {
    const places = placesFor(await rulesOf(tx), work)
    if (places.conflict) throw onlyOnMachines(places)
    const inPool = (pool: PoolRule): Destination => {
      this.deps.requireOn(tx.orgId)
      return { kind: 'pool', pool, pools: places.rule && places.rule !== 'everyone' ? places.pools : [pool], hasCloud: hasCloud && places.cloud }
    }
    if (chosen.poolId) {
      const pool = places.pools.find((p) => p.id === chosen.poolId)
      if (pool) return inPool(pool)
      if (!(await poolOf(tx, chosen.poolId))) throw new ApiError('not_found', 'This pool was not found.')
      if (places.rule && places.rule !== 'everyone') throw onlyOnMachines(places)
      throw new ApiError('conflict', 'This pool is for the workspaces of other repositories and people.', { details: { reason: 'pool_not_offered' } })
    }
    if (chosen.runsOn === 'cloud') {
      if (!places.cloud) throw onlyOnMachines(places)
      return { kind: 'cloud' }
    }
    // a pool that a rule names goes before the machines that are in none
    if (places.usual && (chosen.runsOn === undefined || !places.loose)) {
      if (places.cloud && hasCloud && !this.deps.enabled(tx.orgId)) return { kind: 'cloud' }
      return inPool(places.usual)
    }
    if (chosen.runsOn === 'own_machines' || (!hasCloud && this.deps.enabled(tx.orgId))) {
      this.deps.requireOn(tx.orgId)
      const pool = places.usual ?? places.pools[0]
      if (pool && (await machinesOf(tx)).every((m) => m.poolId !== null)) return inPool(pool)
      return { kind: 'loose' }
    }
    return { kind: 'cloud' }
  }

  /** What a person chooses from for a workspace with these repositories, with what stands in the way of each now. */
  async places(tx: OrgTx, repositoryIds: readonly string[], of: For, hasCloud: boolean): Promise<WorkspacePlaces> {
    const places = placesFor(await rulesOf(tx), { repositoryIds: repositoryIds.map((r) => r.toLowerCase()), userId: of.userId })
    if (places.conflict) return { items: [], rule: places.rule, conflict: places.conflict.map((p) => p.name) }
    const seen = await this.lookAtAll(tx, of)
    const loose = seen.filter((s) => s.m.poolId === null)
    const items: WorkspacePlaces['items'] = []
    if (places.cloud && hasCloud) items.push({ kind: 'cloud', problem: null, isUsual: false })
    if (places.loose && loose.length > 0) items.push({ kind: 'own_machines', problem: nearestProblem(loose), isUsual: false })
    for (const pool of places.pools) {
      items.push({ kind: 'pool', problem: nearestProblem(seen.filter((s) => s.m.poolId === pool.id)), pool: { id: pool.id, name: pool.name, whenFull: hasCloud ? pool.whenFull : 'wait' }, isUsual: false })
    }
    const usual = places.usual ? items.find((i) => i.pool?.id === places.usual!.id) : items[0]
    if (usual) usual.isUsual = true
    return { items, rule: places.rule, conflict: null }
  }

  /** Where a new workspace of the organisation's agents goes: to our cloud as ever, unless a rule forbids it. */
  async destinationOfAgent(tx: OrgTx, work: Omit<Work, 'userId'>): Promise<Destination> {
    const places = placesFor(await rulesOf(tx), { ...work, userId: null })
    if (places.conflict) throw onlyOnMachines(places)
    if (places.cloud) return { kind: 'cloud' }
    this.deps.requireOn(tx.orgId)
    return { kind: 'pool', pool: places.usual!, pools: places.rule === 'everyone' ? [places.usual!] : places.pools, hasCloud: false }
  }

  /** The machine for a new workspace there. One that nobody has to wait for in vain waits, or goes to our cloud when the pool says so. */
  async take(tx: OrgTx, to: Exclude<Destination, { kind: 'cloud' }>, of: For): Promise<Taken> {
    const seen = await this.look(tx, to.kind === 'pool' ? to.pools : null, of)
    const best = bestOf(seen)
    if (best) return { machine: best.m }
    const problem = nearestProblem(seen)!
    if (to.kind === 'loose') return { refused: noMachine(problem, LOOSE_WORDS[problem]) }
    if (to.pool.whenFull === 'cloud' && to.hasCloud) return 'cloud'
    if (!isWaitedFor(problem)) return { refused: noMachine(problem, POOL_WORDS[problem](to.pool.name), to.pool) }
    return { waits: problem }
  }

  /**
   * Where this workspace has to get a machine before it starts: the pools whose machines are right. `cloud`: nowhere, it runs in ours. `there`: it has its
   * machine. Throws when a rule forbids the place where it lies, or when the pool that it waited for is gone.
   */
  async needs(tx: OrgTx, workspaceId: string): Promise<'cloud' | 'there' | { pool: PoolRule; pools: PoolRule[] }> {
    const rules = await rulesOf(tx)
    const [ws] = await placedWorkspaces(tx, [workspaceId])
    if (!ws) return 'cloud'
    return this.needsOf(tx, rules, ws)
  }

  async needsOf(tx: OrgTx, rules: readonly PoolRule[], ws: PlacedWorkspace): Promise<'cloud' | 'there' | { pool: PoolRule; pools: PoolRule[] }> {
    const places = placesFor(rules, ws)
    if (ws.place) {
      if (!mayStayAt(rules, ws, ws.place)) throw onlyOnMachines(places)
      return ws.place === 'cloud' ? 'cloud' : 'there'
    }
    if (places.conflict) throw onlyOnMachines(places)
    if (places.rule && places.rule !== 'everyone') return { pool: places.pools.find((p) => p.id === ws.waitsFor) ?? places.usual!, pools: places.pools }
    if (ws.waitsFor) {
      const pool = rules.find((p) => p.id === ws.waitsFor)
      if (pool) return { pool, pools: [pool] }
      if (places.cloud) {
        const gone = await poolOf(tx, ws.waitsFor, { removed: true })
        throw new ApiError('conflict', `The pool "${gone?.name ?? ''}" of this workspace was removed. Delete the workspace, which has nothing in it yet, and make a new one.`, { details: { reason: 'pool_removed' } })
      }
    }
    return places.cloud ? 'cloud' : { pool: places.usual!, pools: [places.usual!] }
  }
}

/** Takes the room of one more, so that the next one in the same look does not get it too. */
export function reserve(seen: Seen, size: ResourceClassName): void {
  const needs = RESOURCE_CLASS_SIZES[size]
  seen.use.workspaces += 1
  seen.use.running += 1
  seen.use.memoryMiB += needs.memoryMiB
  seen.use.processors += needs.cpus
}
