/**
 * The trials in the database (HST-1; migration 0521_studio_trials.sql says what each column is). What happens to one is steps.ts, what people do
 * service.ts.
 *
 * One program at a time works on a trial: it takes it for a minute (`claimTrial`), says again and again that it is still there, and each of its
 * changes holds only while the trial is its own and still in the state that it read. Else `Moved` is thrown, and it reads again.
 */
import type { Db, OrgTx, Tx } from '@nexgile/db'
import { textList, uuidList } from '../lists.ts'
import type { StudioTrialEnd, StudioTrialPart, StudioTrialProblem, StudioTrialState } from '@nexgile/platform-client'

const HELD_MS = 60_000
/** A model that did not answer in this time does not answer any more, and its call counts as if it had cost the most. */
export const CALL_MS = 20 * 60_000

export interface TrialRow {
  id: string
  orgId: string
  label: string
  state: StudioTrialState
  place: string
  askedBy: string | null
  askedByName: string | null
  createdAt: Date
  endsAt: Date
  limitUsd: string
  spentUsd: string
  spaceAt: Date | null
  databaseAt: Date | null
  answersAt: Date | null
  connectedAt: Date | null
  readyAt: Date | null
  machineId: string | null
  machineRef: string | null
  machineUrl: string | null
  keys: Uint8Array | null
  runtimeId: string | null
  version: string | null
  stateAt: Date
  awakeSince: Date | null
  awakeSeconds: number
  lastUsedAt: Date | null
  tries: number
  problem: StudioTrialProblem | null
  toldAt: Date | null
  endedAt: Date | null
  endedWhy: StudioTrialEnd | null
  endedBy: string | null
  endedByName: string | null
  proof: TrialProof | null
}

/** Each part with the moment when the place said that it is not there any more. */
export type TrialProof = Partial<Record<StudioTrialPart, string>>

const trialsWith = (tx: Tx) => tx.fragment`
  t.id, t.org_id as "orgId", t.label, t.state, t.place, t.asked_by as "askedBy", a.display_name as "askedByName", t.created_at as "createdAt", t.ends_at as "endsAt", trim_scale(t.limit_usd)::text as "limitUsd",
  trim_scale(t.spent_usd + coalesce((select sum(c.usd) from studio_trial_calls c where c.org_id = t.org_id and c.trial_id = t.id), 0))::text as "spentUsd",
  t.space_at as "spaceAt", t.database_at as "databaseAt", t.answers_at as "answersAt", t.connected_at as "connectedAt", t.ready_at as "readyAt", t.machine_id as "machineId", t.machine_ref as "machineRef",
  t.machine_url as "machineUrl", t.keys_encrypted as keys, t.runtime_id as "runtimeId", t.runtime_version as version, t.state_at as "stateAt", t.awake_since as "awakeSince", t.awake_seconds::float8 as "awakeSeconds",
  t.last_used_at as "lastUsedAt", t.tries, t.problem, t.told_at as "toldAt", t.ended_at as "endedAt", t.ended_why as "endedWhy", t.ended_by as "endedBy", e.display_name as "endedByName", t.proof
  from studio_trials t left join users a on a.id = t.asked_by left join users e on e.id = t.ended_by`

// ── what people see and ask ──────────────────────────────────────────────────

/** The one of now, else the last one that ended. */
export async function findTrial(tx: OrgTx): Promise<TrialRow | null> {
  const [row] = await tx.named('studio.trials.get')<TrialRow>`select ${trialsWith(tx)} where t.org_id = ${tx.orgId} order by t.state = 'ended', t.created_at desc, t.id desc limit 1`
  return row ?? null
}

/** The one of now, held until the end of the transaction. */
export async function lockOpenTrial(tx: OrgTx): Promise<TrialRow | null> {
  const [held] = await tx.named('studio.trials.lock')<{ id: string }>`select id from studio_trials where org_id = ${tx.orgId} and state <> 'ended' for no key update`
  return held ? readTrial(tx, held.id) : null
}

/** `heldBy`: only while this program works on it. */
export async function readTrial(tx: OrgTx, id: string, heldBy: string | null = null): Promise<TrialRow | null> {
  const [row] = await tx.named('studio.trials.read')<TrialRow>`select ${trialsWith(tx)} where t.org_id = ${tx.orgId} and t.id = ${id} and (${heldBy}::uuid is null or t.held_by = ${heldBy})`
  return row ?? null
}

/** How many this organisation had that were ready once, and has now. */
export async function countOwnTrials(tx: OrgTx): Promise<number> {
  const [row] = await tx.named('studio.trials.count_own')<{ n: number }>`select count(*)::int as n from studio_trials where org_id = ${tx.orgId} and (ready_at is not null or state <> 'ended')`
  return row!.n
}

/** All that are there now. One new trial at a time in the whole installation, so that two cannot both be the last. */
export async function lockAndCountTrials(tx: OrgTx): Promise<number> {
  await tx.named('studio.trials.count_lock')`select pg_advisory_xact_lock(hashtextextended('studio-trials', 0))`
  const [row] = await tx.named('studio.trials.count')<{ n: number }>`select public.studio_trials_open() as n`
  return row!.n
}

export async function insertTrial(tx: OrgTx, trial: { id: string; label: string; place: string; askedBy: string | null; endsAt: Date; limitUsd: number; runtimeId: string }, at: Date): Promise<void> {
  await tx.named('studio.trials.insert')`
    insert into studio_trials (id, org_id, label, place, asked_by, created_at, ends_at, limit_usd, runtime_id, state_at, next_at)
    values (${trial.id}, ${tx.orgId}, ${trial.label}, ${trial.place}, ${trial.askedBy}, ${at}, ${trial.endsAt}, ${trial.limitUsd}, ${trial.runtimeId}, ${at}, ${at})`
}

/** Somebody asked for it: it is looked at at once, also while a program still works on what was before. False: it was in none of these states any more. */
export async function askState(tx: OrgTx, id: string, from: readonly StudioTrialState[], to: 'waking' | 'ending', at: Date, end: { why: StudioTrialEnd; by: string | null } | null = null): Promise<boolean> {
  const rows = await tx.named('studio.trials.ask')`
    update studio_trials set state = ${to}, state_at = ${at}, next_at = ${at}, tries = 0, problem = null, last_used_at = case when ${to} = 'waking' then ${at} else last_used_at end, ended_why = ${end?.why ?? null}, ended_by = ${end?.by ?? null}
    where org_id = ${tx.orgId} and id = ${id} and state = any(${textList(tx, from)}) returning 1`
  return rows.length > 0
}

// ── one program works on it ──────────────────────────────────────────────────

export class Moved extends Error {
  override readonly name = 'Moved'
}

/** The trial of this id, or the one that waits longest. Null: none is due, or another program works on it. */
export async function claimTrial(db: Db, me: string, at: Date, id: string | null = null): Promise<{ id: string; orgId: string } | null> {
  const [row] = await db.system(
    'studio.trials',
    (tx) => tx.named('studio.trials.claim')<{ id: string; orgId: string }>`
      update studio_trials set held_by = ${me}, held_until = ${new Date(at.getTime() + HELD_MS)} where id = (
        select id from studio_trials where next_at <= ${at} and (held_until is null or held_until < ${at}) and (${id}::uuid is null or id = ${id}) order by next_at, id limit 1 for update skip locked)
      returning id, org_id as "orgId"`,
    { name: 'studio.trials.claim' },
  )
  return row ?? null
}

export const STILL_HERE_MS = HELD_MS / 4

export async function holdTrial(db: Db, me: string, at: Date): Promise<void> {
  await db.system('studio.trials', (tx) => tx.named('studio.trials.hold')`update studio_trials set held_until = ${new Date(at.getTime() + HELD_MS)} where held_by = ${me}`, { name: 'studio.trials.hold' })
}

export async function leaveTrial(db: Db, me: string): Promise<void> {
  await db.system('studio.trials', (tx) => tx.named('studio.trials.leave')`update studio_trials set held_by = null, held_until = null where held_by = ${me}`, { name: 'studio.trials.leave' })
}

/** One change of the program that holds it. */
async function change(tx: OrgTx, me: string, trial: Pick<TrialRow, 'id' | 'state'>, name: string, set: ReturnType<Tx['fragment']>): Promise<TrialRow> {
  const rows = await tx.named(`studio.trials.${name}`)`update studio_trials set ${set} where org_id = ${tx.orgId} and id = ${trial.id} and state = ${trial.state} and held_by = ${me} returning 1`
  const row = rows.length > 0 ? await readTrial(tx, trial.id) : null
  if (!row) throw new Moved()
  return row
}

type Held = Pick<TrialRow, 'id' | 'state'>

/** Written down before anything is made, so that whatever a crash leaves behind has a name. */
export const setMachine = (tx: OrgTx, me: string, trial: Held, machineId: string, keys: Uint8Array): Promise<TrialRow> =>
  change(tx, me, trial, 'set_machine', tx.fragment`machine_id = ${machineId}, machine_ref = null, machine_url = null, keys_encrypted = ${keys}`)

export const setPlace = (tx: OrgTx, me: string, trial: Held, ref: string, at: Date): Promise<TrialRow> =>
  change(tx, me, trial, 'set_place', tx.fragment`machine_ref = ${ref}, space_at = coalesce(space_at, ${at}), awake_since = coalesce(awake_since, ${at})`)

export const setUrl = (tx: OrgTx, me: string, trial: Held, url: string): Promise<TrialRow> => change(tx, me, trial, 'set_url', tx.fragment`machine_url = ${url}`)

export const setHeard = (tx: OrgTx, me: string, trial: Held, heard: { database: boolean; answers: boolean; connected: boolean; version: string | null }, at: Date): Promise<TrialRow> =>
  change(tx, me, trial, 'set_heard', tx.fragment`
    database_at = coalesce(database_at, case when ${heard.database} then ${at}::timestamptz end), answers_at = coalesce(answers_at, case when ${heard.answers} then ${at}::timestamptz end),
    connected_at = coalesce(connected_at, case when ${heard.connected} then ${at}::timestamptz end), runtime_version = coalesce(${heard.version}, runtime_version)`)

export const setReady = (tx: OrgTx, me: string, trial: Held, at: Date): Promise<TrialRow> =>
  change(tx, me, trial, 'set_ready', tx.fragment`state = 'ready', state_at = ${at}, ready_at = coalesce(ready_at, ${at}), last_used_at = greatest(last_used_at, ${at}), tries = 0, problem = null`)

/** Nobody used it: only when that is still so. */
export const setSleeping = (tx: OrgTx, me: string, trial: Held, unusedSince: Date, at: Date): Promise<TrialRow> =>
  change(tx, me, trial, 'set_sleeping', tx.fragment`
    state = case when coalesce(last_used_at, created_at) <= ${unusedSince} then 'sleeping' else state end, state_at = case when coalesce(last_used_at, created_at) <= ${unusedSince} then ${at} else state_at end, tries = 0, problem = null`)

/** What the service itself decides, such as the end. */
export const setState = (tx: OrgTx, me: string, trial: Held, to: 'waking' | 'sleeping' | 'ending', at: Date, why: StudioTrialEnd | null = null): Promise<TrialRow> =>
  change(tx, me, trial, 'set_state', tx.fragment`state = ${to}, state_at = ${at}, tries = 0, problem = null, ended_why = ${why}`)

export const setMachineGone = (tx: OrgTx, me: string, trial: Held, at: Date): Promise<TrialRow> =>
  change(tx, me, trial, 'set_machine_gone', tx.fragment`
    machine_id = null, machine_ref = null, machine_url = null, keys_encrypted = null, awake_seconds = awake_seconds + greatest(0, coalesce(extract(epoch from ${at}::timestamptz - awake_since), 0))::bigint, awake_since = null`)

export const setProblem = (tx: OrgTx, me: string, trial: Held, problem: StudioTrialProblem, isTry: boolean): Promise<TrialRow> =>
  change(tx, me, trial, 'set_problem', tx.fragment`problem = ${problem}, tries = least(tries + ${isTry ? 1 : 0}, 1000)`)

export const setWell = (tx: OrgTx, me: string, trial: Held): Promise<TrialRow> => change(tx, me, trial, 'set_well', tx.fragment`problem = null, tries = 0`)

export const setToldAt = (tx: OrgTx, me: string, trial: Held, at: Date): Promise<TrialRow> => change(tx, me, trial, 'set_told', tx.fragment`told_at = ${at}`)

export const setProof = (tx: OrgTx, me: string, trial: Held, proof: TrialProof): Promise<TrialRow> => change(tx, me, trial, 'set_proof', tx.fragment`proof = ${JSON.stringify(proof)}::text::jsonb`)

/** Passes, calls and what was sent to it go with it; its Runtime was taken out before. */
export async function setEnded(tx: OrgTx, me: string, trial: Held, proof: TrialProof, at: Date): Promise<TrialRow> {
  await tx.named('studio.trials.drop_passes')`delete from studio_trial_passes where org_id = ${tx.orgId} and trial_id = ${trial.id}`
  await tx.named('studio.trials.drop_releases')`delete from studio_trial_releases where org_id = ${tx.orgId} and trial_id = ${trial.id}`
  await tx.named('studio.trials.settle_calls')`
    with gone as (delete from studio_trial_calls where org_id = ${tx.orgId} and trial_id = ${trial.id} returning usd)
    update studio_trials set spent_usd = spent_usd + (select coalesce(sum(usd), 0) from gone) where org_id = ${tx.orgId} and id = ${trial.id}`
  return change(tx, me, trial, 'set_ended', tx.fragment`state = 'ended', state_at = ${at}, ended_at = ${at}, tries = 0, problem = null, proof = ${JSON.stringify(proof)}::text::jsonb`)
}

/** Looked at once more after the end. */
export const countLook = (tx: OrgTx, me: string, trial: Held): Promise<TrialRow> => change(tx, me, trial, 'count_look', tx.fragment`tries = tries + 1`)

/** When it is looked at again. A person who asked for something in the meantime does not wait for it, also not for a release that they sent. */
export async function setNext(tx: OrgTx, me: string, trial: Held, next: Date | null): Promise<void> {
  // held by a statement of its own: one that waited here for a person who sends a release would not see the release
  await tx.named('studio.trials.hold_next')`select from studio_trials where org_id = ${tx.orgId} and id = ${trial.id} for no key update`
  await tx.named('studio.trials.set_next')`
    update studio_trials set next_at = case when state = 'ready' then least(${next}::timestamptz, (select min(s.next_at) from studio_trial_releases s where s.org_id = studio_trials.org_id and s.trial_id = studio_trials.id)) else ${next}::timestamptz end
    where org_id = ${tx.orgId} and id = ${trial.id} and state = ${trial.state} and held_by = ${me}`
}

/** Its organisation is not there any more, or it is shut. */
export async function organizationOf(tx: OrgTx): Promise<'open' | 'shut' | 'gone'> {
  const [row] = await tx.named('studio.trials.organization')<{ gone: boolean; shut: boolean }>`select deleted_at is not null as gone, suspended_at is not null or key_locked_at is not null as shut from organizations where id = ${tx.orgId}`
  return !row || row.gone ? 'gone' : row.shut ? 'shut' : 'open'
}

/** Whether Studio heard its Runtime. */
export async function isConnected(tx: OrgTx, runtimeId: string | null): Promise<boolean> {
  const rows = await tx.named('studio.trials.connected')`select 1 from studio_runtimes where org_id = ${tx.orgId} and id = ${runtimeId} and public_key is not null and last_seen_at is not null`
  return rows.length > 0
}

/** Those of these machines that belong to no trial. */
export async function strangeMachines(db: Db, found: ReadonlyArray<{ machineId: string }>): Promise<Set<string>> {
  if (found.length === 0) return new Set()
  const known = await db.system(
    'studio.trials',
    (tx) => tx.named('studio.trials.machines')<{ machineId: string }>`select machine_id::text as "machineId" from studio_trials where machine_id is not null and machine_id = any(${uuidList(tx, found.map((one) => one.machineId))})`,
    { name: 'studio.trials.machines' },
  )
  const ours = new Set(known.map((one) => one.machineId))
  return new Set(found.map((one) => one.machineId).filter((one) => !ours.has(one)))
}
