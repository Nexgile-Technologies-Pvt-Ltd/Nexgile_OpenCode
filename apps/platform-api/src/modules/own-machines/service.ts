/**
 * MCH-9 (#2334): the machines that an organisation connects itself (docs/cloud/own-machines.md, docs/adr/0046-workspaces-on-a-customers-machine.md).
 * What an owner or admin does with them, and how a program pairs and signs in. The pools are ./pool-admin.ts, which machine a workspace gets is ./placement.ts.
 *
 * - **Pairing**: an owner or admin makes a key (`newKey`). It is told once, stored as its SHA-256, works once and for an hour. The program sends it with a
 *   public key of its own making; from then on that key is its certificate, and the private key never leaves the machine. A key goes with its use in one
 *   statement, so two programs that send it at once are not both paired. A key that was used, is too old or was withdrawn is refused, and the
 *   organisation whose key it was reads that in its audit log.
 * - **Signing in** (`signIn`): the program signs a word of ours for this one connection (wire/messages.ts). A certificate lives `CERTIFICATE_DAYS` and is
 *   renewed over the connection; the one before it works until the new one was used, so a program that dies in between loses nothing.
 * - **One connection**: `own_machines.line_*` says which copy of platform-api has it. The same start of a program (`run`) takes over from itself at once.
 *   Another start is the same machine after a restart, or a second program with the same certificate; doors.ts asks the one before whether it is still there.
 * - **A machine gets work of its own organisation only**: every row has the organisation in its key, a workspace names its machine through a foreign key over
 *   both, and each read here is one of `withOrg`.
 *
 * `cloud.own_machines` is asked before anything is given.
 */
import type { Db, OrgTx } from '@nexgile/db'
import {
  isAgentWorkspace,
  MACHINE_LIMITS,
  type CreatedMachineKey,
  type Machine,
  type MachineCertificate,
  type MachineDetails,
  type MachineFacts,
  type MachineKeyInfo,
  type MachineKind,
  type MachineList,
  type MachineNotice,
  type PairMachineBody,
  type PairMachineResult,
  type MachinePool,
  type MachinePoolInput,
  type WorkspaceState,
} from '@nexgile/platform-client'
import { verify } from 'node:crypto'
import type { AuditSink } from '../../audit/sink.ts'
import { peopleWho } from '../../authz/own-roles.ts'
import { ApiError } from '../../http/errors.ts'
import type { Notifier } from '../../notifications/notify.ts'
import type { Logger } from '../../observability/logger.ts'
import { hashOfCode, newPairingCode } from '../../signed-link/pairing.ts'
import { isPublicKey, publicKeyOf } from '../../signed-link/signatures.ts'
import { workspacePeopleWho } from '../runners/access.ts'
import { lockOrgLimits, lockWorkspace, setDesiredState } from '../runners/store.ts'
import { PoolAdmin } from './pool-admin.ts'
import { poolsOf } from './pools.ts'
import {
  awaySince,
  endCertificates,
  endKey,
  endKeysOf,
  freeName,
  insertCertificate,
  insertKey,
  insertMachine,
  machineOf,
  machinesOf,
  openKeys,
  pairingsSince,
  peopleOf,
  setNotice,
  stateOf,
  updateSelf,
  useOf,
  type KeyRow,
  type MachineRow,
  type MachineUse,
} from './store.ts'
import { CLOCK_MS, signedText, type Here, type MachineReport, type Refusal } from './wire/messages.ts'

export const OWN_MACHINES_FLAG = 'cloud.own_machines'
export const CERTIFICATE_DAYS = 30
/** Another one is asked for from here on. */
export const RENEW_DAYS = 10
/** New certificates of one machine in a day. A program that loses the answer asks again with the same key, which counts once. */
export const RENEWALS_A_DAY = 20
/** The same refusal of the same machine within this time is one row of the audit log. */
export const REFUSED_AGAIN_MS = 60 * 60_000
const DAY_MS = 24 * 60 * 60_000
/** The job that empties a machine when the time that its administrator gave is over (watch.ts). */
export const MACHINES_EMPTY_JOB = 'machines.empty_due'

export interface OwnMachinesDeps {
  db: Db
  auditSink: AuditSink
  /** Whoever works on a machine is told before it is emptied. */
  notifier: Pick<Notifier, 'notify'>
  logger: Logger
  now(): number
  /** The switch `cloud.own_machines`. */
  enabled(orgId: string): boolean
  /** Where the programs reach us (`PUBLIC_URL`); they sign it. */
  publicUrl: string
  /** The version that this installation serves; null: none. */
  newestVersion(): string | null
  /** The reconciler looks at a workspace, once the transaction has committed. */
  reconcile(tx: OrgTx, workspaceId: string): Promise<void>
  metrics?: { refused(reason: string): void }
}

/** Who asks: a person, or a token that acts for one. */
export interface Asker {
  orgId: string
  userId: string
  tokenId: string | null
  requestId?: string | null
  ip?: string | null
  userAgent?: string | null
}

/** A program that signed in. */
export interface SignedIn {
  orgId: string
  machineId: string
  name: string
  certificateId: string
  certificateEnds: Date
  clockMs: number
}

const iso = (at: Date | null): string | null => (at ? at.toISOString() : null)
const person = (userId: string | null, displayName: string | null) => (userId ? { userId, displayName } : null)

export function machineJson(m: MachineRow, use: MachineUse, now: number): Machine {
  return {
    id: m.id,
    name: m.name,
    system: m.system,
    systemVersion: m.systemVersion,
    state: stateOf(m, now),
    isReady: m.image !== null,
    awaySince: iso(awaySince(m, now)),
    lastSeenAt: iso(m.lastSeenAt),
    facts: 'processors' in m.facts ? (m.facts as MachineFacts) : null,
    labels: m.labels,
    load: m.load,
    isolation: m.isolation,
    trustedOnly: m.trustedOnly,
    version: m.version,
    update: m.update,
    notice: m.notice,
    workspaces: use.workspaces,
    running: use.running,
    pairedBy: person(m.pairedBy, m.pairedByName),
    pairedAt: m.pairedAt.toISOString(),
    pausedAt: iso(m.pausedAt),
    emptiedAt: iso(m.emptiedAt),
    emptiesAt: iso(m.emptiesAt),
    poolId: m.poolId,
  }
}

const keyJson = (k: KeyRow): MachineKeyInfo => ({ id: k.id, machineId: k.machineId, madeBy: person(k.madeBy, k.madeByName), createdAt: k.createdAt.toISOString(), expiresAt: k.expiresAt.toISOString() })

const actorOf = (who: Asker) => ({
  orgId: who.orgId,
  actor: who.tokenId ? ({ type: 'api_token', id: who.tokenId } as const) : ({ type: 'user', id: who.userId } as const),
  requestId: who.requestId ?? null,
  ip: who.ip ?? null,
  userAgent: who.userAgent ?? null,
})

/** The machine itself did something: its program has no person behind it. */
const machineActor = (machineId: string | null) => ({ type: 'system' as const, id: machineId ? `machine:${machineId}` : 'machine' })

export class OwnMachines {
  /** When the same refusal was written last: `<machine>:<reason>`. */
  private readonly told = new Map<string, number>()

  private readonly pools: PoolAdmin

  constructor(readonly deps: OwnMachinesDeps) {
    this.pools = new PoolAdmin({ ...deps, actorOf })
  }

  enabled(orgId: string): boolean {
    return this.deps.enabled(orgId)
  }

  requireOn(orgId: string): void {
    if (!this.deps.enabled(orgId)) throw new ApiError('feature_disabled', 'Machines of your own are turned off for now.', { details: { flag: OWN_MACHINES_FLAG } })
  }

  // ---- what an owner or admin does ----

  async list(tx: OrgTx): Promise<MachineList> {
    const now = this.deps.now()
    const machines = await machinesOf(tx)
    const use = await useOf(tx, machines.map((m) => m.id))
    return { items: machines.map((m) => machineJson(m, use.get(m.id)!, now)), pools: await poolsOf(tx), keys: (await openKeys(tx, new Date(now))).map(keyJson), pairings: await pairingsSince(tx, new Date(now - MACHINE_LIMITS.keyMinutes * 60_000)), newestVersion: this.deps.newestVersion() }
  }

  private async one(tx: OrgTx, machineId: string): Promise<Machine> {
    const m = await machineOf(tx, machineId)
    if (!m) throw new ApiError('not_found')
    return machineJson(m, (await useOf(tx, [m.id])).get(m.id)!, this.deps.now())
  }

  async get(tx: OrgTx, machineId: string): Promise<MachineDetails> {
    const machine = await this.one(tx, machineId)
    const workspaces = await tx.named('machines.workspaces')<{ id: string; name: string; state: string; userId: string; displayName: string | null }>`
      select w.id, w.name, w.state, w.owner_user_id as "userId", u.display_name as "displayName" from workspaces w left join users u on u.id = w.owner_user_id
      where w.org_id = ${tx.orgId} and w.own_machine_id = ${machineId} and w.state <> 'deleted' order by w.created_at desc, w.id desc limit 200`
    return {
      machine,
      workspaces: workspaces.map((w) => ({ id: w.id, name: w.name, state: w.state, owner: { userId: w.userId, displayName: w.displayName } })),
      people: await peopleOf(tx, machineId),
    }
  }

  async newKey(tx: OrgTx, who: Asker, machineId: string | null): Promise<CreatedMachineKey> {
    await lockOrgLimits(tx)
    const at = new Date(this.deps.now())
    if (machineId && !(await machineOf(tx, machineId))) throw new ApiError('not_found')
    if ((await openKeys(tx, at)).length >= MACHINE_LIMITS.openKeys) throw new ApiError('limit_reached', `${MACHINE_LIMITS.openKeys} keys wait for a machine already. Withdraw one first.`, { details: { limit: MACHINE_LIMITS.openKeys, what: 'keys' } })
    if (!machineId && (await machinesOf(tx)).length >= MACHINE_LIMITS.machines) throw new ApiError('limit_reached', `The organisation has ${MACHINE_LIMITS.machines} machines, the most there can be.`, { details: { limit: MACHINE_LIMITS.machines, what: 'machines' } })
    const key = `NXM-${newPairingCode()}`
    const id = Bun.randomUUIDv7()
    const expiresAt = new Date(at.getTime() + MACHINE_LIMITS.keyMinutes * 60_000)
    await insertKey(tx, { id, machineId, hash: hashOfCode(key), madeBy: who.userId, at, expiresAt })
    await this.deps.auditSink.record({ ...actorOf(who), action: 'machine.key_made', target: { type: 'machine_key', id }, outcome: 'success', details: { machine_id: machineId } }, tx)
    const [row] = (await openKeys(tx, at)).filter((k) => k.id === id)
    return { key, info: keyJson(row!) }
  }

  async withdrawKey(tx: OrgTx, who: Asker, keyId: string): Promise<void> {
    if (!(await endKey(tx, keyId, new Date(this.deps.now())))) throw new ApiError('not_found')
    await this.deps.auditSink.record({ ...actorOf(who), action: 'machine.key_withdrawn', target: { type: 'machine_key', id: keyId }, outcome: 'success', details: {} }, tx)
  }

  async createPool(tx: OrgTx, who: Asker, body: MachinePoolInput): Promise<MachinePool> {
    this.requireOn(tx.orgId)
    await lockOrgLimits(tx)
    return this.pools.create(tx, who, body)
  }

  async updatePool(tx: OrgTx, who: Asker, poolId: string, body: MachinePoolInput & { version: number }): Promise<MachinePool> {
    await lockOrgLimits(tx)
    return this.pools.update(tx, who, poolId, body)
  }

  async removePool(tx: OrgTx, who: Asker, poolId: string, accepted: boolean): Promise<void> {
    await lockOrgLimits(tx)
    await this.pools.remove(tx, who, poolId, accepted)
  }

  /** `accepted`: the caller knows which workspaces cannot start any more when the machine changes its pool. */
  async update(tx: OrgTx, who: Asker, machineId: string, change: { name?: string | undefined; paused?: boolean | undefined; trustedOnly?: boolean | undefined; poolId?: string | null | undefined; accepted?: boolean }): Promise<Machine> {
    await lockOrgLimits(tx)
    const m = await machineOf(tx, machineId)
    if (!m) throw new ApiError('not_found')
    const at = new Date(this.deps.now())
    const fields: Array<'name' | 'paused' | 'trusted_only' | 'pool'> = []
    if (change.name !== undefined && change.name !== m.name) {
      const [taken] = await tx.named('machines.name_taken')`select 1 from own_machines where org_id = ${tx.orgId} and removed_at is null and id <> ${machineId} and lower(name) = lower(${change.name})`
      if (taken) throw new ApiError('conflict', 'Another machine has this name.', { details: { reason: 'name_taken' } })
      fields.push('name')
    }
    if (change.paused !== undefined && change.paused !== (m.pausedAt !== null)) fields.push('paused')
    if (change.trustedOnly === false && m.isolation === 'none') throw new ApiError('conflict', 'Workspaces run without a container on this machine, so it is for trusted people only.', { details: { reason: 'no_container' } })
    if (change.trustedOnly !== undefined && change.trustedOnly !== m.trustedOnly) fields.push('trusted_only')
    const poolId = change.poolId === undefined ? m.poolId : (change.poolId?.toLowerCase() ?? null)
    if (poolId !== m.poolId) {
      if (poolId) await this.pools.exists(tx, poolId)
      fields.push('pool')
    }
    if (fields.length > 0) {
      const paused = change.paused ?? m.pausedAt !== null
      const write = async () => {
        await tx.named('machines.update')`
          update own_machines set name = ${change.name ?? m.name}, trusted_only = ${change.trustedOnly ?? m.trustedOnly}, pool_id = ${poolId},
            paused_at = case when ${paused} then coalesce(paused_at, ${at}) end, paused_by = case when ${paused} then coalesce(paused_by, ${who.userId}::uuid) end,
            emptied_at = case when ${paused} then emptied_at end, empties_at = case when ${paused} and paused_at is not null then empties_at end, updated_at = ${at}
          where org_id = ${tx.orgId} and id = ${machineId}`
      }
      await (fields.includes('pool') ? this.pools.concerning(tx, who, change.accepted ?? false, write) : write())
      await this.deps.auditSink.record(
        {
          ...actorOf(who),
          action: 'machine.updated',
          target: { type: 'machine', id: machineId },
          outcome: 'success',
          details: { fields, ...(fields.includes('paused') ? { paused } : {}), ...(fields.includes('trusted_only') ? { trusted_only: change.trustedOnly } : {}), ...(fields.includes('pool') ? { pool_id: poolId } : {}) },
        },
        tx,
      )
    }
    return this.one(tx, machineId)
  }

  /**
   * Everything that runs on it stops, and nothing starts there until the pause ends: for an update of the computer, or before it is removed. What is written stays
   * on its disk. A second time is the same as once, and also stops what an administrator let start since.
   *
   * `inMinutes`: not before so long, so that whoever works there can push. They are told when it ends, and the machine takes no new workspace meanwhile; the job
   * `machines.empty_due` does it then. Ending the pause calls it off, another time takes its place, and with nothing running there is nobody to wait for.
   */
  async empty(tx: OrgTx, who: Asker, machineId: string, inMinutes = 0): Promise<{ machine: Machine; stopped: number }> {
    // Before the limits, in the order of every start: one that starts at this moment would else wait for this, and this for it
    if (inMinutes === 0) await this.lockRunning(tx, machineId)
    await lockOrgLimits(tx)
    const m = await machineOf(tx, machineId)
    if (!m) throw new ApiError('not_found')
    if (inMinutes > 0 && m.emptiedAt === null) {
      const running = await this.runningOn(tx, machineId)
      if (running.length > 0) {
        await this.emptyLater(tx, who, m, running, inMinutes)
        return { machine: await this.one(tx, machineId), stopped: 0 }
      }
    }
    const stopped = await this.stopAll(tx, m, who)
    return { machine: await this.one(tx, machineId), stopped }
  }

  /** The time that an administrator gave is over. Called off meanwhile, or done by another copy of this service: nothing. */
  async emptyDue(tx: OrgTx, machineId: string): Promise<number | null> {
    await this.lockRunning(tx, machineId)
    await lockOrgLimits(tx)
    const m = await machineOf(tx, machineId)
    if (!m?.emptiesAt || m.emptiesAt.getTime() > this.deps.now()) return null
    return this.stopAll(tx, m, null)
  }

  private runningOn(tx: OrgTx, machineId: string) {
    return tx.named('machines.empty_workspaces')<{ id: string; name: string; kind: MachineKind; state: WorkspaceState }>`
      select id, name, kind, state from workspaces where org_id = ${tx.orgId} and own_machine_id = ${machineId} and desired_state = 'running' and state <> 'deleted' order by id`
  }

  private async lockRunning(tx: OrgTx, machineId: string): Promise<void> {
    for (const { id } of await this.runningOn(tx, machineId)) await lockWorkspace(tx, id)
  }

  /** `by`: null for what was planned. */
  private async stopAll(tx: OrgTx, m: MachineRow, by: Asker | null): Promise<number> {
    const at = new Date(this.deps.now())
    await tx.named('machines.empty')`
      update own_machines set paused_at = coalesce(paused_at, ${at}), paused_by = coalesce(paused_by, ${by?.userId ?? null}::uuid), emptied_at = coalesce(emptied_at, ${at}), empties_at = null, updated_at = ${at}
      where org_id = ${tx.orgId} and id = ${m.id}`
    const actor = by ? actorOf(by) : { orgId: tx.orgId, actor: { type: 'system', id: MACHINES_EMPTY_JOB } as const }
    const running = await this.runningOn(tx, m.id)
    for (const ws of running) {
      await lockWorkspace(tx, ws.id)
      await setDesiredState(tx, ws.id, 'stopped', 'machine_emptied')
      await this.deps.auditSink.record({ ...actor, action: 'workspace.stopped', target: { type: 'workspace', id: ws.id }, outcome: 'success', details: { reason: 'machine_emptied', from_state: ws.state } }, tx)
      await this.deps.reconcile(tx, ws.id)
    }
    if (m.emptiedAt === null || running.length > 0) await this.deps.auditSink.record({ ...actor, action: 'machine.emptied', target: { type: 'machine', id: m.id }, outcome: 'success', details: { workspaces: running.length } }, tx)
    return running.length
  }

  private async emptyLater(tx: OrgTx, who: Asker, m: MachineRow, running: ReadonlyArray<{ id: string; name: string; kind: MachineKind }>, minutes: number): Promise<void> {
    const at = this.deps.now()
    const endsAt = new Date(at + minutes * 60_000)
    await tx.named('machines.empty_later')`
      update own_machines set paused_at = coalesce(paused_at, ${new Date(at)}), paused_by = coalesce(paused_by, ${who.userId}::uuid), empties_at = ${endsAt}, updated_at = ${new Date(at)}
      where org_id = ${tx.orgId} and id = ${m.id}`
    await this.deps.auditSink.record({ ...actorOf(who), action: 'machine.empty_planned', target: { type: 'machine', id: m.id }, outcome: 'success', details: { workspaces: running.length, minutes } }, tx)
    for (const ws of running) {
      // that of an agent holds only copies of what is in Git: nobody has to push
      if (isAgentWorkspace(ws.kind)) continue
      await this.deps.notifier.notify(tx, {
        type: 'workspace.machine_ending',
        orgId: tx.orgId,
        recipients: await workspacePeopleWho(tx, ws.id, 'cowork.files.change'),
        payload: { workspaceId: ws.id, workspaceName: ws.name.slice(0, 200), endsAt: endsAt.toISOString() },
        actorId: who.userId,
        dedupeKey: `workspace.machine_ending:${ws.id}:${endsAt.toISOString()}`,
        // another time takes the place of the one before
        outdates: { types: ['workspace.machine_ending'], field: 'workspaceId', value: ws.id },
      })
    }
  }

  /**
   * The program is refused from now on, its connection ends within seconds, and its workspaces say that their machine is gone. Nothing on the machine is
   * deleted: nobody can tell it to any more. Its owner does that with `nexgile-machine remove`.
   */
  async remove(tx: OrgTx, who: Asker, machineId: string, confirmName: string): Promise<void> {
    await lockOrgLimits(tx)
    const m = await machineOf(tx, machineId)
    if (!m) throw new ApiError('not_found')
    if (confirmName !== m.name) throw new ApiError('confirm_mismatch', 'Type the name of the machine to remove it.')
    const at = new Date(this.deps.now())
    await tx.named('machines.remove')`
      update own_machines set removed_at = ${at}, removed_by = ${who.userId}, line_id = null, line_run = null, line_address = null, line_since = null, line_seen_at = null, updated_at = ${at}
      where org_id = ${tx.orgId} and id = ${machineId}`
    await endCertificates(tx, machineId, 'removed', at)
    await endKeysOf(tx, machineId, at)
    // what was to be deleted there is not ours to delete any more
    await tx.named('machines.leftovers_forget')`delete from own_machine_leftovers where org_id = ${tx.orgId} and machine_id = ${machineId}`
    const workspaces = await tx.named('machines.remove_workspaces')<{ id: string; kind: MachineKind }>`select id, kind from workspaces where org_id = ${tx.orgId} and own_machine_id = ${machineId} and state <> 'deleted' order by id`
    await this.deps.auditSink.record({ ...actorOf(who), action: 'machine.removed', target: { type: 'machine', id: machineId }, outcome: 'success', details: { workspaces: workspaces.length } }, tx)
    for (const { id } of workspaces) await this.deps.reconcile(tx, id)
    // those of agents held only checkouts, and their next work makes new ones
    await this.pools.retireAgents(tx, who, workspaces.filter((w) => isAgentWorkspace(w.kind)).map((w) => w.id), 'machine_removed')
  }

  /** The machine is back: its workspaces are looked at now, and what failed because it was away is tried at once. */
  async lookAtWorkspaces(orgId: string, machineId: string): Promise<void> {
    await this.deps.db.withOrg(
      orgId,
      async (tx) => {
        const rows = await tx.named('machines.back')<{ id: string }>`
          update workspaces set retry_at = null where org_id = ${tx.orgId} and own_machine_id = ${machineId} and state <> 'deleted' returning id`
        for (const { id } of rows) await this.deps.reconcile(tx, id)
      },
      { name: 'machines.back' },
    )
  }

  async addPerson(tx: OrgTx, who: Asker, machineId: string, userId: string): Promise<void> {
    await lockOrgLimits(tx)
    if (!(await machineOf(tx, machineId))) throw new ApiError('not_found')
    const [member] = await tx.named('machines.member')`select 1 from memberships where org_id = ${tx.orgId} and user_id = ${userId}`
    if (!member) throw new ApiError('not_found', 'This person is not a member of the organisation.')
    if ((await peopleOf(tx, machineId)).length >= MACHINE_LIMITS.people) throw new ApiError('limit_reached', undefined, { details: { limit: MACHINE_LIMITS.people, what: 'people' } })
    const added = await tx.named('machines.person_add')`
      insert into own_machine_people (org_id, machine_id, user_id, added_by, created_at) values (${tx.orgId}, ${machineId}, ${userId}, ${who.userId}, ${new Date(this.deps.now())})
      on conflict (org_id, machine_id, user_id) do nothing returning 1`
    if (added.length > 0) await this.deps.auditSink.record({ ...actorOf(who), action: 'machine.person_added', target: { type: 'machine', id: machineId }, outcome: 'success', details: { user_id: userId } }, tx)
  }

  async removePerson(tx: OrgTx, who: Asker, machineId: string, userId: string): Promise<void> {
    if (!(await machineOf(tx, machineId))) throw new ApiError('not_found')
    const removed = await tx.named('machines.person_remove')`delete from own_machine_people where org_id = ${tx.orgId} and machine_id = ${machineId} and user_id = ${userId} returning 1`
    if (removed.length === 0) throw new ApiError('not_found')
    await this.deps.auditSink.record({ ...actorOf(who), action: 'machine.person_removed', target: { type: 'machine', id: machineId }, outcome: 'success', details: { user_id: userId } }, tx)
  }

  // ---- the program ----

  async pair(body: PairMachineBody, ip: string | null): Promise<PairMachineResult> {
    const { db, now, auditSink, logger, publicUrl } = this.deps
    // said before the key is looked at, which is good once: at another address of ours the machine would be paired, and refused each time it connects
    const { origin } = new URL(publicUrl)
    if (new URL(body.platform).origin !== origin) {
      this.deps.metrics?.refused('other_address')
      throw new ApiError('validation_failed', `This Nexgile has the address ${origin}. Pair the machine there: the key is still good.`, { details: [{ path: 'platform', message: 'is another address', reason: 'other_address' }] })
    }
    if (!isPublicKey(body.publicKey)) throw new ApiError('validation_failed', undefined, { details: [{ path: 'publicKey', message: 'is not an Ed25519 key' }] })
    const at = new Date(now())
    const hash = hashOfCode(body.key)
    const [key] = await db.system(
      'own_machines',
      (tx) => tx.named('machines.key_by_hash')<{ id: string; orgId: string; organisation: string; gone: boolean }>`
        select k.id, k.org_id as "orgId", o.name as organisation, (o.deleted_at is not null or o.suspended_at is not null or o.key_locked_at is not null) as gone
        from own_machine_keys k join organizations o on o.id = k.org_id where k.key_hash = ${hash}`,
      { name: 'machines.pair_find' },
    )
    // the same words for a key that is wrong, used, withdrawn or too old: which of them it is, is nobody's to know
    const refused = () => new ApiError('validation_failed', 'This key does not work.', { details: [{ path: 'key', message: `is wrong, was used, or is older than ${MACHINE_LIMITS.keyMinutes} minutes`, reason: 'key_invalid' }] })
    if (!key || key.gone) {
      this.deps.metrics?.refused('key_invalid')
      logger.info('A key for a machine was refused', { event: 'machines.pair_refused' })
      throw refused()
    }
    this.requireOn(key.orgId)
    const paired = await db.withOrg(
      key.orgId,
      async (tx) => {
        await lockOrgLimits(tx)
        const [mine] = await tx.named('machines.key_lock')<{ machineId: string | null; madeBy: string | null; works: boolean; why: 'used' | 'withdrawn' | 'expired' }>`
          select machine_id as "machineId", made_by as "madeBy", used_at is null and ended_at is null and expires_at > ${at} as works,
            case when used_at is not null then 'used' when ended_at is not null then 'withdrawn' else 'expired' end as why
          from own_machine_keys where org_id = ${tx.orgId} and id = ${key.id} for update`
        // somebody who was let go, or may not do it any more, does not bring a machine of their own in with a key that they kept (LST-5)
        const isMakerHere = mine?.madeBy != null && (await peopleWho(tx, 'machine.manage')).includes(mine.madeBy)
        if (!mine?.works || !isMakerHere) {
          await auditSink.record({ action: 'machine.pair_refused', orgId: tx.orgId, actor: machineActor(null), target: { type: 'machine_key', id: key.id }, outcome: 'denied', details: { reason: !mine ? 'used' : mine.works ? 'maker_gone' : mine.why }, ip }, tx)
          return null
        }
        const before = mine.machineId ? await machineOf(tx, mine.machineId) : null
        const machineId = before?.id ?? Bun.randomUUIDv7()
        let name = before?.name
        if (before) {
          await updateSelf(tx, machineId, body.machine, at)
          await endCertificates(tx, machineId, 'paired_again', at)
          // whoever is connected with the certificate before is not this machine any more
          await tx.named('machines.paired_again')`
            update own_machines set paired_at = ${at}, paired_by = ${mine.madeBy}, notice = null, line_id = null, line_run = null, line_address = null, line_since = null, line_seen_at = null where org_id = ${tx.orgId} and id = ${machineId}`
        } else {
          if ((await machinesOf(tx)).length >= MACHINE_LIMITS.machines) throw new ApiError('limit_reached', undefined, { details: { limit: MACHINE_LIMITS.machines, what: 'machines' } })
          name = await freeName(tx, body.name)
          await insertMachine(tx, { id: machineId, name, self: body.machine, pairedBy: mine.madeBy, at })
        }
        await tx.named('machines.key_use')`update own_machine_keys set used_at = ${at}, used_by = ${machineId} where org_id = ${tx.orgId} and id = ${key.id}`
        const certificate = await insertCertificate(tx, { id: Bun.randomUUIDv7(), machineId, publicKey: body.publicKey, at, expiresAt: new Date(at.getTime() + CERTIFICATE_DAYS * DAY_MS) })
        await auditSink.record(
          { action: 'machine.paired', orgId: tx.orgId, actor: machineActor(machineId), target: { type: 'machine', id: machineId }, outcome: 'success', details: { version: body.machine.version, system: body.machine.system, again: before !== null, pairing_id: key.id }, ip },
          tx,
        )
        return { machineId, name: name!, certificate }
      },
      { name: 'machines.pair' },
    )
    if (!paired) {
      this.deps.metrics?.refused('key_used')
      throw refused()
    }
    logger.info('A machine was paired', { event: 'machines.paired', org_id: key.orgId, machine_id: paired.machineId, version: body.machine.version })
    return { ...paired, organisation: key.organisation }
  }

  /**
   * The machine whose program said `here` after our `nonce`, or why it is refused. One of an organisation that was suspended or is being deleted is let in: its
   * runners are stopped and its disks are deleted through this connection.
   */
  async signIn(here: Here, nonce: string, ip: string | null): Promise<SignedIn | { refused: Refusal }> {
    const { db, now, publicUrl } = this.deps
    const [found] = await db.system(
      'own_machines',
      (tx) => tx.named('machines.certificate')<{ orgId: string; machineId: string; name: string; publicKey: string; expiresAt: Date; endedReason: string | null; endedAt: Date | null; removedAt: Date | null }>`
        select c.org_id as "orgId", c.machine_id as "machineId", m.name, c.public_key as "publicKey", c.expires_at as "expiresAt", c.ended_reason as "endedReason", c.ended_at as "endedAt",
          m.removed_at as "removedAt"
        from own_machine_certificates c join own_machines m on m.org_id = c.org_id and m.id = c.machine_id where c.id = ${here.certificate}`,
      { name: 'machines.sign_in' },
    )
    const refuse = async (reason: Refusal): Promise<{ refused: Refusal }> => {
      this.deps.metrics?.refused(reason)
      if (found) await this.refused(found.orgId, found.machineId, reason, ip)
      return { refused: reason }
    }
    if (!found) return refuse('certificate_unknown')
    let good = false
    try {
      good = verify(null, Buffer.from(signedText({ platform: publicUrl, nonce, certificate: here.certificate, run: here.run, now: here.now })), publicKeyOf(found.publicKey), Buffer.from(here.signature, 'base64url'))
    } catch {
      good = false
    }
    // before anything else is said: who has not the key hears nothing of the machine
    if (!good) return refuse('signature_invalid')
    if (found.removedAt) return refuse('machine_removed')
    if (found.endedAt || found.expiresAt.getTime() <= now()) return refuse('certificate_ended')
    if (!this.deps.enabled(found.orgId)) return refuse('feature_disabled')
    return { orgId: found.orgId, machineId: found.machineId, name: found.name, certificateId: here.certificate, certificateEnds: found.expiresAt, clockMs: here.now - now() }
  }

  /** Written into the audit log, once an hour for each machine and reason. What needs nobody's look is not written. */
  async refused(orgId: string, machineId: string, reason: Refusal, ip: string | null): Promise<void> {
    if (reason === 'busy' || reason === 'feature_disabled' || reason === 'malformed') return
    const key = `${machineId}:${reason}`
    const at = this.deps.now()
    if (at - (this.told.get(key) ?? Number.NEGATIVE_INFINITY) < REFUSED_AGAIN_MS) return
    if (this.told.size > 10_000) this.told.clear()
    this.told.set(key, at)
    try {
      await this.deps.db.withOrg(
        orgId,
        async (tx) => {
          await this.deps.auditSink.record({ action: 'machine.refused', orgId, actor: machineActor(machineId), target: { type: 'machine', id: machineId }, outcome: 'denied', details: { reason }, ip }, tx)
          if (reason === 'another_copy') await setNotice(tx, machineId, { kind: 'copy', at: new Date(at).toISOString() })
        },
        { name: 'machines.refused' },
      )
    } catch (err) {
      this.told.delete(key)
      throw err
    }
  }

  /** The certificate of a connection was used: the ones before it have done their work. */
  async certificateUsed(tx: OrgTx, me: SignedIn): Promise<void> {
    const at = new Date(this.deps.now())
    const [first] = await tx.named('machines.certificate_used')`
      update own_machine_certificates set first_used_at = ${at} where org_id = ${tx.orgId} and id = ${me.certificateId} and first_used_at is null and ended_at is null returning 1`
    if (first) await endCertificates(tx, me.machineId, 'renewed', at, me.certificateId)
  }

  isRenewalDue(me: Pick<SignedIn, 'certificateEnds'>): boolean {
    return me.certificateEnds.getTime() - this.deps.now() < RENEW_DAYS * DAY_MS
  }

  /** A certificate for a new key of the machine that is connected. The same key again gets the same one. */
  async renew(me: SignedIn, publicKey: string): Promise<MachineCertificate | null> {
    // the program asks when the answer to a report says so. Whoever asks at another time, or again and again, gets none: each one is a row, and a line in the audit log
    if (!isPublicKey(publicKey) || !this.isRenewalDue(me)) return null
    const at = new Date(this.deps.now())
    return this.deps.db.withOrg(
      me.orgId,
      async (tx) => {
        const [mine] = await tx.named('machines.renew_from')<{ good: boolean }>`
          select c.ended_at is null and m.removed_at is null as good from own_machine_certificates c join own_machines m on m.org_id = c.org_id and m.id = c.machine_id
          where c.org_id = ${tx.orgId} and c.id = ${me.certificateId} for update of c`
        if (!mine?.good) return null
        const [same] = await tx.named('machines.renew_same')<{ id: string; expiresAt: Date }>`
          select id, expires_at as "expiresAt" from own_machine_certificates where org_id = ${tx.orgId} and machine_id = ${me.machineId} and public_key = ${publicKey} and ended_at is null`
        if (same) return { id: same.id, expiresAt: same.expiresAt.toISOString() }
        const [day] = await tx.named('machines.renew_count')<{ n: number }>`
          select count(*)::int as n from own_machine_certificates where org_id = ${tx.orgId} and machine_id = ${me.machineId} and issued_at > ${new Date(at.getTime() - DAY_MS)}`
        if (day!.n >= RENEWALS_A_DAY) return null
        // one that was asked for and never used: the program lost it before it could write it down
        await tx.named('machines.renew_unused')`
          update own_machine_certificates set ended_at = ${at}, ended_reason = 'renewed' where org_id = ${tx.orgId} and machine_id = ${me.machineId} and id <> ${me.certificateId} and first_used_at is null and ended_at is null`
        const certificate = await insertCertificate(tx, { id: Bun.randomUUIDv7(), machineId: me.machineId, publicKey, at, expiresAt: new Date(at.getTime() + CERTIFICATE_DAYS * DAY_MS) })
        await this.deps.auditSink.record({ action: 'machine.certificate_renewed', orgId: tx.orgId, actor: machineActor(me.machineId), target: { type: 'machine', id: me.machineId }, outcome: 'success', details: { certificate_id: certificate.id } }, tx)
        return certificate
      },
      { name: 'machines.renew' },
    )
  }

  /** How the machine is, as its program says. Answers the row as it stands now; null: this connection is not the machine's any more. */
  async report(me: SignedIn, lineId: string, said: MachineReport): Promise<MachineRow | null> {
    const now = this.deps.now()
    const at = new Date(now)
    const clockMs = said.now - now
    return this.deps.db.withOrg(
      me.orgId,
      async (tx) => {
        const before = await machineOf(tx, me.machineId)
        if (!before || before.lineId !== lineId) return null
        const notice = noticeOf(before.notice, { clockMs, disk: said.load.disk }, at)
        await tx.named('machines.report')`
          update own_machines set system = ${said.self.system}, system_version = ${said.self.systemVersion}, facts = ${JSON.stringify(said.self.facts)}::text::jsonb,
            labels = array(select jsonb_array_elements_text(${JSON.stringify(said.self.labels)}::text::jsonb)), isolation = ${said.self.isolation}, version = ${said.self.version}, protocol = ${said.self.protocol},
            image = ${said.image}, load = ${JSON.stringify(said.load)}::text::jsonb, update_state = ${JSON.stringify(said.update)}::text::jsonb, notice = ${notice ? JSON.stringify(notice) : null}::text::jsonb,
            clock_ms = ${clockMs}, line_seen_at = ${at}, last_seen_at = ${at}, updated_at = ${at}
          where org_id = ${tx.orgId} and id = ${me.machineId}`
        if (said.update.state === 'went_back' && (before.update?.state !== 'went_back' || before.update.version !== said.update.version)) {
          await this.deps.auditSink.record(
            { action: 'machine.update_failed', orgId: tx.orgId, actor: machineActor(me.machineId), target: { type: 'machine', id: me.machineId }, outcome: 'failure', details: { version: said.update.version ?? said.self.version, stays: said.self.version, reason: said.update.problem === 'signature' ? 'signature' : 'did_not_start' } },
            tx,
          )
        }
        if (before.version !== said.self.version) {
          await this.deps.auditSink.record(
            { action: 'machine.program_changed', orgId: tx.orgId, actor: machineActor(me.machineId), target: { type: 'machine', id: me.machineId }, outcome: 'success', details: { from: before.version, to: said.self.version } },
            tx,
          )
        }
        return machineOf(tx, me.machineId)
      },
      { name: 'machines.report' },
    )
  }
}

/** A copy is said for a day; a wrong clock and a full disk as long as they are. */
export function noticeOf(before: MachineNotice | null, now: { clockMs: number; disk: number }, at: Date): MachineNotice | null {
  const kind = Math.abs(now.clockMs) > CLOCK_MS ? 'clock' : now.disk >= 95 ? 'full' : null
  if (kind) return before?.kind === kind ? before : { kind, at: at.toISOString() }
  return before?.kind === 'copy' && at.getTime() - Date.parse(before.at) < DAY_MS ? before : null
}
