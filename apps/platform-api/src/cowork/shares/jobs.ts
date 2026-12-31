/** What ends shared chats without a person (SHW-4): their day, people who left, a workspace that is deleted. */
import type { JobRegistry } from '../../jobs/registry.ts'
import { mayThere } from '@nexgile/platform-client'
import { onAccessChanged, placeFor } from '../../modules/runners/access.ts'
import { onWorkspaceDeleted } from '../../modules/runners/store.ts'
import { endOver, type SharesDeps } from './service.ts'
import { orgsWithSharedChats } from './store.ts'

export const SHARED_CHATS_SWEEP_JOB = 'shared_chats.sweep'
export const SHARED_CHATS_SWEEP_EVERY_SECONDS = 60

type JobDeps = Pick<SharesDeps, 'auditSink' | 'db' | 'logger' | 'now' | 'objects'>

/** Nobody waits for it to be shut out: each look at a chat asks for its people anew. This deletes the copies that nobody can read any more. */
export async function sweepSharedChats(deps: JobDeps): Promise<{ ended: number; people: number }> {
  const all = { ended: 0, people: 0 }
  for (const { orgId } of await orgsWithSharedChats(deps.db)) {
    const { ended, people } = await deps.db.withOrg(orgId, (tx) => endOver(deps, tx), { name: 'shared_chats.sweep_org' })
    all.ended += ended
    all.people += people
  }
  if (all.ended + all.people > 0) deps.logger.info('Shared chats were cleaned up', { event: 'shared_chats_swept', ...all })
  return all
}

export function registerSharedChatJobs(registry: JobRegistry, deps: () => JobDeps): void {
  if (registry.has(SHARED_CHATS_SWEEP_JOB)) return
  registry.register(SHARED_CHATS_SWEEP_JOB, {
    samplePayload: {},
    schedule: { everySeconds: SHARED_CHATS_SWEEP_EVERY_SECONDS },
    maxAttempts: 3,
    async handler() {
      await sweepSharedChats(deps())
    },
  })
}

/** The moments in which somebody loses a workspace, or it goes: what they shared of it ends in the same transaction. The answer takes them away again. */
export function registerSharedChatHooks(deps: Pick<JobDeps, 'auditSink' | 'now' | 'objects'>): () => void {
  const removers = [
    onAccessChanged('cowork.shares', async (tx, workspaceId, userId) => {
      if (!mayThere(await placeFor(tx, workspaceId, userId), 'cowork.threads.start')) await endOver(deps, tx)
    }),
    onWorkspaceDeleted('cowork.shares', async (tx) => {
      await endOver(deps, tx)
    }),
  ]
  return () => removers.forEach((remove) => remove())
}
