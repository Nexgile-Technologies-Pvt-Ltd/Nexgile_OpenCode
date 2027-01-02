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
 * Where the installation has no cloud, every workspace goes to the organisation's machines, also a person's own one and those of agents: to what a rule names, else to
 * the machines that are in no pool, else to the first pool with a machine.
 *
 * A workspace is for one system (MCH-11, #2336): only the machines that have it are right, and our cloud only for Linux.
 *
 * The caller holds the organisation's limit lock, so two at once do not both get the last place.
 */
import type { OrgTx } from '@nexgile/db'
import { isWaitedFor, MACHINE_LIMITS, MACHINE_SYSTEMS, RESOURCE_CLASS_SIZES, type GraphicsCardKind, type MachineSystem, type PlaceProblem, type PlaceRule, type ResourceClassName, type WorkspacePlaces } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { placedWorkspaces, poolOf, rulesOf, type PlacedWorkspace } from './pools.ts'
import { mayStayAt, placesFor, type Places, type PoolRule, type Work } from './rules.ts'
import { cardsOf, hasMemoryFor, machineOf, machinesOf, problemWith, trustedWith, useOf, type MachineRow, type MachineUse } from './store.ts'

/** Who gets the workspace, and how large it is. */
export interface For {
  userId: string
  isAdmin: boolean
  size: ResourceClassName
  system: MachineSystem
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
const NEAREST: ReadonlyArray<Exclude<PlaceProblem, 'none'>> = ['full', 'disk', 'not_ready', 'clock', 'outdated', 'paused', 'away', 'too_small', 'no_card', 'not_trusted', 'other_system']
/** Why none of them takes one; null: one does. */
export const nearestProblem = (seen: readonly Seen[]): PlaceProblem | null => (seen.some((s) => s.problem === null) ? null : (NEAREST.find((p) => seen.some((s) => s.problem === p)) ?? 'none'))

/** The one with the most room; null: none takes it. What needs no graphics card goes to a machine with one only where there is no other, so that the card finds room beside it. */
export function bestOf(seen: readonly Seen[], size: ResourceClassName): Seen | null {
  const hasCard = (s: Seen) => Number(cardsOf(s.m).length > 0)
  const room = (s: Seen) => ('memoryMiB' in s.m.facts ? s.m.facts.memoryMiB - s.use.memoryMiB : 0)
  return seen.filter((s) => s.problem === null).sort((a, b) => (size === 'gpu' ? 0 : hasCard(a) - hasCard(b)) || room(b) - room(a) || a.use.workspaces - b.use.workspaces || (a.m.id < b.m.id ? -1 : 1))[0] ?? null
}

/** The words of a refusal where a new workspace is wanted. Nobody is told a machine's name. */
const LOOSE_WORDS: Record<PlaceProblem, string> = {
  none: 'This organisation has no machine of its own yet.',
  other_system: 'None of the organisation\'s machines here has the system that this workspace is for.',
  away: "The organisation's machines are away. Try again when one is back, or choose our cloud.",
  paused: "The organisation's machines are paused.",
  full: "The organisation's machines are full. Stop or delete a workspace there, choose a smaller size, or choose our cloud.",
  disk: "The organisation's machines have too little free disk for a workspace of this size. Choose a smaller size, or choose our cloud.",
  too_small: "The organisation's machines are too small for a workspace of this size. Choose a smaller one.",
  no_card: "None of the organisation's machines here has a graphics card that is ready. Choose another size, or a pool that has one.",
  not_trusted: "The organisation's machines are for trusted people only. An owner or admin says who that is.",
  clock: "The clock of the organisation's machine is wrong. An administrator has to set it.",
  outdated: "The program on the organisation's machine is too old. An administrator has to update it.",
  not_ready: "The organisation's machine is still getting ready. Try again in a few minutes.",
}
/** The same of a pool, whose name everybody may know. */
const POOL_WORDS: Record<PlaceProblem, (name: string) => string> = {
  none: (name) => `The pool "${name}" has no machine yet.`,
  other_system: (name) => `No machine of the pool "${name}" has the system that this workspace is for.`,
  away: (name) => `The machines of the pool "${name}" are away.`,
  paused: (name) => `The machines of the pool "${name}" are paused.`,
  full: (name) => `The machines of the pool "${name}" are full.`,
  disk: (name) => `The machines of the pool "${name}" have too little free disk for a workspace of this size.`,
  too_small: (name) => `The machines of the pool "${name}" are too small for a workspace of this size. Choose a smaller one.`,
  no_card: (name) => `No machine of the pool "${name}" has a graphics card that is ready. Choose another size, or another place.`,
  not_trusted: (name) => `The machines of the pool "${name}" are for trusted people only. An owner or admin says who that is.`,
  clock: (name) => `The clock of the machine in the pool "${name}" is wrong. An administrator has to set it.`,
  outdated: (name) => `The program on the machine in the pool "${name}" is too old. An administrator has to update it.`,
  not_ready: (name) => `The machine of the pool "${name}" is still getting ready.`,
}
/** The pools whose machines are right for a workspace, and the one that it says it is for. Null: the machines that are in no pool. */
export type Wanted = { pool: PoolRule; pools: PoolRule[] } | { pool: null; pools: null }

/** Why none of these machines takes it: the words of the refusal of a start. */
export const noneOf = ({ pool }: Wanted, problem: PlaceProblem, hasCloud: boolean): ApiError =>
  pool ? noMachine(problem, POOL_WORDS[problem](pool.name), pool) : noMachine(problem, looseWords(problem, hasCloud))

/** Our cloud is offered only where there is one. */
const looseWords = (problem: PlaceProblem, hasCloud: boolean) => (hasCloud ? LOOSE_WORDS[problem] : LOOSE_WORDS[problem].replace(', or choose our cloud', ''))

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

/** 409: our cloud has Linux only. */
const notInCloud = () => new ApiError('conflict', 'Our cloud runs Linux only. A workspace for another system needs a machine of the organisation.', { details: { reason: 'other_system' } })

const noMachine = (problem: PlaceProblem, words: string, pool?: PoolRule) => new ApiError('conflict', words, { details: { reason: 'no_machine', problem, ...(pool ? { pool: pool.name } : {}) } })

/** Our cloud as an organisation finds it: the graphics card of its size `gpu`; null: that size is not offered to it. */
export interface CloudPlace {
  card: GraphicsCardKind | null
}

const inCloud = (cloud: CloudPlace, size: ResourceClassName): WorkspacePlaces['items'][number] => ({
  kind: 'cloud', problem: size === 'gpu' && !cloud.card ? 'no_card' : null, isUsual: false, cards: cloud.card ? [cloud.card] : [],
})

/** The kinds of cards on these machines, without those that the person may not use. Nothing in it says how many there are, or on which machine. */
function kindsOf(seen: ReadonlyArray<Pick<Seen, 'm' | 'problem'>>): GraphicsCardKind[] {
  const kinds = new Map<string, GraphicsCardKind>()
  for (const { m, problem } of seen) if (problem !== 'not_trusted' && problem !== 'other_system') for (const { name, memoryMiB } of cardsOf(m)) kinds.set(`${memoryMiB} ${name}`, { name, memoryMiB })
  return [...kinds.values()].sort((a, b) => b.memoryMiB - a.memoryMiB || (a.name < b.name ? -1 : 1)).slice(0, MACHINE_LIMITS.cardKinds)
}

/**
 * Where a workspace goes on the organisation's own machines when nobody chose a place: to those in no pool (null), else to its first pool with a machine. One with
 * a graphics card goes to the first of these places that has one. `hasLoose`: whether a machine in no pool is right.
 */
function ownPlace(all: readonly MachineRow[], pools: readonly PoolRule[], { size, system, hasLoose = true }: { size: ResourceClassName | undefined; system: MachineSystem; hasLoose?: boolean }): PoolRule | null {
  const machines = all.filter((m) => m.system === system && (hasLoose || m.poolId !== null))
  const at = (poolId: string | null) => machines.filter((m) => m.poolId === poolId)
  const isRight = (poolId: string | null) => at(poolId).some((m) => size !== 'gpu' || cardsOf(m).length > 0)
  if (isRight(null)) return null
  return pools.find((p) => isRight(p.id)) ?? (at(null).length > 0 ? null : (pools[0] ?? null))
}

/** The pool that a rule names for a workspace. For another system than Linux only when it has a machine with that: the same repository may have a build for each. */
const usualFor = ({ usual }: Places, machines: readonly MachineRow[], system: MachineSystem): PoolRule | null =>
  usual && (system === 'linux' || machines.some((m) => m.poolId === usual.id && m.system === system)) ? usual : null

export interface PlacementDeps {
  now(): number
  /** Throws while `cloud.own_machines` is off for the organisation. */
  requireOn(orgId: string): void
  enabled(orgId: string): boolean
  /** Whether the installation has a cloud of its own for workspaces. */
  hasCloud(): boolean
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
    return machines.map((m) => ({ m, use: use.get(m.id)!, problem: problemWith(m, use.get(m.id)!, { system: of.system, size: of.size, isTrusted: of.isAdmin || trusted.has(m.id), now }) }))
  }

  /** Where a new workspace of a person goes. `chosen`: what they asked for; without it the rules say. */
  async destination(tx: OrgTx, work: Work, chosen: { runsOn?: 'cloud' | 'own_machines' | undefined; poolId?: string | undefined; resourceClass?: ResourceClassName | undefined }, hasCloud: boolean): Promise<Destination> {
    const places = placesFor(await rulesOf(tx, work.repositoryIds), work)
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
      if (work.system !== 'linux') throw notInCloud()
      if (!places.cloud) throw onlyOnMachines(places)
      return { kind: 'cloud' }
    }
    if (work.system !== 'linux') {
      this.deps.requireOn(tx.orgId)
      const machines = await machinesOf(tx)
      const usual = chosen.runsOn === undefined || !places.loose ? usualFor(places, machines, work.system) : null
      const pool = usual ?? ownPlace(machines, places.pools, { size: chosen.resourceClass, system: work.system, hasLoose: places.loose })
      return pool ? inPool(pool) : { kind: 'loose' }
    }
    // a pool that a rule names goes before the machines that are in none
    if (places.usual && (chosen.runsOn === undefined || !places.loose)) {
      if (places.cloud && hasCloud && !this.deps.enabled(tx.orgId)) return { kind: 'cloud' }
      return inPool(places.usual)
    }
    if (chosen.runsOn === 'own_machines' || (!hasCloud && this.deps.enabled(tx.orgId))) {
      this.deps.requireOn(tx.orgId)
      const pool = ownPlace(await machinesOf(tx), places.usual ? [places.usual] : places.pools, { size: chosen.resourceClass, system: work.system })
      return pool ? inPool(pool) : { kind: 'loose' }
    }
    return { kind: 'cloud' }
  }

  /**
   * What a person chooses from for a workspace with these repositories, with what stands in the way of each now. `cloud`: null where the installation has none.
   * While the switch of the machines is off there is only our cloud, which has a choice of its own once it has graphics cards.
   */
  async places(tx: OrgTx, repositoryIds: readonly string[], of: For, cloud: CloudPlace | null): Promise<WorkspacePlaces> {
    const hasCloud = cloud !== null
    const places = placesFor(await rulesOf(tx, repositoryIds), { repositoryIds: repositoryIds.map((r) => r.toLowerCase()), userId: of.userId, system: of.system })
    const seen = await this.lookAtAll(tx, of)
    const systems = this.deps.enabled(tx.orgId) ? MACHINE_SYSTEMS.filter((s) => s === 'linux' || seen.some(({ m }) => m.system === s)) : []
    const ofSystem = systems.length > 1 ? { systems } : {}
    if (places.conflict) return { items: [], rule: places.rule, conflict: places.conflict.map((p) => p.name), ...ofSystem }
    // what has another system alone is no place for this one. A pool without a machine is, because one may come
    const fits = (there: readonly Seen[]) => there.length === 0 || there.some((s) => s.m.system === of.system)
    const loose = seen.filter((s) => s.m.poolId === null)
    const items: WorkspacePlaces['items'] = []
    if (places.cloud && hasCloud) items.push(inCloud(cloud, of.size))
    if (this.deps.enabled(tx.orgId)) {
      if (places.loose && loose.length > 0 && fits(loose)) items.push({ kind: 'own_machines', problem: nearestProblem(loose), isUsual: false, cards: kindsOf(loose) })
      const goesToCloud = hasCloud && of.system === 'linux' && (of.size !== 'gpu' || cloud.card !== null)
      for (const pool of places.pools) {
        const there = seen.filter((s) => s.m.poolId === pool.id)
        if (places.loose && (!fits(there) || (there.length === 0 && of.system !== 'linux'))) continue
        items.push({ kind: 'pool', problem: nearestProblem(there), pool: { id: pool.id, name: pool.name, whenFull: goesToCloud ? pool.whenFull : 'wait' }, isUsual: false, cards: kindsOf(there) })
      }
    }
    const first = usualFor(places, seen.map((s) => s.m), of.system) ?? (hasCloud && places.cloud && (of.size !== 'gpu' || cloud.card) ? undefined : ownPlace(seen.map((s) => s.m), places.pools, { size: of.size, system: of.system, hasLoose: places.loose }))
    const usual = items.find((i) => (first === undefined ? i.kind === 'cloud' : first ? i.pool?.id === first.id : i.kind === 'own_machines')) ?? items[0]
    if (usual) usual.isUsual = true
    return { items, rule: places.rule, conflict: null, ...ofSystem }
  }

  /**
   * Where a workspace is that is there already: on its machine, on one of a pool that it waits for, or in our cloud (null). `at` is the machine it has, or those
   * that it may get.
   */
  private async whereIs(tx: OrgTx, workspaceId: string): Promise<{ pool: { id: string; name: string } | null; at: MachineRow[]; isPlaced: boolean } | null> {
    const [ws] = await tx.named('machines.of_workspace')<{ machineId: string | null; poolId: string | null }>`
      select own_machine_id as "machineId", own_machine_pool_id as "poolId" from workspaces where org_id = ${tx.orgId} and id = ${workspaceId}`
    if (ws?.machineId) {
      const m = await machineOf(tx, ws.machineId, { removed: true })
      const pool = m?.poolId ? await poolOf(tx, m.poolId) : null
      return { pool: pool && { id: pool.id, name: pool.name }, at: m && !m.removedAt ? [m] : [], isPlaced: true }
    }
    let to: Wanted | null = null
    try {
      const needs = await this.needs(tx, workspaceId)
      if (typeof needs === 'object') to = needs
    } catch (err) {
      // a rule refuses it where it lies: its start says so
      if (!(err instanceof ApiError)) throw err
    }
    if (!to) return null
    const ids = to.pools && new Set(to.pools.map((p) => p.id))
    return { pool: to.pool && { id: to.pool.id, name: to.pool.name }, at: (await machinesOf(tx)).filter((m) => (ids ? m.poolId !== null && ids.has(m.poolId) : m.poolId === null)), isPlaced: false }
  }

  /** What waiting does not change for another size of a workspace that is there. */
  private static readonly forSize = (at: readonly MachineRow[], size: ResourceClassName): 'no_card' | 'too_small' | null => {
    if (size === 'gpu' && at.every((m) => cardsOf(m).length === 0)) return 'no_card'
    return at.length > 0 && at.every((m) => !hasMemoryFor(m, size)) ? 'too_small' : null
  }

  /** The place of a workspace that is there, with the graphics cards of that place. */
  async placeOf(tx: OrgTx, workspaceId: string, size: ResourceClassName, cloud: CloudPlace | null): Promise<WorkspacePlaces> {
    const where = await this.whereIs(tx, workspaceId)
    if (!where) return { items: cloud ? [{ ...inCloud(cloud, size), isUsual: true }] : [], rule: null, conflict: null }
    const problem = Placement.forSize(where.at, size)
    const cards = kindsOf(where.at.map((m) => ({ m, problem })))
    return { items: [{ ...(where.pool ? { kind: 'pool' as const, pool: { ...where.pool, whenFull: 'wait' as const } } : { kind: 'own_machines' as const }), problem, isUsual: true, cards }], rule: null, conflict: null }
  }

  /** Whether a workspace that is there runs on a machine of the organisation. Refused when no machine there can ever run it in this size. */
  async mayHaveSize(tx: OrgTx, workspaceId: string, size: ResourceClassName): Promise<boolean> {
    const where = await this.whereIs(tx, workspaceId)
    if (!where) return false
    const problem = Placement.forSize(where.at, size)
    if (problem === null) return true
    if (!where.isPlaced && where.pool) throw new ApiError('conflict', POOL_WORDS[problem](where.pool.name), { details: { reason: 'no_machine', problem, pool: where.pool.name } })
    throw new ApiError('conflict', problem === 'no_card' ? 'The machine of this workspace has no graphics card that is ready.' : 'The machine of this workspace is too small for this size.', { details: { reason: 'no_machine', problem } })
  }

  /** Where a new workspace of the organisation's agents goes: to our cloud as ever, unless a rule forbids it or there is none. */
  async destinationOfAgent(tx: OrgTx, work: Omit<Work, 'userId' | 'system'>): Promise<Destination> {
    const places = placesFor(await rulesOf(tx, work.repositoryIds), { ...work, userId: null, system: 'linux' })
    if (places.conflict) throw onlyOnMachines(places)
    if (places.cloud && this.deps.hasCloud()) return { kind: 'cloud' }
    this.deps.requireOn(tx.orgId)
    const pool = places.usual ?? ownPlace(await machinesOf(tx), places.pools, { size: undefined, system: 'linux' })
    if (!pool) return { kind: 'loose' }
    return { kind: 'pool', pool, pools: places.rule && places.rule !== 'everyone' ? places.pools : [pool], hasCloud: false }
  }

  /** The machine for a new workspace there. One that nobody has to wait for in vain waits, or goes to our cloud when the pool says so. */
  async take(tx: OrgTx, to: Exclude<Destination, { kind: 'cloud' }>, of: For): Promise<Taken> {
    const seen = await this.look(tx, to.kind === 'pool' ? to.pools : null, of)
    const best = bestOf(seen, of.size)
    if (best) return { machine: best.m }
    const problem = nearestProblem(seen)!
    if (to.kind === 'loose') return { refused: noneOf({ pool: null, pools: null }, problem, this.deps.hasCloud()) }
    if (to.pool.whenFull === 'cloud' && to.hasCloud) return 'cloud'
    if (!isWaitedFor(problem)) return { refused: noMachine(problem, POOL_WORDS[problem](to.pool.name), to.pool) }
    return { waits: problem }
  }

  /**
   * Where this workspace has to get a machine before it starts. `cloud`: nowhere, it runs in ours. `there`: it has its machine. Throws when a rule forbids the place where it lies, or when the pool that it waited for is gone.
   */
  async needs(tx: OrgTx, workspaceId: string): Promise<'cloud' | 'there' | Wanted> {
    const [ws] = await placedWorkspaces(tx, [workspaceId])
    if (!ws) return 'cloud'
    return this.needsOf(tx, await rulesOf(tx, ws.repositoryIds), ws)
  }

  async needsOf(tx: OrgTx, rules: readonly PoolRule[], ws: PlacedWorkspace, machines?: readonly MachineRow[]): Promise<'cloud' | 'there' | Wanted> {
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
      if (places.cloud || !places.usual) {
        const gone = await poolOf(tx, ws.waitsFor, { removed: true })
        throw new ApiError('conflict', `The pool "${gone?.name ?? ''}" of this workspace was removed. Delete the workspace, which has nothing in it yet, and make a new one.`, { details: { reason: 'pool_removed' } })
      }
    }
    if (places.cloud && this.deps.hasCloud()) return 'cloud'
    if (!places.cloud && !places.usual) throw notInCloud()
    const pool = places.usual ?? ownPlace(machines ?? (await machinesOf(tx)), places.pools, { size: undefined, system: ws.system })
    return pool ? { pool, pools: [pool] } : { pool: null, pools: null }
  }
}

/** Takes the room of one more, so that the next one in the same look does not get it too. */
export function reserve(seen: Seen, size: ResourceClassName): void {
  const needs = RESOURCE_CLASS_SIZES[size]
  seen.use.workspaces += 1
  seen.use.running += 1
  seen.use.memoryMiB += needs.memoryMiB
  seen.use.processors += needs.cpus
  if (size === 'gpu') seen.use.cards += 1
}
