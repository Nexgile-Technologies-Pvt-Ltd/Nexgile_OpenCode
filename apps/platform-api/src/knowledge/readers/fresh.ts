/**
 * SRC-6.3 (#909): the check before an answer. Before words of a file, or the file itself, go to a person or to an agent, who
 * may read it holds as of the last 60 minutes; when it is older, the source is asked first: about 20 files at most for one
 * answer, and for 2 seconds. A file that could not be checked is not shown, and the answer says which source did not answer.
 *
 * **How.** A source is never asked inside a transaction. Work that finds a file to be checked stops with `ReadersToCheck`; the
 * database that the service uses (`askingDb`, `AppDeps.db`) rolls the transaction back, asks, and runs it again. The second
 * time the file is fresh, has other readers, or stays unchecked. Then it is left out of what lists several (`unchecked`, with
 * the names of the sources), and an answer about it alone is refused with 503 `unavailable`, reason `readers_not_checked`, or,
 * where nobody could try again, as a file that is not there.
 *
 * **So a transaction may run twice**, as it may after any error: what it does outside the database it does before it asks about
 * a file, or in a way that may happen twice.
 *
 * **Nothing is forgotten by leaving it out**: in a transaction of a database that does not ask (a job's own, `ctx.db`), a file
 * that is to be checked is not there. So a new way to a file may show too little, never too much.
 *
 * **SRC-9: a source that lets us in no more is not asked.** For seven days its files are shown to the readers they had, and the
 * answers say since when nobody could check them (connections/access.ts).
 *
 * Names, folders and numbers in lists are no words of a file: they follow the daily reading (daily.ts). now.ts asks the sources.
 */
import type { Db, FileReader, OrgTx } from '@nexgile/db'
import { ApiError } from '../../http/errors.ts'
import { textArray } from '../../modules/oauth/clients.ts'
import { keepsReaders } from '../connections/access.ts'
import { asksSource } from './reading.ts'

/** Who reads a file is asked again for an answer when it is older. */
export const CHECKED_FOR_MINUTES = 60
/** Files checked for one answer, and how long it waits for them. */
export const CHECKED_FILES_MAX = 20
export const CHECK_MS = 2_000
/** Less is no use to anybody. */
export const CHECK_MIN_MS = 100

export class ReadersToCheck extends ApiError {
  constructor(readonly files: ReadonlyMap<string, string>) {
    const [source] = files.values()
    super('unavailable', `${source ?? 'The source'} could not be asked just now whether you may still open this. Try again in a moment.`, { details: { reason: 'readers_not_checked', source: source ?? null }, headers: { 'Retry-After': '30' } })
  }
}

/** The files that were asked about for a transaction that runs again when it finds others. */
const ASKED = new WeakMap<object, ReadonlySet<string>>()

/** Those of these files whose readers are to be asked for again before anything of them is shown, with the names of their sources. */
async function toCheck(tx: OrgTx, fileIds: readonly string[]): Promise<Map<string, string>> {
  if (fileIds.length === 0) return new Map()
  const rows = await tx.readFilesAs('platform', () => tx.named('knowledge.readers.to_check')<{ id: string; source: string }>`
    with recursive old (id, at, source_id) as (
      select f.id, f.attached_to, f.source_id from knowledge_files f
      where f.org_id = ${tx.orgId} and f.id = any(${textArray([...new Set(fileIds)])}::uuid[]) and f.access_state = 'mirrored'
        and (f.access_checked_at is null or f.access_checked_at < now() - make_interval(mins => ${CHECKED_FOR_MINUTES}))
      union
      select o.id, f.attached_to, f.source_id from old o join knowledge_files f on f.org_id = ${tx.orgId} and f.id = o.at where o.source_id is null
    )
    select o.id, s.name as source from old o join knowledge_sources s on s.org_id = ${tx.orgId} and s.id = o.source_id
      join knowledge_files f on f.org_id = ${tx.orgId} and f.id = o.id
    where ${asksSource(tx)} and not ${keepsReaders(tx)}`)
  return new Map(rows.map((r) => [r.id, r.source]))
}

/**
 * Which of these files, all of which `reader` may read as far as is known, are not shown now, with the names of their
 * sources. Stops when they can still be asked about, and with `refuse` also when they were: 503 for who can try again.
 * Null: a file that is somebody else's now. The caller found it before this looked, and an answer to another person may have
 * asked the source in between: then the file is fresh, and what the caller knows of its readers is old.
 */
export async function unchecked(tx: OrgTx, reader: FileReader, fileIds: readonly string[], whenUnchecked: 'refuse' | 'leave_out' = 'leave_out'): Promise<ReadonlyMap<string, string | null>> {
  const files = await toCheck(tx, fileIds)
  const asked = ASKED.get(tx)
  if (files.size > 0 && (whenUnchecked === 'refuse' || (asked && [...files.keys()].some((id) => !asked.has(id))))) throw new ReadersToCheck(files)
  const fresh = fileIds.filter((id) => !files.has(id))
  if (fresh.length === 0) return files
  const rows = await tx.readFilesAs(reader, () => tx.named('knowledge.readers.still')<{ id: string }>`
    select id from knowledge_files where org_id = ${tx.orgId} and id = any(${textArray([...new Set(fresh)])}::uuid[])`)
  const still = new Set(rows.map((r) => r.id))
  return new Map<string, string | null>([...files, ...fresh.filter((id) => !still.has(id)).map((id) => [id, null] as const)])
}

/** Asks the sources of an organisation about files, for no longer than `ms`; those of `later` are read soon, for the next answer. */
export type AskReaders = (orgId: string, fileIds: readonly string[], ms: number, later: readonly string[]) => Promise<void>

/** The database whose organisation transactions run again after their files were asked about. */
export function askingDb(db: Db, ask: AskReaders): Db {
  const withOrg: Db['withOrg'] = async (orgId, fn, opts) => {
    const asked = new Set<string>()
    let files = CHECKED_FILES_MAX
    let ms = CHECK_MS
    for (;;) {
      try {
        return await db.withOrg(orgId, (tx) => fn((ASKED.set(tx, asked), tx)), opts)
      } catch (err) {
        const next = err instanceof ReadersToCheck ? [...err.files.keys()].filter((id) => !asked.has(id)) : []
        if (next.length === 0) throw err
        const those = ms < CHECK_MIN_MS ? [] : next.slice(0, files)
        const began = performance.now()
        await ask(orgId, those, ms, next.slice(those.length))
        ms -= performance.now() - began
        files -= those.length
        for (const id of next) asked.add(id)
      }
    }
  }
  return Object.create(db, { withOrg: { value: withOrg, enumerable: true } }) as Db
}
