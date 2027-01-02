/**
 * MCH-9 (#2334): the runners on the machines of organisations, for the runners module (`runners/machines.ts`): a provider for each machine, whether a workspace
 * may start on its machine, and what has to be removed on one that is away.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { memberMay } from '../../authz/own-roles.ts'
import { isWaitedFor, type MachineSystem, type ResourceClassName } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import type { Logger } from '../../observability/logger.ts'
import type { InOrg, LeftThere, LineOnMachines, MachineOf, MachinePresence, MachineRunners, StartingWorkspace } from '../runners/machines.ts'
import { runnerProviderNotConfigured } from '../runners/errors.ts'
import { RunnersAwayError } from '../runners/provider.ts'
import { OWN_MACHINES_PROVIDER, OwnMachineRunnerProvider, type OwnMachineProviderDeps } from '../runners/providers/own-machines.ts'
import type { WorkspaceRow } from '../runners/store.ts'
import type { MachineHub } from './hub.ts'
import { bestOf, nearestProblem, noneOf, onlyOnMachines, reserve, type Placement, type Seen } from './placement.ts'
import { placedWorkspaces, rulesOf } from './pools.ts'
import { mayStayAt, placesFor } from './rules.ts'
import { AWAY_MS, doneWith, isConnected, leave, leftoversOf, machineOf, machinesOf, problemToRun, problemWith, useOf, type Leftover, type RunProblem, type MachineUse } from './store.ts'

/** What a person hears whose workspace cannot start on its machine. The name of the machine is not theirs to know. */
const WORDS: Record<RunProblem, string> = {
  other_system: 'The machine of this workspace was set up again with another system. The workspace cannot start there any more; what was pushed is safe.',
  removed: 'The machine of this workspace was removed from the organisation. The workspace cannot start any more; what was pushed is safe.',
  away: 'The machine of this workspace is away. The workspace can start when it is back.',
  emptied: 'An administrator emptied the machine of this workspace. The workspace can start when the machine takes work again.',
  outdated: 'The program on the machine of this workspace is too old. An administrator has to update it.',
  clock: 'The clock of the machine of this workspace is wrong. An administrator has to set it.',
  not_ready: 'The machine of this workspace is still getting ready. Try again in a few minutes.',
  not_trusted: 'The machine of this workspace is for trusted people only. An owner or admin says who that is.',
  no_card: 'The machine of this workspace has no graphics card that is ready. Choose another size in the settings of the workspace, or ask an administrator.',
  full: 'The machine of this workspace is full. Stop another workspace on it, or choose a smaller size.',
}

export interface OwnRunnersDeps extends Omit<OwnMachineProviderDeps, 'hub'> {
  db: Db
  hub: Pick<MachineHub, 'call' | 'silence'>
  /** How long a machine is waited for (tests). */
  patience?: Partial<Patience>
  placement: Placement
  /** Whether the installation has a cloud of its own for workspaces. */
  hasCloud(): boolean
  logger: Logger
  now(): number
  enabled(orgId: string): boolean
  /** Throws while the switch is off. */
  requireOn(orgId: string): void
}

export interface Patience {
  /** A machine that answered so lately is not asked first. */
  heardMs: number
  /** So long it is waited for, to know whether it answers at all: `docker ps` takes a part of a second. */
  answerMs: number
  /** One that kept somebody waiting is given less for so long. */
  doubtMs: number
}
const PATIENCE: Patience = { heardMs: 30_000, answerMs: 3_000, doubtMs: 10 * 60_000 }

/** Of a workspace that is about to start: whose it is, which size, and whether its owner may use machines for trusted people. */
interface Starting {
  id: string
  size: ResourceClassName
  system: MachineSystem
  userId: string
  isAdmin: boolean
  trusted: ReadonlySet<string>
}

export class OwnMachineRunners implements MachineRunners {
  private readonly patience: Patience
  /** What a machine was asked to know whether it answers, and since when. */
  private readonly questions = new Map<string, { since: number; answer: Promise<boolean> }>()

  constructor(private readonly o: OwnRunnersDeps) {
    this.patience = { ...PATIENCE, ...o.patience }
  }

  providerFor(of: MachineOf): OwnMachineRunnerProvider {
    return new OwnMachineRunnerProvider(of, this.o)
  }

  async presenceOf(tx: OrgTx, machineId: string): Promise<{ presence: MachinePresence; image: string | null }> {
    const m = await machineOf(tx, machineId, { removed: true })
    if (!m || m.removedAt) return { presence: 'removed', image: null }
    return { presence: isConnected(m, this.o.now()) ? 'works' : 'away', image: m.image }
  }

  async answers(of: MachineOf): Promise<boolean> {
    const { silence } = this.o.hub
    if (silence.isHeard(of.machineId, this.patience.heardMs)) return true
    let question = this.questions.get(of.machineId)
    if (!question) {
      const answer = this.providerFor(of)
        .listManaged()
        .then(() => true, (err: unknown) => !(err instanceof RunnersAwayError))
        .finally(() => this.questions.delete(of.machineId))
      question = { since: performance.now(), answer }
      this.questions.set(of.machineId, question)
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), Math.max(0, question.since + this.patience.answerMs - performance.now()))
    })
    const said = await Promise.race([question.answer, late]).finally(() => clearTimeout(timer))
    if (said === null && !silence.isSilent(of.machineId)) {
      silence.saidNothing(of.machineId)
      this.o.logger.warn('A machine whose connection stands says nothing to what it is asked: its workspaces wait until it does', { event: 'machines.silent', org_id: of.orgId, machine_id: of.machineId })
    }
    return said ?? false
  }

  isDoubtful(machineId: string): boolean {
    return this.o.hub.silence.keptWaiting(machineId, this.patience.doubtMs)
  }

  async mayRun(tx: OrgTx, ws: StartingWorkspace, opts: { canWait?: boolean } = {}): Promise<boolean> {
    const needs = await this.o.placement.needs(tx, ws.id)
    if (needs === 'cloud') {
      // it lies in a cloud that this installation had before
      if (!this.o.hasCloud()) throw runnerProviderNotConfigured()
      return false
    }
    if (needs !== 'there') {
      this.o.requireOn(tx.orgId)
      const seen = await this.o.placement.look(tx, needs.pools, await this.forStart(tx, ws.id))
      const problem = nearestProblem(seen)
      if (problem === null || (opts.canWait && needs.pool && isWaitedFor(problem))) return true
      throw noneOf(needs, problem, this.o.hasCloud())
    }
    const problem = await this.problemThere(tx, ws, ws.ownMachineId!)
    if (problem === null || (opts.canWait && problem.waits)) return true
    throw this.cannot(problem.what)
  }

  /** `waits`: it is full, and its pool lets workspaces wait. */
  private async problemThere(tx: OrgTx, ws: Pick<WorkspaceRow, 'id' | 'resourceClass'>, machineId: string): Promise<{ what: RunProblem; waits: boolean } | null> {
    const m = await machineOf(tx, machineId, { removed: true })
    const use = (await useOf(tx, [machineId], ws.id)).get(machineId)!
    const of = await this.forStart(tx, ws.id)
    const what = m ? problemToRun(m, use, { system: of.system, size: ws.resourceClass, isTrusted: of.isAdmin || of.trusted.has(machineId), now: this.o.now() }) : 'removed'
    return what && { what, waits: what === 'full' && m?.poolId != null }
  }

  private async forStart(tx: OrgTx, workspaceId: string): Promise<Starting> {
    return (await this.starting(tx, [workspaceId])).get(workspaceId)!
  }

  private async starting(tx: OrgTx, workspaceIds: readonly string[]): Promise<Map<string, Starting>> {
    const rows = await tx.named('machines.starting')<{ id: string; size: ResourceClassName; system: MachineSystem; userId: string; isAdmin: boolean; trusted: string[] }>`
      select w.id, w.resource_class as size, coalesce(w.system, 'linux') as system, w.owner_user_id as "userId",
        exists (select 1 from memberships s where s.org_id = w.org_id and s.user_id = w.owner_user_id and ${memberMay(tx, 'machine.manage', tx.fragment`s`)}) as "isAdmin",
        array(select p.machine_id::text from own_machine_people p where p.org_id = w.org_id and p.user_id = w.owner_user_id) as trusted
      from workspaces w where w.org_id = ${tx.orgId} and w.id = any(${[...workspaceIds]}::uuid[])`
    return new Map(rows.map((r) => [r.id, { ...r, trusted: new Set(r.trusted) }]))
  }

  async place(tx: OrgTx, ws: Pick<WorkspaceRow, 'id' | 'ownMachineId'>): Promise<void> {
    if (ws.ownMachineId) return
    const needs = await this.o.placement.needs(tx, ws.id)
    if (needs === 'cloud' || needs === 'there') return
    const of = await this.forStart(tx, ws.id)
    const seen = await this.o.placement.look(tx, needs.pools, of)
    const best = bestOf(seen, of.size)
    if (!best) throw noneOf(needs, nearestProblem(seen) ?? 'full', this.o.hasCloud())
    await tx.named('machines.place')`
      update workspaces set own_machine_id = ${best.m.id}, own_machine_pool_id = ${best.m.poolId}, provider = ${OWN_MACHINES_PROVIDER}
      where org_id = ${tx.orgId} and id = ${ws.id} and own_machine_id is null and volume_ref is null`
    this.o.logger.info('A workspace got its machine', { event: 'machines.placed', workspace_id: ws.id, machine_id: best.m.id, pool_id: best.m.poolId })
  }

  async mayWait(tx: OrgTx, ws: Pick<WorkspaceRow, 'id' | 'ownMachineId' | 'ownMachinePoolId'>): Promise<boolean> {
    if (!this.o.enabled(tx.orgId)) return false
    if (ws.ownMachineId) return (await machineOf(tx, ws.ownMachineId))?.poolId != null
    if (ws.ownMachinePoolId) return true
    if (this.o.hasCloud() && (await rulesOf(tx, [])).every((p) => !p.onlyHere)) return false
    try {
      const needs = await this.o.placement.needs(tx, ws.id)
      return typeof needs === 'object' && needs.pool !== null
    } catch (err) {
      // a rule refuses it: the start says so
      if (err instanceof ApiError) return false
      throw err
    }
  }

  isOnlyPlace(orgId: string): boolean {
    return !this.o.hasCloud() && this.o.enabled(orgId)
  }

  async placeForAgent(tx: OrgTx, repositoryIds: readonly string[]): Promise<'cloud' | { poolId: string | null }> {
    const to = await this.o.placement.destinationOfAgent(tx, { repositoryIds: repositoryIds.map((r) => r.toLowerCase()) })
    return to.kind === 'cloud' ? 'cloud' : { poolId: to.kind === 'pool' ? to.pool.id : null }
  }

  async mayHold(tx: OrgTx, workspaceId: string, repositoryIds: readonly string[]): Promise<boolean> {
    const rules = await rulesOf(tx, repositoryIds)
    if (rules.length === 0) return true
    const [ws] = await placedWorkspaces(tx, [workspaceId])
    if (!ws) return true
    const work = { repositoryIds: repositoryIds.map((r) => r.toLowerCase()), userId: null, system: ws.system }
    const places = placesFor(rules, work)
    if (places.conflict) throw onlyOnMachines(places)
    return ws.place === null || mayStayAt(rules, work, ws.place)
  }

  async mayRepositoriesLieInCloud(tx: OrgTx, repositoryIds: readonly string[]): Promise<void> {
    const places = placesFor(await rulesOf(tx, repositoryIds), { repositoryIds: repositoryIds.map((r) => r.toLowerCase()), userId: null, system: 'linux' })
    if (!places.cloud) throw onlyOnMachines(places)
  }

  async keptOutOfCloud(tx: OrgTx, repositoryIds: readonly string[]): Promise<ReadonlySet<string>> {
    const rules = await rulesOf(tx, repositoryIds)
    return new Set(rules.length === 0 ? [] : repositoryIds.filter((id) => !placesFor(rules, { repositoryIds: [id.toLowerCase()], userId: null, system: 'linux' }).cloud))
  }

  async mayLieInCloud(tx: OrgTx, ws: Pick<WorkspaceRow, 'id'>): Promise<void> {
    const needs = await this.o.placement.needs(tx, ws.id)
    if (typeof needs === 'object') throw new ApiError('conflict', 'This workspace runs only on machines of the organisation.', { details: { reason: 'only_on_machines', pools: (needs.pools ?? []).map((p) => p.name) } })
  }

  async forLine(tx: OrgTx, workspaceIds: readonly string[]): Promise<LineOnMachines> {
    const ids = new Set(workspaceIds)
    const elsewhere = new Set<string>()
    const pools = new Map<string, string>()
    // Nothing of the organisation is on a machine, and no rule wants it there: most of the time
    const [any] = await tx.named('machines.line_any')`
      select 1 from own_machine_pools where org_id = ${tx.orgId} and removed_at is null
      union all select 1 from workspaces where org_id = ${tx.orgId} and (own_machine_id is not null or own_machine_pool_id is not null) and id = any(${[...ids]}::uuid[]) limit 1`
    if (!any && !this.isOnlyPlace(tx.orgId)) return { elsewhere, pools, look: () => () => true }
    const rules = await rulesOf(tx)
    const starting = await this.starting(tx, workspaceIds)
    const machines = await machinesOf(tx)
    const use = await useOf(tx, machines.map((m) => m.id))
    const isOn = this.o.enabled(tx.orgId)
    const rows = await tx.named('machines.line_rows')<{ id: string; ownMachineId: string | null }>`
      select id, own_machine_id as "ownMachineId" from workspaces where org_id = ${tx.orgId} and id = any(${[...ids]}::uuid[])`
    const placed = await placedWorkspaces(tx, rows.filter((r) => !r.ownMachineId).map((r) => r.id))
    const needs = new Map<string, { pools: ReadonlySet<string> } | { machineId: string }>()
    for (const { id, ownMachineId } of rows) {
      if (ownMachineId) {
        elsewhere.add(id)
        const m = machines.find((x) => x.id === ownMachineId)
        if (m?.poolId) pools.set(id, m.poolId)
        needs.set(id, { machineId: ownMachineId })
        continue
      }
      const ws = placed.find((w) => w.id === id)
      if (!ws) continue
      try {
        const where = await this.o.placement.needsOf(tx, rules, ws, machines)
        if (typeof where !== 'object') continue
        elsewhere.add(id)
        // in no pool nobody waits for a machine: its start says what is in the way
        if (!where.pool) continue
        pools.set(id, where.pool.id)
        needs.set(id, { pools: new Set(where.pools.map((p) => p.id)) })
      } catch (err) {
        // A rule refuses it. It begins, and its start says why it does not
        if (!(err instanceof ApiError)) throw err
        elsewhere.add(id)
      }
    }
    const now = this.o.now()
    const look = () => {
      const left = new Map([...use].map(([id, u]) => [id, { ...u }]))
      /** Pools and machines for which an earlier one waits: those behind it do not go before it, unless it waits for nothing but a graphics card and they need none. */
      const held = new Set<string>()
      const CARD = ' card'
      return (id: string): boolean => {
        const need = needs.get(id)
        const of = starting.get(id)
        if (!need || !of || !isOn) return true
        const isHeld = (place: string) => held.has(place) || (of.size === 'gpu' && held.has(place + CARD))
        const hold = (place: string, forCard: boolean) => void held.add(forCard ? place + CARD : place)
        const isTrusted = (machineId: string) => of.isAdmin || of.trusted.has(machineId)
        const looked = { size: of.size, system: of.system, now }
        if ('machineId' in need) {
          const m = machines.find((x) => x.id === need.machineId)
          const room = left.get(need.machineId)
          const problem = (use: MachineUse) => problemToRun(m!, use, { ...looked, isTrusted: isTrusted(m!.id) })
          // removed, away or emptied: its start says so
          if (!m || !room || problem(room) !== 'full') {
            if (m && room) reserve({ m, use: room, problem: null }, of.size)
            return true
          }
          if (m.poolId === null) return true
          hold(m.id, problem({ ...room, cards: 0 }) === null)
          return false
        }
        const pool = pools.get(id)!
        if (isHeld(pool)) return false
        const seen: Seen[] = machines
          .filter((m) => m.poolId !== null && need.pools.has(m.poolId) && !isHeld(m.id))
          .map((m) => ({ m, use: left.get(m.id)!, problem: problemWith(m, left.get(m.id)!, { ...looked, isTrusted: isTrusted(m.id) }) }))
        const best = bestOf(seen, of.size)
        if (best) {
          reserve(best, of.size)
          return true
        }
        // what no waiting changes is said by its start
        const problem = nearestProblem(seen)!
        if (!isWaitedFor(problem)) return true
        hold(pool, seen.some((s) => problemWith(s.m, { ...s.use, cards: 0 }, { ...looked, isTrusted: isTrusted(s.m.id) }) === null))
        return false
      }
    }
    return { elsewhere, pools, look }
  }

  async mustBeThere(tx: OrgTx, machineId: string): Promise<void> {
    const { presence } = await this.presenceOf(tx, machineId)
    if (presence !== 'works') throw this.cannot(presence)
  }

  private cannot(problem: RunProblem): ApiError {
    return new ApiError('conflict', WORDS[problem], { details: { reason: `machine_${problem}` } })
  }

  async removeThere(inOrg: InOrg, of: MachineOf, what: LeftThere, ref: string): Promise<'removed' | 'later' | 'gone'> {
    const { presence } = await inOrg((tx) => this.presenceOf(tx, of.machineId))
    if (presence === 'removed') return 'gone'
    if (presence === 'works' && !this.o.hub.silence.isSilent(of.machineId)) {
      try {
        await this.removeNow(of, what, ref)
        return 'removed'
      } catch (err) {
        if (!(err instanceof RunnersAwayError)) throw err
      }
    }
    await inOrg((tx) => leave(tx, of.machineId, what, ref))
    return 'later'
  }

  private async removeNow(of: MachineOf, what: LeftThere, ref: string): Promise<void> {
    const provider = this.providerFor(of)
    switch (what) {
      case 'runner':
        return provider.delete(ref)
      case 'resources':
        return provider.deleteWorkspaceResources(ref)
      case 'volume':
        return provider.deleteVolume(ref)
      case 'snapshot':
        for (const s of await provider.listSnapshots(ref)) await provider.deleteSnapshot(s.id)
    }
  }

  async connected(): Promise<MachineOf[]> {
    const seen = new Date(this.o.now() - AWAY_MS)
    return this.o.db.system(
      'own_machines',
      (tx) => tx.named('machines.connected')<{ orgId: string; machineId: string }>`
        select org_id as "orgId", id as "machineId" from own_machines where line_id is not null and line_seen_at > ${seen} and removed_at is null order by id`,
      { name: 'machines.connected' },
    )
  }

  /** One after the other, runners first. What does not work now stays for the next time; it never holds up the rest. */
  async tidy(of: MachineOf): Promise<number> {
    const { db, logger } = this.o
    const left = await db.withOrg(of.orgId, (tx) => leftoversOf(tx, of.machineId), { name: 'machines.leftovers' })
    let done = 0
    for (const l of left satisfies Leftover[]) {
      try {
        await this.removeNow(of, l.kind, l.ref)
      } catch (err) {
        if (err instanceof RunnersAwayError) break
        logger.warn('Something that was left on a machine could not be removed', { event: 'machines.leftover_failed', machine_id: of.machineId, kind: l.kind, ref: l.ref, error_message: err instanceof Error ? err.message.slice(0, 200) : 'error' })
        continue
      }
      await db.withOrg(of.orgId, (tx) => doneWith(tx, l.id), { name: 'machines.leftover_done' })
      done++
    }
    if (done > 0) logger.info('What was left on a machine while it was away was removed', { event: 'machines.tidied', machine_id: of.machineId, removed: done, left: left.length - done })
    return done
  }
}
