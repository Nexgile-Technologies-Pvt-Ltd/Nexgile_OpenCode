/**
 * PRV-2 (#2477): what of the company map is new and does not count yet, in the database of the platform (migration 0815_company_map_gate.sql says what the rows mean, gate.ts what is done with them).
 * `store.ts` of the map calls `newVersion` in the transaction that makes one, so there is no moment in which it counts unmeasured.
 */
import type { OrgTx, SqlFragment, Tx } from '@nexgile/db'
import { isOpenOrg } from '../../authz/halted.ts'

/** Why a version or a model counts without having been measured. `person`: somebody who may approve stopped it. */
export type NotMeasured = 'person' | 'right' | 'question' | 'off' | 'model' | 'limit' | 'broken'

export interface GateRow {
  state: 'rest' | 'waits' | 'worse'
  countsVersion: number | null
  model: string | null
  personId: string | null
  measureId: string | null
  since: Date | null
  touchedAt: Date | null
  notMeasured: { why: NotMeasured; at: string } | null
}

/** Whoever changes a measurement and what it decides locks this row first, and the measurement after it, so that two of them never wait for each other. */
export const lockGate = (tx: OrgTx) => tx.named('map_gate.lock')`select 1 from company_map_gates where org_id = ${tx.orgId} for update`
/** Null: the map of this organisation has no question with a known answer that was ever measured. */
export async function readGate(tx: OrgTx, { lock = false } = {}): Promise<GateRow | null> {
  const [row] = await tx.named('map_gate.read')<GateRow>`
    select state, counts_version as "countsVersion", model, person_id as "personId", measure_id as "measureId", since, touched_at as "touchedAt",
      case when not_measured is null then null else jsonb_build_object('why', not_measured, 'at', to_char(not_measured_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) end as "notMeasured"
    from company_map_gates where org_id = ${tx.orgId} ${lock ? tx.fragment`for update` : tx.fragment``}`
  return row ? { ...row } : null
}

/**
 * A version of the map was just made. It waits when it says something new (`saysNew`) and a question with a known answer was right until now, and it is measured soon whatever it is. What only stops or takes away an
 * entry does not wait: an entry that must not give numbers any more gives none from this moment on (`stillCounts` in the store of the map).
 */
export async function newVersion(tx: OrgTx, { version, at, by, saysNew }: { version: number; at: Date; by: string | null; saysNew: boolean }): Promise<void> {
  await tx.named('map_gate.new_version')`
    insert into company_map_gates as g (org_id, state, counts_version, person_id, since, touched_at)
    select ${tx.orgId}, 'waits', case when ${saysNew} and ${wasRight(tx)} then ${version - 1}::integer end, ${by}::uuid, ${at}::timestamptz, ${at}::timestamptz
    where exists (select 1 from company_map_questions q where q.org_id = ${tx.orgId})
    on conflict (org_id) do update set state = 'waits', counts_version = coalesce(g.counts_version, excluded.counts_version), person_id = coalesce(excluded.person_id, g.person_id),
      since = case when g.state = 'waits' then g.since else excluded.since end, touched_at = excluded.touched_at, measure_id = case when g.state = 'waits' then g.measure_id end, not_measured = null, not_measured_at = null`
}
const wasRight = (tx: OrgTx): SqlFragment => tx.fragment`exists (
  select 1 from company_map_questions q cross join lateral (
    select m.verdict from company_map_measured m where m.org_id = q.org_id and m.question_id = q.id and m.question_revision = q.revision and m.verdict <> 'failed' order by m.measured_at desc, m.measure_id desc limit 1
  ) l where q.org_id = ${tx.orgId} and l.verdict = 'right')`

/** Everything that is there counts now. `model`: the one that was measured, or that counts without. */
export async function letAllCount(tx: OrgTx, { model, why = null, at }: { model: string | null; why?: NotMeasured | null; at: Date }): Promise<void> {
  await tx.named('map_gate.all_counts')`
    update company_map_gates set state = 'rest', counts_version = null, model = coalesce(${model}, model), since = null, touched_at = null, measure_id = null, not_measured = ${why}, not_measured_at = ${why === null ? null : at}
    where org_id = ${tx.orgId}`
}
/** What was measured counts, and something newer came meanwhile: that waits in its place. */
export async function letMeasuredCount(tx: OrgTx, { version, model }: { version: number; model: string | null }): Promise<void> {
  await tx.named('map_gate.measured_counts')`
    update company_map_gates set state = 'waits', counts_version = case when counts_version is null then null else ${version}::integer end, model = coalesce(${model}, model), since = touched_at, measure_id = null where org_id = ${tx.orgId}`
}
/** It waits until somebody says yes, or something else comes. */
export const saysWorse = (tx: OrgTx) => tx.named('map_gate.worse')`update company_map_gates set state = 'worse' where org_id = ${tx.orgId}`
/** Something else is there than what was measured, and is measured in its place. */
export async function waitsAgain(tx: OrgTx, at: Date): Promise<void> {
  await tx.named('map_gate.waits_again')`
    update company_map_gates set state = 'waits', since = case when state = 'waits' then since else ${at}::timestamptz end, touched_at = greatest(touched_at, ${at}::timestamptz), measure_id = null, not_measured = null, not_measured_at = null where org_id = ${tx.orgId}`
}
export const measuredBy = (tx: OrgTx, measureId: string | null) => tx.named('map_gate.measured_by')`update company_map_gates set measure_id = ${measureId} where org_id = ${tx.orgId}`
export const lookedAt = (tx: OrgTx, at: Date) => tx.named('map_gate.looked_at')`update company_map_gates set looked_at = ${at} where org_id = ${tx.orgId}`
/** The first measurement of an organisation, and each one that somebody orders while nothing waits: with its model the questions are asked from now on, in its person's name the next one is measured. */
export async function keepModel(tx: OrgTx, { model, personId, at }: { model: string | null; personId: string; at: Date }): Promise<void> {
  await tx.named('map_gate.keep_model')`
    insert into company_map_gates as g (org_id, model, person_id, looked_at) values (${tx.orgId}, ${model}, ${personId}, ${at})
    on conflict (org_id) do update set model = coalesce(excluded.model, g.model), person_id = excluded.person_id where g.state = 'rest'`
}

/** Organisations in which something has rested long enough to be measured, or where nobody looked for another model for a while. */
export const gatesDue = async (tx: Tx, { restsSince, waitsSince, lookedBefore, most }: { restsSince: Date; waitsSince: Date; lookedBefore: Date; most: number }): Promise<string[]> => (await tx.named('map_gate.due')<{ id: string }>`
  (select g.org_id as id, g.touched_at as due from company_map_gates g where ${isOpenOrg(tx, tx.fragment`g.org_id`)} and state = 'waits' and measure_id is null and (touched_at <= ${restsSince} or since <= ${waitsSince}) order by touched_at limit ${most})
  union (select g.org_id, g.looked_at from company_map_gates g where ${isOpenOrg(tx, tx.fragment`g.org_id`)} and looked_at <= ${lookedBefore} order by looked_at limit ${most})
  order by due`).map(({ id }) => id)

// ── a question once more ─────────────────────────────────────────────────────

/**
 * Questions of a measurement that were right with what counts and are not right with what is new: they are asked once more, because a model does not say the same each time. How many.
 * `counts`: the version and the model that count until now. Null: the newest one.
 */
export async function askAgain(tx: OrgTx, measureId: string, { version, model }: { version: number | null; model: string | null }): Promise<number> {
  return (await tx.named('map_gate.ask_again')`
    update company_map_measured m set again = 1, ask_id = gen_random_uuid() where m.org_id = ${tx.orgId} and m.measure_id = ${measureId} and m.again = 0 and m.verdict in ('wrong', 'open') and (
      select b.verdict = 'right' and b.question_revision = m.question_revision from company_map_measured b join company_map_measures s on s.org_id = b.org_id and s.id = b.measure_id
      where b.org_id = m.org_id and b.question_id = m.question_id and b.measure_id <> m.measure_id and b.verdict <> 'failed'
        and (${version}::integer is null or coalesce(s.version, 0) <= ${version}::integer) and (${model}::text is null or s.model is null or s.model = ${model}::text)
      order by b.measured_at desc, b.measure_id desc limit 1)
    returning 1`).length
}
/** Whether a question that was right the last time could not be asked this time: then nobody knows whether what is new is as good. */
export const someAway = async (tx: OrgTx, measureId: string): Promise<boolean> => (await tx.named('map_gate.some_away')`
  select 1 from company_map_measured m where m.org_id = ${tx.orgId} and m.measure_id = ${measureId} and m.verdict = 'failed' and (
    select b.verdict = 'right' and b.question_revision = m.question_revision from company_map_measured b
    where b.org_id = m.org_id and b.question_id = m.question_id and b.measure_id <> m.measure_id and b.verdict is not null order by b.measured_at desc, b.measure_id desc limit 1) limit 1`).length > 0
/** Of a measurement: how many questions came out worse, over those that this person sees, and whether there are others. */
export async function worseOf(tx: OrgTx, measureId: string, isSeen: SqlFragment): Promise<{ seen: number; all: number }> {
  const [row] = await tx.named('map_gate.worse_of')<{ seen: number; all: number }>`
    select (count(*) filter (where ${isSeen}))::int as seen, count(*)::int as all from company_map_measured m join company_map_questions q on q.org_id = m.org_id and q.id = m.question_id
    where m.org_id = ${tx.orgId} and m.measure_id = ${measureId} and m.is_worse`
  return { ...row! }
}
/** In which time zone the days of a question were meant the last time somebody measured. */
export async function lastTimeZone(tx: OrgTx): Promise<string> {
  const [row] = await tx.named('map_gate.time_zone')<{ zone: string }>`select time_zone as zone from company_map_measures where org_id = ${tx.orgId} order by created_at desc, id desc limit 1`
  return row?.zone ?? 'UTC'
}
