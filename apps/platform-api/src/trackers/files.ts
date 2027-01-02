/**
 * JSY-3 (#1092): a file attached to a copied ticket becomes a knowledge file of the project, when somebody needs it.
 *
 * - The copy knows a file's name, type and size only. Its bytes are asked for through the connection, with its token, and
 *   then go the way of an upload: the types and sizes of Knowledge, its limits, and the ingest job, which looks for secrets
 *   and personal data and converts the file. So its pages and sections can be sources like those of any other file.
 * - A file is there once (`tracker_files`): Jira never changes an attached file, so it is not read again. One that a person
 *   deleted from Knowledge is brought again when somebody asks for it.
 * - A file that came with a limited comment is not in the copy (comments.ts), so nobody can name it here.
 * - The knowledge file is the project's own from then on: it stays when the ticket or the whole copy goes.
 */
import { createHash } from 'node:crypto'
import type { Db, OrgTx } from '@nexgile/db'
import type { KnowledgeFileStatus } from '@nexgile/platform-client'
import { isKnowledgeImageType, knowledgeTypeOfName, type KnowledgeContentType } from '@nexgile/platform-client/schemas/specs-knowledge'
import { ApiError } from '../http/errors.ts'
import { attachedName } from '../knowledge/attached-files.ts'
import type { ConnectionDeps } from '../knowledge/connections/service.ts'
import { openConnection } from '../knowledge/connections/service.ts'
import type { ConnectionSession } from '../knowledge/connections/session.ts'
import { checkLimits, insertVersion, lockKnowledge, nextVersion, recordAdded, usageOf, type KnowledgeContext, type SourceActor } from '../knowledge/files.ts'
import { IMAGE_MAX_BYTES, isKnowledgeContentType } from '../knowledge/limits.ts'
import { ownerRefOf } from '../knowledge/object-ref.ts'
import { enqueueIngest } from '../knowledge/queue.ts'
import { freeName } from '../knowledge/sources.ts'
import { cleanName } from '../knowledge/sync-rules.ts'
import type { ObjectsService } from '../modules/storage/objects-service.ts'
import { refuseReadOnly } from '../specs/authz.ts'
import { ticketAddress, type TrackerClient } from './client.ts'
import { asideOfTicket, type CopiedFile } from './comments.ts'
import { clientOf } from './products.ts'
import { findTracker, type TrackerRow } from './store.ts'

export interface TicketFileDeps {
  db: Db
  objects: Pick<ObjectsService, 'beginServerUpload' | 'putServerPart' | 'finishServerUpload' | 'abortServerUpload' | 'classes'>
  connections: ConnectionDeps
  knowledge: KnowledgeContext
  /** For tests. */
  client?: (kind: TrackerRow['kind'], session: ConnectionSession) => Pick<TrackerClient, 'file'>
}

/** Why a file did not come. */
export type TicketFileProblem = 'not_there' | 'not_connected' | 'type' | 'too_large' | 'empty'
export class TicketFileRefused extends Error {
  override readonly name = 'TicketFileRefused'
  constructor(
    readonly problem: TicketFileProblem,
    /** `too_large`: the most bytes a file of its type may have. */
    readonly max?: number,
  ) {
    super(problem)
  }
}

export interface BroughtFile {
  added: boolean
  fileId: string
  name: string
  status: KnowledgeFileStatus
}

/** The type a file has here: by its name, as for an upload; Jira's word only for a name without a known ending. */
export function typeOfFile(file: Pick<CopiedFile, 'name' | 'type'>): KnowledgeContentType | null {
  const named = knowledgeTypeOfName(file.name)
  if (named) return named
  const said = file.type.split(';')[0]!.trim().toLowerCase()
  return isKnowledgeContentType(said) ? said : null
}

/** Brings a file of a ticket into the project's knowledge, or answers the one it became before. */
export async function bringFile(deps: TicketFileDeps, orgId: string, at: { trackerId: string; ticket: string; file: string }, actor: SourceActor, signal: AbortSignal): Promise<BroughtFile> {
  const { tracker, file, before } = await deps.db.withOrg(orgId, (tx) => fileOf(tx, at), { name: 'trackers.file' })
  if (before) return before
  if (!tracker.connectionId || tracker.state !== 'active') throw new TicketFileRefused('not_connected')
  const contentType = typeOfFile(file)
  const rules = deps.objects.classes.knowledge
  if (!contentType || (await rules?.refuses?.(orgId, contentType))) throw new TicketFileRefused('type')
  const most = rules?.limitOf?.(orgId, contentType) ?? rules?.maxBytes ?? 0
  const max = isKnowledgeImageType(contentType) ? Math.min(IMAGE_MAX_BYTES, most) : most
  if (file.size > max) throw new TicketFileRefused('too_large', max)

  const session = await openConnection(deps.connections, orgId, tracker.connectionId, signal)
  const bytes = await (deps.client ?? clientOf)(tracker.kind, session).file({ externalId: file.id, name: file.name, ticket: at.ticket.toUpperCase() }, max)
  if (!bytes) throw new TicketFileRefused('not_there')
  if (bytes.byteLength === 0) throw new TicketFileRefused('empty')

  const sizeBytes = bytes.byteLength
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  const wanted = attachedName(at.ticket.toUpperCase(), cleanName(file.name, 200))
  const ref = await deps.objects.beginServerUpload({ orgId, class: 'knowledge', contentType })
  let brought: BroughtFile | null = null
  try {
    await deps.objects.putServerPart(ref, 1, bytes, sizeBytes)
    await deps.objects.finishServerUpload(
      { ...ref, partCount: 1, sizeBytes, sha256, fileName: wanted, contentType, createdBy: actor.userId, ownerRef: ownerRefOf(ref.objectId), lock: lockKnowledge },
      async (tx, object) => {
        // somebody else asked for it at the same moment, or the ticket is not shown any more
        const now = await fileOf(tx, at)
        if (now.before) throw new BroughtBefore(now.before)
        // RPL-9: the tracker may have taken half a minute to give it, and the system was switched off in the meantime
        await refuseReadOnly(tx, tracker.projectId)
        checkLimits(deps.knowledge, await usageOf(tx, tracker.projectId), { newFiles: 1, addBytes: sizeBytes })
        const name = await freeName(tx, tracker.projectId, wanted, null)
        // the way back to the ticket, for people
        const next = await nextVersion(tx, actor, tracker.projectId, name, 'file', null, ticketAddress(tracker.address, at.ticket.toUpperCase()), null)
        await tx.named('trackers.file_owner')`update objects set owner_ref = ${ownerRefOf(next.fileId)} where id = ${object.id} and org_id = ${tx.orgId}`
        await insertVersion(tx, actor, { fileId: next.fileId, version: next.version, objectId: object.id, contentType, sizeBytes, sha256, uploadedBy: actor.userId })
        // the server wrote the bytes, so the file goes straight to the ingest job
        await tx.named('trackers.file_there')`update knowledge_files set status = 'processing', updated_at = now() where id = ${next.fileId} and org_id = ${tx.orgId}`
        await tx.named('trackers.file_became')`
          insert into tracker_files (org_id, tracker_id, external_id, file_id) values (${tx.orgId}, ${tracker.id}, ${file.id}::bigint, ${next.fileId})
          on conflict (org_id, tracker_id, external_id) do update set file_id = excluded.file_id, created_at = now()`
        await enqueueIngest(tx, { orgId: tx.orgId, fileId: next.fileId, version: next.version })
        await recordAdded(tx, deps.knowledge, actor, { fileId: next.fileId, projectId: tracker.projectId, version: next.version, kind: 'file', sizeBytes, contentType })
        brought = { added: true, fileId: next.fileId, name, status: 'processing' }
      },
    )
  } catch (err) {
    await deps.objects.abortServerUpload(ref).catch(() => undefined)
    if (err instanceof BroughtBefore) return err.file
    throw err
  }
  if (!brought) throw new ApiError('internal')
  return brought
}

class BroughtBefore extends Error {
  constructor(readonly file: BroughtFile) {
    super('brought before')
  }
}

async function fileOf(tx: OrgTx, at: { trackerId: string; ticket: string; file: string }): Promise<{ tracker: TrackerRow; file: CopiedFile; before: BroughtFile | null }> {
  const [tracker, aside] = [await findTracker(tx, at.trackerId), await asideOfTicket(tx, at.trackerId, at.ticket)]
  const file = aside?.files.find((f) => f.id === at.file)
  if (!tracker || !file) throw new TicketFileRefused('not_there')
  if (!file.knowledge) return { tracker, file, before: null }
  const [row] = await tx.named('trackers.file_name')<{ name: string }>`select name from knowledge_files where org_id = ${tx.orgId} and id = ${file.knowledge.fileId}`
  return { tracker, file, before: { added: false, fileId: file.knowledge.fileId, name: row!.name, status: file.knowledge.status } }
}
