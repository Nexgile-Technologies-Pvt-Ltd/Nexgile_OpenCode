/**
 * Several knowledge bases that are searched as one (KNW-8, #2162): which ones carry a label, how they are chosen for a question in this area, what the model
 * has cost that chooses, and how well the known questions find their right base and their right part. docs/agents/knowledge-bases.md
 */
import type { AgeSetting } from '@nexgile/agent-spec/documents'
import type { Decimal } from '../contracts/index.ts'
import { all, one, partOf, sqlOf, type AreaTx } from './internal.ts'
import type { MadeBy } from './knowledge-bases.ts'
import { words } from './knowledge-rows.ts'

/** The bases with each label, and the packages that may search in them, both in the order of the alphabet. */
export async function basesByLabel(tx: AreaTx): Promise<Map<string, Array<{ id: string; agents: string[] }>>> {
  const rows = all(await sqlOf(tx)<{ label: string; id: string; agents: string }>`
    select l.label, b.id, to_jsonb(b.agents)::text as agents from knowledge_bases b cross join unnest(b.labels) l (label) where b.area_id = ${tx.area} order by 1, 2`)
  return new Map([...Map.groupBy(rows, ({ label }) => label)].map(([label, those]) => [label, those.map(({ id, agents }) => ({ id, agents: JSON.parse(agents) as string[] }))]))
}

/** By the meaning of what the bases say about themselves, or by a model that reads it with the question. */
export type ChoosingWay = 'meaning' | 'model'
export interface Choosing {
  by: ChoosingWay
  /** The most that the choices of a model cost on one day, in US dollars. */
  mostUsd: Decimal
  /** Null: nobody has said anything, and this is how it is then. */
  changed: { by: string; at: Date } | null
}
export const USUAL_CHOOSING: Choosing = { by: 'meaning', mostUsd: '1', changed: null }

/** `holds`: nobody else changes it until the transaction ends, also when nobody has said anything yet. */
export async function getChoosing(tx: AreaTx, { holds = false }: { holds?: boolean } = {}): Promise<Choosing> {
  if (holds) await sqlOf(tx)`select pg_advisory_xact_lock(hashtextextended(${`choosing ${tx.area}`}, 0))`
  const row = one(await sqlOf(tx)<{ by: ChoosingWay; mostUsd: Decimal; changedBy: string; changedAt: Date }>`
    select by, trim_scale(most_usd)::text as "mostUsd", changed_by as "changedBy", changed_at as "changedAt" from knowledge_choosing where area_id = ${tx.area}`)
  return row ? { by: row.by, mostUsd: row.mostUsd, changed: { by: row.changedBy, at: row.changedAt } } : USUAL_CHOOSING
}
export async function setChoosing(tx: AreaTx, { by, mostUsd }: Pick<Choosing, 'by' | 'mostUsd'>, who: string, at: Date): Promise<void> {
  await sqlOf(tx)`
    insert into knowledge_choosing (area_id, by, most_usd, changed_by, changed_at) values (${tx.area}, ${by}, ${mostUsd}::numeric, ${who}, ${at})
    on conflict (area_id) do update set by = excluded.by, most_usd = excluded.most_usd, changed_by = excluded.changed_by, changed_at = excluded.changed_at`
}

/** Sets so much aside for one choice on this day. False: there is not so much left of `most`. */
export async function holdChoosingMoney(tx: AreaTx, day: string, usd: Decimal, most: Decimal): Promise<boolean> {
  const sql = sqlOf(tx)
  await sql`insert into knowledge_choosing_costs (area_id, day) values (${tx.area}, ${day}::text::date) on conflict do nothing`
  return (await sql`
    update knowledge_choosing_costs set usd = usd + ${usd}::numeric, choices = choices + 1
    where area_id = ${tx.area} and day = ${day}::text::date and usd + ${usd}::numeric <= ${most}::numeric returning day`).length > 0
}
/** What it really cost takes the place of what was set aside. */
export async function settleChoosingMoney(tx: AreaTx, day: string, held: Decimal, spent: Decimal): Promise<void> {
  await sqlOf(tx)`update knowledge_choosing_costs set usd = greatest(0, usd - ${held}::numeric + ${spent}::numeric) where area_id = ${tx.area} and day = ${day}::text::date`
}
export async function choosingCostOf(tx: AreaTx, day: string): Promise<{ usd: Decimal; choices: number }> {
  return one(await sqlOf(tx)<{ usd: Decimal; choices: number }>`
    select trim_scale(usd)::text as usd, choices from knowledge_choosing_costs where area_id = ${tx.area} and day = ${day}::text::date`) ?? { usd: '0', choices: 0 }
}

// --- Measuring --------------------------------------------------------------------------------------------------------------------------------

export interface GroupMeasurementRow {
  id: string
  /** What was measured: these bases, or a label. `placeText` of `knowledge-bases/group.ts` writes it. */
  place: string
  /** Those that were searched then. */
  bases: string[]
  by: ChoosingWay
  /** Beside what the settings of each base say, every question is asked with these too. Null: the age of a document does not count. */
  ages: Array<AgeSetting | null>
  state: 'open' | 'done' | 'stopped' | 'failed'
  madeBy: MadeBy
  madeAt: Date
  endedAt: Date | null
  tries: number
}
interface RawGroupMeasurement extends Omit<GroupMeasurementRow, 'bases' | 'ages' | 'madeBy'> {
  bases: string
  ages: string
  madeAs: MadeBy['kind']
  maker: string
}
const columns = (tx: AreaTx) => partOf(tx)`
  m.id::text as id, m.place, to_jsonb(m.bases)::text as bases, m.by, m.ages::text as ages, m.state, m.made_as as "madeAs", m.made_by as maker, m.made_at as "madeAt", m.ended_at as "endedAt", m.tries`
const toRow = ({ bases, ages, madeAs, maker, ...row }: RawGroupMeasurement): GroupMeasurementRow => ({ ...row, bases: JSON.parse(bases) as string[], ages: JSON.parse(ages) as GroupMeasurementRow['ages'], madeBy: { kind: madeAs, id: maker } })

/** Each with its right base. Those of a base in the order in which they came, so that the first ones of every base are among the first `most`. */
export async function questionsOfBases(tx: AreaTx, bases: readonly string[], most: number): Promise<Array<{ question: string; base: string }>> {
  return all(await sqlOf(tx)<{ question: string; base: string }>`
    select id::text as question, base_id as base from (
      select q.id, q.base_id, row_number() over (partition by q.base_id order by q.id) as at from knowledge_questions q
      where q.area_id = ${tx.area} and q.base_id = any(${words(tx, bases)}) and q.state = 'known'
        and exists (select 1 from knowledge_marks m where m.area_id = q.area_id and m.question_id = q.id and m.is_right)) o
    order by o.at, o.base_id limit ${most}`)
}
/** Null: one of this group is open already. */
export async function addGroupMeasurement(tx: AreaTx, { place, bases, by, ages, madeBy }: Pick<GroupMeasurementRow, 'place' | 'bases' | 'by' | 'ages' | 'madeBy'>, questions: ReadonlyArray<{ question: string; base: string }>, at: Date): Promise<string | null> {
  const sql = sqlOf(tx)
  const id = Bun.randomUUIDv7()
  const made = await sql`
    insert into knowledge_group_measurements (area_id, id, place, bases, by, ages, state, made_as, made_by, made_at)
    values (${tx.area}, ${id}::uuid, ${place}, ${words(tx, bases)}, ${by}, ${JSON.stringify(ages)}::text::jsonb, 'open', ${madeBy.kind}, ${madeBy.id}, ${at}) on conflict (area_id, place) where state = 'open' do nothing returning id`
  if (made.length === 0) return null
  await sql`
    insert into knowledge_group_measured (area_id, measurement_id, question_id, base_id)
    select ${tx.area}, ${id}::uuid, r.question, r.base from jsonb_to_recordset(${JSON.stringify(questions)}::text::jsonb) as r (question uuid, base text)`
  return id
}
export async function getGroupMeasurement(tx: AreaTx, id: string): Promise<GroupMeasurementRow | null> {
  const row = one(await sqlOf(tx)<RawGroupMeasurement>`select ${columns(tx)} from knowledge_group_measurements m where m.area_id = ${tx.area} and m.id = ${id}::uuid`)
  return row && toRow(row)
}
/** The newest first. */
export async function listGroupMeasurements(tx: AreaTx, place: string, limit: number): Promise<GroupMeasurementRow[]> {
  return all(await sqlOf(tx)<RawGroupMeasurement>`
    select ${columns(tx)} from knowledge_group_measurements m where m.area_id = ${tx.area} and m.place = ${place} order by m.id desc limit ${limit}`).map(toRow)
}

/** The oldest open one that nobody holds. */
export async function takeGroupMeasurement(tx: AreaTx, holder: string, now: Date, until: Date): Promise<GroupMeasurementRow | null> {
  const row = one(await sqlOf(tx)<RawGroupMeasurement>`
    update knowledge_group_measurements m set held_by = ${holder}, held_until = ${until}, tries = m.tries + 1 where m.area_id = ${tx.area} and m.id = (
      select n.id from knowledge_group_measurements n where n.area_id = ${tx.area} and n.state = 'open' and (n.held_until is null or n.held_until <= ${now}) order by n.id limit 1 for update skip locked)
    returning ${columns(tx)}`)
  return row && toRow(row)
}
/** It goes on. False: another program has it now, or somebody has ended it. Then nothing may be written for it. */
export async function holdGroupMeasurement(tx: AreaTx, id: string, holder: string, until: Date): Promise<boolean> {
  return (await sqlOf(tx)`
    update knowledge_group_measurements set held_until = ${until}, tries = 1 where area_id = ${tx.area} and id = ${id}::uuid and held_by = ${holder} and state = 'open' returning id`).length > 0
}
/** Gives back what this program holds. Without `until` it was no attempt: the program ends, or somebody pressed Stop. With it, nobody takes it before then. */
export async function letGoGroupMeasurements(tx: AreaTx, holder: string, until: Date | null = null): Promise<void> {
  await sqlOf(tx)`
    update knowledge_group_measurements set held_by = null, held_until = ${until}, tries = greatest(0, tries - ${until === null ? 1 : 0}) where area_id = ${tx.area} and held_by = ${holder} and state = 'open'`
}
/** False: it is over already. */
export async function endGroupMeasurement(tx: AreaTx, id: string, state: 'done' | 'stopped' | 'failed', at: Date): Promise<boolean> {
  return (await sqlOf(tx)`
    update knowledge_group_measurements set state = ${state}, ended_at = ${at}, held_by = null, held_until = null where area_id = ${tx.area} and id = ${id}::uuid and state = 'open' returning id`).length > 0
}
/** Only the newest ones of this group stay, with their rows. */
export async function forgetGroupMeasurements(tx: AreaTx, place: string, keep: number): Promise<void> {
  await sqlOf(tx)`
    delete from knowledge_group_measurements where area_id = ${tx.area} and place = ${place} and state <> 'open'
      and id <= (select id from knowledge_group_measurements where area_id = ${tx.area} and place = ${place} order by id desc offset ${keep} limit 1)`
}

export interface GroupMeasuredRow {
  question: string
  /** The right one. */
  base: string
  asked: string[]
  /** Of the first right part among those that an agent gets. Null: it gets none. */
  place: number | null
  /** The same, when the right base alone is asked. */
  alone: number | null
  /** The same with each of the other weights of the age, in the order of the measurement. */
  byAge: Array<number | null>
  lacks: string | null
  ms: number
  aloneMs: number
}
export async function listGroupUnmeasured(tx: AreaTx, id: string, limit: number): Promise<Array<{ question: string; base: string }>> {
  return all(await sqlOf(tx)<{ question: string; base: string }>`
    select question_id::text as question, base_id as base from knowledge_group_measured
    where area_id = ${tx.area} and measurement_id = ${id}::uuid and asked is null order by question_id limit ${limit}`)
}
/** What is there already stays as it is. */
export async function setGroupMeasured(tx: AreaTx, id: string, row: GroupMeasuredRow): Promise<void> {
  await sqlOf(tx)`
    update knowledge_group_measured set asked = ${words(tx, row.asked)}, place = ${row.place}, alone = ${row.alone}, by_age = ${JSON.stringify(row.byAge)}::text::jsonb, lacks = ${row.lacks}, ms = ${row.ms}, alone_ms = ${row.aloneMs}
    where area_id = ${tx.area} and measurement_id = ${id}::uuid and question_id = ${row.question}::uuid and asked is null`
}
/** Somebody has deleted the base, or taken the label from it, so nobody can ask it any more. */
export async function dropGroupMeasured(tx: AreaTx, id: string, question: string): Promise<void> {
  await sqlOf(tx)`delete from knowledge_group_measured where area_id = ${tx.area} and measurement_id = ${id}::uuid and question_id = ${question}::uuid and asked is null`
}
export async function listGroupMeasured(tx: AreaTx, ids: readonly string[]): Promise<Array<(GroupMeasuredRow | { question: string; base: string; asked: null }) & { of: string; text: string }>> {
  return all(await sqlOf(tx)<{ of: string; question: string; text: string; base: string; asked: string | null; place: number | null; alone: number | null; byAge: string | null; lacks: string | null; ms: number; aloneMs: number }>`
    select d.measurement_id::text as of, d.question_id::text as question, q.question as text, d.base_id as base, to_jsonb(d.asked)::text as asked, d.place, d.alone, d.by_age::text as "byAge", d.lacks, d.ms, d.alone_ms as "aloneMs"
    from knowledge_group_measured d join knowledge_questions q on q.area_id = d.area_id and q.id = d.question_id
    where d.area_id = ${tx.area} and d.measurement_id::text = any(${words(tx, ids)}) order by d.base_id, d.question_id`)
    .map(({ asked, byAge, ...row }) => (asked === null ? { of: row.of, question: row.question, text: row.text, base: row.base, asked } : { ...row, asked: JSON.parse(asked) as string[], byAge: JSON.parse(byAge ?? '[]') as Array<number | null> }))
}
