/**
 * DPH-8: a picture that criteria will rest on is kept in the project's Knowledge, when the person says so with their answer to its lists:
 * what is attached to a chat is its person's alone, so nobody else could open "picture, button Approve".
 *
 * - The person decides (`keepPictures` of the answer), with their right to add files to Knowledge; without it nothing is kept, and the source
 *   stays a file of the chat.
 * - It goes the way of an upload: the types, sizes and limits of Knowledge, and the ingest job, which looks for secrets and personal data.
 * - A picture is there once: one whose bytes the project has is not added again, so pressing twice, and the same picture in two chats, keep one.
 * - What cannot be kept (a limit, the storage does not answer) never keeps the answer from being sent.
 */
import type { AgentChatAnswers, KnowledgeContentType } from '@nexgile/platform-client'
import type { AppDeps } from '../../http/deps.ts'
import { knowledgeActionsAt } from '../../knowledge/authz.ts'
import { checkLimits, insertVersion, lockKnowledge, nextVersion, recordAdded, usageOf, type KnowledgeActor, type KnowledgeContext } from '../../knowledge/files.ts'
import { ownerRefOf } from '../../knowledge/object-ref.ts'
import { enqueueIngest } from '../../knowledge/queue.ts'
import { freeName } from '../../knowledge/sources.ts'
import { fullDepthOn } from '../full-depth.ts'
import { cardsOf, sameFile } from './store.ts'

interface Attached {
  id: string
  projectId: string
  objectId: string
  name: string
  contentType: KnowledgeContentType
  sizeBytes: number
  sha256: string
}

class KeptMeanwhile extends Error {}

/** Copies the pictures of the card that `answers` agrees to; answers how many there are new in Knowledge. */
export async function keepTakenPictures(deps: AppDeps, orgId: string, actor: KnowledgeActor, chatId: string, answers: AgentChatAnswers, log: { warn(message: string, fields?: Record<string, unknown>): void }): Promise<number> {
  if (answers.skipped || !answers.taken?.keepPictures || !fullDepthOn(deps.flags, orgId, actor.userId) || !deps.flags.isEnabled('specs.knowledge', { orgId, userId: actor.userId })) return 0
  const struck = new Set(answers.taken.struck)
  const files = await deps.db.withOrg(
    orgId,
    async (tx) => {
      const card = (await cardsOf(tx, chatId)).find((c) => c.messageId === answers.messageId && c.answers === null)
      // a picture of which nothing is left is of no use to anybody
      const ids = (card?.lists ?? []).flatMap((l) => (l.from === 'attachment' && l.isPicture && l.refId && (l.lines.some((line) => !struck.has(line.id)) || answers.taken!.added.some((a) => a.list === l.id)) ? [l.refId] : []))
      const out: Attached[] = []
      for (const id of new Set(ids)) {
        const [file] = await tx.named('specs.taken.keep.file')<Attached>`
          select a.id, c.project_id as "projectId", a.object_id as "objectId", a.name, a.content_type as "contentType", a.size_bytes::float8 as "sizeBytes", a.sha256
          from spec_agent_chat_attachments a join spec_agent_chats c on c.id = a.chat_id and c.org_id = a.org_id
          where a.org_id = ${tx.orgId} and a.id = ${id} and a.chat_id = ${chatId} and a.user_id = ${actor.userId} and c.deleted_at is null and a.object_id is not null`
        if (!file || (await sameFile(tx, file.projectId, file.sha256))) continue
        if ((await knowledgeActionsAt(tx, { userId: actor.userId }, file.projectId))?.has('knowledge.manage')) out.push(file)
      }
      return out
    },
    { userId: actor.userId, files: { userId: actor.userId }, name: 'specs.taken.keep' },
  )
  let kept = 0
  for (const file of files) {
    try {
      if (await keep(deps, orgId, actor, file)) kept++
    } catch (err) {
      log.warn('A picture was not kept in Knowledge', { event: 'specs.taken.not_kept', reason: err instanceof Error ? err.name : 'unknown' })
    }
  }
  return kept
}

async function keep(deps: AppDeps, orgId: string, actor: KnowledgeActor, file: Attached): Promise<boolean> {
  const { objects } = deps
  const context: KnowledgeContext = { audit: deps.auditSink, config: deps.config.knowledge, onActivityJob: (subscriber) => deps.metrics.specsActivityJobsEnqueued.inc({ subscriber }), onLimit: (limit) => deps.metrics.specsLimitReached.inc({ limit }) }
  const { contentType, sizeBytes, sha256, projectId } = file
  const ref = await objects.beginServerUpload({ orgId, class: 'knowledge', contentType })
  try {
    await objects.putServerPart(ref, 1, new Uint8Array(await new Response(await objects.read(orgId, file.objectId)).arrayBuffer()), sizeBytes)
    await objects.finishServerUpload(
      { ...ref, partCount: 1, sizeBytes, sha256, fileName: file.name, contentType, createdBy: actor.userId, ownerRef: ownerRefOf(ref.objectId), lock: lockKnowledge },
      async (tx, object) => {
        if (await sameFile(tx, projectId, sha256)) throw new KeptMeanwhile()
        checkLimits(context, await usageOf(tx, projectId), { newFiles: 1, addBytes: sizeBytes })
        const next = await nextVersion(tx, actor, projectId, await freeName(tx, projectId, file.name, null), 'file', null)
        await tx.named('specs.taken.keep.owner')`update objects set owner_ref = ${ownerRefOf(next.fileId)} where id = ${object.id} and org_id = ${tx.orgId}`
        await insertVersion(tx, actor, { fileId: next.fileId, version: next.version, objectId: object.id, contentType, sizeBytes, sha256, uploadedBy: actor.userId })
        // the server wrote the bytes, so the file goes straight to the ingest job
        await tx.named('specs.taken.keep.there')`update knowledge_files set status = 'processing', updated_at = now() where id = ${next.fileId} and org_id = ${tx.orgId}`
        await enqueueIngest(tx, { orgId: tx.orgId, fileId: next.fileId, version: next.version })
        await recordAdded(tx, context, actor, { fileId: next.fileId, projectId, version: next.version, kind: 'file', sizeBytes, contentType })
      },
    )
    return true
  } catch (err) {
    await objects.abortServerUpload(ref).catch(() => undefined)
    if (err instanceof KeptMeanwhile) return false
    throw err
  }
}
