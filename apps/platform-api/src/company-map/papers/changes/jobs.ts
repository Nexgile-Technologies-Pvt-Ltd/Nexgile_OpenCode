/** The looks at the documents on which the company map rests (DRF-3), a part of `company_map.watch_due` (`../../watch/jobs.ts`): once a minute those of which something is due. */
import type { WatchEnv } from '../../watch/env.ts'
import { lookAtPaper, papersDue } from './look.ts'

type Due = (read: (tx: Parameters<typeof papersDue>[0], orgIds: readonly string[]) => ReturnType<typeof papersDue>) => ReturnType<typeof papersDue>
const IN_A_LOOK = 100
/** Somebody who approves ten entries in a row does not need a look after each of them. */
const MAP_SETTLES_MS = 5 * 60_000

/** `dueOf`: asks for the organisations that have a map and its switch on. A document that cannot be looked at is no reason to leave the others alone: the next look tries it once more. */
export async function lookAtPapersDue(env: WatchEnv, dueOf: Due, signal?: AbortSignal): Promise<{ looked: number; stopped: number }> {
  const at = env.now()
  let [looked, stopped] = [0, 0]
  for (const { orgId, fileId } of await dueOf((tx, orgIds) => papersDue(tx, orgIds, { at: new Date(at), mapSince: new Date(at - MAP_SETTLES_MS), most: IN_A_LOOK }))) {
    if (signal?.aborted) break
    try {
      const found = await lookAtPaper(env, orgId, fileId)
      if (found) looked += 1
      stopped += found?.stopped ?? 0
    } catch (error) {
      env.log.error('A document of the company map could not be looked at', { event: 'company_map.paper_watch_failed', org_id: orgId, file_id: fileId, error: error instanceof Error ? error.message : String(error) })
    }
  }
  return { looked, stopped }
}
