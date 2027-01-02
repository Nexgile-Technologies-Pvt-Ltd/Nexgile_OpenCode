/** Which versions of each model have answered in an area, and since when: a maker can put another model behind the same name. */
import { startOf } from '@nexgile/agent-spec/cut'
import { all, one, sqlOf, type AreaTx } from './internal.ts'
import { madeSaveable } from './saveable.ts'

export interface ModelVersionRow {
  connection: string
  /** The name in the settings. */
  model: string
  /** What the maker calls the one that answered. */
  version: string
  firstAt: Date
  lastAt: Date
}

/** A server that gives each answer another version says nothing with them, and must not fill the table: more new ones than this in a day are not written down. */
const MOST_NEW_IN_A_DAY = 6
const LONGEST = 200
/** Of each model, so many stay. */
const MOST_KEPT = 20

/** It has answered as this version. `isNew`: it never did before, and then `before` is the one that answered last until now, or null. */
export async function answeredAs(tx: AreaTx, { connection, model, version: said }: Pick<ModelVersionRow, 'connection' | 'model' | 'version'>, at: Date): Promise<{ isNew: boolean; before: ModelVersionRow | null }> {
  const sql = sqlOf(tx)
  const version = madeSaveable(startOf(said, LONGEST))
  const known = await sql`
    update model_versions set last_at = greatest(last_at, ${at}) where area_id = ${tx.area} and connection = ${connection} and model = ${model} and version = ${version} returning version`
  if (known.length > 0) return { isNew: false, before: null }
  const before = one(await sql<ModelVersionRow>`
    select connection, model, version, first_at as "firstAt", last_at as "lastAt" from model_versions
    where area_id = ${tx.area} and connection = ${connection} and model = ${model} order by last_at desc, first_at desc limit 1`)
  const added = await sql`
    insert into model_versions (area_id, connection, model, version, first_at, last_at)
    select ${tx.area}, ${connection}::text, ${model}::text, ${version}::text, ${at}::timestamptz, ${at}::timestamptz
    where (select count(*) from model_versions where area_id = ${tx.area} and connection = ${connection} and model = ${model} and first_at > ${at}::timestamptz - interval '1 day') < ${MOST_NEW_IN_A_DAY}::int
    on conflict (area_id, connection, model, version) do nothing returning version`
  // another copy of the program was quicker, and tells it
  if (added.length === 0) return { isNew: false, before: null }
  await sql`
    delete from model_versions where area_id = ${tx.area} and connection = ${connection} and model = ${model} and version in (
      select version from model_versions where area_id = ${tx.area} and connection = ${connection} and model = ${model} order by last_at desc, first_at desc offset ${MOST_KEPT}::int)`
  return { isNew: true, before }
}

/** Of each model the one that answered last comes first. */
export async function listModelVersions(tx: AreaTx): Promise<ModelVersionRow[]> {
  return all(await sqlOf(tx)<ModelVersionRow>`
    select connection, model, version, first_at as "firstAt", last_at as "lastAt" from model_versions where area_id = ${tx.area} order by connection, model, last_at desc, first_at desc`)
}

/** What nobody has asked since `before`. The last version of a model that an area still has stays: the next answer is held against it. `inUse`: the models of the settings. */
export async function deleteOldModelVersions(tx: AreaTx, before: Date, inUse: ReadonlyArray<Pick<ModelVersionRow, 'connection' | 'model'>>): Promise<void> {
  await sqlOf(tx)`
    delete from model_versions v where v.area_id = ${tx.area} and v.last_at < ${before} and not (
      exists (select 1 from jsonb_to_recordset(${JSON.stringify(inUse.map(({ connection, model }) => ({ connection, model })))}::text::jsonb) as used (connection text, model text) where used.connection = v.connection and used.model = v.model)
      and not exists (select 1 from model_versions o where o.area_id = v.area_id and o.connection = v.connection and o.model = v.model and (o.last_at, o.first_at, o.version) > (v.last_at, v.first_at, v.version)))`
}
