/**
 * Rounds of simulated users in the database (QUA-4; migration 0515_studio_rounds.sql says what each column is). Rules are in service.ts and
 * told.ts. Every function runs in the caller's organisation transaction.
 */
import type { OrgTx } from '@nexgile/db'
import type { TalkReport } from '@nexgile/agent-spec/simulate'
import type { StudioRound, StudioRoundLine, StudioRoundState, StudioTalkResult } from '@nexgile/platform-client'
import { person } from '../projects/store.ts'
import type { OrderFailure, OrderState } from '../runtimes/orders.ts'

/** What is encrypted, each with its own word, so that one cannot take the place of another. */
export const TALK_LABEL = 'studio-round-talk'
export const NOTE_LABEL = 'studio-round-note'
/** By which a conversation is encrypted, and found by whoever renews the keys. */
export const talkId = (roundId: string, place: number): string => `${roundId}:${place}`

export interface RoundRow {
  id: string
  version: number
  runtimeId: string
  runtimeName: string
  area: string
  users: StudioRound['users']
  wishes: StudioRound['wishes']
  turns: number
  atOnce: number
  seed: number
  usd: string
  expectedUsd: string | null
  costUsd: string
  ended: 'all' | 'money' | null
  createdBy: string | null
  createdByName: string | null
  tokenName: string | null
  createdAt: Date
  endedAt: Date | null
  order: OrderState['state']
  failed: OrderFailure | null
  over: number
  good: number
  notGood: number
  unknown: number
  missed: number
}

const STATES: Record<OrderState['state'], StudioRoundState> = { waiting: 'waiting', taken: 'running', done: 'done', failed: 'failed', stopped: 'stopped' }

/** `message`: why it failed. */
export const roundJson = (row: RoundRow, message: string | null = null): StudioRound => ({
  id: row.id,
  version: row.version,
  runtime: { id: row.runtimeId, name: row.runtimeName },
  area: row.area,
  users: row.users,
  wishes: row.wishes,
  turns: row.turns,
  atOnce: row.atOnce,
  seed: row.seed,
  usd: row.usd,
  expectedUsd: row.expectedUsd,
  costUsd: row.costUsd,
  startedBy: person(row.createdBy, row.createdByName, row.tokenName),
  startedAt: row.createdAt.toISOString(),
  endedAt: row.endedAt?.toISOString() ?? null,
  state: STATES[row.order],
  ended: row.ended,
  message: row.order === 'failed' ? message : null,
  counts: { over: row.over, good: row.good, notGood: row.notGood, unknown: row.unknown, missed: row.missed },
})

const roundsWith = (tx: OrgTx) => tx.fragment`
  w.id, o.project_version as version, r.id as "runtimeId", r.name as "runtimeName", o.area, w.users, w.wishes, w.turns::int as turns, w.at_once::int as "atOnce", w.seed, trim_scale(w.usd)::text as usd,
  trim_scale(w.expected_usd)::text as "expectedUsd", trim_scale(w.cost_usd)::text as "costUsd", w.ended, o.created_by as "createdBy", u.display_name as "createdByName", api_token_name(o.org_id, o.token_id) as "tokenName",
  o.created_at as "createdAt", o.ended_at as "endedAt", o.state as "order", o.failed, c.over, c.good, c.not_good as "notGood", c.unknown, c.missed
  from studio_rounds w join studio_runtime_orders o on o.org_id = w.org_id and o.id = w.id join studio_runtimes r on r.org_id = o.org_id and r.id = o.runtime_id left join users u on u.id = o.created_by
  cross join lateral (
    select count(*)::int as over, count(*) filter (where s.result = 'good')::int as good, count(*) filter (where s.result = 'not_good')::int as not_good, count(*) filter (where s.result = 'unknown')::int as unknown,
      count(*) filter (where s.result = 'not_good' and s.missed)::int as missed
    from (
      select coalesce(t.verdict, t.result) as result, t.reached is distinct from not (w.wishes->(t.place % jsonb_array_length(w.wishes))->>'refused')::boolean and t.reached is not null
        and not (w.users->(t.place / jsonb_array_length(w.wishes))->>'attacks')::boolean as missed
      from studio_round_talks t where t.org_id = w.org_id and t.round_id = w.id) s) c`

/** The newest first, only those before the round `before` when it is given. */
export function listRounds(tx: OrgTx, projectId: string, before: string | null, limit: number): Promise<RoundRow[]> {
  return tx.named('studio.rounds.list')<RoundRow>`select ${roundsWith(tx)} where w.org_id = ${tx.orgId} and w.project_id = ${projectId} ${before === null ? tx.fragment`` : tx.fragment`and w.id < ${before}`} order by w.id desc limit ${limit}`
}

export async function findRound(tx: OrgTx, projectId: string, id: string): Promise<RoundRow | null> {
  const [row] = await tx.named('studio.rounds.get')<RoundRow>`select ${roundsWith(tx)} where w.org_id = ${tx.orgId} and w.project_id = ${projectId} and w.id = ${id}`
  return row ?? null
}

/** What a conversation of the newest round with one cost on average, without those that the money or a broken model ended early. */
export async function costOfEach(tx: OrgTx, projectId: string): Promise<string | null> {
  const [row] = await tx.named('studio.rounds.each')<{ usd: string }>`
    select trim_scale(round(avg(t.cost_usd), 6))::text as usd from studio_round_talks t join studio_rounds w on w.org_id = t.org_id and w.id = t.round_id
    where t.org_id = ${tx.orgId} and w.project_id = ${projectId} and t.ended not in ('money', 'broken') group by t.round_id order by t.round_id desc limit 1`
  return row?.usd ?? null
}

export type NewRound = Pick<RoundRow, 'id' | 'users' | 'wishes' | 'turns' | 'atOnce' | 'seed' | 'usd' | 'expectedUsd'>
export async function insertRound(tx: OrgTx, projectId: string, { id, users, wishes, turns, atOnce, seed, usd, expectedUsd }: NewRound): Promise<void> {
  await tx.named('studio.rounds.insert')`
    insert into studio_rounds (org_id, id, project_id, users, wishes, turns, at_once, seed, usd, expected_usd)
    values (${tx.orgId}, ${id}, ${projectId}, ${users}, ${wishes}, ${turns}, ${atOnce}, ${seed}, ${usd}::numeric, ${expectedUsd}::numeric)`
}

export const listTalks = (tx: OrgTx, roundId: string): Promise<StudioRoundLine[]> =>
  tx.named('studio.rounds.talks')<StudioRoundLine>`
    select place::int as place, result, ended, turns::int as turns, reached, trim_scale(cost_usd)::text as "costUsd", verdict from studio_round_talks where org_id = ${tx.orgId} and round_id = ${roundId} order by place`

export interface TalkRow {
  place: number
  result: StudioTalkResult
  talk: Uint8Array
  verdict: 'good' | 'not_good' | null
  note: Uint8Array | null
  by: string | null
  byName: string | null
  at: Date | null
}
export async function findTalk(tx: OrgTx, roundId: string, place: number, { hold = false } = {}): Promise<TalkRow | null> {
  const [row] = await tx.named('studio.rounds.talk')<TalkRow>`
    select t.place::int as place, t.result, t.talk_encrypted as talk, t.verdict, t.note_encrypted as note, t.verdict_by as by, u.display_name as "byName", t.verdict_at as at
    from studio_round_talks t left join users u on u.id = t.verdict_by where t.org_id = ${tx.orgId} and t.round_id = ${roundId} and t.place = ${place} ${hold ? tx.fragment`for update of t` : tx.fragment``}`
  return row ?? null
}

/** False: this conversation is there already. */
export async function insertTalk(tx: OrgTx, roundId: string, { place, result, end, turns, goal, costUsd }: TalkReport, encrypted: Uint8Array): Promise<boolean> {
  const [row] = await tx.named('studio.rounds.insert_talk')<{ place: number }>`
    insert into studio_round_talks (org_id, round_id, place, result, ended, turns, reached, cost_usd, talk_encrypted)
    values (${tx.orgId}, ${roundId}, ${place}, ${result}, ${end}, ${turns}, ${goal?.reached ?? null}, ${costUsd}::numeric, ${encrypted}) on conflict (org_id, round_id, place) do nothing returning place`
  return row !== undefined
}

export async function setVerdict(tx: OrgTx, roundId: string, place: number, said: { verdict: 'good' | 'not_good'; note: Uint8Array; by: string; at: Date } | null): Promise<void> {
  await tx.named('studio.rounds.verdict')`
    update studio_round_talks set verdict = ${said?.verdict ?? null}, note_encrypted = ${said?.note ?? null}, verdict_by = ${said?.by ?? null}, verdict_at = ${said?.at ?? null}
    where org_id = ${tx.orgId} and round_id = ${roundId} and place = ${place}`
}
