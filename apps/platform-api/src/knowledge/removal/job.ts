/**
 * SRC-19: the end of a removed file, the job `knowledge.removal` of an organisation. The file left search and every page
 * when it was removed (remove.ts). Now, for the files that wait, as many at a time as have `BATCH_BYTES` of text:
 *
 * 1. their texts are compared once with everything people and agents wrote in the organisation (places.ts);
 * 2. each file's places are stored, its rows deleted and its stored versions with them, in one transaction;
 * 3. the stored bytes are purged at once, all versions of the object, as `knowledge.purge` does it.
 *
 * A run takes the removals it works on for `TAKEN_MS`, and again while a long look goes on (an organisation can have
 * hundreds of thousands of files to look through), so two runs never do the same ones. What a run did not finish is
 * taken again, by its next attempt or by the job that the schedule `knowledge.removals_due` starts. The deletion was
 * promised and the list of places is only of help: from the `TRIES`th time on the text goes without a look, and the
 * report says that the places are not known.
 */
import type { Db, OrgTx } from '@nexgile/db'
import type { JobContext, JobRegistry } from '../../jobs/registry.ts'
import type { ObjectsService } from '../../modules/storage/objects-service.ts'
import { dropTextsOf } from '../../specs/restricted/held.ts'
import { unbreakTags } from '../chunker.ts'
import { findPlaces, type PlacesFound } from './places.ts'
import { REMOVAL_JOB } from './queue.ts'
import { SharedText } from './shared-text.ts'
import { dropFilesQuoting } from '../../specs/old-system-files/store.ts'

const BATCH_FILES = 1_000
/** Of text as the database keeps it, compressed; one file may have more. */
const BATCH_BYTES = 6_000_000
const TAKEN_MS = 30 * 60_000
const TRIES = 4
/** Texts of an image or of a file nobody could read: there is nothing to look for. */
const NOTHING: PlacesFound = { places: [], more: false }

export interface RemovalDeps {
  objects: Pick<ObjectsService, 'delete' | 'purge'>
}

interface Taken {
  id: string
  fileId: string
  tries: number
}

/** Takes the removals that wait the longest, as many as fit in one look. */
async function take(tx: OrgTx, now: Date): Promise<Taken[]> {
  return tx.named('knowledge.removal.take')<Taken>`
    with waiting as (
      select r.id, r.asked_at, (select coalesce(sum(pg_column_size(t.passages)), 0) from knowledge_version_texts t where t.org_id = r.org_id and t.file_id = r.file_id) as size
      from knowledge_removals r where r.org_id = ${tx.orgId} and r.state = 'removing' and (r.taken_until is null or r.taken_until < ${now})
      order by r.asked_at, r.id limit ${BATCH_FILES} for update of r skip locked
    ),
    sized as (select id, sum(size) over (order by asked_at, id) - size as before from waiting)
    update knowledge_removals r set taken_until = ${new Date(now.getTime() + TAKEN_MS)}, tries = r.tries + 1
    from sized where r.org_id = ${tx.orgId} and r.id = sized.id and sized.before < ${BATCH_BYTES}
    returning r.id, r.file_id as "fileId", r.tries`
}

/** Every version's text that is kept, passage by passage. */
async function textsOf(db: Pick<Db, 'withOrg'>, orgId: string, fileId: string): Promise<string[]> {
  const rows = await db.withOrg(orgId, (tx) => tx.named('knowledge.removal.texts')<{ passages: Array<{ t: string }> }>`select passages from knowledge_version_texts where org_id = ${orgId} and file_id = ${fileId} order by version desc`, {
    name: 'knowledge.removal.texts',
    files: 'platform',
  })
  // the same passage in five versions is looked for once
  return [...new Set(rows.flatMap((r) => r.passages.map((p) => unbreakTags(p.t))))]
}

/** Called while the look goes on: takes the removals again when a part of their time is over. */
function holding(db: Pick<Db, 'withOrg'>, orgId: string, taken: readonly Taken[], now: () => Date): () => Promise<void> {
  let since = now().getTime()
  return async () => {
    const at = now().getTime()
    if (at - since < TAKEN_MS / 6) return
    since = at
    await db.withOrg(
      orgId,
      (tx) => tx.named('knowledge.removal.hold')`update knowledge_removals set taken_until = ${new Date(at + TAKEN_MS)} where org_id = ${orgId} and id = any(${`{${taken.map((t) => t.id).join(',')}}`}::uuid[]) and state = 'removing'`,
      { name: 'knowledge.removal.hold' },
    )
  }
}

async function look(db: Pick<Db, 'withOrg'>, orgId: string, taken: readonly Taken[], signal: AbortSignal, now: () => Date): Promise<Map<string, PlacesFound>> {
  const files = taken.filter((t) => t.tries < TRIES)
  const texts: string[][] = []
  for (const file of files) texts.push(await textsOf(db, orgId, file.fileId))
  const withText = files.filter((_, i) => texts[i]!.length > 0)
  if (withText.length === 0) return new Map(files.map((f) => [f.id, NOTHING]))
  const shared = new SharedText(texts.filter((t) => t.length > 0))
  const found = await findPlaces(db, orgId, withText.length, shared, signal, holding(db, orgId, taken, now))
  return new Map(files.map((f) => [f.id, found[withText.indexOf(f)] ?? NOTHING]))
}

/** Stores where its words stand and takes the file away; answers its objects, null when another run did it. */
async function finish(tx: OrgTx, objects: RemovalDeps['objects'], removal: Taken, found: PlacesFound | undefined, now: Date): Promise<string[] | null> {
  const [open] = await tx.named('knowledge.removal.finishing')`select 1 from knowledge_removals where id = ${removal.id} and org_id = ${tx.orgId} and state = 'removing' for no key update`
  if (!open) return null
  if (found && found.places.length > 0) {
    const places = found.places.map((p) => ({ kind: p.kind, object_id: p.objectId, project_id: p.projectId, document_id: p.documentId, passages: p.passages, chars: p.chars, current_text: p.current }))
    // a project or a document that was deleted since the look has nothing any more
    await tx.named('knowledge.removal.places')`
      insert into knowledge_removal_places (org_id, removal_id, kind, object_id, project_id, document_id, passages, chars, current_text)
      select ${tx.orgId}, ${removal.id}, p.kind, p.object_id, p.project_id, p.document_id, p.passages, p.chars, p.current_text
      from jsonb_to_recordset((${{ places }}::jsonb) -> 'places') as p(kind text, object_id text, project_id uuid, document_id uuid, passages int, chars int, current_text boolean)
      where (p.project_id is null or exists (select 1 from spec_projects s where s.org_id = ${tx.orgId} and s.id = p.project_id))
        and (p.document_id is null or exists (select 1 from spec_documents d where d.org_id = ${tx.orgId} and d.id = p.document_id))
      on conflict (org_id, removal_id, kind, object_id) do nothing`
  }
  const versions = await tx.named('knowledge.removal.versions')<{ objectId: string }>`
    select object_id as "objectId" from knowledge_versions where file_id = ${removal.fileId} and org_id = ${tx.orgId} and object_id is not null`
  // OLD-7: with its words go the files of published old systems that quote it
  const objectIds = [...versions.map((v) => v.objectId), ...(await dropFilesQuoting(tx, removal.fileId))]
  for (const id of objectIds) await objects.delete(tx, tx.orgId, id)
  await dropTextsOf(tx, removal.fileId, now)
  await tx.named('knowledge.removal.rows')`delete from knowledge_files where id = ${removal.fileId} and org_id = ${tx.orgId} and status = 'deleted'`
  await tx.named('knowledge.removal.removed')`
    update knowledge_removals set state = 'removed', removed_at = greatest(${now}::timestamptz, asked_at), taken_until = null, places_state = ${found ? (found.more ? 'partly' : 'known') : 'unknown'}
    where id = ${removal.id} and org_id = ${tx.orgId}`
  return objectIds
}

export function createRemovalHandler(deps: RemovalDeps | (() => RemovalDeps)) {
  const get = typeof deps === 'function' ? deps : () => deps
  return async function finishRemovals(_payload: Record<string, unknown>, ctx: Pick<JobContext, 'orgId' | 'db' | 'log' | 'now' | 'signal'>): Promise<{ files: number; places: number }> {
    if (!ctx.orgId) throw new TypeError(`${REMOVAL_JOB}: the job has no organisation`)
    const orgId = ctx.orgId
    const { objects } = get()
    const done = { files: 0, places: 0 }
    for (;;) {
      ctx.signal.throwIfAborted()
      const taken = await ctx.db.withOrg(orgId, (tx) => take(tx, ctx.now()), { name: 'knowledge.removal.take', files: 'platform' })
      if (taken.length === 0) break
      const left = new Set(taken.map((t) => t.id))
      try {
        const found = await look(ctx.db, orgId, taken, ctx.signal, ctx.now)
        for (const removal of taken) {
          const objectIds = await ctx.db.withOrg(orgId, (tx) => finish(tx, objects, removal, found.get(removal.id), ctx.now()), { name: 'knowledge.removal.finish', files: 'platform' })
          left.delete(removal.id)
          if (!objectIds) continue
          for (const id of objectIds) await objects.purge(orgId, id)
          done.files += 1
          done.places += found.get(removal.id)?.places.length ?? 0
        }
      } catch (err) {
        // the next attempt takes them again, without waiting for this one's time to pass
        await ctx.db.withOrg(orgId, (tx) => tx.named('knowledge.removal.give_back')`update knowledge_removals set taken_until = null where org_id = ${orgId} and id = any(${`{${[...left].join(',')}}`}::uuid[]) and state = 'removing'`, { name: 'knowledge.removal.give_back' })
        throw err
      }
    }
    if (done.files > 0) ctx.log.info('Removed knowledge files are gone', { event: 'knowledge.removal_finished', ...done })
    return done
  }
}

export function registerRemovalJob(registry: JobRegistry, deps: RemovalDeps | (() => RemovalDeps)): void {
  if (registry.has(REMOVAL_JOB)) return
  const run = createRemovalHandler(deps)
  registry.register(REMOVAL_JOB, {
    samplePayload: {},
    async handler(payload, ctx) {
      await run(payload, ctx)
    },
  })
}

