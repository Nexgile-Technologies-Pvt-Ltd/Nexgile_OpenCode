/**
 * What a run has done in other systems, and what of it stands there. It matters most when a run ends in the middle: its actions stay, and nobody does the rest.
 * The runs that it has started and the ones that it repeats count with it (`listBelow`): together they are one piece of work.
 */
import type { SqlFragment } from '@nexgile/db/src/sql-tag.ts'
import type { AttemptState } from '../contracts/index.ts'
import { all, pageSize, partOf, sqlOf, type AreaTx } from './internal.ts'
import { goesOnElsewhere } from './goes-on.ts'
import { listBelow, runFamily } from './run-family.ts'
import type { StopRow } from './stops.ts'

/** So many earlier actions are compared with one that may take one of them back. */
const MOST_LOOKED_AT = 50

/** One that happened, that is at its system now, or of which nobody knows it: not one that failed, and not one that only takes another one back. */
export interface ActionOfRun {
  /** Its receipt. */
  id: string
  runId: string
  releaseDigest: string
  action: string
  state: AttemptState
  /** What the system showed later against `state`: `ContradictionKind` of the ledger. */
  contradiction: string | null
  /** The values that say which work it is, with signs in place of hidden ones, and without our own numbers of the run and its case. Empty when the data of the case is deleted. */
  about: string[]
  /** When it ended, or else when it was called. */
  at: Date
  /** What takes it back: an undo of a person, or an action of the run itself (`makes_up_for`). Null: nothing, or it failed. `person`: null also when the data of the case is deleted. */
  takenBack: { id: string; action: string; state: AttemptState; at: Date; by: 'person' | 'run'; person: string | null } | null
}

export interface LeftNumbers {
  /** They happened, and nobody has taken them back. */
  stand: number
  /** Nobody knows whether they happened. */
  unknown: number
  /** They are at their system at this moment. */
  atWork: number
  takenBack: number
}

/** Of the attempts `a`: it may have changed something in its system. What a person saw later counts more than what the system had answered. */
export const mayBeThere = (tx: AreaTx): SqlFragment => partOf(tx)`case coalesce(a.contradiction ->> 'kind', '') when 'did_not_happen' then false when 'happened_after_all' then true else a.state in ('sent', 'unknown', 'done') end`
/** And it is one of its own, which takes nothing back. */
const isFirst = (tx: AreaTx): SqlFragment => partOf(tx)`a.undoes is null and a.makes_up_for is null`

/** The attempts `u` that take back the attempt `id`: of a person, and of the run itself. When a person has taken back one of the latter, the first stands there again. */
const backsOf = (tx: AreaTx, id: SqlFragment, what: SqlFragment, whose: SqlFragment): SqlFragment => partOf(tx)`
  select ${what} from action_attempts u where u.area_id = ${tx.area} and u.undoes = ${id} and ${whose}
  union all select ${what} from action_attempts u where u.area_id = ${tx.area} and u.makes_up_for = ${id} and ${whose}
    and not exists (select 1 from action_attempts c where c.area_id = ${tx.area} and c.undoes = u.id and c.state = 'done')`

/** So much of it somebody compares with what stands in a conversation. */
const MOST_WRITTEN = 300

/** What of these actions was done for the same piece of work as this run, or in the same conversation, the newest first. */
export async function listDoneBefore(tx: AreaTx, runId: string, actions: readonly string[]): Promise<string[]> {
  const rows = all(await sqlOf(tx)<{ id: string }>`
    with recursive ${runFamily(tx, runId)}
    -- one run after the other: with a plain join PostgreSQL reads the whole table, because it cannot know how small a family is
    select a.id from family f cross join lateral (
      select a.id, a.claimed_at from action_attempts a where a.area_id = ${tx.area} and a.run_id = f.id
        and a.action in (select jsonb_array_elements_text(${JSON.stringify(actions)}::text::jsonb)) and a.state = 'done' and ${isFirst(tx)} order by a.claimed_at desc, a.id desc limit ${MOST_LOOKED_AT}) a
    order by a.claimed_at desc, a.id desc limit ${MOST_LOOKED_AT}`)
  return rows.map(({ id }) => id)
}

/** The same, also what may have happened, and only since a time: what this piece of work has written itself. */
export async function listWrittenSince(tx: AreaTx, runId: string, actions: readonly string[], since: Date): Promise<string[]> {
  const rows = all(await sqlOf(tx)<{ id: string }>`
    with recursive ${runFamily(tx, runId)}
    select a.id from family f cross join lateral (
      select a.id, a.claimed_at from action_attempts a where a.area_id = ${tx.area} and a.run_id = f.id and a.claimed_at >= ${since}
        and a.action in (select jsonb_array_elements_text(${JSON.stringify(actions)}::text::jsonb)) and ${mayBeThere(tx)} order by a.claimed_at desc, a.id desc limit ${MOST_WRITTEN}) a
    order by a.claimed_at desc, a.id desc limit ${MOST_WRITTEN}`)
  return rows.map(({ id }) => id)
}

/** What the run has done outside, the last one first: in this order somebody takes it back. `numbers` counts all of it, and `actions` holds `limit` at most. */
export async function listActionsOfRun(tx: AreaTx, runId: string, limit?: number): Promise<{ actions: ActionOfRun[]; numbers: LeftNumbers }> {
  type Raw = Omit<ActionOfRun, 'takenBack'> & { caseId: string; back: string | null; backAt: Date | null; numbers: string }
  const [part, ids] = [partOf(tx), JSON.stringify(await listBelow(tx, [runId]))]
  const rows = all(await sqlOf(tx)<Raw>`
    with told as (
      select a.id, a.run_id, a.release_digest, a.action, a.state, a.case_id, a.key_fields, a.contradiction ->> 'kind' as contradiction, coalesce(a.ended_at, a.sent_at, a.claimed_at) as at, to_jsonb(b) - 'at' as back, b.at as back_at
      from action_attempts a left join lateral (
        select * from (${backsOf(tx, part`a.id`, part`u.id, u.action, u.state, case when u.undoes is null then 'run' else 'person' end as by, u.note ->> 'forPerson' as person, coalesce(u.ended_at, u.sent_at, u.claimed_at) as at`, part`u.state <> 'failed'`)}) every
        order by state = 'done' desc, at desc limit 1
      ) b on true
      where a.area_id = ${tx.area} and a.run_id in (select jsonb_array_elements_text(${ids}::text::jsonb)) and ${isFirst(tx)} and ${mayBeThere(tx)}
    )
    select id, run_id as "runId", release_digest as "releaseDigest", action, state, contradiction, key_fields as about, case_id as "caseId", at, back::text as back, back_at as "backAt",
      jsonb_build_object(
        'stand', count(*) filter (where (state = 'done' or contradiction = 'happened_after_all') and back ->> 'state' is distinct from 'done') over (),
        'unknown', count(*) filter (where state = 'unknown' and contradiction is distinct from 'happened_after_all' and back ->> 'state' is distinct from 'done') over (),
        'atWork', count(*) filter (where state = 'sent') over (),
        'takenBack', count(*) filter (where back ->> 'state' = 'done') over ())::text as numbers
    from told order by at desc, id desc limit ${pageSize(limit)}`)
  return {
    numbers: rows[0] ? (JSON.parse(rows[0].numbers) as LeftNumbers) : { stand: 0, unknown: 0, atWork: 0, takenBack: 0 },
    actions: rows.map(({ caseId, back, backAt, numbers: _, ...row }) => ({ ...row, about: row.about.filter((one) => one !== row.runId && one !== caseId), takenBack: back === null ? null : { ...(JSON.parse(back) as Omit<NonNullable<ActionOfRun['takenBack']>, 'at'>), at: backAt! } })),
  }
}

/** The run `id` has done something outside that stands there, or may, and that nobody has taken back. `id` names a table of its question, which is not `own`. */
export const hasSomethingLeft = (tx: AreaTx, id: SqlFragment): SqlFragment => partOf(tx)`exists (
  with recursive below as (
    select own.id, own.parent_run_id, own.repeats_run_id from runs own where own.area_id = ${tx.area} and own.id = ${id}
    union select r.id, r.parent_run_id, r.repeats_run_id from below b cross join lateral (
      select n.id, n.parent_run_id, n.repeats_run_id from runs n where n.area_id = ${tx.area} and n.parent_run_id = b.id
      union all select n.id, n.parent_run_id, n.repeats_run_id from runs n where n.area_id = ${tx.area} and n.id = b.repeats_run_id) r
  )
  select 1 from below b join action_attempts a on a.area_id = ${tx.area} and a.run_id = b.id
  where ${isFirst(tx)} and ${mayBeThere(tx)} and not exists (${backsOf(tx, partOf(tx)`a.id`, partOf(tx)`1`, partOf(tx)`u.state = 'done'`)}))`

/** Of these runs, those that have done something outside that stands there, or may. */
export async function runsWithSomethingLeft(tx: AreaTx, runIds: readonly string[]): Promise<Set<string>> {
  if (runIds.length === 0) return new Set()
  return new Set(all(await sqlOf(tx)<{ id: string }>`select given.id from jsonb_array_elements_text(${JSON.stringify(runIds)}::text::jsonb) as given(id) where ${hasSomethingLeft(tx, partOf(tx)`given.id`)}`).map(({ id }) => id))
}

/** The event that a person leaves in the record of a run: nothing is left to do here. */
export const SETTLED = 'run.settled'

/** Of the runs `own` and above the run `id`, as `up`: one for which this holds. `id` as for `hasSomethingLeft`. */
const isAbove = (tx: AreaTx, id: SqlFragment, holds: SqlFragment): SqlFragment => partOf(tx)`exists (
  with recursive up as (
    select own.id, own.parent_run_id from runs own where own.area_id = ${tx.area} and own.id = ${id}
    union all select r.id, r.parent_run_id from runs r join up on r.id = up.parent_run_id where r.area_id = ${tx.area}
  ) select 1 from up where ${holds})`
const isTakenOn = (tx: AreaTx): SqlFragment => partOf(tx)`exists (select 1 from runs n where n.area_id = ${tx.area} and n.repeats_run_id = up.id)
    or exists (select 1 from run_series s where s.area_id = ${tx.area} and s.run_id = up.id and s.state = 'waits')
    or exists (select 1 from runs r where r.area_id = ${tx.area} and r.id = up.id and ${goesOnElsewhere(tx)})`
/** Of a run `up`. */
export const isSettled = (tx: AreaTx): SqlFragment => partOf(tx)`exists (select 1 from run_events e where e.area_id = ${tx.area} and e.run_id = up.id and e.key = ${SETTLED})`

/** Nobody has repeated the run `id`, or one above it, it is not tried again by itself, and no person has said that nothing is left to do: what it has left, nobody has seen to. */
export const isLeftAlone = (tx: AreaTx, id: SqlFragment): SqlFragment => partOf(tx)`not ${isAbove(tx, id, partOf(tx)`${isTakenOn(tx)} or ${isSettled(tx)}`)}`

/** Of these runs, those of which a person has said that nothing is left to do, or of a run above them. */
export async function settledRuns(tx: AreaTx, runIds: readonly string[]): Promise<Set<string>> {
  const part = partOf(tx)
  return new Set(all(await sqlOf(tx)<{ id: string }>`select given.id from jsonb_array_elements_text(${JSON.stringify(runIds)}::text::jsonb) as given(id) where ${isAbove(tx, part`given.id`, isSettled(tx))}`).map(({ id }) => id))
}

/** No run around `id` is open or has ended in the middle: that one has all of this one with it. One that is done has gone on without it. */
export const isPieceOfWork = (tx: AreaTx, id: SqlFragment): SqlFragment => partOf(tx)`not exists (
  select 1 from runs own join runs p on p.area_id = own.area_id and p.id = own.parent_run_id where own.area_id = ${tx.area} and own.id = ${id} and p.state <> 'done')`

/** Another run goes on with it, or will. */
export async function isWorkTakenOn(tx: AreaTx, runId: string): Promise<boolean> {
  return (await sqlOf(tx)<{ goesOn: boolean }>`select ${isAbove(tx, partOf(tx)`${runId}`, isTakenOn(tx))} as "goesOn"`)[0]!.goesOn
}

/** How far the run has come with one step of its workflow. A step in a loop has a place for each item and each round. */
export interface PlacesOfStep {
  step: string
  /** Where it has begun. */
  begun: number
  /** Where nothing of it is missing: it is done or was left out, or its action went out. */
  over: number
  failed: number
  /** Of an `each`: so many items it has, all its places together. */
  items: number
  /** Of a `choose`: the branches that were taken. */
  branches: string[]
}

/** These steps of a run, as their last attempt has left them. One that is not in the answer has not begun. */
export async function placesOfSteps(tx: AreaTx, runId: string, steps: readonly string[]): Promise<PlacesOfStep[]> {
  return all(await sqlOf(tx)<PlacesOfStep>`
    with last as (
      -- a step that was done again because its data had changed has a key of its own each time
      select distinct on (place) s.step, s.key, s.state, s.input from run_steps s cross join lateral regexp_replace(s.key, '/back-[0-9]+', '', 'g') place
      where s.area_id = ${tx.area} and s.run_id = ${runId} and s.step in (select jsonb_array_elements_text(${JSON.stringify(steps)}::text::jsonb)) order by place, s.started_at desc, s.attempt desc
    ), known as (
      select l.*, l.state in ('done', 'skipped') or exists (
        select 1 from action_attempts a where a.area_id = ${tx.area} and a.run_id = ${runId} and a.request_key = l.key and a.undoes is null and ${mayBeThere(tx)}) as is_over from last l
    )
    select step, count(*)::int as begun, (count(*) filter (where is_over))::int as over, (count(*) filter (where state = 'failed' and not is_over))::int as failed,
      coalesce(sum(case when jsonb_typeof(input -> 'items') = 'number' then (input ->> 'items')::int end), 0)::int as items,
      coalesce(jsonb_agg(distinct input ->> 'branch') filter (where jsonb_typeof(input -> 'branch') = 'string'), '[]') as branches
    from known group by step`)
}

/** What a stop can cover so that it is known before which runs it ends. */
export type CoversRuns = 'run' | 'workflow' | 'release' | 'area'

/** Of the open runs that a stop would end, without the inner ones of each: how many there are, and how many have done something outside that stands there. */
export async function countHalfDone(tx: AreaTx, { covers, target }: { covers: CoversRuns; target: string }): Promise<{ runs: number; begun: number }> {
  const part = partOf(tx)
  const isCovered = (run: SqlFragment): SqlFragment => ({ run: part`${run}.id = ${target}`, workflow: part`${run}.workflow = ${target}`, release: part`${run}.release_id = ${target}`, area: part`true` })[covers]
  const [row] = await sqlOf(tx)<{ runs: number; begun: number }>`
    select count(*)::int as runs, (count(*) filter (where ${hasSomethingLeft(tx, part`r.id`)}))::int as begun from runs r
    where r.area_id = ${tx.area} and r.ended_at is null and ${isCovered(part`r`)}
      and not exists (select 1 from runs p where p.area_id = r.area_id and p.id = r.parent_run_id and p.ended_at is null and ${isCovered(part`p`)})`
  return row!
}

/** Those that a stop with the form `end` has ended, and how many of them have left something outside that nobody has taken back and that no other run goes on with. */
export async function countEndedBy(tx: AreaTx, { id, setAt }: Pick<StopRow, 'id' | 'setAt'>): Promise<{ runs: number; left: number }> {
  const [row] = await sqlOf(tx)<{ runs: number; left: number }>`
    select count(*)::int as runs, (count(*) filter (where ${isLeftAlone(tx, partOf(tx)`r.id`)} and ${hasSomethingLeft(tx, partOf(tx)`r.id`)}))::int as left
    from run_events e join runs r on r.area_id = e.area_id and r.id = e.run_id
    where e.area_id = ${tx.area} and e.type = 'run.stopped' and e.at >= ${setAt} and e.key = ${`run.stopped:${id}`} and r.state = 'canceled'`
  return row!
}
