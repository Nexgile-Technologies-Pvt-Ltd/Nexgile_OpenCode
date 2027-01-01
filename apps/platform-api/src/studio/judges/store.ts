/** The library of judges in the database (QUA-1; migration 0451_studio_judges.sql says what the rows mean). Rules are in the files beside this one. Every function runs in the caller's organisation transaction. */
import type { JudgeSeverity } from '@nexgile/agent-spec/schema'
import { forNobody, type OrgTx } from '@nexgile/db'
import { STUDIO_JUDGE_LIMITS as L, type StudioJudgeAgreement, type StudioJudgeCounts, type StudioJudgeLanguage, type StudioJudgeUse, type StudioJudgeVersion, type StudioJudgeVersionState } from '@nexgile/platform-client'
import { person } from '../projects/store.ts'

/** Whose answers and measurements they are: those of a judge that the organisation wrote, or of one that comes with the program. */
export type Of = { judgeId: string; ready: null } | { judgeId: null; ready: string }
const ofThis = (tx: OrgTx, { judgeId, ready }: Of) => (judgeId === null ? tx.fragment`judge_id is null and ready = ${ready}` : tx.fragment`judge_id = ${judgeId} and ready is null`)

/** On which scale a mark was given. Another number of points or levels is another scale. */
export const scaleKey = ({ kind, most }: Pick<StudioJudgeCounts, 'kind' | 'most'>): string => (kind === 'points' || kind === 'levels' ? `${kind}:${most}` : kind)

// ── judges ───────────────────────────────────────────────────────────────────

export interface JudgeRow {
  id: string
  name: string
  /** The newest version that is open. Of a judge that is a program, as long as nobody has approved one, the newest one of all. */
  version: number
  /** The newest version of all: of a judge that is a program it can wait for somebody who reads it, or be refused. */
  newest: number
  /** Of `version`. */
  state: StudioJudgeVersionState
  /** Of `newest`. */
  newestState: StudioJudgeVersionState
  language: StudioJudgeLanguage | null
  title: string
  about: string
  kind: StudioJudgeCounts['kind']
  least: number
  most: number
  goodFrom: number
  looksAt: string[] | null
  /** Only for a version from before `looksAt` was written down. */
  file: string | null
  writtenBy: string | null
  writtenByName: string | null
  writtenAt: Date
}

const COLUMNS = (tx: OrgTx) => tx.fragment`
  j.id, j.name, j.version, v.title, v.about, v.counts_as as kind, v.least, v.most, v.good_from as "goodFrom", v.looks_at as "looksAt", case when v.looks_at is null then v.file end as file, v.written_by as "writtenBy", w.display_name as "writtenByName",
  v.written_at as "writtenAt", v.state, v.language, n.version as newest, n.state as "newestState"
  from studio_judges j join studio_judge_versions v on v.org_id = j.org_id and v.judge_id = j.id and v.version = j.version left join users w on w.id = v.written_by
  cross join lateral (select version, state from studio_judge_versions where org_id = j.org_id and judge_id = j.id order by version desc limit 1) n`

export const listJudges = (tx: OrgTx): Promise<JudgeRow[]> =>
  tx.named('studio.judges.list')<JudgeRow>`select ${COLUMNS(tx)} where j.org_id = ${tx.orgId} order by lower(v.title), j.id`

export async function findJudge(tx: OrgTx, id: string): Promise<JudgeRow | null> {
  const [row] = await tx.named('studio.judges.find')<JudgeRow>`select ${COLUMNS(tx)} where j.org_id = ${tx.orgId} and j.id = ${id}`
  return row ?? null
}

export async function findByName(tx: OrgTx, name: string): Promise<JudgeRow | null> {
  const [row] = await tx.named('studio.judges.by_name')<JudgeRow>`select ${COLUMNS(tx)} where j.org_id = ${tx.orgId} and j.name = ${name}`
  return row ?? null
}

/** Holds the judge until the end of the transaction: `change` alone, `use` together with others who take it or mark its answers. */
export async function lockJudge(tx: OrgTx, id: string, to: 'change' | 'use'): Promise<{ name: string; version: number } | null> {
  const [row] = to === 'change'
    ? await tx.named('studio.judges.lock')<{ name: string; version: number }>`select name, version from studio_judges where org_id = ${tx.orgId} and id = ${id} for update`
    : await tx.named('studio.judges.hold')<{ name: string; version: number }>`select name, version from studio_judges where org_id = ${tx.orgId} and id = ${id} for share`
  return row ?? null
}

/** The names of all judges. One new judge at a time, so that two of them do not get the same name, or both be the last. */
export async function namesInUse(tx: OrgTx): Promise<Set<string>> {
  await tx.named('studio.judges.room_lock')`select pg_advisory_xact_lock(hashtextextended(${`studio-judges:${tx.orgId}`}, 0))`
  return new Set((await tx.named('studio.judges.names')<{ name: string }>`select name from studio_judges where org_id = ${tx.orgId}`).map(({ name }) => name))
}

export interface NewVersion extends StudioJudgeCounts {
  version: number
  title: string
  about: string
  file: string
  looksAt: readonly string[]
  /** The program that is the judge. A version with one waits until somebody else has read it. */
  code: { language: StudioJudgeLanguage; text: string } | null
  note: string
  userId: string
  at: Date
}

export async function insertJudge(tx: OrgTx, id: string, name: string, v: NewVersion): Promise<void> {
  await tx.named('studio.judges.insert')`insert into studio_judges (id, org_id, name, version, created_by, created_at) values (${id}, ${tx.orgId}, ${name}, ${v.version}, ${v.userId}, ${v.at})`
  await insertVersion(tx, id, v)
}

async function insertVersion(tx: OrgTx, id: string, v: NewVersion): Promise<void> {
  await tx.named('studio.judges.insert_version')`
    insert into studio_judge_versions (org_id, judge_id, version, title, about, file, language, code, state, looks_at, counts_as, least, most, good_from, note, written_by, written_at)
    values (${tx.orgId}, ${id}, ${v.version}, ${v.title}, ${v.about}, ${v.file}, ${v.code?.language ?? null}, ${v.code?.text ?? null}, ${v.code ? 'waits' : 'open'}, ${`{${v.looksAt.join(',')}}`}::text[], ${v.kind}, ${v.least}, ${v.most}, ${v.goodFrom}, ${v.note}, ${v.userId}, ${v.at})`
}

/** Writes the next version, and leaves the newest `keep` ones, the one that projects take, and those that a project has. One that waits takes the place of the open one only when it is approved. */
export async function addVersion(tx: OrgTx, id: string, name: string, v: NewVersion, keep: number): Promise<void> {
  await insertVersion(tx, id, v)
  await tx.named('studio.judges.advance')`
    update studio_judges j set version = ${v.version} where j.org_id = ${tx.orgId} and j.id = ${id}
      and (${v.code === null} or not exists (select 1 from studio_judge_versions o where o.org_id = j.org_id and o.judge_id = j.id and o.state = 'open'))`
  if (v.version <= keep) return
  // a project that is shut to the person has its version too
  const used = (await forNobody(tx, () => inProjects(tx, name))).map(({ version }) => version)
  await tx.named('studio.judges.forget')`
    delete from studio_judge_versions where org_id = ${tx.orgId} and judge_id = ${id} and version <= ${v.version - keep} and version <> all(${`{${used.join(',')}}`}::int[])
      and version <> (select version from studio_judges where org_id = ${tx.orgId} and id = ${id})`
}

/** Somebody has read the program of a version. An approved one is the one that projects take from now on. */
export async function setDecided(tx: OrgTx, id: string, version: number, { state, userId, at, reason }: { state: 'open' | 'refused'; userId: string; at: Date; reason: string }): Promise<void> {
  await tx.named('studio.judges.decided')`
    update studio_judge_versions set state = ${state}, decided_by = ${userId}, decided_at = ${at}, reason = ${reason} where org_id = ${tx.orgId} and judge_id = ${id} and version = ${version}`
  if (state === 'open') await tx.named('studio.judges.opened')`update studio_judges set version = ${version} where org_id = ${tx.orgId} and id = ${id}`
}

export async function deleteJudge(tx: OrgTx, id: string): Promise<void> {
  await tx.named('studio.judges.delete')`delete from studio_judges where org_id = ${tx.orgId} and id = ${id}`
}

export async function versionsOf(tx: OrgTx, id: string): Promise<StudioJudgeVersion[]> {
  const rows = await tx.named('studio.judges.versions')<{
    version: number; note: string; writtenBy: string | null; writtenByName: string | null; writtenAt: Date
    state: StudioJudgeVersionState; decidedBy: string | null; decidedByName: string | null; decidedAt: Date | null; reason: string
  }>`
    select v.version, v.note, v.written_by as "writtenBy", w.display_name as "writtenByName", v.written_at as "writtenAt", v.state, v.decided_by as "decidedBy", d.display_name as "decidedByName",
      v.decided_at as "decidedAt", v.reason
    from studio_judge_versions v left join users w on w.id = v.written_by left join users d on d.id = v.decided_by where v.org_id = ${tx.orgId} and v.judge_id = ${id} order by v.version desc`
  const measured = await agreements(tx, id)
  return rows.map(({ version, note, writtenBy, writtenByName, writtenAt, state, decidedBy, decidedByName, decidedAt, reason }) => ({
    version, note, writtenBy: person(writtenBy, writtenByName), writtenAt: writtenAt.toISOString(), agreement: measured.get(`${id}:${version}`) ?? null,
    state, decidedBy: person(decidedBy, decidedByName), decidedAt: decidedAt?.toISOString() ?? null, reason,
  }))
}

export interface VersionRow {
  file: string
  note: string
  state: StudioJudgeVersionState
  code: { language: StudioJudgeLanguage; text: string } | null
  writtenBy: string | null
  writtenByName: string | null
  writtenAt: Date
}
/** One version with its whole file, and the text of its program. */
export async function findVersion(tx: OrgTx, id: string, version: number): Promise<VersionRow | null> {
  const [row] = await tx.named('studio.judges.version')<Omit<VersionRow, 'code'> & { language: StudioJudgeLanguage | null; code: string | null }>`
    select v.file, v.note, v.state, v.language, v.code, v.written_by as "writtenBy", w.display_name as "writtenByName", v.written_at as "writtenAt"
    from studio_judge_versions v left join users w on w.id = v.written_by where v.org_id = ${tx.orgId} and v.judge_id = ${id} and v.version = ${version}`
  if (!row) return null
  const { language, code, ...rest } = row
  return { ...rest, code: language === null || code === null ? null : { language, text: code } }
}

/** Everybody who wrote a version after `after`, up to `version`. */
export async function writersOf(tx: OrgTx, id: string, version: number, after: number): Promise<string[]> {
  const rows = await tx.named('studio.judges.writers')<{ id: string }>`
    select distinct written_by as id from studio_judge_versions where org_id = ${tx.orgId} and judge_id = ${id} and version > ${after} and version <= ${version} and written_by is not null`
  return rows.map(({ id: writer }) => writer)
}

// ── how bad a finding is ─────────────────────────────────────────────────────

export interface SeverityRow {
  severity: JudgeSeverity
  changedBy: string | null
  changedByName: string | null
  changedAt: Date
}
/** What the organisation wrote for judges that come with the program, by their ids (migration 0573_severities_of_judges.sql). */
export async function severities(tx: OrgTx): Promise<Map<string, SeverityRow>> {
  const rows = await tx.named('studio.judges.severities')<SeverityRow & { ready: string }>`
    select s.ready, s.severity, s.changed_by as "changedBy", w.display_name as "changedByName", s.changed_at as "changedAt"
    from studio_judge_severities s left join users w on w.id = s.changed_by where s.org_id = ${tx.orgId}`
  return new Map(rows.map(({ ready, ...row }) => [ready, row]))
}

/** One change of them at a time, so that nobody writes over what they did not see. */
export async function lockSeverities(tx: OrgTx): Promise<void> {
  await tx.named('studio.judges.severities_lock')`select pg_advisory_xact_lock(hashtextextended(${`studio-judge-severities:${tx.orgId}`}, 0))`
}

export async function setSeverity(tx: OrgTx, ready: string, severity: JudgeSeverity, { userId, at }: { userId: string; at: Date }): Promise<void> {
  await tx.named('studio.judges.set_severity')`
    insert into studio_judge_severities (org_id, ready, severity, changed_by, changed_at) values (${tx.orgId}, ${ready}, ${JSON.stringify(severity)}::text::jsonb, ${userId}, ${at})
    on conflict (org_id, ready) do update set severity = excluded.severity, changed_by = excluded.changed_by, changed_at = excluded.changed_at`
}

export async function forgetSeverity(tx: OrgTx, ready: string): Promise<void> {
  await tx.named('studio.judges.forget_severity')`delete from studio_judge_severities where org_id = ${tx.orgId} and ready = ${ready}`
}

// ── projects that have one ───────────────────────────────────────────────────

/** A judge in the newest version of a project, by the first words of its file: those are `id`, `title`, `version` and `ready`. */
interface InProject {
  name: string
  projectId: string
  title: string
  version: number
  ready: string | null
}

/** A file of a judge whose first line of `version` is a number is one of a library: this one, when the organisation has a judge with its name. */
const FROM_LIBRARY = (tx: OrgTx) => tx.fragment`
  substring(f.path from 8 for length(f.path) - 12) as name, substring(f.content from '(?n)^version:[ \t]*([0-9]{1,5})[ \t]*$')::int as version,
  case when strpos(f.content, E'\nready:') > 0 then substring(f.content from '(?n)^ready:[ \t]*["'']?([a-z-]+)["'']?[ \t]*$') end as ready`
const JUDGE_FILES = (tx: OrgTx) => tx.fragment`f.org_id = ${tx.orgId} and f.to_version is null and f.path >= 'judges/' and f.path < 'judges0' and f.path like '%.yaml'`

/** Null: of whatever name. */
export const inProjects = (tx: OrgTx, name: string | null): Promise<InProject[]> =>
  tx.named('studio.judges.in_projects')<InProject>`
    select * from (
      select p.id as "projectId", p.title, ${FROM_LIBRARY(tx)} from studio_projects p join studio_files f on f.project_id = p.id and ${JUDGE_FILES(tx)}
      where p.org_id = ${tx.orgId} and p.branch_of is null and p.deleted_at is null and (${name}::text is null or f.path = 'judges/' || ${name}::text || '.yaml')) h
    where version is not null order by lower(title), "projectId"`

/**
 * The number of the first version of a new judge. Projects keep their copy when a judge is deleted, and only its name and its number say what it is a copy
 * of. So a new one with that name goes on after the numbers that any project has, also one that is not seen, a branch, and a deleted one. Numbers far above
 * are somebody's own.
 */
export async function firstVersion(tx: OrgTx, name: string): Promise<number> {
  const [row] = await forNobody(tx, () => tx.named('studio.judges.first_version')<{ version: number }>`
    select coalesce(max(version) filter (where ready is null and version <= ${L.versionNumber / 2}), 0) + 1 as version from (
      select ${FROM_LIBRARY(tx)} from studio_files f where f.org_id = ${tx.orgId} and f.to_version is null and f.path = ${`judges/${name}.yaml`}) h`)
  return row!.version
}

/** The same for all judges, as numbers. An organisation can have some ten thousand such files, so each one looks up its project, whatever the database guesses about them. */
export const countsInProjects = (tx: OrgTx): Promise<Array<Pick<InProject, 'name' | 'version' | 'ready'> & { projects: number }>> =>
  tx.named('studio.judges.count_in_projects')<Pick<InProject, 'name' | 'version' | 'ready'> & { projects: number }>`
    select name, version, ready, count(*)::int as projects from (
      select ${FROM_LIBRARY(tx)} from studio_files f where ${JUDGE_FILES(tx)} and (select p.branch_of is null and p.deleted_at is null from studio_projects p where p.org_id = ${tx.orgId} and p.id = f.project_id)) h
    where version is not null group by name, version, ready`

export const useJson = ({ projectId, title, version }: InProject): StudioJudgeUse => ({ project: { id: projectId, title }, version })

// ── answers ──────────────────────────────────────────────────────────────────

export interface AnswerRow {
  id: string
  about: Uint8Array
  mark: number | null
  markedOn: string | null
  markedBy: string | null
  markedByName: string | null
  markedAt: Date | null
}

const ANSWER = (tx: OrgTx) => tx.fragment`
  a.id, a.about_encrypted as about, a.mark, a.marked_on as "markedOn", a.marked_by as "markedBy", w.display_name as "markedByName", a.marked_at as "markedAt"
  from studio_judge_answers a left join users w on w.id = a.marked_by`

export const listAnswers = (tx: OrgTx, of: Of): Promise<AnswerRow[]> =>
  tx.named('studio.judges.answers')<AnswerRow>`select ${ANSWER(tx)} where a.org_id = ${tx.orgId} and ${ofThis(tx, of)} order by a.id`

export async function findAnswer(tx: OrgTx, of: Of, id: string): Promise<AnswerRow | null> {
  const [row] = await tx.named('studio.judges.answer')<AnswerRow>`select ${ANSWER(tx)} where a.org_id = ${tx.orgId} and ${ofThis(tx, of)} and a.id = ${id}`
  return row ?? null
}

/** The texts of these answers, encrypted as they stand there. */
export const contentsOf = (tx: OrgTx, of: Of, id: string | null, markedOn: string | null): Promise<Array<{ id: string; content: Uint8Array }>> =>
  tx.named('studio.judges.contents')<{ id: string; content: Uint8Array }>`
    select id, content_encrypted as content from studio_judge_answers where org_id = ${tx.orgId} and ${ofThis(tx, of)} and (${id}::uuid is null or id = ${id}::uuid) and (${markedOn}::text is null or marked_on = ${markedOn}) order by id`

/** One change of the answers, the marks and the measurements of a judge at a time: so nobody adds more than there is room for, and a result never misses a mark. */
export async function holdAnswers(tx: OrgTx, of: Of): Promise<void> {
  await tx.named('studio.judges.answers_lock')`select pg_advisory_xact_lock(hashtextextended(${`studio-judge-answers:${tx.orgId}:${of.judgeId ?? of.ready}`}, 0))`
}

export async function takenByAnswers(tx: OrgTx, of: Of): Promise<{ count: number; bytes: number }> {
  const [row] = await tx.named('studio.judges.answers_room')<{ count: number; bytes: number }>`select count(*)::int as count, coalesce(sum(bytes), 0)::float8 as bytes from studio_judge_answers where org_id = ${tx.orgId} and ${ofThis(tx, of)}`
  return row!
}

export async function insertAnswer(tx: OrgTx, { judgeId, ready }: Of, a: { id: string; about: Uint8Array; content: Uint8Array; bytes: number; userId: string; at: Date }): Promise<void> {
  await tx.named('studio.judges.insert_answer')`
    insert into studio_judge_answers (org_id, id, judge_id, ready, about_encrypted, content_encrypted, bytes, added_by, created_at)
    values (${tx.orgId}, ${a.id}, ${judgeId}, ${ready}, ${a.about}, ${a.content}, ${a.bytes}, ${a.userId}, ${a.at})`
}

export async function markAnswer(tx: OrgTx, of: Of, id: string, mark: { mark: number; on: string; userId: string; at: Date } | null): Promise<void> {
  await tx.named('studio.judges.mark')`
    update studio_judge_answers set mark = ${mark?.mark ?? null}, marked_on = ${mark?.on ?? null}, marked_by = ${mark?.userId ?? null}, marked_at = ${mark?.at ?? null}
    where org_id = ${tx.orgId} and ${ofThis(tx, of)} and id = ${id}`
}

export async function deleteAnswer(tx: OrgTx, of: Of, id: string): Promise<boolean> {
  return (await tx.named('studio.judges.delete_answer')`delete from studio_judge_answers where org_id = ${tx.orgId} and ${ofThis(tx, of)} and id = ${id} returning 1`).length > 0
}

/** How many answers of each judge have a mark on this scale, by the id of the judge or the name of a ready one, and the scale: `<id> <scale>`. */
export async function markedCounts(tx: OrgTx): Promise<Map<string, number>> {
  const rows = await tx.named('studio.judges.marked')<{ of: string; count: number }>`
    select coalesce(judge_id::text, ready) || ' ' || marked_on as of, count(*)::int as count from studio_judge_answers where org_id = ${tx.orgId} and mark is not null group by 1`
  return new Map(rows.map(({ of, count }) => [of, count]))
}

// ── measurements ─────────────────────────────────────────────────────────────

/** What the judge said to each answer, each time: a number on its scale, or null without a result. By the id of the answer. */
export type Results = Record<string, Array<number | null>>

export interface MeasurementRow {
  id: string
  version: number
  projectId: string | null
  runtime: string
  area: string
  times: number
  answers: number
  createdBy: string | null
  createdByName: string | null
  createdAt: Date
  /** Null: the order for it is open, or ended without an answer. */
  state: 'done' | 'failed' | 'stopped' | null
  message: string | null
  endedAt: Date | null
  model: string | null
  costUsd: string | null
  results: Results | null
  compared: number
  agreed: number
  /** What became of the order. Null after 30 days. */
  order: 'waiting' | 'taken' | 'done' | 'failed' | 'stopped' | null
  orderFailed: string | null
  orderEndedAt: Date | null
}

const MEASUREMENT = (tx: OrgTx) => tx.fragment`
  m.id, m.version, (select p.id from studio_projects p where p.org_id = m.org_id and p.id = m.project_id) as "projectId", m.runtime, m.area, m.times, m.answers, m.created_by as "createdBy", u.display_name as "createdByName", m.created_at as "createdAt", m.state, m.message, m.ended_at as "endedAt",
  m.model, m.cost_usd::text as "costUsd", m.results, m.compared, m.agreed
  from studio_judge_measurements m left join users u on u.id = m.created_by`

type Ended = 'order' | 'orderFailed' | 'orderEndedAt'
/** With what became of its order. The judge belongs to the whole organisation, so the order is read also when its project is shut to the person. */
async function withOrder<T extends Omit<MeasurementRow, Ended>>(tx: OrgTx, row: T | undefined): Promise<(T & Pick<MeasurementRow, Ended>) | null> {
  if (!row) return null
  const none = { order: null, orderFailed: null, orderEndedAt: null }
  if (row.state !== null) return { ...row, ...none }
  const [order] = await forNobody(tx, () => tx.named('studio.judges.order')<Pick<MeasurementRow, Ended>>`
    select state as "order", failed as "orderFailed", ended_at as "orderEndedAt" from studio_runtime_orders where org_id = ${tx.orgId} and id = ${row.id}`)
  return { ...row, ...(order ?? none) }
}

/** The last one of this version that `having` asks for. */
export async function lastMeasurement(tx: OrgTx, of: Of, version: number, having: 'any' | 'results' = 'any'): Promise<MeasurementRow | null> {
  const [row] = await tx.named('studio.judges.last_measurement')<Omit<MeasurementRow, Ended>>`
    select ${MEASUREMENT(tx)} where m.org_id = ${tx.orgId} and ${ofThis(tx, of)} and m.version = ${version} and (${having === 'any'} or m.results is not null) order by m.id desc limit 1`
  return withOrder(tx, row)
}

export async function findMeasurement(tx: OrgTx, id: string): Promise<(MeasurementRow & Of) | null> {
  const [row] = await tx.named('studio.judges.measurement')<Omit<MeasurementRow, Ended> & Of>`select m.judge_id as "judgeId", m.ready, ${MEASUREMENT(tx)} where m.org_id = ${tx.orgId} and m.id = ${id}`
  return withOrder(tx, row)
}

/** Those whose order is open, in whatever version and project, also in one that is shut to the person. */
export async function openMeasurements(tx: OrgTx, of: Of): Promise<string[]> {
  const rows = await forNobody(tx, () => tx.named('studio.judges.open_measurements')<{ id: string }>`
    select m.id from studio_judge_measurements m join studio_runtime_orders o on o.org_id = m.org_id and o.id = m.id where m.org_id = ${tx.orgId} and ${ofThis(tx, of)} and o.state in ('waiting', 'taken')`)
  return rows.map(({ id }) => id)
}

export async function reasonsOf(tx: OrgTx, id: string): Promise<Uint8Array | null> {
  const [row] = await tx.named('studio.judges.reasons')<{ reasons: Uint8Array | null }>`select reasons_encrypted as reasons from studio_judge_measurements where org_id = ${tx.orgId} and id = ${id}`
  return row?.reasons ? new Uint8Array(row.reasons) : null
}

export async function insertMeasurement(
  tx: OrgTx, { judgeId, ready }: Of, m: { id: string; version: number; projectId: string; runtime: string; area: string; times: number; answers: number; userId: string; at: Date }, keep: number,
): Promise<void> {
  await tx.named('studio.judges.insert_measurement')`
    insert into studio_judge_measurements (org_id, id, judge_id, ready, version, project_id, runtime, area, times, answers, created_by, created_at)
    values (${tx.orgId}, ${m.id}, ${judgeId}, ${ready}, ${m.version}, ${m.projectId}, ${m.runtime}, ${m.area}, ${m.times}, ${m.answers}, ${m.userId}, ${m.at})`
  await tx.named('studio.judges.trim_measurements')`
    delete from studio_judge_measurements where org_id = ${tx.orgId} and ${ofThis(tx, { judgeId, ready } as Of)} and id not in (
      select id from studio_judge_measurements where org_id = ${tx.orgId} and ${ofThis(tx, { judgeId, ready } as Of)} order by id desc limit ${keep})`
}

export async function endMeasurement(
  tx: OrgTx, id: string,
  end: { state: 'failed' | 'stopped'; message: string | null; at: Date } | { state: 'done'; at: Date; model: string | null; costUsd: string; results: Results; reasons: Uint8Array; compared: number; agreed: number },
): Promise<void> {
  if (end.state !== 'done') {
    await tx.named('studio.judges.measurement_failed')`update studio_judge_measurements set state = ${end.state}, message = ${end.message}, ended_at = ${end.at} where org_id = ${tx.orgId} and id = ${id}`
    return
  }
  await tx.named('studio.judges.measurement_done')`
    update studio_judge_measurements set state = 'done', ended_at = ${end.at}, model = ${end.model}, cost_usd = ${end.costUsd}::numeric, results = ${end.results}::jsonb, reasons_encrypted = ${end.reasons}, compared = ${end.compared}, agreed = ${end.agreed}
    where org_id = ${tx.orgId} and id = ${id}`
}

/** The measurements with results of a judge, to count them again after another mark. */
export const resultsOf = (tx: OrgTx, of: Of): Promise<Array<{ id: string; version: number; results: Results }>> =>
  tx.named('studio.judges.results')<{ id: string; version: number; results: Results }>`
    select id, version, results from studio_judge_measurements where org_id = ${tx.orgId} and ${ofThis(tx, of)} and results is not null`

export async function setAgreement(tx: OrgTx, id: string, { compared, agreed }: { compared: number; agreed: number }): Promise<void> {
  await tx.named('studio.judges.set_agreement')`update studio_judge_measurements set compared = ${compared}, agreed = ${agreed} where org_id = ${tx.orgId} and id = ${id}`
}

/** How each version of a judge counts. A ready one is known to the program. */
export const countsOfVersions = (tx: OrgTx, id: string): Promise<Array<StudioJudgeCounts & { version: number }>> =>
  tx.named('studio.judges.counts')<StudioJudgeCounts & { version: number }>`
    select version, counts_as as kind, least, most, good_from as "goodFrom" from studio_judge_versions where org_id = ${tx.orgId} and judge_id = ${id}`

/** The last measurement with results of each version, by `<id or name of a ready judge>:<version>`: of all judges, or of one. */
export async function agreements(tx: OrgTx, judgeId: string | null = null): Promise<Map<string, StudioJudgeAgreement>> {
  const rows = await tx.named('studio.judges.agreements')<{ of: string; version: number; compared: number; agreed: number; at: Date; model: string | null; eachUsd: string | null }>`
    select distinct on (judge_id, ready, version) coalesce(judge_id::text, ready) as of, version, compared, agreed, ended_at as at, model, trim_scale(round(cost_usd / (answers * times), 8))::text as "eachUsd"
    from studio_judge_measurements
    where org_id = ${tx.orgId} and results is not null and (${judgeId}::uuid is null or judge_id = ${judgeId}::uuid) order by judge_id, ready, version, id desc`
  return new Map(rows.map(({ of, at, ...one }) => [`${of}:${one.version}`, { ...one, at: at.toISOString() }]))
}

/** What the last measurement of these judges says about the cost of one look at one answer, by `<id or name>:<version>`. */
export async function costsOfLooks(tx: OrgTx): Promise<Map<string, number>> {
  const rows = await tx.named('studio.judges.costs')<{ of: string; each: number }>`
    select distinct on (judge_id, ready, version) coalesce(judge_id::text, ready) || ':' || version as of, (cost_usd / (answers * times))::float8 as each from studio_judge_measurements
    where org_id = ${tx.orgId} and state = 'done' and cost_usd is not null order by judge_id, ready, version, id desc`
  return new Map(rows.map(({ of, each }) => [of, each]))
}
