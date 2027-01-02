/**
 * DBR-10 (#1021): the rows of programs whose source is lost (`lost_programs`, `lost_program_screens`, `lost_program_tries`,
 * `lost_program_notes`, `lost_program_sessions`; docs/specs/lost-programs.md). Every function works in the caller's
 * transaction; who may is decided before.
 */
import { sqlState, type OrgTx } from '@nexgile/db'
import type { AttachmentSummary, LostProgramKind, ProgramNoteKind, ProgramSessionError, ProgramSessionStatus, RequirementSourceObservation } from '@nexgile/platform-client'
import { programKey, type ScreenEntry, type SeenScreen } from '@nexgile/spec-model/program-screens'
import { leaveLine } from '../../modules/runners/line/store.ts'
import { sessionSubject } from '../../modules/runners/line/work.ts'
import { uuidArray } from '../work-items/rules.ts'
import { nameOrder } from '../../text-search/name-order.ts'

const textArray = (values: readonly string[]) => `{${values.map((v) => `"${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`).join(',')}}`
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

const json = (entry: ScreenEntry) => entry as unknown as Record<string, unknown>

export interface ProgramRow {
  id: string
  projectId: string
  version: number
  name: string
  about: string | null
  kind: LostProgramKind
  testAddress: string | null
  testBy: string | null
  testAt: Date | null
  production: string[]
  documentId: string | null
  createdBy: string | null
  createdAt: Date
  updatedAt: Date
}

const PROGRAM = (tx: OrgTx) => tx.fragment`
  p.id, p.project_id as "projectId", p.version, p.name, p.about, p.kind, p.test_address as "testAddress", p.test_by as "testBy", p.test_at as "testAt",
  p.production, p.document_id as "documentId", p.created_by as "createdBy", p.created_at as "createdAt", p.updated_at as "updatedAt"`

export interface ProgramHeadRow extends ProgramRow {
  screens: number
  waiting: number
  questions: number
  running: boolean
  documentLive: boolean
}

export async function programsOf(tx: OrgTx, projectId: string): Promise<ProgramHeadRow[]> {
  return tx.named('specs.lost_programs.list')<ProgramHeadRow>`
    select ${PROGRAM(tx)},
           (select count(*)::int from lost_program_screens s where s.org_id = p.org_id and s.program_id = p.id) as screens,
           (select count(*)::int from lost_program_screens s where s.org_id = p.org_id and s.program_id = p.id and s.waits) as waiting,
           (select count(*)::int from lost_program_notes n where n.org_id = p.org_id and n.program_id = p.id and n.kind = 'question' and n.done_at is null) as questions,
           exists (select 1 from lost_program_sessions r where r.org_id = p.org_id and r.program_id = p.id and r.status in ('queued', 'running')) as running,
           exists (select 1 from spec_documents d where d.org_id = p.org_id and d.id = p.document_id and d.deleted_at is null) as "documentLive"
    from lost_programs p where p.org_id = ${tx.orgId} and p.project_id = ${projectId} order by ${nameOrder(tx, tx.fragment`p.name`)}, p.id`
}

export async function findProgram(tx: OrgTx, projectId: string, id: string, lock = false): Promise<ProgramRow | null> {
  if (!UUID.test(id)) return null
  const [row] = await tx.named('specs.lost_programs.one')<ProgramRow>`
    select ${PROGRAM(tx)} from lost_programs p where p.org_id = ${tx.orgId} and p.project_id = ${projectId} and p.id = ${id} ${lock ? tx.fragment`for update` : tx.fragment``}`
  return row ?? null
}

export const lockPrograms = (tx: OrgTx, projectId: string) => tx.named('specs.lost_programs.project_lock')`select 1 from spec_projects where id = ${projectId} and org_id = ${tx.orgId} for no key update`

export async function countPrograms(tx: OrgTx, projectId: string): Promise<number> {
  return (await tx.named('specs.lost_programs.count')<{ n: number }>`select count(*)::int as n from lost_programs where org_id = ${tx.orgId} and project_id = ${projectId}`)[0]!.n
}

export type ProgramFields = Pick<ProgramRow, 'name' | 'about' | 'kind' | 'testAddress' | 'testBy' | 'testAt' | 'production'>

export async function insertProgram(tx: OrgTx, projectId: string, p: ProgramFields, by: string | null, at: Date): Promise<string> {
  const id = Bun.randomUUIDv7()
  await tx.named('specs.lost_programs.insert')`
    insert into lost_programs (id, org_id, project_id, name, about, kind, test_address, test_by, test_at, production, created_by, created_at, updated_at)
    values (${id}, ${tx.orgId}, ${projectId}, ${p.name}, ${p.about}, ${p.kind}, ${p.testAddress}, ${p.testBy}, ${p.testAt}, ${textArray(p.production)}::text[], ${by}, ${at}, ${at})`
  return id
}

export async function updateProgram(tx: OrgTx, id: string, p: ProgramFields, at: Date): Promise<void> {
  await tx.named('specs.lost_programs.update')`
    update lost_programs set version = version + 1, name = ${p.name}, about = ${p.about}, kind = ${p.kind}, test_address = ${p.testAddress}, test_by = ${p.testBy}, test_at = ${p.testAt},
      production = ${textArray(p.production)}::text[], updated_at = ${at}
    where org_id = ${tx.orgId} and id = ${id}`
}

export const isNameTaken = (err: unknown): boolean => sqlState(err) === '23505'

/** Deletes a program with everything of it; its pictures go with the sweep of files. */
export async function deleteProgram(tx: OrgTx, id: string, at: Date): Promise<void> {
  await dropPictures(tx, tx.fragment`a.target_id in (select s.id from lost_program_screens s where s.org_id = ${tx.orgId} and s.program_id = ${id})`, at)
  await tx.named('specs.lost_programs.delete')`delete from lost_programs where org_id = ${tx.orgId} and id = ${id}`
}

const dropPictures = (tx: OrgTx, which: ReturnType<OrgTx['fragment']>, at: Date) =>
  tx.named('specs.lost_programs.pictures_delete')`update spec_attachments a set deleted_at = ${at} where a.org_id = ${tx.orgId} and a.target_type = 'program_screen' and a.deleted_at is null and ${which}`

export const setDocument = (tx: OrgTx, id: string, documentId: string) => tx.named('specs.lost_programs.document')`update lost_programs set document_id = ${documentId} where org_id = ${tx.orgId} and id = ${id}`

// ── screens ─────────────────────────────────────────────────────────────────

export interface ScreenRow {
  id: string
  programId: string
  projectId: string
  number: number
  version: number
  name: string
  place: string | null
  /** What is known of it now. */
  entry: ScreenEntry
  /** What a person accepted of it last: rules come from this only. */
  accepted: ScreenEntry | null
  /** The entry has more than what was accepted. */
  waits: boolean
  missing: string[]
  /** What the session that runs named, until it is compared with the pages. */
  unchecked: string[]
  byAgent: boolean
  sessionId: string | null
  pictureName: string | null
  createdBy: string | null
  acceptedBy: string | null
  acceptedAt: Date | null
  createdAt: Date
  updatedAt: Date
}

const SCREEN = (tx: OrgTx) => tx.fragment`
  s.id, s.program_id as "programId", s.project_id as "projectId", s.number, s.version, s.name, s.place, s.entry, s.accepted, s.waits, s.missing, s.unchecked, s.by_agent as "byAgent", s.session_id as "sessionId",
  s.picture_name as "pictureName", s.created_by as "createdBy", s.accepted_by as "acceptedBy", s.accepted_at as "acceptedAt", s.created_at as "createdAt", s.updated_at as "updatedAt"`

export const screensOf = (tx: OrgTx, programId: string): Promise<ScreenRow[]> =>
  tx.named('specs.lost_programs.screens')<ScreenRow>`select ${SCREEN(tx)} from lost_program_screens s where s.org_id = ${tx.orgId} and s.program_id = ${programId} order by s.number`

export async function findScreen(tx: OrgTx, programId: string, id: string): Promise<ScreenRow | null> {
  if (!UUID.test(id)) return null
  const [row] = await tx.named('specs.lost_programs.screen')<ScreenRow>`select ${SCREEN(tx)} from lost_program_screens s where s.org_id = ${tx.orgId} and s.program_id = ${programId} and s.id = ${id}`
  return row ?? null
}

export interface NewScreen {
  name: string
  place: string | null
  entry: ScreenEntry
  byAgent: boolean
  sessionId?: string | null
  pictureName?: string | null
  createdBy: string | null
  /** Whether it counts at once. */
  accepted: boolean
  unchecked?: string[]
}

/** Adds a screen with the next number of its program (locked by the caller). */
export async function insertScreen(tx: OrgTx, program: Pick<ProgramRow, 'id' | 'projectId'>, s: NewScreen, at: Date): Promise<string> {
  const id = Bun.randomUUIDv7()
  const [{ number }] = (await tx.named('specs.lost_programs.screen_number')<{ number: number }>`
    update lost_programs set screen_number = screen_number + 1, updated_at = ${at} where org_id = ${tx.orgId} and id = ${program.id} returning screen_number as number`) as [{ number: number }]
  await tx.named('specs.lost_programs.screen_insert')`
    insert into lost_program_screens (id, org_id, project_id, program_id, number, name, name_key, place, entry, accepted, waits, unchecked, by_agent, session_id, picture_name, created_by, accepted_by, accepted_at, created_at, updated_at)
    values (${id}, ${tx.orgId}, ${program.projectId}, ${program.id}, ${number}, ${s.name}, ${programKey(s.name)}, ${s.place}, ${json(s.entry)}::jsonb, ${s.accepted ? json(s.entry) : null}::jsonb, ${!s.accepted},
            ${textArray(s.unchecked ?? [])}::text[], ${s.byAgent},
            ${s.sessionId ?? null}, ${s.pictureName ?? null}, ${s.createdBy}, ${s.accepted ? s.createdBy : null}, ${s.accepted ? at : null}, ${at}, ${at})`
  return id
}

export type ScreenChange = Pick<ScreenRow, 'name' | 'place' | 'entry' | 'accepted' | 'waits' | 'missing' | 'unchecked' | 'acceptedBy' | 'acceptedAt'> & { sessionId?: string | null; pictureName?: string | null }

export async function updateScreen(tx: OrgTx, id: string, s: ScreenChange, at: Date): Promise<void> {
  await tx.named('specs.lost_programs.screen_update')`
    update lost_program_screens set version = version + 1, name = ${s.name}, name_key = ${programKey(s.name)}, place = ${s.place}, entry = ${json(s.entry)}::jsonb, accepted = ${s.accepted && json(s.accepted)}::jsonb, waits = ${s.waits},
      missing = ${textArray(s.missing)}::text[], unchecked = ${textArray(s.unchecked)}::text[], accepted_by = ${s.acceptedBy}, accepted_at = ${s.acceptedAt},
      session_id = coalesce(${s.sessionId ?? null}::uuid, session_id), picture_name = coalesce(${s.pictureName ?? null}::text, picture_name), updated_at = ${at}
    where org_id = ${tx.orgId} and id = ${id}`
}

export async function deleteScreen(tx: OrgTx, id: string, at: Date): Promise<void> {
  await dropPictures(tx, tx.fragment`a.target_id = ${id}`, at)
  await tx.named('specs.lost_programs.screen_delete')`delete from lost_program_screens where org_id = ${tx.orgId} and id = ${id}`
}

// ── tries ───────────────────────────────────────────────────────────────────

export interface TryRow {
  id: string
  screenId: string
  field: string
  value: string
  taken: boolean
  answer: string | null
  /** False of one that the agent made until a person accepts its screen. */
  accepted: boolean
  missing: boolean
  /** The agent named an answer that is not compared with the pages yet. */
  unchecked: boolean
  byAgent: boolean
  sessionId: string | null
  pictureName: string | null
  attachmentId: string | null
  createdBy: string | null
  createdAt: Date
}

const TRY = (tx: OrgTx) => tx.fragment`
  t.id, t.screen_id as "screenId", t.field, t.value, t.taken, t.answer, t.accepted, t.missing, t.unchecked, t.by_agent as "byAgent", t.session_id as "sessionId", t.picture_name as "pictureName",
  t.attachment_id as "attachmentId", t.created_by as "createdBy", t.created_at as "createdAt"`

/** The tries of all screens of a program, by screen, the newest one last. */
export async function triesOf(tx: OrgTx, programId: string): Promise<Map<string, TryRow[]>> {
  const rows = await tx.named('specs.lost_programs.tries')<TryRow>`
    select ${TRY(tx)} from lost_program_tries t join lost_program_screens s on s.org_id = t.org_id and s.id = t.screen_id
    where t.org_id = ${tx.orgId} and s.program_id = ${programId} order by t.created_at, t.id`
  const out = new Map<string, TryRow[]>()
  for (const r of rows) out.set(r.screenId, [...(out.get(r.screenId) ?? []), r])
  return out
}

export type NewTry = Pick<TryRow, 'field' | 'value' | 'taken' | 'answer' | 'byAgent' | 'createdBy'> & Partial<Pick<TryRow, 'sessionId' | 'pictureName' | 'attachmentId'>>

export async function insertTry(tx: OrgTx, screen: Pick<ScreenRow, 'id' | 'projectId'>, t: NewTry, at: Date): Promise<string> {
  const id = Bun.randomUUIDv7()
  await tx.named('specs.lost_programs.try_insert')`
    insert into lost_program_tries (id, org_id, project_id, screen_id, field, value, taken, answer, accepted, unchecked, by_agent, session_id, picture_name, attachment_id, created_by, created_at)
    values (${id}, ${tx.orgId}, ${screen.projectId}, ${screen.id}, ${t.field}, ${t.value}, ${t.taken}, ${t.answer}, ${!t.byAgent}, ${t.byAgent && t.answer !== null}, ${t.byAgent}, ${t.sessionId ?? null}, ${t.pictureName ?? null}, ${t.attachmentId ?? null}, ${t.createdBy}, ${at})`
  return id
}

/** A try of the screen with the same value and the same outcome; one whose answer was found before one whose answer was not. */
export async function sameTry(tx: OrgTx, screenId: string, t: Pick<TryRow, 'field' | 'value' | 'taken' | 'answer'>): Promise<{ id: string; missing: boolean; accepted: boolean } | null> {
  const rows = await tx.named('specs.lost_programs.try_same')<{ id: string; missing: boolean; accepted: boolean }>`
    select id, missing, accepted from lost_program_tries
    where org_id = ${tx.orgId} and screen_id = ${screenId} and field = ${t.field} and value = ${t.value} and taken = ${t.taken} and answer is not distinct from ${t.answer} order by missing, created_at limit 1`
  return rows[0] ?? null
}

/** A person accepts the screen as they saw it, with what the agent tried on it. */
export const acceptTries = (tx: OrgTx, screenId: string) =>
  tx.named('specs.lost_programs.tries_accept')`update lost_program_tries set accepted = true where org_id = ${tx.orgId} and screen_id = ${screenId} and not accepted`

/** A person says the same as a try that is there already: it counts at once, with the picture that they name. */
export const confirmTry = (tx: OrgTx, id: string, attachmentId: string | null) =>
  tx.named('specs.lost_programs.try_confirm')`update lost_program_tries set accepted = true, unchecked = false, attachment_id = coalesce(${attachmentId}, attachment_id) where org_id = ${tx.orgId} and id = ${id}`

export async function deleteTry(tx: OrgTx, screenId: string, id: string): Promise<boolean> {
  if (!UUID.test(id)) return false
  return (await tx.named('specs.lost_programs.try_delete')<{ id: string }>`delete from lost_program_tries where org_id = ${tx.orgId} and screen_id = ${screenId} and id = ${id} returning id`).length > 0
}

export async function countTries(tx: OrgTx, screenId: string): Promise<number> {
  return (await tx.named('specs.lost_programs.try_count')<{ n: number }>`select count(*)::int as n from lost_program_tries where org_id = ${tx.orgId} and screen_id = ${screenId}`)[0]!.n
}

// ── notes ───────────────────────────────────────────────────────────────────

export interface NoteRow {
  id: string
  kind: ProgramNoteKind
  key: string | null
  text: string
  answer: string | null
  byAgent: boolean
  createdBy: string | null
  createdAt: Date
  doneBy: string | null
  doneAt: Date | null
}

export const notesOf = (tx: OrgTx, programId: string): Promise<NoteRow[]> =>
  tx.named('specs.lost_programs.notes')<NoteRow>`
    select id, kind, item_key as key, text, answer, by_agent as "byAgent", created_by as "createdBy", created_at as "createdAt", done_by as "doneBy", done_at as "doneAt"
    from lost_program_notes where org_id = ${tx.orgId} and program_id = ${programId} order by created_at, id`

export async function insertNote(tx: OrgTx, program: Pick<ProgramRow, 'id' | 'projectId'>, n: Pick<NoteRow, 'kind' | 'key' | 'text' | 'byAgent' | 'createdBy'>, at: Date): Promise<string> {
  const id = Bun.randomUUIDv7()
  const [row] = await tx.named('specs.lost_programs.note_insert')<{ id: string }>`
    insert into lost_program_notes (id, org_id, project_id, program_id, kind, item_key, text, by_agent, created_by, created_at)
    values (${id}, ${tx.orgId}, ${program.projectId}, ${program.id}, ${n.kind}, ${n.key}, ${n.text}, ${n.byAgent}, ${n.createdBy}, ${at})
    on conflict (org_id, program_id, item_key) where kind = 'aside' do update set text = excluded.text, created_by = excluded.created_by, created_at = excluded.created_at
    returning id`
  return row!.id
}

export async function settleNote(tx: OrgTx, programId: string, id: string, n: { done: boolean; answer: string | null; by: string | null }, at: Date): Promise<ProgramNoteKind | null> {
  if (!UUID.test(id)) return null
  const rows = await tx.named('specs.lost_programs.note_update')<{ kind: ProgramNoteKind }>`
    update lost_program_notes set done_at = ${n.done ? at : null}, done_by = ${n.done ? n.by : null}, answer = case when kind = 'question' and ${n.done} then ${n.answer}::text end
    where org_id = ${tx.orgId} and program_id = ${programId} and id = ${id} and kind <> 'aside' returning kind`
  return rows[0]?.kind ?? null
}

export async function deleteNote(tx: OrgTx, programId: string, id: string): Promise<ProgramNoteKind | null> {
  if (!UUID.test(id)) return null
  const rows = await tx.named('specs.lost_programs.note_delete')<{ kind: ProgramNoteKind }>`delete from lost_program_notes where org_id = ${tx.orgId} and program_id = ${programId} and id = ${id} returning kind`
  return rows[0]?.kind ?? null
}

// ── sessions ────────────────────────────────────────────────────────────────

export interface SessionRow {
  id: string
  orgId: string
  projectId: string
  programId: string
  status: ProgramSessionStatus
  errorCode: ProgramSessionError | null
  costUsd: number
  maxCostUsd: number
  workspaceId: string | null
  startedBy: string | null
  stoppedBy: string | null
  createdAt: Date
  startedAt: Date | null
  finishedAt: Date | null
}

const SESSION = (tx: OrgTx) => tx.fragment`
  r.id, r.org_id as "orgId", r.project_id as "projectId", r.program_id as "programId", r.status, r.error_code as "errorCode", r.cost_usd::float8 as "costUsd", r.max_cost_usd::float8 as "maxCostUsd",
  r.workspace_id as "workspaceId", r.started_by as "startedBy", r.stopped_by as "stoppedBy", r.created_at as "createdAt", r.started_at as "startedAt", r.finished_at as "finishedAt"`

export const isLive = (s: Pick<SessionRow, 'status'>): boolean => s.status === 'queued' || s.status === 'running'

export async function latestSession(tx: OrgTx, programId: string): Promise<(SessionRow & { screens: number; tries: number }) | null> {
  const [row] = await tx.named('specs.lost_programs.session_latest')<SessionRow & { screens: number; tries: number }>`
    select ${SESSION(tx)}, (select count(*)::int from lost_program_screens s where s.org_id = r.org_id and s.session_id = r.id) as screens,
           (select count(*)::int from lost_program_tries t where t.org_id = r.org_id and t.session_id = r.id) as tries
    from lost_program_sessions r where r.org_id = ${tx.orgId} and r.program_id = ${programId} order by r.created_at desc, r.id desc limit 1`
  return row ?? null
}

export async function findSession(tx: OrgTx, id: string, lock = false): Promise<SessionRow | null> {
  if (!UUID.test(id)) return null
  const [row] = await tx.named('specs.lost_programs.session')<SessionRow>`select ${SESSION(tx)} from lost_program_sessions r where r.org_id = ${tx.orgId} and r.id = ${id} ${lock ? tx.fragment`for update` : tx.fragment``}`
  return row ?? null
}

/** The session of the project that waits or runs: there is one at a time. */
export async function liveSession(tx: OrgTx, projectId: string): Promise<SessionRow | null> {
  const [row] = await tx.named('specs.lost_programs.session_live')<SessionRow>`select ${SESSION(tx)} from lost_program_sessions r where r.org_id = ${tx.orgId} and r.project_id = ${projectId} and r.status in ('queued', 'running')`
  return row ?? null
}

export async function insertSession(tx: OrgTx, program: Pick<ProgramRow, 'id' | 'projectId'>, maxCostUsd: number, by: string, at: Date): Promise<string> {
  const id = Bun.randomUUIDv7()
  await tx.named('specs.lost_programs.session_insert')`
    insert into lost_program_sessions (id, org_id, project_id, program_id, status, max_cost_usd, started_by, created_at) values (${id}, ${tx.orgId}, ${program.projectId}, ${program.id}, 'queued', ${maxCostUsd}, ${by}, ${at})`
  return id
}

export const markRunning = (tx: OrgTx, id: string, at: Date) =>
  tx.named('specs.lost_programs.session_running')`update lost_program_sessions set status = 'running', started_at = ${at} where org_id = ${tx.orgId} and id = ${id}`
/** TIM-4: it waits in line for a workspace; false when it ended meanwhile. */
export const markQueued = async (tx: OrgTx, id: string) =>
  (await tx.named('specs.lost_programs.session_waits')`update lost_program_sessions set status = 'queued', started_at = null where org_id = ${tx.orgId} and id = ${id} and status = 'running' returning id`).length > 0
export const setSessionWorkspace = (tx: OrgTx, id: string, workspaceId: string) =>
  tx.named('specs.lost_programs.session_workspace')`update lost_program_sessions set workspace_id = ${workspaceId} where org_id = ${tx.orgId} and id = ${id}`
export const setCost = (tx: OrgTx, id: string, costUsd: number) => tx.named('specs.lost_programs.session_cost')`update lost_program_sessions set cost_usd = greatest(cost_usd, ${costUsd}) where org_id = ${tx.orgId} and id = ${id}`

/** Ends a session that has not ended; false when it had. */
export async function endSession(tx: OrgTx, id: string, end: { status: 'done' | 'failed' | 'stopped'; error: ProgramSessionError | null; by?: string | null }, at: Date): Promise<boolean> {
  const rows = await tx.named('specs.lost_programs.session_end')<{ id: string }>`
    update lost_program_sessions set status = ${end.status}, error_code = ${end.error}, stopped_by = ${end.by ?? null}, finished_at = ${at}
    where org_id = ${tx.orgId} and id = ${id} and status in ('queued', 'running') returning id`
  await leaveLine(tx, sessionSubject(id), at)
  return rows.length > 0
}

/** What a session wrote: the screens it described or described again, and its tries. */
export async function writtenIn(tx: OrgTx, sessionId: string): Promise<{ screens: ScreenRow[]; tries: Array<TryRow & { programId: string }> }> {
  return {
    screens: await tx.named('specs.lost_programs.session_screens')<ScreenRow>`select ${SCREEN(tx)} from lost_program_screens s where s.org_id = ${tx.orgId} and s.session_id = ${sessionId} order by s.number for update`,
    tries: await tx.named('specs.lost_programs.session_tries')<TryRow & { programId: string }>`
      select ${TRY(tx)}, s.program_id as "programId" from lost_program_tries t join lost_program_screens s on s.org_id = t.org_id and s.id = t.screen_id
      where t.org_id = ${tx.orgId} and t.session_id = ${sessionId} order by t.created_at, t.id for update of t`,
  }
}

export const setCompared = (tx: OrgTx, id: string, missing: readonly string[]) =>
  tx.named('specs.lost_programs.screen_compared')`update lost_program_screens set missing = ${textArray(missing)}::text[], unchecked = '{}', version = version + 1 where org_id = ${tx.orgId} and id = ${id}`
export const setTryCompared = (tx: OrgTx, id: string, missing: boolean) =>
  tx.named('specs.lost_programs.try_compared')`update lost_program_tries set missing = ${missing}, unchecked = false where org_id = ${tx.orgId} and id = ${id}`
/** The pictures that the session's screens and tries wait for, a screen's own first. */
export const pictureNamesOf = (tx: OrgTx, sessionId: string): Promise<Array<{ screenId: string; tryId: string | null; number: number; picture: string }>> =>
  tx.named('specs.lost_programs.session_pictures')`
    select * from (
      select s.id as "screenId", null::uuid as "tryId", s.number, s.picture_name as picture, s.created_at as at from lost_program_screens s
      where s.org_id = ${tx.orgId} and s.session_id = ${sessionId} and s.picture_name is not null
      union all
      select t.screen_id, t.id, s.number, t.picture_name, t.created_at from lost_program_tries t join lost_program_screens s on s.org_id = t.org_id and s.id = t.screen_id
      where t.org_id = ${tx.orgId} and t.session_id = ${sessionId} and t.picture_name is not null and t.attachment_id is null
    ) p order by number, "tryId" nulls first, at`
export const setTryPicture = (tx: OrgTx, ids: readonly string[], attachmentId: string) =>
  tx.named('specs.lost_programs.try_picture')`update lost_program_tries set attachment_id = ${attachmentId} where org_id = ${tx.orgId} and id = any(${uuidArray(ids)}::uuid[])`

// ── what the document and its sources need ──────────────────────────────────

/** Only the picture of a screen that was looked at again and has nothing new. */
export const setScreenPicture = (tx: OrgTx, id: string, sessionId: string, pictureName: string) =>
  tx.named('specs.lost_programs.screen_picture')`update lost_program_screens set session_id = ${sessionId}, picture_name = ${pictureName} where org_id = ${tx.orgId} and id = ${id}`
/** Something of the agent waits on it: whoever read it before has to read it again. */
export const setScreenWaits = (tx: OrgTx, id: string, at: Date) =>
  tx.named('specs.lost_programs.screen_waits')`update lost_program_screens set waits = true, version = version + 1, updated_at = ${at} where org_id = ${tx.orgId} and id = ${id}`

/** A screen as `@nexgile/spec-model/program-screens` works with it, with its entry of now or as it was accepted; answers that no page said are left out. */
export function seenScreen(s: Pick<ScreenRow, 'id' | 'number' | 'name'>, entry: ScreenEntry, tries: readonly TryRow[], pictures: readonly Pick<AttachmentSummary, 'id'>[]): SeenScreen {
  return {
    id: s.id,
    number: s.number,
    name: s.name,
    ...entry,
    hasPicture: pictures.length > 0,
    tries: tries.filter((t) => !t.missing).map((t) => ({ field: t.field, value: t.value, taken: t.taken, answer: t.answer })),
  }
}

/** What the document has already, had, or waits for: `<screen>\n<what was seen>` of each source of it, and what a person turned down. */
export async function writtenRules(tx: OrgTx, documentId: string): Promise<Set<string>> {
  const rows = await tx.named('specs.lost_programs.written')<{ screenId: string; seen: string }>`
    select ref_id as "screenId", quote as seen from requirement_sources where org_id = ${tx.orgId} and document_id = ${documentId} and kind = 'observation' and ref_id is not null and quote is not null
    union select s.id, t.seen from lost_programs p join lost_program_screens s on s.org_id = p.org_id and s.program_id = p.id cross join unnest(s.turned_down) t(seen)
      where p.org_id = ${tx.orgId} and p.document_id = ${documentId}`
  return new Set(rows.map((r) => ruleOf(r.screenId, r.seen)))
}

/** Keeps at each screen what was seen of the rules that a person rejected with these suggestions (`suggestionIds`, a uuid array). */
export async function rememberTurnedDown(tx: OrgTx, suggestionIds: string): Promise<void> {
  await tx.named('specs.lost_programs.turned_down')`
    update lost_program_screens s set turned_down = array(select distinct unnest(s.turned_down || r.seen) order by 1)
    from (select ref_id, array_agg(quote) as seen from requirement_sources
          where org_id = ${tx.orgId} and suggestion_id = any(${suggestionIds}::uuid[]) and activated_at is null and kind = 'observation' and quote is not null group by ref_id) r
    where s.org_id = ${tx.orgId} and s.id = r.ref_id`
}

export const ruleOf = (screenId: string, seen: string): string => `${screenId}\n${seen}`

/** What the sources of the kind `observation` name now; a source whose screen was deleted keeps its label and its words only. */
export async function observationsOf(tx: OrgTx, sources: ReadonlyArray<{ id: string; refId: string | null }>): Promise<Map<string, RequirementSourceObservation>> {
  const ids = [...new Set(sources.flatMap((s) => (s.refId ? [s.refId] : [])))]
  if (sources.length === 0) return new Map()
  const rows =
    ids.length === 0
      ? []
      : await tx.named('specs.lost_programs.of_sources')<{ id: string; number: number; name: string; programId: string; program: string; pictureId: string | null }>`
          select s.id, s.number, s.name, p.id as "programId", p.name as program,
                 (select a.id from spec_attachments a where a.org_id = s.org_id and a.target_type = 'program_screen' and a.target_id = s.id and a.status = 'ready' and a.deleted_at is null
                    and a.content_type like 'image/%' order by a.created_at, a.id limit 1) as "pictureId"
          from lost_program_screens s join lost_programs p on p.org_id = s.org_id and p.id = s.program_id
          where s.org_id = ${tx.orgId} and s.id = any(${uuidArray(ids)}::uuid[])`
  const byId = new Map(rows.map((r) => [r.id, r]))
  return new Map(
    sources.map(({ id, refId }) => {
      const s = refId ? byId.get(refId) : undefined
      return [id, s ? { program: { id: s.programId, name: s.program }, screen: { id: s.id, number: s.number, name: s.name }, pictureId: s.pictureId } : { program: null, screen: null, pictureId: null }]
    }),
  )
}
