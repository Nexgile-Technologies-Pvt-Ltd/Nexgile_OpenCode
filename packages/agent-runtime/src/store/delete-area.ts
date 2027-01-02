/**
 * Deletes everything of a closed area (docs/agents/close-an-area.md). Only with the login of the owner of the tables: the one of the program may delete no record before its time, and so a
 * program that somebody has broken into cannot do this either.
 */
import { SQL } from 'bun'
import { openingError } from './errors.ts'

export type AreaDeleted =
  | { kind: 'deleted'; rows: number; people: number }
  /** `another_database`: the area there is another one of this name, or none. */
  | { kind: 'another_database' | 'not_closed' | 'deleted_before' }
  /** Runs that are not over, or something that has to stay for a legal case. */
  | { kind: 'held'; openRuns: number; holds: number }
  /** These tables are not ours: it is the login of somebody else. */
  | { kind: 'not_the_owner' }

const FOREIGN_KEY = '23503'

export interface AreaDeletionOptions {
  by: string
  at: Date
  /** What `noteDeletionOf` has written. */
  word: string
  /** Its files, after everything was looked at that could be against it. */
  deleteFiles(): Promise<void>
  /** What the engine keeps beside the database for these runs. */
  forgetRuns(runs: string[]): Promise<void>
  /** After each table with something in it. */
  onTable?(name: string, rows: number): void
}

/** Whoever is stopped in the middle does it again: what is gone is gone, and the area counts as deleted only at the end. */
export async function deleteAreaRows(ownerUrl: string, area: string, { by, at, word, deleteFiles, forgetRuns, onTable = () => {} }: AreaDeletionOptions): Promise<AreaDeleted> {
  const sql = new SQL(ownerUrl, { max: 1, connectionTimeout: 10 })
  /** The rules about rows hold for the owner too. */
  const inside = <T>(work: (tx: SQL) => Promise<T>, what = area): Promise<T> => sql.begin(async (tx) => {
    await tx`select set_config('agent_runtime.area_id', ${what}, true)`
    return work(tx as unknown as SQL)
  }) as Promise<T>
  try {
    const [found] = (await inside((tx) => tx`
      select closed_at is not null as "isClosed", settings ->> 'deletion' is not distinct from ${word}::text as "isSame", deleted_at is not null as "isDeleted", pg_has_role(c.relowner, 'usage') as "isOwner",
        (select count(*)::int from runs where area_id = ${area} and ended_at is null) as "openRuns", (select count(*)::int from legal_holds where area_id = ${area} and ended_at is null) as holds
      from areas a, pg_class c where a.id = ${area} and c.oid = 'areas'::regclass`)) as { isClosed: boolean; isSame: boolean; isDeleted: boolean; isOwner: boolean; openRuns: number; holds: number }[]
    if (!found?.isSame && !found?.isDeleted) return { kind: 'another_database' }
    if (found.isDeleted) return { kind: 'deleted_before' }
    if (!found.isClosed) return { kind: 'not_closed' }
    if (!found.isOwner) return { kind: 'not_the_owner' }
    if (found.openRuns + found.holds > 0) return { kind: 'held', openRuns: found.openRuns, holds: found.holds }

    await deleteFiles()
    const people = ((await inside((tx) => tx`select distinct person_id as id from area_roles where area_id = ${area}`)) as { id: string }[]).map(({ id }) => id)
    let rows = await forgetEngine(inside, area, forgetRuns)
    const tables = await inOrder(sql)
    // what goes writes down here and there that it went, so one look more until nothing is there
    for (let more = -1; more !== 0; rows += more) {
      more = 0
      for (const table of tables) {
        const { count } = (await inside((tx) => tx`delete from ${tx(table)} where area_id = ${area}`)) as unknown as { count: number }
        if (count > 0) onTable(table, count)
        more += count
      }
    }
    let gone = 0
    for (const person of people) gone += await inside((tx) => deletePerson(tx, person), '*').catch((err: unknown) => {
      // somebody else's record names them, for example for a decision in another area
      if ((err as { errno?: string }).errno === FOREIGN_KEY) return 0
      throw err
    })
    const noted = (await inside((tx) => tx`update areas set name = id, settings = '{}', parts_from_start = '{}', deleted_at = ${at}, deleted_by = ${by} where id = ${area} and closed_at is not null`)) as unknown as { count: number }
    // somebody has put it back meanwhile, and it goes on as an empty one
    return noted.count === 0 ? { kind: 'not_closed' } : { kind: 'deleted', rows, people: gone }
  } catch (err) {
    throw openingError(err, 'the tables')
  } finally {
    await sql.close().catch(() => {})
  }
}

type Inside = <T>(work: (tx: SQL) => Promise<T>, what?: string) => Promise<T>
/** `run`: the column with the id of the run. */
type EngineTable = { place: string; name: string; run: string }

/**
 * The steps of its runs. The engine has tables of its own, which know a run and no area. So has the library below it, with the input of each run and the result of each step: its first
 * table is the one of the runs, because whoever still writes there is waited for.
 */
async function forgetEngine(inside: Inside, area: string, forgetRuns: (runs: string[]) => Promise<void>): Promise<number> {
  const tables = ((await inside((tx) => tx`
    select n.nspname as place, c.relname as name, a.attname as run from pg_class c join pg_namespace n on n.oid = c.relnamespace join pg_attribute a on a.attrelid = c.oid and not a.attisdropped
    where c.relkind in ('r', 'p') and (n.nspname, a.attname) in (('agent_engine', 'run_id'), ('agent_engine_dbos', 'workflow_uuid')) order by n.nspname, c.relname <> 'workflow_status', c.relname`)) as EngineTable[])
  let rows = 0
  for (const holds of tables) for (;;) {
    const runs = ((await inside((tx) => tx`
      select r.id from runs r where r.area_id = ${area} and exists (select 1 from ${tx(holds.place)}.${tx(holds.name)} e where e.${tx(holds.run)} = r.id) limit 1000`)) as { id: string }[]).map(({ id }) => id)
    if (runs.length === 0) break
    await forgetRuns(runs)
    for (const { place, name, run } of tables) {
      rows += ((await inside((tx) => tx`delete from ${tx(place)}.${tx(name)} where ${tx(run)} in (select jsonb_array_elements_text(${JSON.stringify(runs)}::text::jsonb))`)) as unknown as { count: number }).count
    }
  }
  return rows
}

/** Nobody knows them here any more, and no other area has given them a role. Somebody who was turned off stays, or they could come in again. */
const deletePerson = async (tx: SQL, id: string): Promise<number> =>
  ((await tx`delete from people p where id = ${id} and deactivated_at is null and not exists (select 1 from area_roles r where r.person_id = p.id)`) as unknown as { count: number }).count

/** Every table with rows of areas: first the ones that no other one of them points to. */
async function inOrder(sql: SQL): Promise<string[]> {
  const all = ((await sql`
    select c.relname as name from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attname = 'area_id' and not a.attisdropped
    where c.relkind in ('r', 'p') and not c.relispartition and c.relnamespace = 'public'::regnamespace order by 1`) as { name: string }[]).map(({ name }) => name)
  const points = (await sql`
    select f.relname as "from", t.relname as "to" from pg_constraint c join pg_class f on f.oid = c.conrelid join pg_class t on t.oid = c.confrelid
    where c.contype = 'f' and c.conparentid = 0 and c.confdeltype = 'a' and c.conrelid <> c.confrelid and f.relnamespace = 'public'::regnamespace`) as { from: string; to: string }[]
  const [order, left] = [[] as string[], new Set(all)]
  while (left.size > 0) {
    const free = [...left].filter((table) => !points.some(({ from, to }) => to === table && left.has(from)))
    if (free.length === 0) throw new Error(`These tables point to each other: ${[...left].join(', ')}`)
    for (const table of free) left.delete(table)
    order.push(...free)
  }
  return order
}
