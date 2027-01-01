/**
 * Indexes that the role of a program cannot use as they were meant. Under row-level security PostgreSQL uses an index for a question of that role only where the comparison is
 * leakproof: it tells nobody anything of a row that the rules keep from them. `=` and `<` of text, numbers, times and ids are, and so is `md5()`. `lower()`, `left()`, `->>` of a JSON
 * value, `coalesce()`, and the comparison of citext, of numeric, of JSON and of arrays are not. An index on one of those is skipped in silence, and the question reads every row of the
 * organisation or area. It looks right in a test with ten rows, and in `psql` as the owner of the tables.
 *
 * The tests of both databases (`indexes-for-somebody.integration.ts`) hold a list of these indexes with who uses each of them. Three ways let one serve: a column with the value as it is
 * asked for, a function of the owner (`security definer`) that answers with the ids, or another question.
 */
import type { SQL } from 'bun'

export interface IndexForNobody {
  table: string
  index: string
  /** The columns of it that the role cannot use, as PostgreSQL writes them. */
  columns: string[]
}

/** Not unique ones: those keep a value to one row, which the rules do not change. */
export async function indexesForNobody(sql: SQL): Promise<IndexForNobody[]> {
  const leaky = new Set(((await sql`select proname as name from pg_proc where pronamespace in ('pg_catalog'::regnamespace, 'public'::regnamespace) group by 1 having not bool_and(proleakproof)`) as Array<{ name: string }>).map(({ name }) => name))
  const rows = (await sql`
    select c.relname as "table", x.relname as "index", pg_get_indexdef(i.indexrelid, k.n::int, true) as "column", (i.indkey::int2[])[k.n - 1] = 0 as "isMade",
      -- "=" of a btree, and whatever else an index of another kind finds
      (select coalesce(bool_and(p.proleakproof), false) from pg_amop o join pg_operator q on q.oid = o.amopopr join pg_proc p on p.oid = q.oprcode
        where o.amopfamily = s.opcfamily and o.amoplefttype = s.opcintype and o.amoprighttype = s.opcintype and o.amoppurpose = 's' and (m.amname <> 'btree' or o.amopstrategy = 3)) as "isClosed"
    from pg_index i join pg_class c on c.oid = i.indrelid join pg_class x on x.oid = i.indexrelid join pg_am m on m.oid = x.relam
      cross join lateral unnest(i.indclass::oid[]) with ordinality k (class, n) join pg_opclass s on s.oid = k.class
    where c.relnamespace = 'public'::regnamespace and c.relrowsecurity and not c.relispartition and not i.indisunique
    order by 1, 2, k.n`) as Array<{ table: string; index: string; column: string; isMade: boolean; isClosed: boolean }>
  const found = new Map<string, IndexForNobody>()
  for (const { table, index, column, isMade, isClosed } of rows) {
    if (isClosed && !(isMade && tells(column, leaky))) continue
    const one = found.get(index) ?? { table, index, columns: [] }
    one.columns.push(column)
    found.set(index, one)
  }
  return [...found.values()]
}

/** `COALESCE` is no function for PostgreSQL, which takes it for one that tells something all the same. */
const tells = (made: string, leaky: ReadonlySet<string>): boolean =>
  /->|#>|\bcoalesce\(/i.test(made) || [...made.matchAll(/([a-z_][a-z0-9_]*)"?\(/g)].some(([, name]) => leaky.has(name!))
