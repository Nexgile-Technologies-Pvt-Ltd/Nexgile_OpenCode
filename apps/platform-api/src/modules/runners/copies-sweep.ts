/**
 * Copies of volumes that nobody needs (`volume-copies.ts`): each one costs room, and some hosts take money for it. Whoever makes copies stores their
 * names in rows of its own, before it makes them, and says here which of them it still needs (`keepCopies`): the machines of threads (MCH-1) and the
 * builds of environments (MCH-3). What the host has and nobody names is what a crash or a deleted row left behind.
 *
 * `sweepCopies` deletes those once they are an hour old. When one of the answers fails, nothing is deleted at all: a copy that is lost by mistake is
 * worse than one that stays until the next look.
 */
import type { Db } from '@nexgile/db'
import type { Logger } from '../../observability/logger.ts'
import { VolumeCopyError, type VolumeCopies } from './volume-copies.ts'

export const COPIES_SWEEP_JOB = 'runners.copies'
export const COPIES_SWEEP_SECONDS = 1_800
/** Younger ones may belong to a transaction that has not ended yet. */
export const COPY_MIN_AGE_MS = 3_600_000

/** Those of `refs` that are still needed, of every organisation. */
export type CopyKeeper = (db: Db, refs: readonly string[]) => Promise<readonly string[]>
const keepers = new Map<string, CopyKeeper>()

/** Adds who needs copies, once for each name; the answer takes it away again. */
export function keepCopies(name: string, keeper: CopyKeeper): () => void {
  keepers.set(name, keeper)
  return () => {
    if (keepers.get(name) === keeper) keepers.delete(name)
  }
}

export async function sweepCopies(o: { db: Db; copies: VolumeCopies; logger: Pick<Logger, 'info' | 'warn'>; now: () => number }): Promise<{ seen: number; deleted: number }> {
  const old = (await o.copies.listCopies()).filter((copy) => o.now() - Date.parse(copy.createdAt) >= COPY_MIN_AGE_MS).map((copy) => copy.copyRef)
  if (old.length === 0) return { seen: 0, deleted: 0 }
  const needed = new Set((await Promise.all([...keepers.values()].map((keeper) => keeper(o.db, old)))).flat())
  let deleted = 0
  for (const ref of old) {
    if (needed.has(ref)) continue
    try {
      await o.copies.deleteCopy(ref)
      deleted++
      o.logger.info('A copy of a volume that nobody needs was deleted', { event: 'runner_copy_swept', copy: ref })
    } catch (error) {
      if (error instanceof VolumeCopyError && error.code === 'in_use') continue
      o.logger.warn('A copy of a volume that nobody needs could not be deleted', { event: 'runner_copy_sweep_failed', copy: ref, error_message: error instanceof Error ? error.message.slice(0, 300) : 'error' })
    }
  }
  return { seen: old.length, deleted }
}
