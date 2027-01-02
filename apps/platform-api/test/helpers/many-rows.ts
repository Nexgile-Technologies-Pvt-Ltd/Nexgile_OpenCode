/** So many rows like one that is there, for tests of what happens when there are more than a list has: no service runs for them. */
import type { SQL } from 'bun'

const NAME = /^[a-z_]+$/

/**
 * Copies the row with this id `count` times. Each copy has an id of its own, and what `own` says of its columns as SQL, where `n` counts the copies from 1 and `t` is the row:
 * `{ number: '1000 + n', title: "'Theme ' || n" }`. Answers the ids in the order of `n`.
 */
export async function manyLike(sql: SQL, table: string, id: string, count: number, own: Readonly<Record<string, string>> = {}): Promise<string[]> {
  for (const name of [table, ...Object.keys(own)]) if (!NAME.test(name)) throw new Error(`${name} is no name of a table or a column`)
  const cells = Object.entries({ id: 'gen_random_uuid()', ...own }).flatMap(([name, value]) => [`'${name}'`, value])
  const made = (await sql.unsafe(
    `with made as (select n, jsonb_build_object(${cells.join(', ')}) as own from ${table} t cross join generate_series(1, $2::int) n where t.id = $1::uuid),
       put as (insert into ${table} overriding user value select (jsonb_populate_record(t, m.own)).* from ${table} t cross join made m where t.id = $1::uuid returning id)
     select m.own ->> 'id' as id from made m where (select count(*) from put) >= 0 order by m.n`,
    [id, count],
  )) as Array<{ id: string }>
  return made.map((r) => r.id)
}
