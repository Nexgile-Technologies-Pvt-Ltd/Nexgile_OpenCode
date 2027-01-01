/**
 * KNW-4: having a meeting read. One reading of a file for a project, which everybody shares; its parts are read one after the other, each
 * by an agent job of its own (kind.ts).
 *
 * - One press reads it all. What was found in a part is there at once, and stays when a later part cannot be read: the reading says how far
 *   it came and why it stopped, and the next press goes on from there.
 * - `again`, or a file whose words are others by now, starts from the beginning. What became something stays, so that nothing is made twice.
 */
import type { OrgTx } from '@nexgile/db'
import { isFinalAgentJobStatus } from '@nexgile/platform-client'
import { meetingParts, type MeetingPassage } from '@nexgile/spec-model/meeting-points'
import { ApiError } from '../../http/errors.ts'
import type { SpecsActivityEntry } from '../activity.ts'
import { createAgentJobWith } from '../agent-jobs/service.ts'
import type { SpecsRequestMeta } from '../activity.ts'
import type { MeetingsEnv } from './env.ts'
import { meetingPassages, secondOf } from './passages.ts'
import { deletePoints, heldPointsOf, insertReading, jobOf, lockReading, MEETING_POINTS_KIND, readingOf, readingOfJob, updateReading, withAnswers, wordsHash, type ReadingRow } from './store.ts'

/** What stands in the way of an agent job, as the reading keeps it. */
export function refusalOf(err: ApiError): NonNullable<ReadingRow['refusal']> {
  const { reason, limitKey } = (err.details ?? {}) as { reason?: unknown; limitKey?: unknown }
  // which of the two limits of a day it is
  const why = reason ?? limitKey
  return { code: err.code.slice(0, 60), reason: typeof why === 'string' ? why.slice(0, 60) : null }
}

/** The time at which the last thing was said; null for a text without times. */
const lastSecond = (passages: readonly MeetingPassage[]): number | null => passages.reduce<number | null>((last, p) => secondOf(p) ?? last, null)

interface By {
  userId: string
  meta?: SpecsRequestMeta | undefined
}

async function startPart(env: MeetingsEnv, tx: OrgTx, reading: ReadingRow, by: By, source: 'person' | 'automation'): Promise<void> {
  const job = await createAgentJobWith(env.jobs(), tx, {
    projectId: reading.projectId,
    kind: MEETING_POINTS_KIND,
    knowledgeFileId: reading.fileId,
    meetingReadingId: reading.id,
    requestedBy: by.userId,
    source,
    ...(by.meta ? { meta: by.meta } : {}),
  })
  await updateReading(tx, { ...reading, jobId: job.id, refusal: null }, new Date(env.now()))
}

/** A press: reads the file, or goes on where it stopped. A refusal of the agent's job is the answer, and changes nothing. */
export async function startReading(env: MeetingsEnv, tx: OrgTx, projectId: string, fileId: string, by: By, again: boolean): Promise<void> {
  await lockReading(tx, projectId, fileId)
  const text = await meetingPassages(tx, fileId)
  const { parts, left } = meetingParts(text?.passages ?? [])
  if (!text || parts.length === 0) throw new ApiError('conflict', 'This file has no text yet.', { details: { reason: 'no_text' } })
  const there = await readingOf(tx, projectId, fileId)
  const job = there && (await jobOf(tx, there))
  // of two presses the second finds the first one at work
  if (job && !isFinalAgentJobStatus(job.status)) return
  const hash = wordsHash(text.passages)
  if (there && !again && there.wordsHash === hash) {
    if (there.partsRead < there.parts) await startPart(env, tx, there, by, 'person')
    return
  }
  // what is a card still is found anew; what became something, or waits for somebody, stays
  if (there) {
    const cards = (await heldPointsOf(tx, there.id)).filter((p) => p.state === 'open' || p.state === 'dropped').map((p) => p.id)
    // SOU-4: nor does what somebody answered about a decision go
    const answered = await withAnswers(tx, cards)
    await deletePoints(tx, cards.filter((id) => !answered.has(id)))
  }
  await insertReading(tx, { id: there?.id ?? Bun.randomUUIDv7(), projectId, fileId, fileVersion: text.version, wordsHash: hash, parts: parts.length, ofSecond: lastSecond(text.passages), isCut: left, startedBy: by.userId, startedAt: new Date(env.now()) })
  await startPart(env, tx, (await readingOf(tx, projectId, fileId))!, by, 'person')
}

/** A part was read: the next one starts, as the person who had the meeting read. What refuses it is kept with the reading. */
export async function goOnReading(env: MeetingsEnv, entry: SpecsActivityEntry): Promise<void> {
  const data = (entry.data ?? {}) as { kind?: string; status?: string }
  const { orgId, objectId: jobId } = entry
  if (data.kind !== MEETING_POINTS_KIND || data.status !== 'succeeded' || !jobId) return
  const asked = await env.db.withOrg(orgId, (tx) => tx.named('specs.meetings.job_person')<{ userId: string | null }>`select requested_by as "userId" from agent_jobs where org_id = ${tx.orgId} and id = ${jobId}`, { name: 'specs.meetings.part_read' })
  const userId = asked[0]?.userId
  if (!userId || !env.flagEnabled({ orgId, userId })) return
  const about = { userId, name: 'specs.meetings.go_on' }
  /** The reading as it stands, while this job is still its last one. */
  const held = async (tx: OrgTx) => {
    const found = await readingOfJob(tx, jobId)
    if (!found) return null
    await lockReading(tx, found.projectId, found.fileId)
    const reading = await readingOfJob(tx, jobId)
    return reading && reading.partsRead < reading.parts ? reading : null
  }
  try {
    await env.db.withOrg(
      orgId,
      async (tx) => {
        const reading = await held(tx)
        if (reading) await startPart(env, tx, reading, { userId }, 'automation')
      },
      about,
    )
  } catch (err) {
    if (!(err instanceof ApiError)) throw err
    await env.db.withOrg(
      orgId,
      async (tx) => {
        const reading = await held(tx)
        if (reading) await updateReading(tx, { ...reading, refusal: refusalOf(err) }, new Date(env.now()))
      },
      about,
    )
  }
}
