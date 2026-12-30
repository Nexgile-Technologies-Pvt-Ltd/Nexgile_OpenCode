/** A hosted Runtime told Studio something that the steps of its page wait for: the program that makes it looks now, and not at its next round. */
import type { JobQueue, OrgTx } from '@nexgile/db'
import type { StudioLinkAsk } from '@nexgile/agent-spec/studio-link'
import { HOSTED_STEP_JOB } from './service.ts'

/** Somebody waits for something that its machine has to hear or to say: it is looked at now, and not at its next round, for which a job alone would wait too. */
export const hurryHosted = (queue: Pick<JobQueue, 'enqueue'>, now: () => number) => async (tx: OrgTx, hostedId: string): Promise<void> => {
  await tx.named('studio.hosted.wake')`update studio_hosted set next_at = least(next_at, ${new Date(now())}) where org_id = ${tx.orgId} and id = ${hostedId} and state <> 'ended'`
  await queue.enqueue({ kind: HOSTED_STEP_JOB, orgId: tx.orgId, payload: { hosted_id: hostedId } }, tx)
}

export interface HostedHeard {
  heard(tx: OrgTx, runtimeId: string, ask: Pick<StudioLinkAsk, 'areas'>, at: Date): Promise<void>
}

export const hostedHeard = (queue: Pick<JobQueue, 'enqueue'>): HostedHeard => ({
  async heard(tx, runtimeId, { areas }, at) {
    const hasRelease = areas.some(({ active }) => active.length > 0)
    const [row] = await tx.named('studio.hosted.heard')<{ id: string }>`
      update studio_hosted set next_at = least(next_at, ${at}) where org_id = ${tx.orgId} and runtime_id = ${runtimeId} and state in ('making', 'ready', 'changing')
        and (connected_at is null or (release_at is null and ${hasRelease})) returning id`
    if (row) await queue.enqueue({ kind: HOSTED_STEP_JOB, orgId: tx.orgId, payload: { hosted_id: row.id } }, tx)
  },
})
