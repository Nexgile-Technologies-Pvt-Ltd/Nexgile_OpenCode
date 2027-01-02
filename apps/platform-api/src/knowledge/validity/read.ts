/**
 * TRC-4: the days a file's first page names (find.ts), kept with it as a proposal (`valid_found_*` of knowledge_files). It
 * runs where a text is written and where a file gets another name (own-words.ts); the job `knowledge.validity_read` runs it
 * for the files from before. Other days than before are a new question: an answer to the old ones no longer hides them.
 */
import type { Db, OrgTx } from '@nexgile/db'
import type { JobContext, JobRegistry } from '../../jobs/registry.ts'
import { unbreakTags } from '../chunker.ts'
import { startOf } from '../states/find.ts'
import { findDays, VALIDITY_READ_VERSION } from './find.ts'
import { validityOn } from './switch.ts'

/** Passages that hold the first page of any text, also of one with a heading over each line. */
const PASSAGES = 30

export async function readDays(tx: OrgTx, fileId: string): Promise<void> {
  if (!validityOn(tx.orgId)) return forgetDays(tx, fileId)
  // held: another name or text that comes meanwhile waits, and reads again after this
  const [file] = await tx.named('knowledge.validity.name')<{ name: string }>`select name from knowledge_files where id = ${fileId} and org_id = ${tx.orgId} for no key update`
  if (!file) return
  const passages = await tx.named('knowledge.validity.start')<{ headingPath: string[]; text: string }>`
    select heading_path as "headingPath", text from knowledge_chunks where org_id = ${tx.orgId} and file_id = ${fileId} order by ordinal limit ${PASSAGES}`
  const found = findDays(file.name, startOf(passages.map((p) => ({ headingPath: p.headingPath.map(unbreakTags), text: unbreakTags(p.text) }))))
  const [from, to] = [found?.from ?? null, found?.to ?? null]
  await tx.named('knowledge.validity.read')`
    update knowledge_files set valid_found_from = ${from}::date, valid_found_to = ${to}::date, valid_found_words = ${found?.words ?? null}::text, valid_read = ${VALIDITY_READ_VERSION},
      valid_answered = valid_answered and valid_found_from is not distinct from ${from}::date and valid_found_to is not distinct from ${to}::date
    where id = ${fileId} and org_id = ${tx.orgId}`
}

/** The file's text is gone, or waits to be read again: the words that came from it go. What a person or the source said stays. */
export async function forgetDays(tx: OrgTx, fileId: string): Promise<void> {
  await tx.named('knowledge.validity.forget')`
    update knowledge_files set valid_found_from = null, valid_found_to = null, valid_found_words = null, valid_read = 0
    where id = ${fileId} and org_id = ${tx.orgId} and (valid_read <> 0 or valid_found_words is not null)`
}

// ---- the files from before ----

export const VALIDITY_READ_JOB = 'knowledge.validity_read'
export const VALIDITY_READ_EVERY_SECONDS = 60
/** A run ends after this long; the next one goes on. */
export const VALIDITY_READ_RUN_MS = 45_000

/** Reads the files that wait, each at most once; answers how many. One that fails is left for the next run. */
export async function runReadDays(ctx: Pick<JobContext, 'db' | 'signal' | 'log'>, runMs = VALIDITY_READ_RUN_MS): Promise<number> {
  const until = performance.now() + runMs
  const leaveOut = { orgs: [] as string[], files: [] as string[] }
  let read = 0
  while (!ctx.signal.aborted && performance.now() < until) {
    const next = await waiting(ctx.db, leaveOut)
    if (!next) break
    if (!validityOn(next.orgId)) {
      leaveOut.orgs.push(next.orgId)
      continue
    }
    try {
      await ctx.db.withOrg(next.orgId, (tx) => readDays(tx, next.fileId), { name: 'knowledge.validity.read', files: 'platform' })
      read++
    } catch (err) {
      leaveOut.files.push(next.fileId)
      ctx.log.warn('A knowledge file could not be read for the days it holds from and until: the next run tries it again', { event: 'knowledge.validity_read_failed', org_id: next.orgId, file_id: next.fileId, error: err instanceof Error ? err.message : String(err) })
    }
  }
  return read
}

async function waiting(db: Pick<Db, 'system'>, leaveOut: { orgs: readonly string[]; files: readonly string[] }): Promise<{ orgId: string; fileId: string } | null> {
  const rows = await db.system(
    'knowledge.validity',
    (tx) => tx.named('knowledge.validity.waiting')<{ orgId: string; fileId: string }>`
      select org_id as "orgId", id as "fileId" from knowledge_files
      where status = 'ready' and valid_read < ${VALIDITY_READ_VERSION}
        and not (org_id = any(${`{${leaveOut.orgs.join()}}`}::uuid[])) and not (id = any(${`{${leaveOut.files.join()}}`}::uuid[]))
      order by valid_read, updated_at desc limit 1`,
    { name: 'knowledge.validity.waiting' },
  )
  return rows[0] ?? null
}

export function registerReadDaysJob(registry: JobRegistry): void {
  if (registry.has(VALIDITY_READ_JOB)) return
  registry.register(VALIDITY_READ_JOB, {
    samplePayload: {},
    schedule: { everySeconds: VALIDITY_READ_EVERY_SECONDS },
    maxAttempts: 3,
    async handler(_payload, ctx) {
      const read = await runReadDays(ctx)
      if (read > 0) ctx.log.info('Knowledge files read for the days they hold from and until', { event: 'knowledge.validity_read', files: read })
    },
  })
}
