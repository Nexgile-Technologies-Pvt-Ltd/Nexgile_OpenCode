/**
 * How well a knowledge base finds the parts that its known questions want (KBS-5). One measurement asks all of them in one version of the base, for
 * several settings side by side, and keeps one row for each question and each way. A program that ends in the middle loses nothing: whoever goes on
 * asks what has no row yet.
 */
import type { JsonObject } from '../contracts/json.ts'
import { all, one, pageSize, partOf, sqlOf, type AreaTx } from './internal.ts'
import { type BaseRow, getBase, type MadeBy, type SearchSettings } from './knowledge-bases.ts'
import { saveableJson } from './saveable.ts'

/** The settings that somebody compares with those of the base. */
export type OtherSettings = Partial<Omit<SearchSettings, 'length' | 'shared' | 'draftUsd'>>

export interface MeasuredWay {
  /** What is different to the settings of the base. Null: nothing, these are they. */
  tries: OtherSettings | null
  /** All of them. Null: the base is from before there were settings. */
  settings: SearchSettings | null
}

export interface MeasurementRow {
  number: number
  /** The email that tells the owner of it. */
  id: string
  version: number
  /** The first one is how the base is searched. */
  ways: MeasuredWay[]
  /** The model whose vectors answered. Null: none did. */
  model: string | null
  /** `changed`: another version answers, or another model for the meaning, and nobody had to ask for it. */
  why: 'asked' | 'changed'
  /** `stopped`: somebody has ended it. `failed`: several programs have ended while they worked on it. What was measured by then is there. */
  state: 'open' | 'done' | 'stopped' | 'failed'
  /** So many there were at its beginning. */
  questions: number
  madeBy: MadeBy
  madeAt: Date
  endedAt: Date | null
  /** The one with which it was compared. */
  before: number | null
  /** That one was of the same version, so only the model for the meaning is another one. */
  isOfModel: boolean
  lost: number
  won: number
  /** With this one. More than one: a program has ended while it worked on it, and nothing was measured since. */
  tries: number
  /** So often it was asked once more what was asked while something was missing. */
  again: number
}
type RawMeasurement = Omit<MeasurementRow, 'madeBy' | 'ways'> & { ways: string; madeAs: MadeBy['kind']; maker: string }
const toMeasurement = ({ madeAs, maker, ways, ...row }: RawMeasurement): MeasurementRow => ({ ...row, ways: (JSON.parse(ways) as MeasuredWay[]).map((way) => ({ ...way, settings: way.settings && { ...way.settings, age: way.settings.age ?? null } })), madeBy: { kind: madeAs, id: maker } })
const isOfModel = (tx: AreaTx) =>
  partOf(tx)`exists (select 1 from knowledge_measurements e where e.area_id = m.area_id and e.base_id = m.base_id and e.number = m.before and e.version = m.version) as "isOfModel"`
const measurementColumns = (tx: AreaTx) => partOf(tx)`
  m.number, m.id::text as id, m.version, m.model, m.ways::text as ways, m.why, m.state, m.questions, m.made_as as "madeAs", m.made_by as maker, m.made_at as "madeAt", m.ended_at as "endedAt", m.before, m.lost, m.won, m.tries, m.again, ${isOfModel(tx)}`

/** Null: one is open already. The base has to be held. */
export async function addMeasurement(tx: AreaTx, base: string, { version, model, ways, why, questions, madeBy }: Pick<MeasurementRow, 'version' | 'model' | 'ways' | 'why' | 'questions' | 'madeBy'>, at: Date): Promise<number | null> {
  return one(await sqlOf(tx)<{ number: number }>`
    insert into knowledge_measurements (area_id, base_id, number, id, version, model, ways, why, state, questions, made_as, made_by, made_at)
    select ${tx.area}, ${base}, coalesce(max(number), 0) + 1, ${Bun.randomUUIDv7()}::uuid, ${version}, ${model}, ${saveableJson(ways)}::text::jsonb, ${why}, 'open', ${questions}, ${madeBy.kind}, ${madeBy.id}, ${at}
    from knowledge_measurements where area_id = ${tx.area} and base_id = ${base} having count(*) filter (where state = 'open') = 0 returning number`)?.number ?? null
}

export async function getMeasurement(tx: AreaTx, base: string, number: number): Promise<MeasurementRow | null> {
  const row = one(await sqlOf(tx)<RawMeasurement>`select ${measurementColumns(tx)} from knowledge_measurements m where m.area_id = ${tx.area} and m.base_id = ${base} and m.number = ${number}`)
  return row && toMeasurement(row)
}

/** The newest first, below `before`. */
export async function listMeasurements(tx: AreaTx, base: string, { before = null, state = null, limit }: { before?: number | null; state?: MeasurementRow['state'] | null; limit?: number } = {}): Promise<MeasurementRow[]> {
  return all(await sqlOf(tx)<RawMeasurement>`
    select ${measurementColumns(tx)} from knowledge_measurements m where m.area_id = ${tx.area} and m.base_id = ${base} and (${before}::int is null or m.number < ${before}::int) and (${state}::text is null or m.state = ${state}::text)
    order by m.number desc limit ${pageSize(limit, 100, 20)}`).map(toMeasurement)
}

/** The owner hears of this one as long as nothing newer was measured. */
export async function getMeasurementOfMessage(tx: AreaTx, id: string): Promise<{ base: BaseRow; measurement: MeasurementRow } | null> {
  const row = one(await sqlOf(tx)<RawMeasurement & { base: string }>`
    select m.base_id as base, ${measurementColumns(tx)} from knowledge_measurements m where m.area_id = ${tx.area} and m.id = ${id}::uuid
      and not exists (select 1 from knowledge_measurements n where n.area_id = m.area_id and n.base_id = m.base_id and n.number > m.number and n.state = 'done')`)
  if (!row) return null
  const { base, ...measurement } = row
  return { base: (await getBase(tx, base))!, measurement: toMeasurement(measurement) }
}

export type Worse = Pick<MeasurementRow, 'number' | 'version' | 'lost' | 'won' | 'isOfModel'>
/** Of the last one that is complete in each of these bases, when it was worse than the one before it. */
export async function listWorse(tx: AreaTx, bases: readonly string[]): Promise<Map<string, Worse>> {
  if (bases.length === 0) return new Map()
  const rows = all(await sqlOf(tx)<Worse & { base: string }>`
    select k.base, m.number, m.version, m.lost, m.won, ${isOfModel(tx)} from jsonb_array_elements_text(${JSON.stringify(bases)}::text::jsonb) k (base) cross join lateral (
      select area_id, base_id, number, version, before, lost, won from knowledge_measurements where area_id = ${tx.area} and base_id = k.base and state = 'done' order by number desc limit 1) m
    where m.lost > m.won`)
  return new Map(rows.map(({ base, ...worse }) => [base, worse]))
}

/**
 * The bases for which something has to be measured without that anybody asks: another version answers since `quietSince`, or the vectors of another model do,
 * and it has questions with a right part. Also when it was measured only by somebody who asked while a model was missing: nobody knows by that whether it is worse.
 */
export async function listToMeasure(tx: AreaTx, { quietSince, model }: { quietSince: Date; /** The one that makes the vectors. What still waits for it would be measured by its words alone. */ model: string | null }): Promise<string[]> {
  return all(await sqlOf(tx)<{ base: string }>`
    select b.id as base from knowledge_bases b
    cross join lateral (select v.answers_from from knowledge_versions v where v.area_id = b.area_id and v.base_id = b.id and v.number = b.in_use) v
    left join lateral (select l.version, l.state, l.made_at, l.ended_at from knowledge_measurements l where l.area_id = b.area_id and l.base_id = b.id order by l.number desc limit 1) l on true
    where b.area_id = ${tx.area} and v.answers_from <= ${quietSince} and l.state is distinct from 'open'
      and (l.version is distinct from b.in_use or (l.state = 'done' and not exists (
        select 1 from knowledge_measurements o where o.area_id = b.area_id and o.base_id = b.id and o.version = b.in_use and ${saysHowGood(tx)}
          and ((o.model is not distinct from ${model}::text and not ${hadAnotherModel(tx)}) or not (${model}::text is null or exists (
            select 1 from search_models s where s.area_id = b.area_id and s.shelf_id = b.shelf_id and s.model = ${model} and s.ready_at is not null))))))
      -- a base that is changed all day long is measured for a tenth of the time
      and (l.ended_at is null or l.ended_at + 10 * (l.ended_at - l.made_at) <= ${quietSince})
      and exists (
        select 1 from knowledge_questions q join knowledge_marks m on m.area_id = q.area_id and m.question_id = q.id where q.area_id = b.area_id and q.base_id = b.id and q.state = 'known' and m.is_right)
      and (${model}::text is null or not exists (
        select 1 from search_work w join search_documents d on d.area_id = w.area_id and d.id = w.document_id
        where w.area_id = b.area_id and w.model = ${model} and not w.gave_up and d.shelf_id = b.shelf_id and d.editions @> b.in_use))
    order by v.answers_from, b.id`).map(({ base }) => base)
}

/** One that says how well the base itself searches: nothing was missing for any question, or it was tried again and again by itself (`changed`). */
const saysHowGood = (tx: AreaTx) =>
  partOf(tx)`o.state = 'done' and (o.why = 'changed' or not exists (select 1 from knowledge_measured d where d.area_id = o.area_id and d.base_id = o.base_id and d.number = o.number and d.way = 0 and d.lacks is not null))`

/** After `o`, something was measured with another model. Whoever goes back to the first one has changed the search once more. */
const hadAnotherModel = (tx: AreaTx) =>
  partOf(tx)`exists (select 1 from knowledge_measurements x where x.area_id = o.area_id and x.base_id = o.base_id and x.number > o.number and x.state = 'done' and x.model is distinct from o.model)`

/** Whether it is known how well this version finds with this model. `except`: beside this measurement. */
export async function isVersionMeasured(tx: AreaTx, base: string, { version, model }: Pick<MeasurementRow, 'version' | 'model'>, except: number | null = null): Promise<boolean> {
  return (await sqlOf(tx)`
    select 1 from knowledge_measurements o where o.area_id = ${tx.area} and o.base_id = ${base} and o.version = ${version} and o.model is not distinct from ${model}::text and o.number is distinct from ${except}::int and ${saysHowGood(tx)} and not ${hadAnotherModel(tx)} limit 1`).length > 0
}

/** The model whose vectors answer here now: the one of the settings when it has read everything, and until then the one before it. */
export async function modelThatAnswers(tx: AreaTx, shelf: string, wanted: string | null): Promise<string | null> {
  if (wanted === null) return null
  return one(await sqlOf(tx)<{ model: string }>`
    select model from search_models where area_id = ${tx.area} and shelf_id = ${shelf}::uuid and ready_at is not null order by (model = ${wanted}) desc, made_at desc limit 1`)?.model ?? null
}

/** The next open one, for `holder` until `until`. */
export async function takeMeasurement(tx: AreaTx, holder: string, now: Date, until: Date): Promise<(MeasurementRow & { base: string }) | null> {
  const row = one(await sqlOf(tx)<RawMeasurement & { base: string }>`
    update knowledge_measurements m set held_by = ${holder}, held_until = ${until}, tries = m.tries + 1 where m.area_id = ${tx.area} and (m.base_id, m.number) = (
      select n.base_id, n.number from knowledge_measurements n where n.area_id = ${tx.area} and n.state = 'open' and (n.held_until is null or n.held_until <= ${now}) order by n.made_at limit 1 for update skip locked)
    returning m.base_id as base, ${measurementColumns(tx)}`)
  if (!row) return null
  const { base, ...measurement } = row
  return { base, ...toMeasurement(measurement) }
}

/** It goes on. False: another program has it now, or somebody has ended it. Then nothing may be written for it. */
export async function holdMeasurement(tx: AreaTx, base: string, number: number, holder: string, until: Date): Promise<boolean> {
  return (await sqlOf(tx)`update knowledge_measurements set held_until = ${until}, tries = 1 where area_id = ${tx.area} and base_id = ${base} and number = ${number} and held_by = ${holder} and state = 'open' returning number`).length > 0
}

/** Gives back what this program holds. Without `until` it was no attempt: the program ends, or somebody pressed Stop. With it, nobody takes it before then. */
export async function letGoMeasurements(tx: AreaTx, holder: string, until: Date | null = null): Promise<void> {
  await sqlOf(tx)`
    update knowledge_measurements set held_by = null, held_until = ${until}, tries = greatest(0, tries - ${until === null ? 1 : 0}) where area_id = ${tx.area} and held_by = ${holder} and state = 'open'`
}

/** It waited until a model answers again, and somebody wants it now. */
export async function hurryMeasurement(tx: AreaTx, base: string, number: number): Promise<void> {
  await sqlOf(tx)`update knowledge_measurements set held_until = null where area_id = ${tx.area} and base_id = ${base} and number = ${number} and state = 'open' and held_by is null`
}

/** False: it is over already. */
export async function endMeasurement(tx: AreaTx, base: string, number: number, { state, before = null, lost = 0, won = 0 }: { state: 'done' | 'stopped' | 'failed'; before?: number | null; lost?: number; won?: number }, at: Date): Promise<boolean> {
  return (await sqlOf(tx)`
    update knowledge_measurements set state = ${state}, ended_at = ${at}, before = ${before}, lost = ${lost}, won = ${won}, held_by = null, held_until = null
    where area_id = ${tx.area} and base_id = ${base} and number = ${number} and state = 'open' returning number`).length > 0
}

/** Only the newest ones stay, with their rows. */
export async function forgetMeasurements(tx: AreaTx, base: string, keep: number): Promise<number> {
  return (await sqlOf(tx)`
    delete from knowledge_measurements where area_id = ${tx.area} and base_id = ${base} and state <> 'open'
      and number <= (select number from knowledge_measurements where area_id = ${tx.area} and base_id = ${base} order by number desc offset ${keep} limit 1) returning number`).length
}

// --- What was measured --------------------------------------------------------------------------------------------------------

/** One of the parts that a question found: the document, the number of the part, its score, and what somebody has said of it. */
export interface MeasuredPart extends JsonObject {
  d: string
  n: number
  s: number
  is: 'right' | 'wrong' | null
}

export interface MeasuredRow {
  question: string
  way: number
  /** Of the first right part among those that an agent gets, from 1. Null: it is not among them. */
  place: number | null
  /** The same of the first one that somebody has marked as wrong. */
  wrongPlace: number | null
  /** It does not count. `gone`: no document with a right part is in this version. `text_gone`: they are there, and say something else. `not_marked`: nobody has marked a right one. */
  why: 'gone' | 'text_gone' | 'not_marked' | null
  /** What was missing for this search, such as `meaning: away`. Then it is not compared with another measurement. */
  lacks: string | null
  ms: number
  found: MeasuredPart[]
}

/** The questions of which something is not measured yet, with the ways that are missing. */
export async function listUnmeasured(tx: AreaTx, base: string, number: number, { ways, madeAt }: { ways: number; madeAt: Date }, limit: number): Promise<Array<{ question: string; ways: number[] }>> {
  return all(await sqlOf(tx)<{ question: string; ways: string }>`
    select q.id::text as question, jsonb_agg(w.way order by w.way)::text as ways from knowledge_questions q cross join generate_series(0, ${ways - 1}::int) w (way)
    where q.area_id = ${tx.area} and q.base_id = ${base} and q.state = 'known' and q.made_at <= ${madeAt}
      and not exists (select 1 from knowledge_measured d where d.area_id = q.area_id and d.base_id = q.base_id and d.number = ${number} and d.way = w.way and d.question_id = q.id)
    group by q.id order by q.id limit ${limit}`).map(({ question, ways: missing }) => ({ question, ways: JSON.parse(missing) as number[] }))
}

/** What is there already stays as it is. A question that somebody has deleted in the meantime is left out. */
export async function addMeasured(tx: AreaTx, base: string, number: number, rows: readonly MeasuredRow[]): Promise<void> {
  await sqlOf(tx)`
    insert into knowledge_measured (area_id, base_id, number, way, question_id, place, wrong_place, why, lacks, ms, found)
    select ${tx.area}, ${base}, ${number}, r.way, r.question, r.place, r."wrongPlace", r.why, r.lacks, r.ms, r.found
    from jsonb_to_recordset(${JSON.stringify(rows)}::text::jsonb) as r (question uuid, way int, place int, "wrongPlace" int, why text, lacks text, ms int, found jsonb)
    where exists (select 1 from knowledge_questions q where q.area_id = ${tx.area} and q.id = r.question for key share) on conflict do nothing`
}

/** What was asked while something was missing is asked once more, from `until` on. */
export async function measureAgain(tx: AreaTx, base: string, number: number, until: Date): Promise<void> {
  const sql = sqlOf(tx)
  await sql`delete from knowledge_measured where area_id = ${tx.area} and base_id = ${base} and number = ${number} and lacks is not null`
  await sql`update knowledge_measurements set held_by = null, held_until = ${until}, again = again + 1, tries = 0 where area_id = ${tx.area} and base_id = ${base} and number = ${number} and state = 'open'`
}

export type MeasuredShort = Omit<MeasuredRow, 'found'>

/** Every row of these measurements, without the parts. `way`: only of this one. */
export async function listMeasuredShort(tx: AreaTx, base: string, numbers: readonly number[], way: number | null = null): Promise<Array<MeasuredShort & { number: number }>> {
  if (numbers.length === 0) return []
  return all(await sqlOf(tx)<MeasuredShort & { number: number }>`
    select number, question_id::text as question, way, place, wrong_place as "wrongPlace", why, lacks, ms from knowledge_measured
    where area_id = ${tx.area} and base_id = ${base} and number = any(array(select jsonb_array_elements_text(${JSON.stringify(numbers)}::text::jsonb)::int)) and (${way}::int is null or way = ${way}::int) order by number, way, question_id`)
}

/** What these questions found in each way. */
export async function listMeasuredOf(tx: AreaTx, base: string, number: number, questions: readonly string[]): Promise<MeasuredRow[]> {
  if (questions.length === 0) return []
  return all(await sqlOf(tx)<Omit<MeasuredRow, 'found'> & { found: string }>`
    select question_id::text as question, way, place, wrong_place as "wrongPlace", why, lacks, ms, found::text as found from knowledge_measured
    where area_id = ${tx.area} and base_id = ${base} and number = ${number} and question_id = any(array(select jsonb_array_elements_text(${JSON.stringify(questions)}::text::jsonb)::uuid)) order by question_id desc, way`).map((row) => ({ ...row, found: JSON.parse(row.found) as MeasuredPart[] }))
}

/** What documents are called, also those of an older version. One that was deleted is not among them. */
export async function namesOfDocuments(tx: AreaTx, ids: readonly string[]): Promise<Map<string, { name: string; title: string }>> {
  if (ids.length === 0) return new Map()
  const rows = all(await sqlOf(tx)<{ id: string; name: string; title: string }>`
    select d.id, d.name, d.title from (select distinct value::uuid as id from jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb)) k cross join lateral (
      select id::text as id, name, title from search_documents where area_id = ${tx.area} and id = k.id limit 1) d`)
  return new Map(rows.map(({ id, name, title }) => [id, { name, title }]))
}

/** The settings that are measured beside those of the base. Null: nobody has chosen any, and the usual ones are. */
export async function getCompared(tx: AreaTx, base: string): Promise<OtherSettings[] | null> {
  const compared = one(await sqlOf(tx)<{ compared: string | null }>`select compared::text as compared from knowledge_bases where area_id = ${tx.area} and id = ${base}`)?.compared ?? null
  return compared === null ? null : (JSON.parse(compared) as OtherSettings[])
}

/** The base has to be held. */
export async function setCompared(tx: AreaTx, base: string, compared: readonly OtherSettings[]): Promise<void> {
  await sqlOf(tx)`update knowledge_bases set compared = ${saveableJson(compared)}::text::jsonb where area_id = ${tx.area} and id = ${base}`
}
