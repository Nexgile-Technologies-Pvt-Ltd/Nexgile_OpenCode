/**
 * KNW-6 (#1945): the rows of the meetings that arrive by themselves (docs/specs/meetings-arrive.md).
 *
 * `meeting_choices` and `meeting_arrivals` are their person's alone: the database shows them in a transaction of that person, or of the
 * platform (the policy `own_rows`). `knowledge_meetings` has what a project's source is to read, as `knowledge_threads` has the threads.
 */
import type { OrgTx } from '@nexgile/db'
import { ARRIVING_MEETING_LIMITS, type ArrivingMeetingRefusal, type ArrivingMeetingState, type KnowledgeFileMeeting, type MeetingChoiceKind, type MeetingConnectionKind } from '@nexgile/platform-client'
import { textArray } from '../../modules/oauth/clients.ts'
import { readOnlyRow } from '../../specs/authz.ts'

const L = ARRIVING_MEETING_LIMITS
const DAY_MS = 86_400_000

// ── a person's sign-in, as the look has it ───────────────────────────────────

/** The person's meetings there are looked for at `at`, or before; nothing for somebody who chose none, or has no sign-in. */
export async function lookSoon(tx: OrgTx, connectionId: string, userId: string | null, at: Date): Promise<void> {
  await tx.named('knowledge.meetings.look_soon')`
    update connected_system_people p set next_look_at = least(next_look_at, ${at}::timestamptz), told_at = null
    where p.org_id = ${tx.orgId} and p.connection_id = ${connectionId} and (${userId}::uuid is null or p.user_id = ${userId}::uuid) and p.tokens_encrypted is not null`
}

export interface LookRow {
  lookedTo: Date | null
  signedIn: boolean
  /** When the next one is, until this one ends. */
  nextAt: Date | null
}
export async function lookOf(tx: OrgTx, connectionId: string, userId: string): Promise<LookRow | null> {
  const [row] = await tx.named('knowledge.meetings.look')<LookRow>`
    select looked_to as "lookedTo", tokens_encrypted is not null as "signedIn", next_look_at as "nextAt" from connected_system_people
    where org_id = ${tx.orgId} and connection_id = ${connectionId} and user_id = ${userId}`
  return row ?? null
}

/**
 * How a look went. `lookedTo` absent: as before, so the next one begins where this one did. `next`: null: not before something changes.
 *
 * `nextAt`: when the next one was, as the look began. Another time by now is somebody's: the person signed in again or chose one more, or the place
 * asked for time. That time stays (#2506), and a sign-in that had ended is no problem any more. Only a place that asks for time itself
 * (`waits`) gets it all the same. Answers whether the row is as this look says.
 */
export async function storeLook(tx: OrgTx, connectionId: string, userId: string, look: { at: Date; nextAt: Date | null; lookedTo?: Date; problem: string | null; next: Date | null; waits?: boolean }): Promise<boolean> {
  const isAsBefore = look.waits ? tx.fragment`true` : tx.fragment`next_look_at is not distinct from ${look.nextAt}::timestamptz`
  const rows = await tx.named('knowledge.meetings.looked')<{ isAsBefore: boolean }>`
    with before as (select id, ${isAsBefore} as "isAsBefore" from connected_system_people where org_id = ${tx.orgId} and connection_id = ${connectionId} and user_id = ${userId} for no key update)
    update connected_system_people p set looked_at = ${look.at}, looked_to = coalesce(${look.lookedTo ?? null}::timestamptz, looked_to),
      look_problem = case when b."isAsBefore" then ${look.problem} when look_problem = 'too_many_requests' or ${look.problem === 'sign_in'} then look_problem else ${look.problem} end,
      next_look_at = case when b."isAsBefore" then ${look.next}::timestamptz else next_look_at end
    from before b where p.org_id = ${tx.orgId} and p.id = b.id returning b."isAsBefore"`
  return rows[0]?.isAsBefore ?? false
}

export async function nextLookAt(tx: OrgTx, connectionId: string, userId: string, at: Date): Promise<void> {
  await tx.named('knowledge.meetings.next_look')`update connected_system_people set next_look_at = ${at} where org_id = ${tx.orgId} and connection_id = ${connectionId} and user_id = ${userId}`
}

/** The place asked for time with this person's account: neither a look nor a sync asks it before. */
export async function askedForTime(tx: OrgTx, connectionId: string, userId: string, until: Date): Promise<void> {
  await tx.named('knowledge.meetings.asked_for_time')`
    update connected_system_people set next_look_at = greatest(next_look_at, ${until}), look_problem = 'too_many_requests'
    where org_id = ${tx.orgId} and connection_id = ${connectionId} and user_id = ${userId} and next_look_at is not null`
}

/** Whether this is the first time that the person is told of the end of this sign-in. */
export async function markTold(tx: OrgTx, connectionId: string, userId: string, at: Date): Promise<boolean> {
  const rows = await tx.named('knowledge.meetings.told')`
    update connected_system_people set told_at = ${at} where org_id = ${tx.orgId} and connection_id = ${connectionId} and user_id = ${userId} and told_at is null returning id`
  return rows.length > 0
}

// ── choices ──────────────────────────────────────────────────────────────────

export interface ChoiceRow {
  id: string
  projectId: string
  connectionId: string
  kind: MeetingChoiceKind
  seriesKey: string | null
  name: string | null
  isPrivate: boolean
  agreedAt: Date | null
  outsideAgreedAt: Date | null
  createdAt: Date
}

const CHOICE = (tx: OrgTx) => tx.fragment`c.id, c.project_id as "projectId", c.connection_id as "connectionId", c.kind, c.series_key as "seriesKey", c.name, c.is_private as "isPrivate",
  c.agreed_at as "agreedAt", c.outside_agreed_at as "outsideAgreedAt", c.created_at as "createdAt"`

/** The person's choices: in one project, or at one place in all that are neither archived nor read only (RPL-9). */
export async function choicesOf(tx: OrgTx, userId: string, at: { projectId: string } | { connectionId: string }): Promise<ChoiceRow[]> {
  const { projectId = null, connectionId = null } = at as { projectId?: string; connectionId?: string }
  return tx.named('knowledge.meetings.choices')<ChoiceRow>`
    select ${CHOICE(tx)} from meeting_choices c join spec_projects p on p.org_id = c.org_id and p.id = c.project_id
    where c.org_id = ${tx.orgId} and c.user_id = ${userId} and (${projectId}::uuid is null or c.project_id = ${projectId}::uuid) and (${connectionId}::uuid is null or (c.connection_id = ${connectionId}::uuid and p.archived_at is null and not ${readOnlyRow(tx)}))
    order by c.created_at, c.id`
}

/** Whether the person chose some at the place for a project that is archived or read only, and may be opened again. */
export async function hasRestingChoice(tx: OrgTx, userId: string, connectionId: string): Promise<boolean> {
  const rows = await tx.named('knowledge.meetings.resting')`
    select 1 from meeting_choices c join spec_projects p on p.org_id = c.org_id and p.id = c.project_id
    where c.org_id = ${tx.orgId} and c.user_id = ${userId} and c.connection_id = ${connectionId} and (p.archived_at is not null or ${readOnlyRow(tx)}) limit 1`
  return rows.length > 0
}

/** For the link of a notice. */
export async function projectKeyOf(tx: OrgTx, projectId: string): Promise<string> {
  const [row] = await tx.named('knowledge.meetings.project_key')<{ key: string }>`select key from spec_projects where org_id = ${tx.orgId} and id = ${projectId}`
  return row!.key
}

/** The new choice, or the same one that was there. */
export async function insertChoice(tx: OrgTx, userId: string, choice: Omit<ChoiceRow, 'id'>): Promise<{ id: string; made: boolean }> {
  const id = Bun.randomUUIDv7()
  const [made] = await tx.named('knowledge.meetings.choose')<{ id: string }>`
    insert into meeting_choices (id, org_id, project_id, connection_id, user_id, kind, series_key, name, is_private, agreed_at, outside_agreed_at, created_at)
    values (${id}, ${tx.orgId}, ${choice.projectId}, ${choice.connectionId}, ${userId}, ${choice.kind}, ${choice.seriesKey}, ${choice.name}, ${choice.isPrivate}, ${choice.agreedAt}, ${choice.outsideAgreedAt}, ${choice.createdAt})
    on conflict do nothing returning id`
  if (made) return { id, made: true }
  const [there] = await tx.named('knowledge.meetings.chosen')<{ id: string }>`
    select id from meeting_choices where org_id = ${tx.orgId} and project_id = ${choice.projectId} and connection_id = ${choice.connectionId} and user_id = ${userId} and kind = ${choice.kind}
      and coalesce(series_key, lower(name), '') = coalesce(${choice.seriesKey}::text, lower(${choice.name}::text), '')`
  return { id: there!.id, made: false }
}

export async function changeChoice(tx: OrgTx, id: string, set: Pick<ChoiceRow, 'isPrivate' | 'outsideAgreedAt'>): Promise<void> {
  await tx.named('knowledge.meetings.change_choice')`update meeting_choices set is_private = ${set.isPrivate}, outside_agreed_at = ${set.outsideAgreedAt} where org_id = ${tx.orgId} and id = ${id}`
}

/** The series has another name there now. */
export async function renameChoice(tx: OrgTx, id: string, name: string): Promise<void> {
  await tx.named('knowledge.meetings.rename_choice')`update meeting_choices set name = ${name} where org_id = ${tx.orgId} and id = ${id} and name is distinct from ${name}`
}

/** False: a second request was faster. */
export async function deleteChoice(tx: OrgTx, id: string): Promise<boolean> {
  return ((await tx.named('knowledge.meetings.stop')`delete from meeting_choices where org_id = ${tx.orgId} and id = ${id}`).count ?? 0) > 0
}

/** The choice is gone: nobody is asked any more, and what is on its way by it does not come. A meeting that the person said yes to by itself does. */
export async function dropPending(tx: OrgTx, userId: string, choice: Pick<ChoiceRow, 'projectId' | 'connectionId' | 'agreedAt'>): Promise<void> {
  await tx.named('knowledge.meetings.drop_pending')`
    delete from meeting_arrivals where org_id = ${tx.orgId} and user_id = ${userId} and connection_id = ${choice.connectionId} and project_id = ${choice.projectId}
      and case when ${choice.agreedAt}::timestamptz is null then state = 'asked' else (state in ('asked', 'outside', 'waiting') or next_try_at is not null) and agreed_at = ${choice.agreedAt}::timestamptz end`
}

/** What a file that only its person has came of stays with it. */
export async function deleteAllOf(tx: OrgTx, userId: string, connectionId: string): Promise<void> {
  await tx.named('knowledge.meetings.forget_choices')`delete from meeting_choices where org_id = ${tx.orgId} and user_id = ${userId} and connection_id = ${connectionId}`
  await tx.named('knowledge.meetings.forget_arrivals')`
    delete from meeting_arrivals where org_id = ${tx.orgId} and user_id = ${userId} and connection_id = ${connectionId} and not (state = 'taken' and is_private and file_id is not null)`
}

// ── what became of each meeting ──────────────────────────────────────────────

export interface ArrivalRow {
  id: string
  projectId: string
  connectionId: string
  externalId: string
  ref: string
  url: string | null
  name: string
  seriesKey: string | null
  series: string | null
  startedAt: Date
  endedAt: Date
  outsideCount: number | null
  outsideNames: string[]
  state: ArrivingMeetingState
  reason: string | null
  isPrivate: boolean
  agreedAt: Date | null
  outsideAgreedAt: Date | null
  fileId: string | null
  foundAt: Date
}

/** The project's meeting that this one is: gone once its file was deleted here. */
const IN_PROJECT = (tx: OrgTx) => tx.fragment`knowledge_sources s join knowledge_meetings k on k.org_id = s.org_id and k.source_id = s.id and k.external_id = a.external_id
  where s.org_id = a.org_id and s.connection_id = a.connection_id and s.project_id = a.project_id`
/** Of one that was taken: it is here, or on its way. */
const IS_HERE = (tx: OrgTx) => tx.fragment`case when a.is_private then exists (select 1 from knowledge_files f where f.org_id = a.org_id and f.id = a.file_id and f.status <> 'deleted') else exists (select 1 from ${IN_PROJECT(tx)}) end`
/** The file of one that came to the project is its source's. */
const ARRIVAL = (tx: OrgTx) => tx.fragment`a.id, a.project_id as "projectId", a.connection_id as "connectionId", a.external_id as "externalId", a.ref, a.url, a.name, a.series_key as "seriesKey", a.series,
  a.started_at as "startedAt", a.ended_at as "endedAt", a.outside_count as "outsideCount", a.outside_names as "outsideNames", a.state, a.reason, a.is_private as "isPrivate",
  a.agreed_at as "agreedAt", a.outside_agreed_at as "outsideAgreedAt", a.found_at as "foundAt",
  (select f.id from knowledge_files f where a.state = 'taken' and f.org_id = a.org_id and f.status <> 'deleted'
    and case when a.is_private then f.id = a.file_id else f.external_id = a.external_id and f.source_id in (select s.id from ${IN_PROJECT(tx)}) end limit 1) as "fileId"`

export async function insertArrival(tx: OrgTx, userId: string, a: Omit<ArrivalRow, 'id' | 'fileId'> & { nextTryAt: Date | null }): Promise<void> {
  await tx.named('knowledge.meetings.found')`
    insert into meeting_arrivals (id, org_id, project_id, connection_id, user_id, external_id, ref, url, name, series_key, series, started_at, ended_at, outside_count, outside_names, state, reason, is_private,
      agreed_at, outside_agreed_at, next_try_at, found_at, changed_at)
    values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${a.projectId}, ${a.connectionId}, ${userId}, ${a.externalId}, ${a.ref}, ${a.url}, ${a.name}, ${a.seriesKey}, ${a.series}, ${a.startedAt}, ${a.endedAt}, ${a.outsideCount},
      ${textArray(a.outsideNames)}::text[], ${a.state}, ${a.reason}, ${a.isPrivate}, ${a.agreedAt}, ${a.outsideAgreedAt}, ${a.nextTryAt}, ${a.foundAt}, ${a.foundAt})
    on conflict (org_id, user_id, connection_id, project_id, external_id) do nothing`
}

/** Those of the person at this place that are known already, `<project>/<meeting>`: each is found by every look of its day. */
export async function knownArrivals(tx: OrgTx, userId: string, connectionId: string, externalIds: readonly string[]): Promise<ReadonlySet<string>> {
  if (externalIds.length === 0) return new Set()
  const rows = await tx.named('knowledge.meetings.known')<{ key: string }>`
    select project_id || '/' || external_id as key from meeting_arrivals where org_id = ${tx.orgId} and user_id = ${userId} and connection_id = ${connectionId}
      and external_id in (select jsonb_array_elements_text(${{ ids: externalIds }}::jsonb -> 'ids'))`
  return new Set(rows.map((r) => r.key))
}

/** What comes for a project that is read only waits until that is opened again (RPL-9). */
const IS_OPEN = (tx: OrgTx) => tx.fragment`not exists (select 1 from spec_projects p where p.org_id = a.org_id and p.id = a.project_id and ${readOnlyRow(tx)})`

/** The meetings whose transcript is waited for and is to be asked for now; also of those that could not be had, when somebody there may have mended it (SWI-3). */
export async function waitingArrivals(tx: OrgTx, userId: string, connectionId: string, now: Date, limit: number): Promise<ArrivalRow[]> {
  return tx.named('knowledge.meetings.waiting')<ArrivalRow>`
    select ${ARRIVAL(tx)} from meeting_arrivals a where a.org_id = ${tx.orgId} and a.user_id = ${userId} and a.connection_id = ${connectionId} and a.state in ('waiting', 'refused') and a.next_try_at <= ${now} and ${IS_OPEN(tx)}
    order by a.next_try_at, a.ended_at, a.id limit ${limit}`
}

export async function lockArrival(tx: OrgTx, userId: string, id: string): Promise<ArrivalRow | null> {
  const [row] = await tx.named('knowledge.meetings.arrival')<ArrivalRow>`select ${ARRIVAL(tx)} from meeting_arrivals a where a.org_id = ${tx.orgId} and a.id = ${id} and a.user_id = ${userId} for update of a`
  return row ?? null
}

export type ArrivalChange = Partial<Pick<ArrivalRow, 'state' | 'isPrivate' | 'agreedAt' | 'outsideAgreedAt' | 'outsideCount' | 'outsideNames' | 'fileId'>> & { reason?: ArrivingMeetingRefusal | null; nextTryAt?: Date | null; readAt?: Date; at: Date }
export async function changeArrival(tx: OrgTx, row: ArrivalRow, set: ArrivalChange): Promise<void> {
  const state = set.state ?? row.state
  // who was in it is there for the person to decide, and for nobody afterwards
  const outsideNames = state === 'asked' || state === 'outside' || state === 'waiting' ? (set.outsideNames ?? row.outsideNames) : []
  await tx.named('knowledge.meetings.change')`
    update meeting_arrivals set state = ${state}, reason = ${set.reason ?? null}, is_private = ${set.isPrivate ?? row.isPrivate}, agreed_at = ${set.agreedAt ?? row.agreedAt}, outside_agreed_at = ${set.outsideAgreedAt ?? row.outsideAgreedAt},
      outside_count = ${set.outsideCount === undefined ? row.outsideCount : set.outsideCount}, outside_names = ${textArray(outsideNames)}::text[], file_id = coalesce(${set.fileId ?? null}::uuid, file_id),
      next_try_at = ${state === 'waiting' ? (set.nextTryAt ?? set.at) : state === 'refused' ? (set.nextTryAt ?? null) : null}, read_at = coalesce(${set.readAt ?? null}::timestamptz, read_at), changed_at = case when state = ${state} then changed_at else ${set.at}::timestamptz end
    where org_id = ${tx.orgId} and id = ${row.id}`
}

/** It was moved there, and comes as the meeting that it is now. */
export async function forgetArrival(tx: OrgTx, row: Pick<ArrivalRow, 'id'>): Promise<void> {
  await tx.named('knowledge.meetings.moved')`delete from meeting_arrivals where org_id = ${tx.orgId} and id = ${row.id}`
}

/** Meetings that the person's choices brought within 24 hours. */
export async function broughtToday(tx: OrgTx, userId: string, now: Date): Promise<number> {
  const [row] = await tx.named('knowledge.meetings.today')<{ n: number }>`
    select count(*)::int as n from meeting_arrivals where org_id = ${tx.orgId} and user_id = ${userId} and state = 'taken' and changed_at > ${new Date(now.getTime() - DAY_MS)}`
  return Number(row?.n ?? 0)
}

/** What nobody needs any more: a meeting that did not come, once it is too old to be found again; one nobody answered for, once its transcript is gone there. */
export async function forgetOld(tx: OrgTx, userId: string, connectionId: string, now: Date): Promise<void> {
  const [found, asked] = [new Date(now.getTime() - (L.lookBackDays + 2) * DAY_MS), new Date(now.getTime() - 30 * DAY_MS)]
  await tx.named('knowledge.meetings.forget_old')`
    delete from meeting_arrivals where org_id = ${tx.orgId} and user_id = ${userId} and connection_id = ${connectionId}
      and ((state in ('left', 'none', 'refused') and ended_at < ${found}) or (state in ('asked', 'outside') and ended_at < ${asked}))`
}

/** Files of the person's meetings in projects for which nobody was asked yet what they decided: those that are ready, and whether one is on its way. */
export async function toHaveRead(tx: OrgTx, userId: string, connectionId: string, limit: number): Promise<{ ready: ArrivalRow[]; coming: boolean }> {
  const rows = await tx.named('knowledge.meetings.to_read_out')<ArrivalRow & { status: string | null }>`
    select r.*, (select f.status from knowledge_files f where f.org_id = ${tx.orgId} and f.id = r."fileId") as status
    from (select ${ARRIVAL(tx)} from meeting_arrivals a where a.org_id = ${tx.orgId} and a.user_id = ${userId} and a.connection_id = ${connectionId} and a.state = 'taken' and not a.is_private and a.read_at is null and ${IS_OPEN(tx)} and ${IS_HERE(tx)}
      order by a.ended_at desc, a.id limit ${limit}) r`
  return { ready: rows.filter((r) => r.status === 'ready'), coming: rows.some((r) => r.status === null || r.status === 'uploading' || r.status === 'processing') }
}

export interface ShownArrivals {
  waiting: ArrivalRow[]
  recent: ArrivalRow[]
}
export async function shownArrivals(tx: OrgTx, userId: string, projectId: string): Promise<ShownArrivals> {
  const waiting = await tx.named('knowledge.meetings.shown_waiting')<ArrivalRow>`
    select ${ARRIVAL(tx)} from meeting_arrivals a where a.org_id = ${tx.orgId} and a.user_id = ${userId} and a.project_id = ${projectId} and a.state in ('asked', 'outside') order by a.ended_at, a.id limit ${L.waitingShown}`
  const recent = await tx.named('knowledge.meetings.shown_recent')<ArrivalRow>`
    select ${ARRIVAL(tx)} from meeting_arrivals a where a.org_id = ${tx.orgId} and a.user_id = ${userId} and a.project_id = ${projectId} and a.state not in ('asked', 'outside') and (a.state <> 'taken' or ${IS_HERE(tx)}) order by a.ended_at desc, a.id limit ${L.recentShown}`
  return { waiting, recent }
}

/** How many meetings each of these choices brought that are here, or on their way: by its series, or by the words. */
export async function broughtBy(tx: OrgTx, userId: string, projectId: string): Promise<ReadonlyMap<string, number>> {
  const rows = await tx.named('knowledge.meetings.brought_by')<{ id: string; n: number }>`
    select c.id, (select count(*)::int from meeting_arrivals a where a.org_id = c.org_id and a.user_id = c.user_id and a.connection_id = c.connection_id and a.project_id = c.project_id and a.state = 'taken' and ${IS_HERE(tx)}
      and case c.kind when 'series' then a.series_key = c.series_key
        when 'words' then strpos(lower(a.name), lower(c.name)) > 0 and not exists (select 1 from meeting_choices s where s.org_id = c.org_id and s.user_id = c.user_id and s.connection_id = c.connection_id and s.project_id = c.project_id and s.kind = 'series' and s.series_key = a.series_key)
        else not exists (select 1 from meeting_choices s where s.org_id = c.org_id and s.user_id = c.user_id and s.connection_id = c.connection_id and s.project_id = c.project_id
          and (s.series_key = a.series_key or (s.kind = 'words' and strpos(lower(a.name), lower(s.name)) > 0))) end) as n
    from meeting_choices c where c.org_id = ${tx.orgId} and c.user_id = ${userId} and c.project_id = ${projectId}`
  return new Map(rows.map((r) => [r.id, Number(r.n)]))
}

// ── places, for their person ─────────────────────────────────────────────────

export interface PlaceCounts {
  lookedAt: Date | null
  /** Why the last look did not work: a code. */
  problem: string | null
  choices: number
  files: number
}
/** Of each place: the person's own numbers, in every project. */
export async function countsOfPlaces(tx: OrgTx, userId: string): Promise<ReadonlyMap<string, PlaceCounts>> {
  const rows = await tx.named('knowledge.meetings.place_counts')<PlaceCounts & { id: string }>`
    select c.id, (select p.looked_at from connected_system_people p where p.org_id = c.org_id and p.connection_id = c.id and p.user_id = ${userId}) as "lookedAt",
      (select p.look_problem from connected_system_people p where p.org_id = c.org_id and p.connection_id = c.id and p.user_id = ${userId}) as problem,
      (select count(*)::int from meeting_choices m where m.org_id = c.org_id and m.connection_id = c.id and m.user_id = ${userId}) as choices,
      (select count(*)::int from (select ${ARRIVAL(tx)} from meeting_arrivals a where a.org_id = c.org_id and a.connection_id = c.id and a.user_id = ${userId} and a.state = 'taken') x where x."fileId" is not null) as files
    from knowledge_connections c where c.org_id = ${tx.orgId} and c.kind in ('teams_meetings', 'zoom_meetings', 'google_meet')`
  return new Map(rows.map(({ id, lookedAt, problem, choices, files }) => [id, { lookedAt, problem, choices: Number(choices), files: Number(files) }]))
}

/** The files that came of the person's choices at the place; `shared`: somebody else's choice brought it to the same project too. */
export async function filesOfPerson(tx: OrgTx, userId: string, connectionId: string): Promise<Array<{ fileId: string; projectId: string; externalId: string; isPrivate: boolean; shared: boolean }>> {
  return tx.openPrivateAreas(() => tx.named('knowledge.meetings.files_of')<{ fileId: string; projectId: string; externalId: string; isPrivate: boolean; shared: boolean }>`
    select x."fileId", x."projectId", x."externalId", x."isPrivate",
      not x."isPrivate" and exists (select 1 from meeting_arrivals o where o.org_id = ${tx.orgId} and o.project_id = x."projectId" and o.external_id = x."externalId" and o.connection_id = ${connectionId} and o.user_id <> ${userId} and o.state = 'taken' and not o.is_private) as shared
    from (select ${ARRIVAL(tx)} from meeting_arrivals a where a.org_id = ${tx.orgId} and a.user_id = ${userId} and a.connection_id = ${connectionId} and a.state = 'taken') x where x."fileId" is not null order by x."endedAt", x.id`)
}

// ── what a project's source is to read ───────────────────────────────────────

export interface MeetingToRead {
  id: string
  externalId: string
  ref: string
  url: string | null
  viaUser: string | null
  name: string
  series: string | null
  startedAt: Date
  endedAt: Date
  broughtAt: Date
}

export interface NewMeeting extends Omit<MeetingToRead, 'id' | 'viaUser'> {
  viaUser: string
  seriesKey: string | null
  followUntil: Date
  agreedAt: Date
  outsideKnew: boolean
}

/** Puts the meeting among those of the source; whether it was not there. Its folder is the one of its series, whatever that is called now. */
export async function bringMeeting(tx: OrgTx, sourceId: string, m: NewMeeting): Promise<boolean> {
  const rows = await tx.named('knowledge.meetings.bring')`
    insert into knowledge_meetings (id, org_id, source_id, external_id, ref, url, via_user, name, series_key, series, started_at, ended_at, follow_until, agreed_by, agreed_at, outside_knew, brought_at)
    values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${sourceId}, ${m.externalId}, ${m.ref}, ${m.url}, ${m.viaUser}, ${m.name}, ${m.seriesKey},
      coalesce((select k.series from knowledge_meetings k where k.org_id = ${tx.orgId} and k.source_id = ${sourceId} and k.series_key = ${m.seriesKey}::text and k.series is not null order by k.id limit 1), ${m.series}::text),
      ${m.startedAt}, ${m.endedAt}, ${m.followUntil}, ${m.viaUser}, ${m.agreedAt}, ${m.outsideKnew}, ${m.broughtAt})
    on conflict (org_id, source_id, external_id) do nothing returning id`
  return rows.length > 0
}

/** The next meetings for the run: those that are due, or every one that is still followed. The ones it read already count when it asks for the same page once more. */
export async function meetingsToRead(tx: OrgTx, sourceId: string, of: { runId: string; after: string | null; whole: boolean; now: Date; limit: number }): Promise<MeetingToRead[]> {
  return tx.named('knowledge.meetings.to_read')<MeetingToRead>`
    select id, external_id as "externalId", ref, url, via_user as "viaUser", name, series, started_at as "startedAt", ended_at as "endedAt", brought_at as "broughtAt" from knowledge_meetings
    where org_id = ${tx.orgId} and source_id = ${sourceId} and (${of.after}::uuid is null or id > ${of.after}::uuid) and ((${of.whole} and follow_until > ${of.now}) or due or looked_in = ${of.runId}::uuid)
    order by id limit ${of.limit}`
}

/**
 * The folder of each meeting, by the names on the way to it: where its file is, or else the newest file of its series, so that people may
 * give the folder another name and place. A meeting that is not in the answer is the first of its kind.
 */
export async function foldersNow(tx: OrgTx, sourceId: string, ids: readonly string[]): Promise<ReadonlyMap<string, string[]>> {
  if (ids.length === 0) return new Map()
  const rows = await tx.readFilesAs('platform', () => tx.named('knowledge.meetings.folders')<{ id: string; names: string[] }>`
    with recursive at as materialized (
      select a.id, near.folder_id from knowledge_meetings a cross join lateral (
        select f.folder_id from knowledge_meetings m join knowledge_files f on f.org_id = m.org_id and f.source_id = m.source_id and f.external_id = m.external_id and f.status <> 'deleted'
        where m.org_id = a.org_id and m.source_id = a.source_id and (m.id = a.id or m.series_key is not distinct from a.series_key)
        order by m.id = a.id desc, m.started_at desc, m.id desc limit 1) near
      where a.org_id = ${tx.orgId} and a.source_id = ${sourceId} and a.id = any(${textArray(ids)}::uuid[])
    ), up as (
      select at.id, k.parent_id, array[k.name] as names from at join knowledge_folders k on k.org_id = ${tx.orgId} and k.id = at.folder_id
      union all
      select up.id, k.parent_id, k.name || up.names from up join knowledge_folders k on k.org_id = ${tx.orgId} and k.id = up.parent_id
    )
    select at.id, coalesce(up.names, '{}') as names from at left join up on up.id = at.id and up.parent_id is null`)
  return new Map(rows.map((r) => [r.id, r.names]))
}

export async function meetingToRead(tx: OrgTx, sourceId: string, externalId: string): Promise<MeetingToRead | null> {
  const [row] = await tx.named('knowledge.meetings.one')<MeetingToRead>`
    select id, external_id as "externalId", ref, url, via_user as "viaUser", name, series, started_at as "startedAt", ended_at as "endedAt", brought_at as "broughtAt" from knowledge_meetings
    where org_id = ${tx.orgId} and source_id = ${sourceId} and external_id = ${externalId}`
  return row ?? null
}

export async function meetingsRead(tx: OrgTx, sourceId: string, runId: string, ids: readonly string[]): Promise<void> {
  await tx.named('knowledge.meetings.read')`update knowledge_meetings set due = false, looked_in = ${runId} where org_id = ${tx.orgId} and source_id = ${sourceId} and id = any(${textArray(ids)}::uuid[])`
}

export async function anyMeetingDue(tx: OrgTx, sourceId: string): Promise<boolean> {
  const [row] = await tx.named('knowledge.meetings.due')`select 1 from knowledge_meetings where org_id = ${tx.orgId} and source_id = ${sourceId} and due limit 1`
  return row !== undefined
}

/** Whose accounts can read the meeting now: the one it came with first, then the others of the project whose choices brought it too. `waitsUntil`: the place asked for time there. */
export async function accountsFor(tx: OrgTx, sourceId: string, meeting: Pick<MeetingToRead, 'externalId' | 'viaUser'>): Promise<Array<{ userId: string; waitsUntil: Date | null }>> {
  const rows = await tx.openPrivateAreas(() => tx.named('knowledge.meetings.accounts')<{ userId: string; waitsUntil: Date | null }>`
    select p.user_id::text as "userId", case when p.look_problem = 'too_many_requests' then p.next_look_at end as "waitsUntil" from knowledge_sources s join connected_system_people p on p.org_id = s.org_id and p.connection_id = s.connection_id and p.tokens_encrypted is not null
    where s.org_id = ${tx.orgId} and s.id = ${sourceId} and (p.user_id = ${meeting.viaUser}::uuid or exists (select 1 from meeting_arrivals a
      where a.org_id = s.org_id and a.user_id = p.user_id and a.connection_id = s.connection_id and a.project_id = s.project_id and a.external_id = ${meeting.externalId} and a.state = 'taken' and not a.is_private))
    order by p.user_id = ${meeting.viaUser}::uuid desc nulls last, p.user_id limit 5`)
  return [...rows]
}

/** Meetings that are gone and of which no file came. One with a file goes with it (`forgetMeeting`). */
export async function forgetMeetingsWithoutFile(tx: OrgTx, sourceId: string, externalIds: readonly string[]): Promise<void> {
  if (externalIds.length === 0) return
  await tx.readFilesAs('platform', () => tx.named('knowledge.meetings.without_file')`
    delete from knowledge_meetings m where m.org_id = ${tx.orgId} and m.source_id = ${sourceId} and m.external_id in (select jsonb_array_elements_text(${{ ids: externalIds }}::jsonb -> 'ids'))
      and not exists (select 1 from knowledge_files f where f.org_id = m.org_id and f.source_id = m.source_id and f.external_id = m.external_id and f.status <> 'deleted')`)
}

/**
 * The file is deleted here: its meeting is not read any more, and what the lists of its people keep of it is that it came, so that it does not
 * come again, without its name. Before the file forgets its source.
 */
export async function forgetMeeting(tx: OrgTx, fileId: string): Promise<void> {
  await tx.openPrivateAreas(() => tx.named('knowledge.meetings.forget_names')`
    update meeting_arrivals a set name = '-', series = null, url = null, outside_names = '{}' from knowledge_files f left join knowledge_sources s on s.org_id = f.org_id and s.id = f.source_id
    where f.id = ${fileId} and f.org_id = ${tx.orgId} and a.org_id = f.org_id
      and (a.file_id = f.id or not a.is_private and a.state = 'taken' and a.connection_id = s.connection_id and a.project_id = s.project_id and a.external_id = f.external_id)`)
  await tx.readFilesAs('platform', () => tx.named('knowledge.meetings.forget')`
    delete from knowledge_meetings m using knowledge_files f where f.id = ${fileId} and f.org_id = ${tx.orgId} and m.org_id = f.org_id and m.source_id = f.source_id and m.external_id = f.external_id`)
}

/** The sources lost their connection: nobody reads there any more. Whose word it was stays at the files that stay. */
export async function endFollowing(tx: OrgTx, sourceIds: readonly string[]): Promise<void> {
  await tx.named('knowledge.meetings.end_following')`
    update knowledge_meetings set due = false, follow_until = null where org_id = ${tx.orgId} and source_id = any(${textArray(sourceIds)}::uuid[])`
}

// ── at a file ────────────────────────────────────────────────────────────────

/** What `meetingJson` needs, as one column of a query of the files `f`. */
export const MEETING_COLUMN = (tx: OrgTx) => tx.fragment`
  (select m from (
    select jsonb_build_object('kind', s.kind, 'startedAt', k.started_at, 'endedAt', k.ended_at, 'agreedBy', k.agreed_by, 'agreedAt', k.agreed_at, 'outsideKnew', k.outside_knew) as m
      from knowledge_meetings k join knowledge_sources s on s.org_id = k.org_id and s.id = k.source_id where k.org_id = f.org_id and k.source_id = f.source_id and k.external_id = f.external_id
    union all
    select jsonb_build_object('kind', c.kind, 'startedAt', a.started_at, 'endedAt', a.ended_at, 'agreedBy', a.user_id, 'agreedAt', a.agreed_at, 'outsideKnew', a.outside_agreed_at is not null and a.outside_count is distinct from 0)
      from meeting_arrivals a join knowledge_connections c on c.org_id = a.org_id and c.id = a.connection_id where a.org_id = f.org_id and a.file_id = f.id and a.agreed_at is not null
  ) of_file limit 1) as meeting`

export interface MeetingColumn {
  meeting: { kind: MeetingConnectionKind; startedAt: string; endedAt: string; agreedBy: string | null; agreedAt: string; outsideKnew: boolean } | null
}

export function meetingJson({ meeting: m }: MeetingColumn): KnowledgeFileMeeting | null {
  return m && { ...m, startedAt: new Date(m.startedAt).toISOString(), endedAt: new Date(m.endedAt).toISOString(), agreedAt: new Date(m.agreedAt).toISOString() }
}
