/** ONE-3 (#2443): matches of the company map and what came out, in the database of the platform (migration 0781_company_matches.sql says what the rows mean). */
import type { Lessons, MatchNumbers } from '@nexgile/data-across/match'
import type { OrgTx, SqlFragment, Tx } from '@nexgile/db'
import { nextCronTime } from '@nexgile/shared/automations/cron-next'
import { isOpenOrg } from '../../authz/halted.ts'
import { textArray } from '../../modules/directory/store.ts'
import type { Before, MatchOf, Step } from './run.ts'
import type { NoMatchReason } from './why.ts'

const json = (value: unknown): string => JSON.stringify(value)

/** Counts alone. */
export type Numbers = Omit<MatchNumbers, 'ms' | 'compared'> & { ms: number }
/** Since the match before: records that came or changed on each side (null: nobody can say), and pairs that are not there any more. */
export interface News { from: number | null; to: number | null; gone: number }

export type RunState = 'waiting' | 'done' | 'failed' | 'stopped'
export interface RunRow {
  id: string
  entryId: string
  gist: string
  from: string
  to: string
  why: 'person' | 'night'
  person: { id: string | null; name: string | null }
  state: RunState
  step: Step | null
  kind: 'all' | 'new' | 'nothing' | null
  numbers: Numbers | null
  news: News | null
  /** `stopped`: a person did it. */
  reason: NoMatchReason | 'no_right' | 'no_entry' | 'stopped' | 'lost' | null
  details: Record<string, string | number> | null
  tries: number
  heldBy: string | null
  heldUntil: Date | null
  nextTryAt: Date | null
  createdAt: Date
  begunAt: Date | null
  endedAt: Date | null
}
const runColumns = (tx: OrgTx): SqlFragment => tx.fragment`
  r.id, r.entry_id as "entryId", r.gist, r.from_connection_id as "from", r.to_connection_id as "to", r.why, jsonb_build_object('id', r.person_id, 'name', (select u.display_name from users u where u.id = r.person_id)) as person, r.state, r.step, r.kind,
  r.numbers, r.news, r.reason, r.details, r.tries, r.held_by as "heldBy", r.held_until as "heldUntil", r.next_try_at as "nextTryAt", r.created_at as "createdAt", r.begun_at as "begunAt", r.ended_at as "endedAt"`

export async function runById(tx: OrgTx, id: string, { lock = false } = {}): Promise<RunRow | null> {
  if (lock) await tx.named('company_map.match_run_lock')`select 1 from company_match_runs where org_id = ${tx.orgId} and id = ${id} for update`
  const [row] = await tx.named('company_map.match_run')<RunRow>`select ${runColumns(tx)} from company_match_runs r where r.org_id = ${tx.orgId} and r.id = ${id}`
  return row ? { ...row } : null
}
/** The newest first. */
export async function runsOf(tx: OrgTx, entryId: string, limit: number): Promise<RunRow[]> {
  const rows = await tx.named('company_map.match_runs')<RunRow>`select ${runColumns(tx)} from company_match_runs r where r.org_id = ${tx.orgId} and r.entry_id = ${entryId} order by r.id desc limit ${limit}`
  return rows.map((row) => ({ ...row }))
}

export interface NewRun {
  entryId: string
  match: MatchOf
  gist: string
  why: 'person' | 'night'
  personId: string
  at: Date
}
/** Null: one of this match is on its way already. */
export async function insertRun(tx: OrgTx, { entryId, match, gist, why, personId, at }: NewRun): Promise<string | null> {
  const id = Bun.randomUUIDv7()
  const rows = await tx.named('company_map.match_run_in')`
    insert into company_match_runs (org_id, id, entry_id, gist, from_connection_id, to_connection_id, why, person_id, state, next_try_at, created_at)
    values (${tx.orgId}, ${id}, ${entryId}, ${gist}, ${match.from.connectionId}, ${match.to.connectionId}, ${why}, ${personId}, 'waiting', ${at}, ${at})
    on conflict (org_id, entry_id) where state = 'waiting' do nothing returning 1`
  return rows.length > 0 ? id : null
}
export async function waitingRunOf(tx: OrgTx, entryId: string): Promise<RunRow | null> {
  const [row] = await tx.named('company_map.match_run_waiting')<RunRow>`select ${runColumns(tx)} from company_match_runs r where r.org_id = ${tx.orgId} and r.entry_id = ${entryId} and r.state = 'waiting'`
  return row ? { ...row } : null
}

export async function holdRun(tx: OrgTx, id: string, by: string, until: Date, at: Date): Promise<void> {
  await tx.named('company_map.match_hold')`
    update company_match_runs set held_by = ${by}, held_until = ${until}, tries = tries + 1, begun_at = coalesce(begun_at, ${at}) where org_id = ${tx.orgId} and id = ${id}`
}
/** False: somebody else has it now, or stopped it, and the work ends. */
export async function goesOn(tx: OrgTx, id: string, by: string, until: Date, step: Step | null): Promise<boolean> {
  const rows = await tx.named('company_map.match_goes_on')`
    update company_match_runs set held_until = ${until}, step = coalesce(${step === null ? null : json(step)}::text::jsonb, step) where org_id = ${tx.orgId} and id = ${id} and state = 'waiting' and held_by = ${by} returning 1`
  return rows.length > 0
}
export async function runWaits(tx: OrgTx, id: string, { next, reason, details }: { next: Date; reason: RunRow['reason']; details: object }): Promise<void> {
  await tx.named('company_map.match_waits')`
    update company_match_runs set held_by = null, held_until = null, step = null, next_try_at = ${next}, reason = ${reason}, details = ${json(details)}::text::jsonb where org_id = ${tx.orgId} and id = ${id}`
}
export type RunEnd = { state: 'done'; kind: NonNullable<RunRow['kind']>; numbers: Numbers; news: News | null } | { state: 'failed' | 'stopped'; reason: RunRow['reason']; details: object }
export async function runEnds(tx: OrgTx, id: string, to: RunEnd, at: Date): Promise<void> {
  const [kind, numbers, news, reason, details] = to.state === 'done' ? [to.kind, json(to.numbers), to.news && json(to.news), null, null] : [null, null, null, to.reason, json(to.details)]
  await tx.named('company_map.match_ends')`
    update company_match_runs set state = ${to.state}, kind = ${kind}, numbers = ${numbers}::text::jsonb, news = ${news}::text::jsonb, reason = ${reason}, details = ${details}::text::jsonb,
      step = null, held_by = null, held_until = null, next_try_at = null, ended_at = ${at} where org_id = ${tx.orgId} and id = ${id}`
}

// ── kept pairs ───────────────────────────────────────────────────────────────

export interface KeepRow {
  entryId: string
  gist: string
  from: string
  to: string
  person: { id: string; name: string | null }
  since: Date
  /** `no_right`: the person may not ask both sources any more. `entry`: the match does not count in the map any more. No pair is kept then. */
  paused: 'no_right' | 'entry' | null
  before: Before | null
  numbers: Numbers | null
  matchedAt: Date | null
  fullAt: Date | null
  nextAt: Date | null
  /** What the answers of people have taught (ONE-4), when, and how many answers came since. */
  lessons: Lessons | null
  taughtAt: Date | null
  answersSince: number
}
export async function keepOf(tx: OrgTx, entryId: string, { lock = false } = {}): Promise<KeepRow | null> {
  if (lock) await tx.named('company_map.match_keep_lock')`select 1 from company_match_keeps where org_id = ${tx.orgId} and entry_id = ${entryId} for update`
  const [row] = await tx.named('company_map.match_keep')<KeepRow>`
    select k.entry_id as "entryId", k.gist, k.from_connection_id as "from", k.to_connection_id as "to", jsonb_build_object('id', k.person_id, 'name', (select u.display_name from users u where u.id = k.person_id)) as person, k.since, k.paused,
      k.before, k.numbers, k.matched_at as "matchedAt", k.full_at as "fullAt", k.next_at as "nextAt",
      k.lessons, k.taught_at as "taughtAt", k.answers_since as "answersSince" from company_match_keeps k where k.org_id = ${tx.orgId} and k.entry_id = ${entryId}`
  return row ? { ...row } : null
}
/** Switched on by this person. Nothing is found yet, so the next match reads everything. What people taught before stays, as their answers do. When the keeping ended with its person, the next answer teaches anew what all of them say. */
export async function putKeep(tx: OrgTx, { entryId, match, gist, personId, at, nextAt }: Omit<NewRun, 'why'> & { nextAt: Date }): Promise<void> {
  const was = await keepOf(tx, entryId)
  await dropKeep(tx, entryId)
  await tx.named('company_map.match_keep_in')`
    insert into company_match_keeps (org_id, entry_id, gist, from_connection_id, to_connection_id, person_id, since, next_at, lessons, taught_at, answers_since)
    values (${tx.orgId}, ${entryId}, ${gist}, ${match.from.connectionId}, ${match.to.connectionId}, ${personId}, ${at}, ${nextAt}, ${was?.lessons ? json(was.lessons) : null}::text::jsonb, ${was?.taughtAt ?? null}, ${was?.answersSince ?? tx.fragment`(select count(*)::int from company_match_answers where org_id = ${tx.orgId} and entry_id = ${entryId})`})`
}
/** With all its pairs. */
export const dropKeep = async (tx: OrgTx, entryId: string): Promise<boolean> =>
  (await tx.named('company_map.match_keep_out')`delete from company_match_keeps where org_id = ${tx.orgId} and entry_id = ${entryId} returning 1`).length > 0

/** What a match of the kept pairs left for the next one. `readAll`: when everything was read last, null: the next one reads everything, and nothing: as it was. */
export async function keepFound(tx: OrgTx, entryId: string, to: { gist: string; match: MatchOf; before: Before; numbers: Numbers; at: Date; readAll?: Date | null }): Promise<void> {
  await tx.named('company_map.match_keep_found')`
    update company_match_keeps set gist = ${to.gist}, from_connection_id = ${to.match.from.connectionId}, to_connection_id = ${to.match.to.connectionId}, before = ${json(to.before)}::text::jsonb, numbers = ${json(to.numbers)}::text::jsonb,
      matched_at = ${to.at}, full_at = ${to.readAll === undefined ? tx.fragment`full_at` : to.readAll} where org_id = ${tx.orgId} and entry_id = ${entryId}`
}
export const pauseKeep = (tx: OrgTx, entryId: string, why: 'no_right' | 'entry') => tx.named('company_map.match_keep_paused')`
  update company_match_keeps set paused = ${why}, next_at = null, before = null, numbers = null, matched_at = null, full_at = null where org_id = ${tx.orgId} and entry_id = ${entryId}`
/** What an answer changes at once: the numbers, how many answers there are since the last lesson, and with `lessons` what was learned. The next night reads everything, because a record may have another partner now. */
export async function keepAnswered(tx: OrgTx, entryId: string, to: { numbers: Numbers; answersSince: number; lessons?: Lessons; at: Date; readsAll: boolean }): Promise<void> {
  await tx.named('company_map.match_keep_answered')`
    update company_match_keeps set numbers = ${json(to.numbers)}::text::jsonb, answers_since = ${to.answersSince}, full_at = ${to.readsAll ? null : tx.fragment`full_at`}
      ${to.lessons ? tx.fragment`, lessons = ${json(to.lessons)}::text::jsonb, taught_at = ${to.at}` : tx.fragment``} where org_id = ${tx.orgId} and entry_id = ${entryId}`
}
export const setNext = (tx: OrgTx, entryId: string, next: Date) => tx.named('company_map.match_keep_next')`update company_match_keeps set next_at = ${next} where org_id = ${tx.orgId} and entry_id = ${entryId} and paused is null`

/** Between one and five at night where the organisation is, each match at a minute of its own, so that not all of them ask at once. */
export async function nextNight(tx: OrgTx, entryId: string, from: Date): Promise<Date> {
  const [org] = await tx.named('company_map.match_zone')<{ zone: string }>`select coalesce(settings->>'timeZone', 'UTC') as zone from organizations where id = ${tx.orgId}`
  const minute = Number(Bun.hash.crc32(`${tx.orgId}:${entryId}`) % 240)
  const next = nextCronTime(`${minute % 60} ${1 + Math.floor(minute / 60)} * * *`, org?.zone ?? 'UTC', from)
  if (!next) throw new Error('There is no next night.')
  return next
}

// ── for the clock ────────────────────────────────────────────────────────────

export interface Due { orgId: string; id: string }
export const organisationsWithMatches = async (tx: Tx): Promise<string[]> =>
  (await tx.named('company_map.match_orgs')<{ id: string }>`
    select id from (select org_id as id from company_match_keeps where next_at is not null union select org_id from company_match_runs where state = 'waiting') o where ${isOpenOrg(tx, tx.fragment`o.id`)}`).map(({ id }) => id)
/** Those whose night has come, and with `isGone` those whose match does not count in the map any more: nobody waits for the night to forget their pairs. */
export const dueKeeps = async (tx: Tx, orgIds: readonly string[], at: Date, limit: number): Promise<Array<Due & { isGone: boolean }>> =>
  [...(await tx.named('company_map.match_due')<Due & { isGone: boolean }>`
    select k.org_id as "orgId", k.entry_id as id, k.next_at > ${at} as "isGone" from company_match_keeps k
    where k.next_at is not null and k.org_id = any(${textArray(orgIds)}::uuid[])
      and (k.next_at <= ${at} or exists (select 1 from company_map_entries e where e.org_id = k.org_id and e.kind = 'match' and e.entry_id = k.entry_id and not e.counts))
    order by k.next_at limit ${limit}`)]
export const waitingRuns = async (tx: Tx, orgIds: readonly string[], at: Date, limit: number): Promise<Due[]> =>
  [...(await tx.named('company_map.match_waiting')<Due>`
    select org_id as "orgId", id from company_match_runs where state = 'waiting' and next_try_at <= ${at} and (held_until is null or held_until < ${at}) and org_id = any(${textArray(orgIds)}::uuid[]) order by next_try_at limit ${limit}`)]
export async function dropOldRuns(tx: Tx, before: Date, limit: number): Promise<number> {
  return (await tx.named('company_map.match_runs_old')`delete from company_match_runs where (org_id, id) in (select org_id, id from company_match_runs where ended_at < ${before} limit ${limit}) returning 1`).length
}
/**
 * What people said about the pairs of a match that is gone from the map, and that the pairs were kept: as long as its last run is remembered, a match that comes back has its answers again.
 * Then nobody could open or forget them any more.
 */
export async function dropLeftAnswers(tx: Tx, before: Date, limit: number): Promise<number> {
  const answers = await tx.named('company_map.match_answers_gone')`
    delete from company_match_answers where (org_id, id) in (select a.org_id, a.id from company_match_answers a where a.answered_at < ${before}
      and not exists (select 1 from company_map_entries e where e.org_id = a.org_id and e.kind = 'match' and e.entry_id = a.entry_id and e.counts)
      and not exists (select 1 from company_match_runs r where r.org_id = a.org_id and r.entry_id = a.entry_id) limit ${limit}) returning 1`
  const keeps = await tx.named('company_map.match_keeps_gone')`
    delete from company_match_keeps where (org_id, entry_id) in (select k.org_id, k.entry_id from company_match_keeps k where k.paused = 'entry' and k.since < ${before}
      and not exists (select 1 from company_map_entries e where e.org_id = k.org_id and e.kind = 'match' and e.entry_id = k.entry_id and e.counts)
      and not exists (select 1 from company_match_runs r where r.org_id = k.org_id and r.entry_id = k.entry_id) limit ${limit}) returning 1`
  return answers.length + keeps.length
}
