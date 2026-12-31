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
  /** Throws a 409 that says why the workspace cannot start on its machine now. The caller holds the organisation's limit lock. */
  mayRun(tx: OrgTx, ws: Pick<WorkspaceRow, 'id' | 'resourceClass' | 'desiredState' | 'state'> & { ownMachineId: string }): Promise<void>
  /** Throws the same for one that should run already when nobody can reach it: its machine is away or was removed. */
  mustBeThere(tx: OrgTx, machineId: string): Promise<void>
  /** Removes it now, or as soon as the machine is back. `gone`: the machine was removed, and nobody asks it. */
  removeThere(inOrg: InOrg, of: MachineOf, what: LeftThere, ref: string): Promise<'removed' | 'later' | 'gone'>
  /** The machines that have a connection now, of every organisation. */
  connected(): Promise<MachineOf[]>
  /** Removes what was left on a machine while it was away. */
  tidy(of: MachineOf): Promise<number>
}
