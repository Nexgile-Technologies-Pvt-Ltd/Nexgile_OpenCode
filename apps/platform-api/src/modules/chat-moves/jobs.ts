/** `chat_moves.take`: a workspace makes the chat. `chat_moves.sweep` (hourly): moves that are over after a day, and rows that are old. */
import type { JobRegistry } from '../../jobs/registry.ts'
import { CHAT_MOVE_CLASS } from './object-class.ts'
import { TAKE_ATTEMPTS, TAKE_JOB, takeMove, type MovesDeps } from './service.ts'
import { sweepMoves } from './store.ts'

export const CHAT_MOVES_SWEEP_JOB = 'chat_moves.sweep'
export const CHAT_MOVES_SWEEP_EVERY_SECONDS = 3600
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

/** It waits minutes for a workspace that starts, so it never takes the places of other work. */
const PLACES = { most: (concurrency: number) => Math.max(1, Math.floor(concurrency / 2)) }

export async function sweepChatMoves(deps: Pick<MovesDeps, 'db' | 'logger' | 'now' | 'objects'>): Promise<{ expired: number; deleted: number }> {
  const { expired, deleted, uploads, objects } = await deps.db.system('chat_moves.sweep', (tx) => sweepMoves(tx, new Date(deps.now())), { name: 'chat_moves.sweep' })
  // What fails here the storage throws away by its own rule, and `storage.sweep` by the class's day
  for (const upload of uploads) await deps.objects.abortServerUpload({ ...upload, class: CHAT_MOVE_CLASS }).catch(() => {})
  for (const { orgId, objectId } of objects) await deps.db.withOrg(orgId, (tx) => deps.objects.delete(tx, orgId, objectId), { name: 'chat_moves.sweep_object' }).catch(() => {})
  if (expired + deleted > 0) deps.logger.info('Chat moves were cleaned up', { event: 'chat_moves_swept', expired, deleted })
  return { expired, deleted }
}

export function registerChatMoveJobs(registry: JobRegistry, deps: () => MovesDeps): void {
  if (registry.has(TAKE_JOB)) return
  registry.register(TAKE_JOB, {
    samplePayload: { orgId: '01a2273d-97a2-7000-9e62-918f72541c90', moveId: '01a2273d-97a2-7000-9e62-918f72541c94' },
    maxAttempts: TAKE_ATTEMPTS,
    places: PLACES,
    async handler({ orgId, moveId }, ctx) {
      if (typeof orgId !== 'string' || typeof moveId !== 'string' || !UUID.test(orgId) || !UUID.test(moveId)) throw new Error(`${TAKE_JOB} needs orgId and moveId`)
      await takeMove(deps(), orgId, moveId, ctx)
    },
  })
  registry.register(CHAT_MOVES_SWEEP_JOB, {
    samplePayload: {},
    schedule: { everySeconds: CHAT_MOVES_SWEEP_EVERY_SECONDS },
    maxAttempts: 3,
    async handler() {
      await sweepChatMoves(deps())
    },
  })
}
