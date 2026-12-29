/**
 * TRC-5: at the end of a run that went well, the source is asked who keeps its files: the people behind the accounts that
 * its files name, and the team that keeps the rest. Nothing here ends a run: what cannot be asked now is asked by the next.
 *
 * A person without an account here is asked about once a day, because they may have one meanwhile; so is the team. Names and addresses are the
 * customer's: none is in a log line.
 */
import type { Db, OrgTx } from '@nexgile/db'
import type { Logger } from '../../observability/logger.ts'
import { eachAtOnce } from '../at-once.ts'
import { ConnectorError, type SourceReader } from '../connectors/connector.ts'
import { cleanOwner } from '../sync-rules.ts'
import { peopleToLookUp, storePerson, storeTeam, teamIsDue } from './store.ts'
import { ownersOn } from './switch.ts'

/** People asked about in one run, and the time for all of them. */
export const OWNER_LOOK_UP_LIMITS = { people: 200, seconds: 60 } as const
const DAY_MS = 86_400_000
const KNOWN_DAYS = 30
const AT_ONCE = 4

export interface LookUpContext {
  db: Db
  signal: AbortSignal
  now(): Date
  log: Pick<Logger, 'info' | 'warn'>
}

export async function lookUpOwners(ctx: LookUpContext, orgId: string, sourceId: string, reader: SourceReader): Promise<{ asked: number; files: number }> {
  const done = { asked: 0, files: 0 }
  if ((!reader.person && !reader.team) || !ownersOn(orgId)) return done
  const signal = AbortSignal.any([ctx.signal, AbortSignal.timeout(OWNER_LOOK_UP_LIMITS.seconds * 1000)])
  const now = ctx.now()
  // the files that few people may open have owners too
  const inOrg = <T>(name: string, work: (tx: OrgTx) => Promise<T>): Promise<T> => ctx.db.withOrg(orgId, work, { name: `knowledge.owners.${name}`, files: 'platform' })
  try {
    const again = new Date(now.getTime() - DAY_MS)
    if (reader.team && (await inOrg('team_due', (tx) => teamIsDue(tx, sourceId, again)))) {
      const team = cleanOwner({ ref: null, name: await reader.team({ signal }) })?.name ?? null
      done.files += await inOrg('team', (tx) => storeTeam(tx, sourceId, team, now))
    }
    const { person } = reader
    if (person) {
      const refs = await inOrg('to_look_up', (tx) => peopleToLookUp(tx, sourceId, { again, known: new Date(now.getTime() - KNOWN_DAYS * DAY_MS) }, OWNER_LOOK_UP_LIMITS.people))
      let allowed = true
      await eachAtOnce(refs, AT_ONCE, async (ref) => {
        if (!allowed) return
        const found = await person.call(reader, ref, { signal })
        if (found === undefined) {
          allowed = false
          return
        }
        done.asked++
        const name = cleanOwner({ ref: null, name: found?.name ?? null })?.name ?? null
        // on a line of its own: `+=` before an `await` would forget what the others counted meanwhile
        const files = await inOrg('person', (tx) => storePerson(tx, sourceId, ref, found && { name, address: found.address }, now))
        done.files += files
      })
    }
  } catch (err) {
    if (ctx.signal.aborted) return done
    // the owners that were found stay; the next run goes on with the rest
    ctx.log.warn('The owners of a source were not all found', { event: 'knowledge.owners_unfinished', source_id: sourceId, code: err instanceof ConnectorError ? err.code : 'internal', asked: done.asked })
    return done
  }
  if (done.asked > 0 || done.files > 0) ctx.log.info('The owners of a source were looked up', { event: 'knowledge.owners_found', source_id: sourceId, asked: done.asked, files: done.files })
  return done
}
