/**
 * SRC-2 (#893): taking the copies of a removed connection away, the job `knowledge.source_remove` `{ sourceId, step }`.
 *
 * It is queued by the removal itself, in its transaction, for each source of the connection: the credential is gone by
 * then and nothing is synced any more (`state` `removing`). Each file is deleted as a person's delete does it
 * (`deleteFile`: search and links let go of it, and a job of its own removes its versions and bytes), 50 in a
 * transaction, and the source last. A run stops after a minute and queues the next one, so a source of 50,000 files
 * does not hold a worker, and a run that is repeated goes on with the files that are left.
 */
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'
import type { JobContext, JobRegistry } from '../../jobs/registry.ts'
import { deleteFile, lockKnowledge } from '../files.ts'
import { SOURCE_REMOVE_JOB } from '../queue.ts'
import { dropEmptyFolders } from '../readers/folders.ts'
import { hasRestrictedReaders } from '../readers/store.ts'

const FILES_PER_TRANSACTION = 50
const RUN_MS = 60_000

/** Enqueues only inside the removal's transaction. */
const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('knowledge.source_remove is enqueued in the transaction of the removal only')
    },
  }),
)

export async function enqueueSourceRemoval(tx: OrgTx, sourceId: string, step: number): Promise<void> {
  await IN_TX.enqueue({ kind: SOURCE_REMOVE_JOB, orgId: tx.orgId, payload: { sourceId, step }, dedupeKey: `knowledge-source-remove:${sourceId}:${step}` }, tx)
}

/** DRD-11: files that were attached to these emails, or to an email attached to one: they came from the source with it, and go before it. */
async function attachedTo(tx: OrgTx, fileIds: readonly string[]): Promise<string[]> {
  const rows = await tx.named('knowledge.connections.remove_attached')<{ id: string }>`
    with recursive attached as (
      select id from knowledge_files where org_id = ${tx.orgId} and attached_to = any(${`{${fileIds.join(',')}}`}::uuid[])
      union
      select f.id from attached a join knowledge_files f on f.attached_to = a.id and f.org_id = ${tx.orgId}
    ) select f.id from attached a join knowledge_files f on f.id = a.id where f.status <> 'deleted' order by f.id limit ${FILES_PER_TRANSACTION}`
  return rows.map((r) => r.id)
}

/** Deletes up to `FILES_PER_TRANSACTION` files; `left` false once the source itself is gone. */
async function removeSome(tx: OrgTx, sourceId: string): Promise<{ files: number; left: boolean }> {
  await lockKnowledge(tx)
  const [source] = await tx.named('knowledge.connections.removing')<{ projectId: string | null }>`select project_id as "projectId" from knowledge_sources where id = ${sourceId} and org_id = ${tx.orgId} and state = 'removing' for update`
  if (!source) return { files: 0, left: false }
  const files = await tx.named('knowledge.connections.remove_files')<{ id: string }>`
    select id from knowledge_files where org_id = ${tx.orgId} and source_id = ${sourceId} and status <> 'deleted' order by id limit ${FILES_PER_TRANSACTION}`
  const attached = await attachedTo(tx, files.map((f) => f.id))
  if (attached.length > 0) {
    for (const id of attached) await deleteFile(tx, id)
    return { files: attached.length, left: true }
  }
  for (const file of files) await deleteFile(tx, file.id)
  if (files.length === FILES_PER_TRANSACTION) return { files: files.length, left: true }
  const restricted = await hasRestrictedReaders(tx, sourceId)
  await tx.named('knowledge.connections.remove_source')`delete from knowledge_sources where id = ${sourceId} and org_id = ${tx.orgId}`
  if (restricted) await dropEmptyFolders(tx, source.projectId)
  return { files: files.length, left: false }
}

export function createSourceRemovalHandler(options: { runMs?: number } = {}) {
  const runMs = options.runMs ?? RUN_MS
  return async function removeSource(payload: Record<string, unknown>, ctx: Pick<JobContext, 'orgId' | 'db' | 'log' | 'now'>): Promise<{ files: number; done: boolean }> {
    const { sourceId, step } = payload
    if (!ctx.orgId || typeof sourceId !== 'string' || !/^[0-9a-f-]{36}$/.test(sourceId) || !Number.isInteger(step)) throw new TypeError(`${SOURCE_REMOVE_JOB}: payload needs sourceId and step`)
    const until = ctx.now().getTime() + runMs
    let files = 0
    for (;;) {
      const over = ctx.now().getTime() >= until
      const some = await ctx.db.withOrg(
        ctx.orgId,
        async (tx) => {
          const removed = await removeSome(tx, sourceId)
          if (removed.left && over) await enqueueSourceRemoval(tx, sourceId, (step as number) + 1)
          return removed
        },
        { name: 'knowledge.source_remove', files: 'platform' },
      )
      files += some.files
      if (!some.left || over) {
        ctx.log.info('Files of a removed connection deleted', { event: 'knowledge.source_removed', source_id: sourceId, files, done: !some.left })
        return { files, done: !some.left }
      }
    }
  }
}

export function registerSourceRemovalJob(registry: JobRegistry): void {
  if (registry.has(SOURCE_REMOVE_JOB)) return
  const run = createSourceRemovalHandler()
  registry.register(SOURCE_REMOVE_JOB, {
    samplePayload: { sourceId: '0195d8a4-6c1e-7a00-8000-000000000001', step: 1 },
    async handler(payload, ctx) {
      await run(payload, ctx)
    },
  })
}
