/** Every row of a database several times over, for lists that are longer than one page. Only for tests. */

/** As much of a connection as this needs: the Runtime and the cloud service open theirs with different libraries. */
interface Sql {
  (text: TemplateStringsArray, ...values: unknown[]): PromiseLike<unknown>
  unsafe(text: string): PromiseLike<unknown>
  begin<T>(work: (tx: Sql) => Promise<T>): Promise<unknown>
}

interface Column {
  name: string
  n: number
  type: string
}

/**
 * A value that is another one for each `k`, and still of its kind: an id, a digest, a name. An id keeps the time that it begins with, so the rows that are
 * made from one row have come in the same moment.
 */
const OTHER = `create schema test_rows; create function test_rows.other(v text, k int) returns text language sql immutable as $$ select case
  when v ~ '^sha256:[0-9a-f]{64}$' then 'sha256:' || encode(sha256(convert_to(v || k, 'UTF8')), 'hex')
  when v ~ '^[0-9a-f]{16}$' then left(md5(v || k), 16)
  when v ~ '^[0-9a-f]{64}$' then encode(sha256(convert_to(v || k, 'UTF8')), 'hex')
  when v ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then left(v, 24) || left(md5(v || k), 12)
  when v ~ '@' then k || '-' || v else v || '-' || k end $$`

const other = ({ name, type }: Column, table: string): string => {
  const own = `t."${name}"`
  if (type === 'uuid') return `test_rows.other(${own}::text, k)::uuid`
  if (type === 'text') return `test_rows.other(${own}, k)`
  if (type === 'citext') return `test_rows.other(${own}::text, k)::citext`
  if (type.startsWith('int') || type === 'numeric') return `${own} + k * (select max("${name}") + 1 from "${table}")`
  if (type === 'bytea') return `sha256(${own} || k::text::bytea)`
  if (type === 'date') return `${own} - k`
  return type.startsWith('timestamp') ? `${own} - k * interval '1 millisecond'` : own
}

/**
 * Puts each row beside itself `times` times, with everything as it was but what has to be another in each row: the first column that will do in each unique
 * index, and those that `also` names. `only`: the rows of a table for which this is true. Nothing that hangs on a change of the tables happens. What a check of the table does not allow stays as it was.
 */
export async function repeatRows(connection: unknown, times: (table: string, rows: number) => number, { also = {}, only = {} }: { also?: Readonly<Record<string, readonly string[]>>; only?: Readonly<Record<string, string>> } = {}): Promise<void> {
  const sql = connection as Sql
  await sql.unsafe(OTHER)
  const tables = (await sql`select c.oid::int as oid, c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relispartition order by 2`) as Array<{ oid: number; name: string }>
  for (const { oid, name } of tables) {
    const [{ count }] = (await sql.unsafe(`select count(*)::int as count from "${name}"`)) as [{ count: number }]
    const most = count === 0 ? 0 : times(name, count)
    if (most === 0) continue
    const columns = (await sql`select a.attname as name, a.attnum::int as n, t.typname as type from pg_attribute a join pg_type t on t.oid = a.atttypid
      where a.attrelid = ${oid} and a.attnum > 0 and not a.attisdropped and a.attgenerated = ''`) as Column[]
    const byNumber = new Map(columns.map((one) => [one.n, one]))
    const indexes = (await sql`select array_to_json(i.indkey::int[])::text as keys, i.indpred is not null as "forSome" from pg_index i where i.indrelid = ${oid} and i.indisunique order by i.indisprimary desc`) as Array<{ keys: string; forSome: boolean }>
    const pointing = (await sql`select array_to_json(conkey)::text as keys from pg_constraint where conrelid = ${oid} and contype = 'f'`) as Array<{ keys: string }>
    const points = new Set(pointing.flatMap(({ keys }) => JSON.parse(keys) as number[]))
    // an index over what is counted from a column needs that column in `also`. What names a row of another table is the last choice: the rows stay with the thing that they belong to
    const wantedBy = (which: typeof indexes) => which.filter(({ keys }) => !(also[name] && (JSON.parse(keys) as number[]).includes(0))).map(({ keys }) => (JSON.parse(keys) as number[]).filter((n) => byNumber.has(n) && !['area_id', 'org_id'].includes(byNumber.get(n)!.name) && byNumber.get(n)!.type !== 'bool').toReversed())
      .filter((all) => all.length > 0).map((all) => [...all.filter((n) => !points.has(n)), ...all.filter((n) => points.has(n))])
    if (indexes.length === 0) continue
    const more = columns.filter((one) => also[name]?.includes(one.name)).map(({ n }) => n)
    const choicesFor = (which: typeof indexes) => wantedBy(which).reduce<number[][]>((choices, all) => choices.flatMap((chosen) => (all.some((n) => chosen.includes(n)) ? [chosen] : all.map((n) => [...chosen, n]))).slice(0, 24), [more])
    // an index for some rows only, such as "one that is open", says nothing about most of them
    for (const chosen of [...choicesFor(indexes.filter(({ forSome }) => !forSome)), ...choicesFor(indexes)]) {
      const isDone = await sql.begin(async (tx) => {
        await tx.unsafe('set local session_replication_role = replica')
        await tx.unsafe(`insert into "${name}" (${columns.map((one) => `"${one.name}"`).join(', ')}) overriding system value
          select ${columns.map((one) => (chosen.includes(one.n) ? other(one, name) : `t."${one.name}"`)).join(', ')} from "${name}" t cross join generate_series(1, ${most}) as k where ${only[name] ?? true}`)
        return true
      }).catch(() => false)
      if (isDone) break
    }
  }
  await sql.unsafe('analyze')
}
