/** A person has read what came later for a case, on the page of the run or before they said yes. A run that waited for it goes on. */
import type { Clock } from '../contracts/index.ts'
import type { StoredRunRecord } from '../record/index.ts'
import { liftStopIn } from '../stops/switches.ts'
import { type AreaTx, cameAgainOf, holdRun, listOpenStops, lockStops, readCameAgain, releaseOfRun } from '../store/index.ts'

/** Who holds a run for which something else came, until a person has looked at it. */
export const NEWS_KEEPER = 'came-again'
export const NEWS_WAITS = 'Something else came for the case of this run. It goes on when somebody has read it.'
const NEWS_READ = 'Somebody has read what came.'

/** How many things came for the case of this run, or of the one that has started it. Nothing more comes until the transaction ends. Null: there is no such run. */
export async function newsOfRun(tx: AreaTx, runId: string): Promise<{ caseId: string; runId: string; came: number; read: number; toRead: number } | null> {
  const before = await cameAgainOf(tx, runId)
  if (!before) return null
  // what comes holds this run first too
  await holdRun(tx, before.runId)
  return cameAgainOf(tx, runId)
}

/** `read`: they are the first who did. `known`: somebody was before them. `more`: something else came meanwhile that they have to read, and `came` says how much there is now. */
export type Looked = { kind: 'read' | 'known' } | { kind: 'more'; came: number } | { kind: 'not_found' }

/** `upTo`: how many things the person had before them. */
export async function lookAtNews(tx: AreaTx, { record, clock }: { record: { appendIn(...given: Parameters<StoredRunRecord['appendIn']>): Promise<unknown> }; clock: Pick<Clock, 'now'> }, { runId, person, upTo }: { runId: string; person: string; upTo: number }): Promise<Looked> {
  // stops before runs, as everywhere
  const waits = (await cameAgainOf(tx, runId))?.runId
  const stop = (await listOpenStops(tx)).find(({ covers, target, setBy }) => covers === 'run' && target === waits && setBy === `server:${NEWS_KEEPER}`)
  if (stop) await lockStops(tx)
  const stand = await newsOfRun(tx, runId)
  if (!stand) return { kind: 'not_found' }
  if (upTo < stand.toRead || stand.runId !== waits) return { kind: 'more', came: stand.came }
  const who = { kind: 'person', id: person } as const
  if (stop) await liftStopIn(tx, clock, stop.id, NEWS_READ, who)
  // after what they have read, only thanks can have come, and nobody has to read those
  const read = Math.min(upTo, stand.came)
  if (stand.read >= stand.toRead || !(await readCameAgain(tx, stand.caseId, read))) return { kind: 'known' }
  await record.appendIn(tx, {
    scope: { areaId: tx.area, runId: stand.runId, caseId: stand.caseId, releaseDigest: (await releaseOfRun(tx, stand.runId))! },
    eventKey: `case.looked_at:${read}`, actor: who, event: { type: 'case.looked_at', v: 1, person, upTo: read },
  })
  return { kind: 'read' }
}
