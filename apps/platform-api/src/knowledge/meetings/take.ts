/**
 * KNW-6 (#1945): how a meeting comes to be a file here, once its transcript is there and its person said that everybody in it knows.
 *
 * - **In the project.** It is put among the meetings of the project's source for that place, which is made with the first one, and the sync
 *   copies it at once. Two people who bring the same meeting bring one file.
 * - **Only you.** It is fetched with the person's account and kept in their area like a file they put there themselves. It has no source, for
 *   a source is the project's, and so it does not follow its meeting: what was deleted there stays here until its person deletes it.
 *
 * Whether the person may still add files, whether there is room, and whether the meeting was deleted for good here, is asked at that moment.
 */
import { createHash } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import { ARRIVING_MEETING_LIMITS, type ArrivingMeetingRefusal, type MeetingConnectionKind } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import type { ObjectsService } from '../../modules/storage/objects-service.ts'
import { findLiveProject, privateAreaIn } from '../../specs/authz.ts'
import { ensurePrivateArea } from '../../specs/private-areas/store.ts'
import { knowledgeActionsAt } from '../authz.ts'
import { checkLimits, insertVersion, type KnowledgeActor, type KnowledgeContext, lockKnowledge, nextVersion, usageOf } from '../files.ts'
import { ownerRefOf } from '../object-ref.ts'
import { enqueueIngest } from '../queue.ts'
import { neverCopiedFrom } from '../removal/never-copied.ts'
import { freeName } from '../sources.ts'
import { beginSyncing, startSync } from '../sync.ts'
import { makeSource } from '../threads/save.ts'
import { setFileTrust } from '../trust/store.ts'
import { fileNameOf, TRANSCRIPT_TYPE } from './render.ts'
import { type ArrivalRow, bringMeeting, changeArrival, lockArrival } from './store.ts'

const DAY_MS = 86_400_000

export interface MeetingPlaceAt {
  connectionId: string
  kind: MeetingConnectionKind
}

const refusalAtLimit = (err: unknown): 'project_full' => {
  if (err instanceof ApiError && err.code === 'limit_reached') return 'project_full'
  throw err
}

/** Somebody had it deleted for legal reasons: no copy of it comes again, not even one for its person alone. */
const deletedForGood = async (tx: OrgTx, kind: MeetingConnectionKind, system: string | null, externalId: string) => (await neverCopiedFrom(tx, () => ({ kind, system }), [externalId])).size > 0

/** In a transaction with every file in sight, whose knowledge lock is held before the meeting's row, as where a file goes that it became. Null: it is on its way. */
export async function takeIntoProject(tx: OrgTx, ctx: KnowledgeContext, actor: KnowledgeActor, place: MeetingPlaceAt, meeting: ArrivalRow, url: string | null, now: Date): Promise<ArrivingMeetingRefusal | null> {
  const { projectId, externalId } = meeting
  if (!(await knowledgeActionsAt(tx, actor.userId, projectId))?.has('knowledge.manage')) return 'may_not_add'
  const [connection] = await tx.named('knowledge.meetings.connection')<{ name: string; state: string; system: string | null }>`
    select name, state, coalesce(config ->> 'tenant', config ->> 'address') as system from knowledge_connections where id = ${place.connectionId} and org_id = ${tx.orgId} and kind = ${place.kind} for share`
  if (!connection || connection.state === 'paused') return 'connection_paused'
  if (await deletedForGood(tx, place.kind, connection.system, externalId)) return 'deleted_for_good'
  const [source] = await tx.named('knowledge.meetings.source')<{ id: string; state: string; meetings: number; known: boolean }>`
    select s.id, s.state, (select count(*)::int from knowledge_meetings m where m.org_id = s.org_id and m.source_id = s.id) as meetings,
      exists (select 1 from knowledge_meetings m where m.org_id = s.org_id and m.source_id = s.id and m.external_id = ${externalId}) as known
    from knowledge_sources s where s.org_id = ${tx.orgId} and s.connection_id = ${place.connectionId} and s.project_id = ${projectId} and s.kind = ${place.kind} order by s.id limit 1 for no key update of s`
  if (source?.known) return null
  if (Number(source?.meetings ?? 0) >= ARRIVING_MEETING_LIMITS.perSource) return 'project_full'
  try {
    checkLimits(ctx, await usageOf(tx, projectId), { newFiles: 1, addBytes: 0 })
  } catch (err) {
    return refusalAtLimit(err)
  }
  const sourceId = source?.id ?? (await makeSource(tx, ctx, actor, { ...place, projectId, readersRule: 'everyone' }, connection.name, now))
  if (!sourceId) return 'project_full'
  await bringMeeting(tx, sourceId, {
    externalId,
    ref: meeting.ref,
    url: url ?? meeting.url,
    viaUser: actor.userId,
    name: meeting.name,
    seriesKey: meeting.seriesKey,
    series: meeting.series,
    startedAt: meeting.startedAt,
    endedAt: meeting.endedAt,
    followUntil: new Date(meeting.endedAt.getTime() + ARRIVING_MEETING_LIMITS.followDays * DAY_MS),
    agreedAt: meeting.agreedAt!,
    outsideKnew: meeting.outsideAgreedAt !== null && meeting.outsideCount !== 0,
    broughtAt: now,
  })
  await arrived(tx, ctx, actor, { type: 'knowledge_source', id: sourceId }, place, meeting)
  // while a run is open, its end starts the next one (../sync.ts)
  if (!source) await beginSyncing(tx, sourceId, now)
  else if (source.state === 'active') await startSync(tx, sourceId, { now, askedBy: actor.userId })
  return null
}

export interface PrivateTake {
  objects: Pick<ObjectsService, 'beginServerUpload' | 'putServerPart' | 'finishServerUpload' | 'abortServerUpload'>
  ctx: KnowledgeContext
  now(): Date
}

/** Not taken: why, or `null` where somebody else settled it meanwhile. */
class NotTaken extends Error {
  constructor(readonly reason: ArrivingMeetingRefusal | null) {
    super('The meeting was not taken.')
  }
}

/** Keeps the transcript for its person alone, and says so in the meeting's row. Why it could not be; null: it is here. */
export async function takeForOneself(env: PrivateTake, orgId: string, actor: KnowledgeActor, place: MeetingPlaceAt, meeting: ArrivalRow, vtt: string): Promise<ArrivingMeetingRefusal | null> {
  const bytes = new TextEncoder().encode(vtt)
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  const ref = await env.objects.beginServerUpload({ orgId, class: 'knowledge', contentType: TRANSCRIPT_TYPE })
  const own = { userId: actor.userId, files: { userId: actor.userId } }
  try {
    await env.objects.putServerPart(ref, 1, bytes, bytes.byteLength)
    await env.objects.finishServerUpload(
      { ...ref, partCount: 1, sizeBytes: bytes.byteLength, sha256, fileName: fileNameOf(meeting), contentType: TRANSCRIPT_TYPE, createdBy: actor.userId, ownerRef: ownerRefOf(ref.objectId), ...own, lock: lockKnowledge },
      async (tx, object) => {
        const row = await lockArrival(tx, actor.userId, meeting.id)
        if (row?.state !== meeting.state || !row.isPrivate) throw new NotTaken(null)
        const [connection] = await tx.named('knowledge.meetings.system')<{ system: string | null }>`
          select coalesce(config ->> 'tenant', config ->> 'address') as system from knowledge_connections where id = ${place.connectionId} and org_id = ${tx.orgId}`
        if (await deletedForGood(tx, place.kind, connection?.system ?? null, row.externalId)) throw new NotTaken('deleted_for_good')
        const project = await findLiveProject(tx, meeting.projectId)
        if (!project || (await privateAreaIn(tx, actor.userId, project)) !== 'write') throw new NotTaken('may_not_add')
        const now = env.now()
        const area = await ensurePrivateArea(tx, { projectId: meeting.projectId, userId: actor.userId, now })
        try {
          checkLimits(env.ctx, await usageOf(tx, area.id), { newFiles: 1, addBytes: bytes.byteLength })
        } catch (err) {
          throw new NotTaken(refusalAtLimit(err))
        }
        const next = await nextVersion(tx, actor, area.id, await freeName(tx, area.id, fileNameOf(meeting), null), 'file', null)
        await tx.named('knowledge.meetings.private_owner')`update objects set owner_ref = ${ownerRefOf(next.fileId)} where id = ${object.id} and org_id = ${tx.orgId}`
        await insertVersion(tx, actor, { fileId: next.fileId, version: 1, objectId: object.id, contentType: TRANSCRIPT_TYPE, sizeBytes: bytes.byteLength, sha256, uploadedBy: actor.userId })
        await tx.named('knowledge.meetings.private_read')`update knowledge_files set status = 'processing' where id = ${next.fileId} and org_id = ${tx.orgId}`
        await enqueueIngest(tx, { orgId, fileId: next.fileId, version: 1 })
        await setFileTrust(tx, env.ctx.audit, actor, next.fileId, { level: 'conversation' }, false)
        await changeArrival(tx, row, { state: 'taken', fileId: next.fileId, readAt: now, at: now })
        await arrived(tx, env.ctx, actor, { type: 'knowledge_file', id: next.fileId }, place, row)
      },
    )
    return null
  } catch (err) {
    await env.objects.abortServerUpload(ref).catch(() => undefined)
    if (err instanceof NotTaken) return err.reason
    throw err
  }
}

/** No name of the meeting or of anybody in it. */
const arrived = (tx: OrgTx, ctx: KnowledgeContext, actor: KnowledgeActor, target: { type: 'knowledge_source' | 'knowledge_file'; id: string }, { kind }: MeetingPlaceAt, meeting: ArrivalRow) =>
  ctx.audit.record(
    {
      action: 'specs.knowledge.meeting_arrived',
      orgId: tx.orgId,
      actor: { type: 'user', id: actor.userId },
      target,
      outcome: 'success',
      details: { project_id: meeting.projectId, kind, agreed_at: meeting.agreedAt!.toISOString(), outside: meeting.outsideCount, private: meeting.isPrivate },
    },
    tx,
  )
