/**
 * MCH-9 (#2334): the runners on the machines of organisations, for the runners module (`runners/machines.ts`): a provider for each machine, whether a workspace
 * may start on its machine, and what has to be removed on one that is away.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { memberMay } from '../../authz/own-roles.ts'
import { ApiError } from '../../http/errors.ts'
import type { Logger } from '../../observability/logger.ts'
import type { InOrg, LeftThere, MachineOf, MachinePresence, MachineRunners } from '../runners/machines.ts'
import { RunnersAwayError } from '../runners/provider.ts'
import { OwnMachineRunnerProvider, type OwnMachineProviderDeps } from '../runners/providers/own-machines.ts'
import type { WorkspaceRow } from '../runners/store.ts'
import { AWAY_MS, doneWith, isConnected, leave, leftoversOf, machineOf, problemToRun, useOf, type Leftover, type RunProblem } from './store.ts'

/** What a person hears whose workspace cannot start on its machine. The name of the machine is not theirs to know. */
const WORDS: Record<RunProblem, string> = {
  removed: 'The machine of this workspace was removed from the organisation. The workspace cannot start any more; what was pushed is safe.',
  away: 'The machine of this workspace is away. The workspace can start when it is back.',
  outdated: 'The program on the machine of this workspace is too old. An administrator has to update it.',
  clock: 'The clock of the machine of this workspace is wrong. An administrator has to set it.',
  not_ready: 'The machine of this workspace is still getting ready. Try again in a few minutes.',
  not_trusted: 'The machine of this workspace is for trusted people only. An owner or admin says who that is.',
  full: 'The machine of this workspace is full. Stop another workspace on it, or choose a smaller size.',
}

export interface OwnRunnersDeps extends Omit<OwnMachineProviderDeps, 'hub'> {
  db: Db
  hub: OwnMachineProviderDeps['hub']
  logger: Logger
  now(): number
}

export class OwnMachineRunners implements MachineRunners {
  constructor(private readonly o: OwnRunnersDeps) {}

  providerFor(of: MachineOf): OwnMachineRunnerProvider {
    return new OwnMachineRunnerProvider(of, this.o)
  }

  async presenceOf(tx: OrgTx, machineId: string): Promise<{ presence: MachinePresence; image: string | null }> {
    const m = await machineOf(tx, machineId, { removed: true })
    if (!m || m.removedAt) return { presence: 'removed', image: null }
    return { presence: isConnected(m, this.o.now()) ? 'works' : 'away', image: m.image }
  }

  async mayRun(tx: OrgTx, ws: Pick<WorkspaceRow, 'id' | 'resourceClass' | 'desiredState' | 'state'> & { ownMachineId: string }): Promise<void> {
    const m = await machineOf(tx, ws.ownMachineId, { removed: true })
    const use = (await useOf(tx, [ws.ownMachineId], ws.id)).get(ws.ownMachineId)!
    const [owner] = await tx.named('machines.owner_trusted')<{ trusted: boolean }>`
      select exists (select 1 from own_machine_people p where p.org_id = w.org_id and p.machine_id = w.own_machine_id and p.user_id = w.owner_user_id)
        or exists (select 1 from memberships s where s.org_id = w.org_id and s.user_id = w.owner_user_id and ${memberMay(tx, 'machine.manage', tx.fragment`s`)}) as trusted
      from workspaces w where w.org_id = ${tx.orgId} and w.id = ${ws.id}`
    const problem = m ? problemToRun(m, use, { size: ws.resourceClass, isTrusted: owner?.trusted === true, now: this.o.now() }) : 'removed'
    if (problem) throw this.cannot(problem)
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
    if (presence === 'works') {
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
