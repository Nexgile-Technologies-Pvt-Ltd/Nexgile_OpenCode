/** KNW-4: the rows of what a meeting decided (migration 0498): one reading of a file for a project, and its points. */
import { createHash } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import type { AgentJobErrorCode, AgentJobStatus, MeetingPointKind, MeetingPointProblem, MeetingPointState } from '@nexgile/platform-client'
import type { MeetingPassage } from '@nexgile/spec-model/meeting-points'
import { textArray } from '../requirement-sources.ts'
import { uuidArray } from '../work-items/rules.ts'

export const MEETING_POINTS_KIND = 'meeting_points'
export const MEETING_POINTS_FLAG = 'specs.meeting_points'

export interface ReadingRow {
  id: string
  projectId: string
  fileId: string
  fileVersion: number
  /** Of what was said, without the names of who said it. */
  wordsHash: string
  parts: number
  partsRead: number
  untilSecond: number | null
  ofSecond: number | null
  isCut: boolean
  leftOut: number
  jobId: string | null
  refusal: { code: string; reason: string | null } | null
  startedBy: string | null
  startedByName: string | null
  startedAt: Date
}

export type FoundPlace = Pick<PointRow, 'kind' | 'documentId' | 'at' | 'title' | 'folder' | 'was'>

export interface PointRow {
  id: string
  projectId: string
  readingId: string
  fileId: string
  part: number
  position: number
  kind: MeetingPointKind
  documentId: string | null
  at: string | null
  title: string | null
  folder: string[]
  /** Where the agent put it, once a person chose another place; null while it is there. */
  found: FoundPlace | null
  was: string | null
  text: string
  short: string
  notBefore: string | null
  phaseId: string | null
  who: string | null
  quote: string
  heading: string | null
  second: number | null
  speaker: string | null
  ticked: boolean
  state: MeetingPointState
  droppedSecond: number | null
  resultType: 'suggestion' | 'comment' | 'page' | 'work_item' | 'phase' | null
  resultId: string | null
  problem: MeetingPointProblem | null
  doneBy: string | null
  doneByName: string | null
  doneAt: Date | null
  askedUserId: string | null
  askedName: string | null
  askedBy: string | null
  askedByName: string | null
  askedAt: Date | null
}

/** What was said without who said it: a name that somebody corrects makes no other meeting of it. */
export function wordsHash(passages: readonly MeetingPassage[]): string {
  const hash = createHash('sha256')
  for (const { headings, text } of passages) {
    for (const h of headings) hash.update(`${/^\d{2,}:\d{2}:\d{2}(?= |$)/.exec(h.text)?.[0] ?? h.text}\n`)
    hash.update(`${text.replace(/^\*\*.{1,200}?\*\* (?=\(\d{2,}:\d{2}:\d{2}\): )/gm, '')}\n\n`)
  }
  return hash.digest('hex')
}

/** One reading of a file is changed at a time. */
export async function lockReading(tx: OrgTx, projectId: string, fileId: string): Promise<void> {
  await tx.named('specs.meetings.lock')`select pg_advisory_xact_lock(hashtextextended(${`spec_meeting_readings:${projectId}:${fileId}`}, 0))`
}

/** Nothing of a reading changes until the transaction ends. Before the file itself is held: whoever writes a point or makes something of it holds that first. */
export async function holdReading(tx: OrgTx, projectId: string, fileId: string): Promise<void> {
  await lockReading(tx, projectId, fileId)
  await tx.named('specs.meetings.hold_points')`select id from spec_meeting_points where org_id = ${tx.orgId} and file_id = ${fileId} order by id for update`
}

const READING = (tx: OrgTx) => tx.fragment`
  r.id, r.project_id as "projectId", r.file_id as "fileId", r.file_version as "fileVersion", r.words_hash as "wordsHash", r.parts::int as parts, r.parts_read::int as "partsRead",
  r.until_second as "untilSecond", r.of_second as "ofSecond", r.is_cut as "isCut", r.left_out as "leftOut", r.job_id as "jobId", r.refusal,
  r.started_by as "startedBy", left(u.display_name, 200) as "startedByName", r.started_at as "startedAt"`

export async function readingOf(tx: OrgTx, projectId: string, fileId: string): Promise<ReadingRow | null> {
  const [row] = await tx.named('specs.meetings.reading')<ReadingRow>`
    select ${READING(tx)} from spec_meeting_readings r left join users u on u.id = r.started_by where r.org_id = ${tx.orgId} and r.project_id = ${projectId} and r.file_id = ${fileId}`
  return row ?? null
}

export async function readingById(tx: OrgTx, id: string): Promise<ReadingRow | null> {
  const [row] = await tx.named('specs.meetings.reading_by_id')<ReadingRow>`
    select ${READING(tx)} from spec_meeting_readings r left join users u on u.id = r.started_by where r.org_id = ${tx.orgId} and r.id = ${id}`
  return row ?? null
}

/** The reading that this agent job is the last one of. */
export async function readingOfJob(tx: OrgTx, jobId: string): Promise<ReadingRow | null> {
  const [row] = await tx.named('specs.meetings.reading_of_job')<ReadingRow>`
    select ${READING(tx)} from spec_meeting_readings r left join users u on u.id = r.started_by where r.org_id = ${tx.orgId} and r.job_id = ${jobId}`
  return row ?? null
}

export type NewReading = Pick<ReadingRow, 'id' | 'projectId' | 'fileId' | 'fileVersion' | 'wordsHash' | 'parts' | 'ofSecond' | 'isCut'> & { startedBy: string; startedAt: Date }

/** A reading from the beginning, in the place of the one there was. */
export async function insertReading(tx: OrgTx, r: NewReading): Promise<void> {
  await tx.named('specs.meetings.insert_reading')`
    insert into spec_meeting_readings (id, org_id, project_id, file_id, file_version, words_hash, parts, of_second, is_cut, started_by, started_at, updated_at)
    values (${r.id}, ${tx.orgId}, ${r.projectId}, ${r.fileId}, ${r.fileVersion}, ${r.wordsHash}, ${r.parts}, ${r.ofSecond}, ${r.isCut}, ${r.startedBy}, ${r.startedAt}, ${r.startedAt})
    on conflict (org_id, project_id, file_id) do update set file_version = excluded.file_version, words_hash = excluded.words_hash, parts = excluded.parts, parts_read = 0, until_second = null,
      of_second = excluded.of_second, is_cut = excluded.is_cut, left_out = 0, job_id = null, refusal = null, started_by = excluded.started_by, started_at = excluded.started_at, updated_at = excluded.updated_at`
}

export async function updateReading(tx: OrgTx, r: Pick<ReadingRow, 'id' | 'partsRead' | 'untilSecond' | 'leftOut' | 'jobId' | 'refusal'>, at: Date): Promise<void> {
  await tx.named('specs.meetings.update_reading')`
    update spec_meeting_readings set parts_read = ${r.partsRead}, until_second = ${r.untilSecond}, left_out = ${r.leftOut}, job_id = ${r.jobId}::uuid, refusal = ${r.refusal as Record<string, unknown> | null}::jsonb, updated_at = ${at}
    where org_id = ${tx.orgId} and id = ${r.id}`
}

export interface ReadingJob {
  id: string
  status: AgentJobStatus
  errorCode: AgentJobErrorCode | null
  finishedAt: Date | null
}

export async function jobOf(tx: OrgTx, reading: Pick<ReadingRow, 'jobId'>): Promise<ReadingJob | null> {
  if (reading.jobId === null) return null
  const [row] = await tx.named('specs.meetings.job')<ReadingJob>`select id, status, error_code as "errorCode", finished_at as "finishedAt" from agent_jobs where org_id = ${tx.orgId} and id = ${reading.jobId}`
  return row ?? null
}

// ── points ──────────────────────────────────────────────────────────────────

const POINT = (tx: OrgTx) => tx.fragment`
  p.id, p.project_id as "projectId", p.reading_id as "readingId", p.file_id as "fileId", p.part::int as part, p.position, p.kind, p.document_id as "documentId", p.at, p.title, p.folder, p.found, p.was, p.text, p.short,
  p.not_before as "notBefore", p.phase_id as "phaseId", p.who, p.quote, p.heading, p.second, p.speaker, p.ticked, p.state, p.dropped_second as "droppedSecond",
  p.result_type as "resultType", p.result_id as "resultId", p.problem, p.done_by as "doneBy", left(d.display_name, 200) as "doneByName", p.done_at as "doneAt",
  p.asked_user_id as "askedUserId", left(a.display_name, 200) as "askedName", p.asked_by as "askedBy", left(b.display_name, 200) as "askedByName", p.asked_at as "askedAt"`
const WITH_PEOPLE = (tx: OrgTx) => tx.fragment`spec_meeting_points p left join users d on d.id = p.done_by left join users a on a.id = p.asked_user_id left join users b on b.id = p.asked_by`

export const pointsOf = (tx: OrgTx, readingId: string): Promise<PointRow[]> =>
  tx.named('specs.meetings.points')<PointRow>`select ${POINT(tx)} from ${WITH_PEOPLE(tx)} where p.org_id = ${tx.orgId} and p.reading_id = ${readingId} order by p.position, p.id`

/** The point, held until the transaction ends: two presses at once make one suggestion. */
export async function holdPoint(tx: OrgTx, projectId: string, fileId: string, id: string): Promise<PointRow | null> {
  const [row] = await tx.named('specs.meetings.hold_point')<PointRow>`
    select ${POINT(tx)} from ${WITH_PEOPLE(tx)} where p.org_id = ${tx.orgId} and p.project_id = ${projectId} and p.file_id = ${fileId} and p.id = ${id} for update of p`
  return row ?? null
}

export type NewPoint = Omit<PointRow, 'found' | 'droppedSecond' | 'resultType' | 'resultId' | 'problem' | 'doneBy' | 'doneByName' | 'doneAt' | 'askedUserId' | 'askedName' | 'askedBy' | 'askedByName' | 'askedAt' | 'state' | 'ticked'>

export async function insertPoint(tx: OrgTx, p: NewPoint): Promise<void> {
  await tx.named('specs.meetings.insert_point')`
    insert into spec_meeting_points (id, org_id, project_id, reading_id, file_id, part, position, kind, document_id, at, title, folder, was, text, short, not_before, phase_id, who, quote, heading, second, speaker)
    values (${p.id}, ${tx.orgId}, ${p.projectId}, ${p.readingId}, ${p.fileId}, ${p.part}, ${p.position}, ${p.kind}, ${p.documentId}::uuid, ${p.at}, ${p.title}, ${textArray(p.folder)}::text[], ${p.was}, ${p.text}, ${p.short},
      ${p.notBefore}, ${p.phaseId}::uuid, ${p.who}, ${p.quote}, ${p.heading}, ${p.second}, ${p.speaker})`
}

/** What became of a point, its place and its tick; its words stay as they were found. */
export type PointChange = Partial<Pick<PointRow, 'kind' | 'documentId' | 'at' | 'title' | 'folder' | 'found' | 'was' | 'ticked' | 'state' | 'droppedSecond' | 'resultType' | 'resultId' | 'problem' | 'doneBy' | 'doneAt' | 'askedUserId' | 'askedBy' | 'askedAt'>>

export async function updatePoint(tx: OrgTx, point: PointRow, change: PointChange): Promise<void> {
  const p = { ...point, ...change }
  await tx.named('specs.meetings.update_point')`
    update spec_meeting_points set kind = ${p.kind}, document_id = ${p.documentId}::uuid, at = ${p.at}, title = ${p.title}, folder = ${textArray(p.folder)}::text[], found = ${p.found as Record<string, unknown> | null}::jsonb, was = ${p.was}, ticked = ${p.ticked}, state = ${p.state},
      dropped_second = ${p.droppedSecond}, result_type = ${p.resultType}, result_id = ${p.resultId}::uuid, problem = ${p.problem}, done_by = ${p.doneBy}::uuid, done_at = ${p.doneAt},
      asked_user_id = ${p.askedUserId}::uuid, asked_by = ${p.askedBy}::uuid, asked_at = ${p.askedAt}
    where org_id = ${tx.orgId} and id = ${p.id}`
}

export async function deletePoints(tx: OrgTx, ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return
  await tx.named('specs.meetings.delete_points')`delete from spec_meeting_points where org_id = ${tx.orgId} and id = any(${uuidArray(ids)}::uuid[])`
}
