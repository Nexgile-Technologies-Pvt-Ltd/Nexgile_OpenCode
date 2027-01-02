/**
 * The pictures of knowledge files and what is known of them, in the database (DRD-8): the pictures of a version
 * (`knowledge_versions.pictures`) and at most one description of each in a file (`knowledge_picture_descriptions`),
 * proposed by the agent or confirmed by a person. Everything runs in the caller's transaction.
 *
 * - A confirmed description becomes text in the job `knowledge.pictures` (apply.ts), or in the conversion that runs
 *   meanwhile: both lock the file first, as confirming does, so that none is missed.
 * - The words are checked as a comment is: what looks like a credential is refused, and the organisation's policy on
 *   personal data decides about the rest (personal-data/texts.ts).
 * - Audit rows hold ids and booleans, never a description.
 */
import type { OrgTx } from '@nexgile/db'
import { KNOWLEDGE_DESCRIPTION_MAX_CHARS, type KnowledgePicture } from '@nexgile/platform-client'
import type { AuditSink } from '../../audit/sink.ts'
import { ApiError } from '../../http/errors.ts'
import { refuseOverwriting } from '../../http/meanwhile.ts'
import { tellKnowledgeChanged } from '../../specs/activity.ts'
import { PICTURE_KEY, type FilePicture } from '@nexgile/file-readers/pictures'
import { changeAuditActor, type KnowledgeActor } from '../files.ts'
import { secretInTyped } from '../hide-secrets.ts'
import { enforceText } from '../personal-data/texts.ts'
import { enqueuePictures } from '../queue.ts'
import { textChanged } from '../trust/read.ts'
import type { ConfirmedDescription } from './text.ts'

/** A picture as it is stored with its version. */
export type StoredPicture = Omit<FilePicture, 'at'>

export function parseStoredPictures(value: unknown): StoredPicture[] {
  if (!Array.isArray(value)) return []
  return (value as Array<Partial<Record<keyof StoredPicture, unknown>> | null>).flatMap((p) =>
    typeof p?.key === 'string' && PICTURE_KEY.test(p.key) && typeof p.number === 'number' ? [{ key: p.key, number: p.number, place: typeof p.place === 'string' ? p.place : '', viewable: p.viewable === true }] : [],
  )
}

/** Keeps the pictures of a version that was converted; what was proposed about others is out of date. */
export async function storePictures(tx: OrgTx, at: { fileId: string; version: number }, pictures: readonly FilePicture[]): Promise<void> {
  const list = pictures.map(({ key, number, place, viewable }) => ({ key, number, place, viewable }))
  await tx.named('knowledge.pictures.store')`
    update knowledge_versions set pictures = (${{ list }}::jsonb) -> 'list' where file_id = ${at.fileId} and org_id = ${tx.orgId} and version = ${at.version}`
  await tx.named('knowledge.pictures.forget_proposals')`
    delete from knowledge_picture_descriptions where file_id = ${at.fileId} and org_id = ${tx.orgId} and state = 'proposed'
      and picture_key <> all(array(select p ->> 'key' from jsonb_array_elements((${{ list }}::jsonb) -> 'list') p))`
}

export async function confirmedDescriptions(tx: OrgTx, fileId: string): Promise<Map<string, ConfirmedDescription>> {
  const rows = await tx.named('knowledge.pictures.confirmed')<ConfirmedDescription & { key: string }>`
    select picture_key as key, description as text, by_agent as "byAgent" from knowledge_picture_descriptions
    where file_id = ${fileId} and org_id = ${tx.orgId} and state = 'confirmed'`
  return new Map(rows.map(({ key, ...description }) => [key, description]))
}

/** Which confirmed descriptions the file's text has now. */
export async function markInText(tx: OrgTx, fileId: string, keys: readonly string[]): Promise<void> {
  await tx.named('knowledge.pictures.in_text')`
    update knowledge_picture_descriptions set in_text = picture_key in (select jsonb_array_elements_text((${{ keys }}::jsonb) -> 'keys'))
    where file_id = ${fileId} and org_id = ${tx.orgId} and state = 'confirmed'`
}

/** A file with the pictures of its current version. */
export interface PictureFile {
  id: string
  projectId: string | null
  name: string
  status: string
  version: number
  contentType: string
  pictures: StoredPicture[]
}

/** The live file, or null; a note that people write in the editor has no pictures. */
export async function pictureFile(tx: OrgTx, fileId: string, opts: { lock?: boolean } = {}): Promise<PictureFile | null> {
  // the file alone is locked: its versions are written under this lock
  if (opts.lock) await tx.named('knowledge.pictures.lock')`select id from knowledge_files where id = ${fileId} and org_id = ${tx.orgId} for no key update`
  const rows = await tx.named('knowledge.pictures.file')<Omit<PictureFile, 'pictures'> & { pictures: unknown }>`
    select f.id, f.project_id as "projectId", f.name, f.status, v.version, v.content_type as "contentType",
      case when f.document_id is null then v.pictures else '[]'::jsonb end as pictures
    from knowledge_files f join knowledge_versions v on v.file_id = f.id and v.org_id = f.org_id and v.version = f.current_version
    where f.id = ${fileId} and f.org_id = ${tx.orgId} and f.status <> 'deleted'`
  const row = rows[0]
  return row ? { ...row, pictures: parseStoredPictures(row.pictures) } : null
}

interface DescriptionRow {
  key: string
  state: 'proposed' | 'confirmed'
  byAgent: boolean
  text: string
  inText: boolean
  decidedBy: string | null
  decidedAt: Date | null
}

/** The file's pictures with their descriptions; proposals only for people who may confirm them. */
export async function listPictures(tx: OrgTx, file: PictureFile, opts: { proposals: boolean }): Promise<KnowledgePicture[]> {
  const rows = await tx.named('knowledge.pictures.descriptions')<DescriptionRow>`
    select picture_key as key, state, by_agent as "byAgent", description as text, in_text as "inText", decided_by as "decidedBy", decided_at as "decidedAt"
    from knowledge_picture_descriptions where file_id = ${file.id} and org_id = ${tx.orgId}`
  const known = new Map(rows.filter((r) => r.state === 'confirmed' || opts.proposals).map((r) => [r.key, r]))
  return file.pictures.map((picture) => {
    const { key: _, ...description } = known.get(picture.key) ?? { key: '' }
    return { ...picture, description: 'state' in description ? { ...description, decidedAt: description.decidedAt?.toISOString() ?? null } : null }
  })
}

/**
 * The words as they may be stored: 422 `secret_in_description` for what looks like a credential, and what the policy on
 * personal data says (422 `personal_data_refused`, or the values hidden).
 */
export async function checkedDescription(tx: OrgTx, text: string): Promise<string> {
  const written = text.replace(/\u0000/g, '').trim()
  const found = secretInTyped(written)
  if (found) throw new ApiError('secret_in_description', undefined, { details: { rule: found.rule } })
  return enforceText(tx, written, KNOWLEDGE_DESCRIPTION_MAX_CHARS)
}

export interface PictureChange {
  audit: AuditSink
  actor: KnowledgeActor
  now: Date
}

async function record(tx: OrgTx, change: PictureChange, file: PictureFile, action: 'specs.knowledge.picture_described' | 'specs.knowledge.picture_description_removed', details: Record<string, boolean>): Promise<void> {
  const { meta } = change.actor
  await change.audit.record(
    {
      action,
      orgId: tx.orgId,
      actor: changeAuditActor(change.actor),
      target: { type: 'knowledge_file', id: file.id },
      outcome: 'success',
      details: { project_id: file.projectId, ...details } as never,
      requestId: meta?.requestId ?? null,
      ip: meta?.ip ?? null,
      userAgent: meta?.userAgent ?? null,
    },
    tx,
  )
  await tellKnowledgeChanged(tx, file.projectId)
}

/** The picture in the file's current version, or 404. */
async function changedPicture(tx: OrgTx, fileId: string, key: string): Promise<PictureFile> {
  const file = await pictureFile(tx, fileId, { lock: true })
  if (!file?.pictures.some((p) => p.key === key)) throw new ApiError('not_found')
  return file
}

/** A person confirms what the agent proposed (the same words, or corrected), or writes what the picture shows. */
export async function describePicture(tx: OrgTx, change: PictureChange, fileId: string, key: string, text: string, was?: { text: string | null }): Promise<PictureFile> {
  const file = await changedPicture(tx, fileId, key)
  const written = await checkedDescription(tx, text)
  const [before] = await tx.named('knowledge.pictures.before')<{ state: string; byAgent: boolean; text: string }>`
    select state, by_agent as "byAgent", description as text from knowledge_picture_descriptions where file_id = ${fileId} and org_id = ${tx.orgId} and picture_key = ${key}`
  refuseOverwriting({ text: before?.state === 'confirmed' ? before.text : null }, { text: written }, was)
  if (before?.state === 'confirmed' && before.text === written) return file
  const byAgent = before?.byAgent ?? false
  await tx.named('knowledge.pictures.confirm')`
    insert into knowledge_picture_descriptions (org_id, file_id, picture_key, state, by_agent, description, decided_by, decided_at, created_at)
    values (${tx.orgId}, ${fileId}, ${key}, 'confirmed', ${byAgent}, ${written}, ${change.actor.userId}, ${change.now}, ${change.now})
    on conflict (org_id, file_id, picture_key) do update set state = 'confirmed', description = excluded.description, in_text = false, decided_by = excluded.decided_by, decided_at = excluded.decided_at`
  await enqueuePictures(tx, { fileId, now: change.now.getTime() })
  await textChanged(tx, fileId)
  await record(tx, change, file, 'specs.knowledge.picture_described', { by_agent: byAgent, corrected: byAgent && before?.text !== written })
  return file
}

/** Takes a proposal or a confirmed description away; a picture without any stays as it is. */
export async function forgetDescription(tx: OrgTx, change: PictureChange, fileId: string, key: string): Promise<void> {
  const file = await changedPicture(tx, fileId, key)
  const [gone] = await tx.named('knowledge.pictures.forget')<{ state: string; byAgent: boolean }>`
    delete from knowledge_picture_descriptions where file_id = ${fileId} and org_id = ${tx.orgId} and picture_key = ${key} returning state, by_agent as "byAgent"`
  if (!gone) return
  if (gone.state === 'confirmed') {
    await enqueuePictures(tx, { fileId, now: change.now.getTime() })
    await textChanged(tx, fileId)
  }
  await record(tx, change, file, 'specs.knowledge.picture_description_removed', { by_agent: gone.byAgent, confirmed: gone.state === 'confirmed' })
}

/** Whether the organisation's agent may look at pictures in files (`specs.describePictures`); off until somebody turns it on. */
export async function describePicturesAllowed(tx: OrgTx): Promise<boolean> {
  const rows = await tx.named('knowledge.pictures.setting')<{ enabled: unknown }>`
    select settings->'specs'->'describePictures' as enabled from organizations where id = ${tx.orgId} and deleted_at is null`
  return rows[0]?.enabled === true
}
