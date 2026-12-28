/** TRC-5: whom a person names as the owner of a knowledge file. An audit row has ids, never the words of a role or a team. */
import type { OrgTx } from '@nexgile/db'
import { KNOWLEDGE_OWNER_LABEL_MAX_CHARS, type KnowledgeFile, type KnowledgeOwnerBody } from '@nexgile/platform-client'
import type { AuditSink } from '../../audit/sink.ts'
import { ApiError } from '../../http/errors.ts'
import { tellKnowledgeChanged } from '../../specs/activity.ts'
import { mayOnKnowledgeFile } from '../authz.ts'
import { changeAuditActor, fileJson, lockKnowledge, requireFile, type KnowledgeActor } from '../files.ts'
import { enforceText } from '../personal-data/texts.ts'
import { oneLine } from '../sync-rules.ts'

/** A member who may open the file: of a project's, somebody with a role there. The others could not be asked about it. */
async function checkOwner(tx: OrgTx, userId: string, fileId: string): Promise<void> {
  const refused = (message: string) => new ApiError('validation_failed', message, { details: [{ path: 'body.owner.userId', message }] })
  const [member] = await tx.named('knowledge.owners.is_member')`select 1 from memberships where org_id = ${tx.orgId} and user_id = ${userId}`
  if (!member) throw refused('is not a member of the organisation')
  if (!(await mayOnKnowledgeFile(tx, userId, fileId, 'knowledge.read'))) throw refused('may not open the file')
}

/** What a person says of a file whose place they may change (`knowledge.manage`, asked by the route); null: the source's owner counts again. */
export async function setOwner(tx: OrgTx, audit: AuditSink, actor: KnowledgeActor, fileId: string, { owner }: KnowledgeOwnerBody): Promise<KnowledgeFile> {
  await lockKnowledge(tx)
  const file = await requireFile(tx, fileId, { lock: true })
  const userId = owner && 'userId' in owner ? owner.userId : null
  const label = owner && 'label' in owner ? oneLine(await enforceText(tx, owner.label, KNOWLEDGE_OWNER_LABEL_MAX_CHARS), KNOWLEDGE_OWNER_LABEL_MAX_CHARS) : null
  if (owner && userId === null && !label) throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.owner.label', message: 'must have words' }] })
  if (userId) await checkOwner(tx, userId, fileId)
  const changed = owner
    ? await tx.named('knowledge.owners.set')`
        update knowledge_files set owner_user_id = ${userId}::uuid, owner_label = ${label}::text, owner_set_at = now(), owner_set_by = ${actor.userId}
        where id = ${fileId} and org_id = ${tx.orgId} and (owner_set_at is null or owner_user_id is distinct from ${userId}::uuid or owner_label is distinct from ${label}::text) returning id`
    : await tx.named('knowledge.owners.take_back')`
        update knowledge_files set owner_user_id = owner_source_user_id, owner_label = owner_source_label, owner_set_at = null, owner_set_by = null
        where id = ${fileId} and org_id = ${tx.orgId} and owner_set_at is not null returning id`
  if (changed.length > 0) {
    await audit.record(
      {
        action: 'specs.knowledge.owner_set',
        orgId: tx.orgId,
        actor: changeAuditActor(actor),
        target: { type: 'knowledge_file', id: fileId },
        outcome: 'success',
        details: { project_id: file.projectId, by_person: owner !== null, owner_user_id: userId, has_label: label !== null },
        requestId: actor.meta?.requestId ?? null,
        ip: actor.meta?.ip ?? null,
        userAgent: actor.meta?.userAgent ?? null,
      },
      tx,
    )
    await tellKnowledgeChanged(tx, file.projectId)
  }
  return fileJson(await requireFile(tx, fileId))
}
