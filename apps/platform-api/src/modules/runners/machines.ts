/**
 * MCH-9 (#2334): the runners on machines that organisations connected themselves, as this module sees them. The module own-machines gives them
 * (`own-machines/runners.ts`). A workspace with an `own_machine_id` has the provider of its machine; every other one has that of the deployment.
 *
 * A machine is `away` while it has no connection. Its workspaces go on there; what we have to do waits until it is back, and what is to be removed is written
 * down (`leave`) so that nobody waits for it. A machine that was `removed` is never asked again: what is left on it is its owner's.
 */
import type { OrgTx } from '@nexgile/db'
import type { RunnerProvider } from './provider.ts'
import type { WorkspaceRow } from './store.ts'
import type { VolumeSnapshots } from './volume-snapshots.ts'

export type StartingWorkspace = Pick<WorkspaceRow, 'id' | 'resourceClass' | 'desiredState' | 'state' | 'ownMachineId' | 'ownMachinePoolId'>

export interface LineOnMachines {
  /** Those that run on machines of the organisation, or will: they need no place in our environment. */
  elsewhere: ReadonlySet<string>
  /** Which pool each of them belongs to; none for one on a machine without a pool. */
  pools: ReadonlyMap<string, string>
  /** Begins a look: the answer says whether a machine has room for this one, and keeps that room for it. */
  look(): (workspaceId: string) => boolean
}

export type MachinePresence = 'works' | 'away' | 'removed'
/** `resources`: its network gateway; the ref is the workspace's id. `snapshot`: every one of the disk that the ref names. */
export type LeftThere = 'runner' | 'resources' | 'snapshot' | 'volume'

export interface MachineOf {
  orgId: string
  machineId: string
}

/** Runs something in a transaction of the organisation: in the caller's, or in one of its own. */
export type InOrg = <T>(fn: (tx: OrgTx) => Promise<T>) => Promise<T>

export interface MachineRunners {
  providerFor(of: MachineOf): RunnerProvider & VolumeSnapshots
  /** How the machine is now, and the image that runners start from there. */
  presenceOf(tx: OrgTx, machineId: string): Promise<{ presence: MachinePresence; image: string | null }>
  /**
   * Whether the machine says something to what it is asked now: its line stands while its Docker hangs. It is asked outside of a transaction, before one that waits for
   * it. False: it counts as away for the reconciler until it says something again.
   */
  answers(of: MachineOf): Promise<boolean>
  /** Whether it kept somebody waiting for nothing lately. */
  isDoubtful(machineId: string): boolean
  /**
   * Every start asks here, also of a workspace that is in our cloud: a rule of a pool (MCH-10) may keep it out of there. Throws a 409 that says why it cannot
   * start now. `canWait`: it asks for a place in line, so a pool that is full or away is no reason. True: it runs on a machine of the organisation, and
   * `place` gives it one when it has none. The caller holds the organisation's limit lock.
   */
  mayRun(tx: OrgTx, ws: StartingWorkspace, opts?: { canWait?: boolean }): Promise<boolean>
  /** Gives a workspace that is about to start the machine that `mayRun` found for it, for good: its disk is made there. */
  place(tx: OrgTx, ws: Pick<WorkspaceRow, 'id' | 'ownMachineId'>): Promise<void>
  /** Whether a start of it may wait for a machine of a pool, and not only for the plan and for our cloud. */
  mayWait(tx: OrgTx, ws: Pick<WorkspaceRow, 'id' | 'ownMachineId' | 'ownMachinePoolId'>): Promise<boolean>
  /** For one round of the line over these workspaces, in the order in which they are asked about. */
  forLine(tx: OrgTx, workspaceIds: readonly string[]): Promise<LineOnMachines>
  /** Whether the installation has no cloud for workspaces and the organisation may have machines: then all of its workspaces run there. */
  isOnlyPlace(orgId: string): boolean
  /**
   * Where an agent's workspace with these repositories goes: to our cloud as every other one, or to machines of the organisation, when a rule sends it there or
   * there is no cloud. `poolId` null: to one that is in no pool. Throws while the switch is off.
   */
  placeForAgent(tx: OrgTx, repositoryIds: readonly string[]): Promise<'cloud' | { poolId: string | null }>
  /** Whether an agent's workspace may stay where it lies with these repositories in it. Throws when the rules leave no place for them at all. */
  mayHold(tx: OrgTx, workspaceId: string, repositoryIds: readonly string[]): Promise<boolean>
  /** 409 when a rule keeps these repositories out of our cloud. */
  mayRepositoriesLieInCloud(tx: OrgTx, repositoryIds: readonly string[]): Promise<void>
  /** Those of them that a rule keeps out of our cloud. */
  keptOutOfCloud(tx: OrgTx, repositoryIds: readonly string[]): Promise<ReadonlySet<string>>
  /** 409 when a rule keeps the workspace out of our cloud. The reconciler asks before it makes a runner there, however the workspace came to run. */
  mayLieInCloud(tx: OrgTx, ws: Pick<WorkspaceRow, 'id'>): Promise<void>
  /** Throws the same for one that should run already when nobody can reach it: its machine is away or was removed. */
  mustBeThere(tx: OrgTx, machineId: string): Promise<void>
  /** Removes it now, or as soon as the machine is back. `gone`: the machine was removed, and nobody asks it. */
  removeThere(inOrg: InOrg, of: MachineOf, what: LeftThere, ref: string): Promise<'removed' | 'later' | 'gone'>
  /** The machines that have a connection now, of every organisation. */
  connected(): Promise<MachineOf[]>
  /** Removes what was left on a machine while it was away. */
  tidy(of: MachineOf): Promise<number>
}
