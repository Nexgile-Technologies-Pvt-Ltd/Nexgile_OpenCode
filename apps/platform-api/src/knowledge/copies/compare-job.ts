/**
 * REG-2: the job `knowledge.compare` (the worker, every 15 seconds): each file that is ready and was not compared since
 * its text changed gets its fingerprint (fingerprint.ts), and the files that agree with it are kept as pairs.
 *
 * - `knowledge_files.compared_version` says which files wait: 0 after `replaceChunks` and after a move, and for every file
 *   from before REG-2, the newest first. Raising FINGERPRINT_VERSION makes all of them wait again.
 * - The fingerprint is stored in a transaction of its own before the file is compared: of two files that became ready at
 *   the same moment, the later one to look sees the other. Until its pairs are stored too the file still waits (COMPARING):
 *   a page reads the groups again meanwhile, and a run that ends there is made up for by the next one.
 * - An image is not compared (what it shows is not in its text), and neither is a text of a few words.
 * - A pair stays while the texts agree: a person's "both count" (`kept_at`) and the day it was found outlive new versions.
 * - Files of an organisation whose kill switch is off keep waiting.
 */
import type { Db, OrgTx } from '@nexgile/db'
import type { JobContext, JobRegistry } from '../../jobs/registry.ts'
import { unbreakTags } from '../chunker.ts'
import { isKnowledgeImageType } from '../limits.ts'
import { FINGERPRINT_VERSION, FingerprintReader, piecesOf, type Fingerprint, type Passage } from './fingerprint.ts'
import { LEAST_PERCENT } from './groups.ts'
import { copiesOn } from './switch.ts'

export const COMPARE_JOB = 'knowledge.compare'
export const COMPARE_EVERY_SECONDS = 15
/** A run ends after this long; the next one goes on. */
export const COMPARE_RUN_MS = 60_000
/** `compared_version` of a file whose fingerprint is stored and whose pairs are not. A new text or place sets it to 0. */
const COMPARING = -FINGERPRINT_VERSION
/** The closest files kept for one file. */
export const SIMILAR_PER_FILE = 50
const PASSAGES_AT_ONCE = 200

const numbers = (values: readonly number[]) => `{${values.join()}}`

async function readFingerprint(tx: OrgTx, fileId: string): Promise<{ fingerprint: Fingerprint; version: number } | null> {
  const reader = new FingerprintReader()
  let version = 0
  let last: (Passage & { ordinal: number }) | undefined
  for (;;) {
    const passages: Array<Passage & { ordinal: number; version: number }> = await tx.named('knowledge.compare.passages')<Passage & { ordinal: number; version: number }>`
      select ordinal, version, heading_path as "headingPath", text from knowledge_chunks
      where org_id = ${tx.orgId} and file_id = ${fileId} and ordinal > ${last?.ordinal ?? -1} order by ordinal limit ${PASSAGES_AT_ONCE}`
    for (const piece of piecesOf(passages, last)) reader.add(unbreakTags(piece))
    last = passages.at(-1) ?? last
    version = passages[0]?.version ?? version
    if (passages.length < PASSAGES_AT_ONCE) break
  }
  const fingerprint = reader.finish(tx.orgId)
  return fingerprint && { fingerprint, version }
}

/** Stores the fingerprint of the file's text, or takes the old one away; null: there is nothing to compare. */
async function storeFingerprint(tx: OrgTx, fileId: string): Promise<{ fingerprint: Fingerprint; projectId: string | null } | null> {
  // the row's lock: `replaceChunks` holds it while it writes a new text
  const [file] = await tx.named('knowledge.compare.file')<{ projectId: string | null; contentType: string }>`
    select f.project_id as "projectId", v.content_type as "contentType"
    from knowledge_files f join knowledge_versions v on v.file_id = f.id and v.org_id = f.org_id and v.version = f.current_version
    where f.id = ${fileId} and f.org_id = ${tx.orgId} and f.status = 'ready' for no key update of f`
  if (!file) return null
  const read = isKnowledgeImageType(file.contentType) ? null : await readFingerprint(tx, fileId)
  await tx.named('knowledge.compare.compared')`update knowledge_files set compared_version = ${read ? COMPARING : FINGERPRINT_VERSION} where id = ${fileId} and org_id = ${tx.orgId}`
  if (!read) {
    await forgetCopies(tx, fileId)
    return null
  }
  await tx.named('knowledge.compare.store')`
    insert into knowledge_fingerprints (file_id, org_id, version, hashes, bands)
    values (${fileId}, ${tx.orgId}, ${read.version}, ${numbers(read.fingerprint.hashes)}::int[], ${numbers(read.fingerprint.bands)}::int[])
    on conflict (file_id) do update set version = excluded.version, hashes = excluded.hashes, bands = excluded.bands`
  return { fingerprint: read.fingerprint, projectId: file.projectId }
}

/** Keeps the pairs of the file as they are now; answers how many. */
async function storePairs(tx: OrgTx, fileId: string, projectId: string | null, { hashes, bands }: Fingerprint): Promise<number> {
  const pairs = await tx.named('knowledge.compare.pairs')`
    with found as materialized (
      select file_id as other_id, agreement from knowledge_similar(${fileId}, ${projectId}::uuid, ${numbers(hashes)}::int[], ${numbers(bands)}::int[], ${LEAST_PERCENT}, ${SIMILAR_PER_FILE})
    ),
    gone as (
      delete from knowledge_similar_files p
      where p.org_id = ${tx.orgId} and (p.file_id = ${fileId} or p.other_id = ${fileId})
        and case when p.file_id = ${fileId} then p.other_id else p.file_id end not in (select other_id from found)
    )
    insert into knowledge_similar_files (org_id, file_id, other_id, agreement)
    select ${tx.orgId}, least(${fileId}::uuid, other_id), greatest(${fileId}::uuid, other_id), agreement from found
    order by 2, 3
    on conflict (file_id, other_id) do update set agreement = excluded.agreement
    returning 1`
  await tx.named('knowledge.compare.done')`update knowledge_files set compared_version = ${FINGERPRINT_VERSION} where id = ${fileId} and org_id = ${tx.orgId} and compared_version = ${COMPARING}`
  return pairs.length
}

/** A file without a text to compare is like no other. */
export async function forgetCopies(tx: OrgTx, fileId: string): Promise<void> {
  await tx.named('knowledge.compare.forget')`delete from knowledge_fingerprints where file_id = ${fileId} and org_id = ${tx.orgId}`
  await tx.named('knowledge.compare.forget_pairs')`delete from knowledge_similar_files where org_id = ${tx.orgId} and (file_id = ${fileId} or other_id = ${fileId})`
}

/** Lets the file be compared again: its text or its place changed. */
export async function compareAgain(tx: OrgTx, fileId: string): Promise<void> {
  await tx.named('knowledge.compare.again')`update knowledge_files set compared_version = 0 where id = ${fileId} and org_id = ${tx.orgId} and compared_version <> 0`
}

/** The fingerprint of one file and its pairs; answers how many files are like it, null when there was nothing to compare. */
export async function compareFile(db: Pick<Db, 'withOrg'>, orgId: string, fileId: string): Promise<number | null> {
  const read = await db.withOrg(orgId, (tx) => storeFingerprint(tx, fileId), { name: 'knowledge.compare.fingerprint', files: 'platform' })
  return read && db.withOrg(orgId, (tx) => storePairs(tx, fileId, read.projectId, read.fingerprint), { name: 'knowledge.compare.pairs', files: 'platform' })
}

async function waiting(db: Pick<Db, 'system'>, leaveOut: { orgs: readonly string[]; files: readonly string[] }): Promise<{ orgId: string; fileId: string } | null> {
  const rows = await db.system(
    'knowledge.compare',
    (tx) => tx.named('knowledge.compare.waiting')<{ orgId: string; fileId: string }>`
      select org_id as "orgId", id as "fileId" from knowledge_files
      where status = 'ready' and compared_version < ${FINGERPRINT_VERSION}
        and not (org_id = any(${`{${leaveOut.orgs.join()}}`}::uuid[])) and not (id = any(${`{${leaveOut.files.join()}}`}::uuid[]))
      order by compared_version, updated_at desc limit 1`,
    { name: 'knowledge.compare.waiting' },
  )
  return rows[0] ?? null
}

/** Compares the files that wait, each at most once; answers how many. One that fails is left for the next run. */
export async function runCompare(ctx: Pick<JobContext, 'db' | 'signal' | 'log'>, runMs = COMPARE_RUN_MS): Promise<{ files: number; pairs: number }> {
  const until = performance.now() + runMs
  const leaveOut = { orgs: [] as string[], files: [] as string[] }
  const out = { files: 0, pairs: 0 }
  while (!ctx.signal.aborted && performance.now() < until) {
    const next = await waiting(ctx.db, leaveOut)
    if (!next) break
    if (!copiesOn(next.orgId)) {
      leaveOut.orgs.push(next.orgId)
      continue
    }
    leaveOut.files.push(next.fileId)
    try {
      out.pairs += (await compareFile(ctx.db, next.orgId, next.fileId)) ?? 0
      out.files += 1
    } catch (err) {
      ctx.log.warn('A knowledge file could not be compared with the others: the next run tries it again', { event: 'knowledge.compare_failed', org_id: next.orgId, file_id: next.fileId, error: err instanceof Error ? err.name : 'error' })
    }
  }
  return out
}

export function registerCompareJob(registry: JobRegistry): void {
  if (registry.has(COMPARE_JOB)) return
  registry.register(COMPARE_JOB, {
    samplePayload: {},
    schedule: { everySeconds: COMPARE_EVERY_SECONDS },
    maxAttempts: 3,
    async handler(_payload, ctx) {
      const done = await runCompare(ctx)
      if (done.files > 0) ctx.log.info('Knowledge files compared with the others', { event: 'knowledge.compared', ...done })
    },
  })
}
