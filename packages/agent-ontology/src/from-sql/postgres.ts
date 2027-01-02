/** Reads what a PostgreSQL database says about itself, from version 13 on. */
import { SqlFailed, asList, asNumber, asText, orNull, withoutBroken, type SqlConnection, type WhyOf } from './connection.ts'
import { digitsOf, placeOf, tableKey, type AccountReport, type ColumnDescription, type ColumnKind, type DatabaseReader, type KeyAnswer, type KeyQuestion, type LinkQuestion, type Matches, type NotRead, type RowCount, type SearchAnswer, type SearchQuestion, type TableDescription, type TableListing, type TableName } from './describe.ts'
import { LARGE, ROWS, SEARCHED, VALUES } from './limits.ts'
import { countRates } from './rates.ts'
import { countTree } from './trees.ts'
import { countDays } from './written-days.ts'

const KINDS: Record<string, ColumnKind> = {
  text: 'text', varchar: 'text', bpchar: 'text', name: 'text', citext: 'text', xml: 'text',
  int2: 'integer', int4: 'integer', int8: 'integer', numeric: 'decimal', float4: 'decimal', float8: 'decimal', money: 'decimal',
  bool: 'boolean', date: 'date', timestamp: 'moment', timestamptz: 'moment', time: 'time', timetz: 'text', uuid: 'uuid', json: 'json', jsonb: 'json', bytea: 'binary',
}

export function kindOfType(type: string, scale: number | null = null): ColumnKind {
  return type === 'numeric' && scale !== null && scale <= 0 ? 'integer' : (KINDS[type] ?? 'other')
}

/** A name as it is written in a query. */
export const quoted = (name: string): string => `"${name.replaceAll('"', '""')}"`
export const tableName = (name: TableName): string => `${quoted(name.schema)}.${quoted(name.name)}`
const table = tableName
/**
 * Whether something stands in a column. Many systems never write `null`: what nobody has filled in is a text without a letter there, and that
 * is no value that has to be on another side, and no key.
 */
const hasValue = (column: string): string => `btrim(${column}::text) <> ''`
export const valueOrNull = (column: string): string => `case when ${hasValue(column)} then ${column} end`

/** The server has no room or no time for anybody, which says nothing about a table. */
const inTrouble = (code: string): boolean => /^(?:53|57)/.test(code)
export const whyOf: WhyOf = ({ code }) => {
  if (code === '42501') return 'no_right'
  if (code === '57014' || code === '55P03') return 'too_slow'
  if (['42P01', '42703', '3F000'].includes(code)) return 'gone'
  // A row in a view, a function or another server under it, a damaged page. What is left of class 42 is a query of ours that is wrong
  return /^(?:2[1235]|2F|3[89]|40|54|58|HV|P0|XX)/.test(code) ? 'failed' : null
}
/** Without the words of the database, because those can quote a value. */
const brokenView = (error: SqlFailed): string | null => {
  const { code } = error
  if (['no_right', 'too_slow'].includes(whyOf(error)!) || inTrouble(code)) return null
  const what = code === '22012' ? 'it divides by zero' : code.startsWith('22') ? 'a value in it does not fit' : code === '25006' ? 'it writes when somebody reads it' : /^(?:42|3F)/.test(code) ? 'something that it uses is not there' : code.startsWith('HV') ? 'the server behind it does not give it' : 'it fails'
  return `The database cannot read it: ${what} (${code}).`
}

/** No operator for these two types, or two texts with different orders of letters. */
export const differentTexts = (error: unknown): boolean => error instanceof SqlFailed && ['42883', '42P22', '42P21'].includes(error.code)

/** A value that says by itself where it belongs (`TELLING`). */
const telling = (value: string): string => `(length(${value}::text) > 3 and ${value}::text ~ '[0-9]' and ${value}::text ~ '[[:alpha:]]' or ${value}::text ~ '.@.')`

/** Tables of the database itself and of its extensions are not shown. A part of a partitioned table is not a table of its own. */
const TABLES = `
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  where c.relkind in ('r', 'p', 'v', 'm', 'f') and not c.relispartition
    and n.nspname not in ('pg_catalog', 'information_schema') and n.nspname !~ '^pg_(toast|temp)'
    and not exists (select from pg_depend d where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype = 'e')`
const READABLE = `(has_schema_privilege(n.oid, 'USAGE') and has_any_column_privilege(c.oid, 'SELECT'))`
/** What the database believes. A partitioned table has the sum of its parts. */
const ROWS_BELIEVED = `(case when c.relkind = 'p' then (select sum(nullif(p.reltuples, -1)) from pg_partition_tree(c.oid) t join pg_class p on p.oid = t.relid where t.isleaf) else nullif(c.reltuples, -1) end)::float8`

const IS_INVOKER = `coalesce(v.reloptions::text ~* 'security_invoker=(true|on|yes|1)', false)`
/** The policies of the table `t` that hold for a read of the role `r.role`. */
const POLICY = `from pg_policy p where p.polrelid = t.oid and p.polcmd in ('r', '*') and exists (select from unnest(p.polroles) as m(role) where case when m.role = 0 then true else pg_has_role(r.role, m.role, 'USAGE') end)`
/**
 * Those of the wanted tables and views whose rules can hide rows from this account. A view reads its tables with the rights of its owner, and one with `security_invoker` with those of the account, also behind another view. A policy `using (true)` lets
 * everything through, and hides nothing when no other one takes some of it away again.
 */
const HIDING_ROWS = (wanted: string): string => `
  with recursive reads(top, oid, role) as (
    select c.oid, c.oid, (select u.oid from pg_roles u where u.rolname = current_user) ${wanted}
    union
    select r.top, d.refobjid, case when ${IS_INVOKER} then (select u.oid from pg_roles u where u.rolname = current_user) else v.relowner end
    from reads r join pg_class v on v.oid = r.oid and v.relkind = 'v' join pg_rewrite w on w.ev_class = v.oid
    join pg_depend d on d.classid = 'pg_rewrite'::regclass and d.objid = w.oid and d.refclassid = 'pg_class'::regclass and d.refobjid <> v.oid
  )
  select distinct r.top::text as id from reads r join pg_class t on t.oid = r.oid and t.relrowsecurity join pg_roles u on u.oid = r.role and not u.rolsuper and not u.rolbypassrls
  where (t.relforcerowsecurity or not pg_has_role(r.role, t.relowner, 'USAGE'))
    and (not exists (select ${POLICY} and p.polpermissive and pg_get_expr(p.polqual, p.polrelid) = 'true') or exists (select ${POLICY} and not p.polpermissive and pg_get_expr(p.polqual, p.polrelid) <> 'true'))`

const WANTED = `from jsonb_to_recordset($1::text::jsonb) as w(schema text, name text) join pg_namespace n on n.nspname = w.schema join pg_class c on c.relnamespace = n.oid and c.relname = w.name and c.relkind in ('r', 'p', 'v', 'm', 'f')`
const chosenIn = (wanted: readonly TableName[]): string[] => [JSON.stringify(wanted.map(({ schema, name }) => ({ schema, name })))]

export function postgresReader(connection: SqlConnection, name: string): DatabaseReader {
  /** Rows that the database believes a table has, to know from which ones a sample is needed. */
  const believed = new Map<string, { rows: number | null; view: boolean }>()
  const rowCount = (rows: unknown): RowCount => (rows === null || rows === undefined ? { count: null, how: 'unknown' } : { count: Math.round(asNumber(rows)), how: 'statistics' })
  const remember = (one: TableName, rows: unknown, kind: unknown) => believed.set(tableKey(one), { rows: rows === null || rows === undefined ? null : asNumber(rows), view: kind === 'v' || kind === 'f' })

  async function sample(one: TableName): Promise<string> {
    if (!believed.has(tableKey(one))) {
      const [row] = await connection.query(`select ${ROWS_BELIEVED} as rows, c.relkind::text as kind from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = $1 and c.relname = $2`, [one.schema, one.name])
      remember(one, row?.rows, row?.kind)
    }
    const { rows, view } = believed.get(tableKey(one))!
    // Pages by chance, the same ones each time. Of a view, and of a table of another server, there are no pages: the limit of time holds
    return rows === null || view || rows <= LARGE ? '' : ` tablesample system (${Math.max(0.000_001, (100 * ROWS) / rows).toFixed(6)}) repeatable (1)`
  }

  return {
    engine: 'postgresql',
    name,

    async account(): Promise<AccountReport> {
      const [row] = await connection.query(
        `select current_user::text as name, r.rolsuper as super, r.rolcreatedb as createdb, r.rolcreaterole as createrole, r.rolbypassrls as bypass, r.rolreplication as replication,
          has_database_privilege(current_database(), 'CREATE') as create_schema,
          (select count(*)::int from pg_namespace n where n.nspname !~ '^pg_' and n.nspname <> 'information_schema' and has_schema_privilege(n.oid, 'CREATE')) as schemas,
          (select count(*)::int ${TABLES} and c.relkind in ('r', 'p', 'f') and has_table_privilege(c.oid, 'INSERT, UPDATE, DELETE, TRUNCATE')) as writable,
          (select min(n.nspname || '.' || c.relname) ${TABLES} and c.relkind in ('r', 'p', 'f') and has_table_privilege(c.oid, 'INSERT, UPDATE, DELETE, TRUNCATE')) as example,
          (select count(*)::int ${TABLES} and c.relkind in ('r', 'p', 'f') and pg_has_role(c.relowner, 'USAGE')) as owned,
          (select string_agg(g.rolname, ', ' order by g.rolname) from pg_roles g where g.rolname in ('pg_write_all_data', 'pg_execute_server_program', 'pg_write_server_files', 'pg_read_server_files', 'pg_signal_backend', 'pg_maintain') and pg_has_role(current_user, g.oid, 'MEMBER')) as groups
        from pg_roles r where r.rolname = current_user`,
        [],
      )
      const tooMuch: string[] = []
      if (!row) return { name: '', tooMuch: ['The database did not say what this account may do.'] }
      if (row.super === true) tooMuch.push('The account is a superuser: it may read, change and delete everything, also in other databases of this server.')
      else {
        if (asNumber(row.writable) > 0) tooMuch.push(`The account may change the rows of ${asNumber(row.writable)} ${asNumber(row.writable) === 1 ? 'table' : 'tables'}, such as ${String(row.example)}.`)
        if (asNumber(row.owned) > 0) tooMuch.push(`The account owns ${asNumber(row.owned)} ${asNumber(row.owned) === 1 ? 'table' : 'tables'}, so it may change and drop ${asNumber(row.owned) === 1 ? 'it' : 'them'}.`)
        if (asNumber(row.schemas) > 0) tooMuch.push(`The account may make new tables in ${asNumber(row.schemas)} ${asNumber(row.schemas) === 1 ? 'schema' : 'schemas'}.`)
        if (row.create_schema === true) tooMuch.push('The account may make new schemas in this database.')
        if (row.createdb === true) tooMuch.push('The account may make new databases.')
        if (row.createrole === true) tooMuch.push('The account may make other accounts and give them rights.')
        if (row.replication === true) tooMuch.push('The account may copy the whole server (replication).')
        if (row.bypass === true) tooMuch.push('The account passes by the rules that hide rows from other accounts.')
        if (asText(row.groups)) tooMuch.push(`The account is a member of ${String(row.groups)}.`)
      }
      return { name: String(row.name), tooMuch }
    },

    async list(): Promise<TableListing[]> {
      const rows = await connection.query(
        `select n.nspname::text as schema, c.relname::text as name, c.relkind::text as kind, ${ROWS_BELIEVED} as rows, ${READABLE} as readable, obj_description(c.oid, 'pg_class') as comment,
          (select count(*)::int from pg_attribute a where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped) as columns ${TABLES}`,
        [],
      )
      return rows
        .map((row): TableListing => {
          const one = { schema: String(row.schema), name: String(row.name) }
          remember(one, row.rows, row.kind)
          const comment = asText(row.comment)
          return { ...one, kind: row.kind === 'v' || row.kind === 'm' ? 'view' : 'table', columns: asNumber(row.columns), rows: row.kind === 'v' ? { count: null, how: 'unknown' } : rowCount(row.rows), readable: row.readable === true, ...(comment ? { comment } : {}) }
        })
        .sort((a, b) => (placeOf(a) < placeOf(b) ? -1 : 1))
    },

    async find(names) {
      const wanted = names.map((parts, at) => ({ at, name: parts.at(-1), schema: parts.at(-2), db: parts.at(-3) }))
      // The question itself runs with a path of its own, so the one of the account is taken for the moment in which its schemas are listed
      const rows = await connection.query(
        `with path as materialized (select current_schemas(true) as schemas from (select set_config('search_path', (select reset_val from pg_settings where name = 'search_path'), true) offset 0) own)
        select distinct on (w.at) w.at, n.nspname::text as schema, c.relname::text as name, ${READABLE} as readable
        from jsonb_to_recordset($1::text::jsonb) as w(at int, name text, schema text, db text) cross join path
        join pg_class c on c.relname = w.name and c.relkind in ('r', 'p', 'v', 'm', 'f') join pg_namespace n on n.oid = c.relnamespace
        where (w.db is null or w.db = current_database()) and (n.nspname = w.schema or w.schema is null and n.nspname = any(path.schemas))
        order by w.at, array_position(path.schemas, n.nspname)`,
        [JSON.stringify(wanted)],
      )
      const found = new Map(rows.map((row) => [asNumber(row.at), { schema: String(row.schema), name: String(row.name), readable: row.readable === true }]))
      return names.map((_, at) => found.get(at) ?? null)
    },

    // it has no masks of its own
    async hides(wanted) {
      const rows = await connection.query(`select n.nspname::text as schema, c.relname::text as name from (${HIDING_ROWS(WANTED)}) h join pg_class c on c.oid::text = h.id join pg_namespace n on n.oid = c.relnamespace`, chosenIn(wanted))
      const ruled = new Set(rows.map((row) => tableKey({ schema: String(row.schema), name: String(row.name) })))
      return wanted.map((one) => ({ someRows: ruled.has(tableKey(one)), masked: [] }))
    },

    async describe(wanted) {
      const chosen = chosenIn(wanted)
      const heads = await connection.query(`select c.oid::text as id, n.nspname::text as schema, c.relname::text as name, c.relkind::text as kind, ${ROWS_BELIEVED} as rows, ${READABLE} as readable, obj_description(c.oid, 'pg_class') as comment ${WANTED}`, chosen)
      const ruled = new Set((await connection.query(HIDING_ROWS(WANTED), chosen)).map((row) => String(row.id)))
      // A type can be a domain, which is another type with a check. Two steps down are enough for every one that people make.
      // From version 18 on a column can be "not null" for new rows, while old ones still hold nothing
      const columns = await connection.query(
        `select c.oid::text as id, a.attname::text as name, format_type(a.atttypid, a.atttypmod) as type,
          not a.attnotnull or exists (select from pg_constraint k where k.conrelid = c.oid and k.contype = 'n' and k.conkey = array[a.attnum] and not k.convalidated) as nullable, col_description(c.oid, a.attnum) as comment,
          (a.attidentity <> '' or coalesce(pg_get_expr(d.adbin, d.adrelid), '') like 'nextval(%') as counted,
          b.typname::text as base, b.typtype::text as sort, e.typname::text as item, e.typtype::text as item_sort, b.typcategory::text as category,
          case when b.typname in ('varchar', 'bpchar') and m.mod > 4 then m.mod - 4 end as max_length,
          case when b.typname = 'numeric' and m.mod > 4 then (((m.mod - 4) & 2047) # 1024) - 1024 end as scale,
          b.typname = 'citext' or exists (select from pg_collation l where l.oid = a.attcollation and not l.collisdeterministic) as loose,
          t.typname = 'citext' and lower('I') = 'i' as any_case,
          case when 'e' in (b.typtype, e.typtype) then (select json_agg(l.enumlabel order by l.enumsortorder) from pg_enum l where l.enumtypid = coalesce(e.oid, b.oid)) end as labels
        ${WANTED}
        join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
        join pg_type t on t.oid = a.atttypid
        left join pg_type t1 on t.typtype = 'd' and t1.oid = t.typbasetype
        left join pg_type t2 on t1.typtype = 'd' and t2.oid = t1.typbasetype
        join pg_type b on b.oid = coalesce(t2.oid, t1.oid, t.oid)
        cross join lateral (select case when t.typtype = 'd' then (case when t1.typtype = 'd' then t1.typtypmod else t.typtypmod end) else a.atttypmod end as mod) m
        left join pg_type e0 on b.typcategory = 'A' and e0.oid = b.typelem
        left join pg_type e on e.oid = case when e0.typtype = 'd' then e0.typbasetype else e0.oid end
        left join pg_attrdef d on d.adrelid = c.oid and d.adnum = a.attnum
        order by c.oid, a.attnum`,
        chosen,
      )
      const keys = await connection.query(
        `select c.oid::text as id, i.indisprimary as is_primary, (select json_agg(a.attname order by k.at) from unnest(i.indkey::int2[]) with ordinality k(num, at) join pg_attribute a on a.attrelid = c.oid and a.attnum = k.num where k.at <= i.indnkeyatts) as columns
        ${WANTED} join pg_index i on i.indrelid = c.oid and i.indisunique and i.indisvalid and i.indpred is null and i.indexprs is null join pg_class x on x.oid = i.indexrelid order by c.oid, i.indisprimary desc, x.relname`,
        chosen,
      )
      const constraints = await connection.query(
        `select c.oid::text as id, k.contype::text as kind, k.conname::text as name, pg_get_constraintdef(k.oid) as text, tn.nspname::text as to_schema, tc.relname::text as to_name,
          (select json_agg(a.attname order by u.at) from unnest(k.conkey) with ordinality u(num, at) join pg_attribute a on a.attrelid = c.oid and a.attnum = u.num) as columns,
          (select json_agg(a.attname order by u.at) from unnest(k.confkey) with ordinality u(num, at) join pg_attribute a on a.attrelid = k.confrelid and a.attnum = u.num) as to_columns
        ${WANTED} join pg_constraint k on k.conrelid = c.oid and k.contype in ('f', 'c') left join pg_class tc on tc.oid = k.confrelid left join pg_namespace tn on tn.oid = tc.relnamespace order by c.oid, k.conname`,
        chosen,
      )
      const byId = <T extends { id?: unknown }>(rows: T[]) => { const map = new Map<string, T[]>(); for (const row of rows) map.set(String(row.id), [...(map.get(String(row.id)) ?? []), row]); return map }
      const [columnsOf, keysOf, constraintsOf] = [byId(columns), byId(keys), byId(constraints)]
      const tables = heads.map((head): TableDescription => {
        const id = String(head.id)
        const one = { schema: String(head.schema), name: String(head.name) }
        remember(one, head.rows, head.kind)
        const own = constraintsOf.get(id) ?? []
        const checksOf = (column: string) => own.filter((row) => row.kind === 'c' && asList(row.columns).join() === column).map((row) => String(row.text))
        const comment = asText(head.comment)
        return {
          ...one,
          kind: head.kind === 'v' || head.kind === 'm' ? 'view' : 'table',
          ...(comment ? { comment } : {}),
          rows: head.kind === 'v' ? { count: null, how: 'unknown' } : rowCount(head.rows),
          readable: head.readable === true,
          ...(ruled.has(id) ? { someRowsOnly: true as const } : {}),
          columns: (columnsOf.get(id) ?? []).map((row) => columnFrom(row, checksOf(String(row.name)))),
          primaryKey: (keysOf.get(id) ?? []).filter((row) => row.is_primary === true).map((row) => asList(row.columns))[0] ?? null,
          uniqueKeys: (keysOf.get(id) ?? []).filter((row) => row.is_primary !== true).map((row) => asList(row.columns)),
          foreignKeys: own.filter((row) => row.kind === 'f').map((row) => ({ name: String(row.name), columns: asList(row.columns), to: { schema: String(row.to_schema), name: String(row.to_name) }, toColumns: asList(row.to_columns) })),
        }
      })
      const there = new Set(tables.map(tableKey))
      const notRead = wanted.filter((one) => !there.has(tableKey(one))).map((one): NotRead => ({ table: { schema: one.schema, name: one.name }, why: 'gone', message: `There is no table "${placeOf(one)}" any more.` }))
      // The whole row as a text needs every column
      return await withoutBroken({ tables, notRead }, (one) => believed.get(tableKey(one))!.view, (one) => connection.query(`select row(v.*)::text is null as empty from (select * from ${table(one)} limit 1) v`, []), brokenView)
    },

    async matches({ from, to, when }: LinkQuestion): Promise<Matches | null> {
      const columns = from.columns.map((column, index) => ({ from: quoted(column), to: quoted(to.columns[index]!), as: `v${index}` }))
      const part = `select ${columns.map((one) => `f.${one.from} as ${one.as}`).join(', ')} from ${table(from)} f`
      const filled = columns.map((one) => hasValue(`f.${one.from}`)).join(' and ') + (when ? ` and f.${quoted(when.column)}::text = $1` : '')
      const query = (compared: (one: { to: string; as: string }) => string, sampled: string) => `
        with part as materialized (${part}${sampled} where ${filled} limit ${ROWS + 1}), picked as materialized (select distinct * from part limit ${VALUES + 1})
        select (select count(*)::int from part) as looked, count(*)::int as values, count(*) filter (where exists (select from ${table(to)} t where ${columns.map(compared).join(' and ')}))::int as found, count(*) filter (where ${columns.map((one) => telling(`s.${one.as}`)).join(' or ')})::int as telling from picked s`
      const values = when ? [when.equals] : []
      const run = async (sampled: string): Promise<Matches | null> => {
        const read = async (compared: (one: { to: string; as: string }) => string) => (await connection.query(query(compared, sampled), values))[0]!
        let row
        try {
          row = await read((one) => `t.${one.to} = s.${one.as}`)
        } catch (error) {
          // A number in a text column, or two texts with different orders of letters
          if (!differentTexts(error)) throw error
          row = await read((one) => `t.${one.to}::text collate "C" = s.${one.as}::text collate "C"`)
        }
        const [looked, count, found] = [asNumber(row.looked), asNumber(row.values), asNumber(row.found)]
        return { values: count, found, all: sampled === '' && looked <= ROWS && count <= VALUES, telling: asNumber(row.telling) }
      }
      return await orNull(async () => {
        const sampled = await sample(from)
        const first = await run(sampled)
        // A column that is nearly always empty can be empty in every page of the sample
        return sampled !== '' && first!.values === 0 ? await run('') : first
      }, whyOf)
    },

    async search({ from, to }: SearchQuestion): Promise<SearchAnswer | null> {
      const query = (compared: (one: TableName & { column: string }) => string, sampled: string) => `
        with part as materialized (select f.${quoted(from.column)} as v from ${table(from)} f${sampled} where ${hasValue(`f.${quoted(from.column)}`)} limit ${ROWS}), picked as materialized (select distinct v from part limit ${SEARCHED})
        select (select count(*)::int from picked) as values, (select count(*)::int from picked s where ${telling('s.v')}) as telling, json_build_array(${to.map((one) => `(select count(*) from picked s where exists (select from ${table(one)} t where ${compared(one)}))`).join(', ')}) as found`
      return await orNull(async () => {
        const sampled = await sample(from)
        let rows
        try {
          rows = await connection.query(query((one) => `t.${quoted(one.column)} = s.v`, sampled), [])
        } catch (error) {
          if (!differentTexts(error)) throw error
          rows = await connection.query(query((one) => `t.${quoted(one.column)}::text collate "C" = s.v::text collate "C"`, sampled), [])
        }
        return { values: asNumber(rows[0]!.values), found: asList<number>(rows[0]!.found), telling: asNumber(rows[0]!.telling) }
      }, whyOf)
    },

    async isKey({ schema, name: one, columns }: KeyQuestion): Promise<KeyAnswer | null> {
      const list = columns.map(quoted)
      return await orNull(async () => {
        const [row] = await connection.query(
          `with part as materialized (select ${list.map((column) => `${valueOrNull(column)} as ${column}`).join(', ')} from ${table({ schema, name: one })} limit ${ROWS + 1})
          select (select count(*)::int from part) as rows, (select count(*)::int from (select distinct * from part) d) as different, (select count(*)::int from part where ${list.map((column) => `${column} is null`).join(' or ')}) as empty`,
          [],
        )
        return { rows: asNumber(row!.rows), different: asNumber(row!.different), empty: asNumber(row!.empty), all: asNumber(row!.rows) <= ROWS }
      }, whyOf)
    },

    async examples(one: TableName, column: string, limit: number): Promise<string[] | null> {
      return await orNull(async () => {
        const rows = await connection.query(
          `with part as materialized (select f.${quoted(column)}::text as value from ${table(one)} f${await sample(one)} where ${hasValue(`f.${quoted(column)}`)} limit ${ROWS}) select distinct value from part limit ${Math.floor(limit) + 1}`,
          [],
        )
        return rows.length > limit ? null : rows.map((row) => String(row.value)).sort()
      }, whyOf)
    },

    writtenDays: (one, asked) => orNull(async () => { const sampled = await sample(one); return await countDays(connection, 'postgresql', asked, (columns) => `select ${columns} from ${table(one)} f${sampled} limit ${ROWS}`) }, whyOf),
    exchangeRates: (one, asked) => orNull(async () => { const sampled = await sample(one); return await countRates(connection, 'postgresql', asked, (columns) => `select ${columns} from ${table(one)} f${sampled} limit ${ROWS}`, (text, rows) => `${text} limit ${rows}`) }, whyOf),
    treeShape: (one, from, to) => orNull(async () => { const sampled = await sample(one); return await countTree(connection, 'postgresql', from, to, (columns) => `select ${columns} from ${table(one)} f${sampled} limit ${ROWS}`) }, whyOf),
  }
}

function columnFrom(row: Record<string, unknown>, checks: readonly string[]): ColumnDescription {
  const list = row.category === 'A'
  const scale = row.scale === null ? null : asNumber(row.scale)
  const kind: ColumnKind = list ? 'list' : row.sort === 'e' ? 'text' : kindOfType(String(row.base), scale)
  const comment = asText(row.comment)
  // Where "Open" is "open" for the database, a check for "open" lets "Open" in, so it does not say what the rows hold
  const allowed = row.loose === true ? undefined : checks.map((text) => choicesInCheck(text, String(row.name), kind)).findLast((found) => found !== null)
  const inCheck = row.base === 'bpchar' ? allowed?.map((choice) => choice.replace(/ +$/, '')) : allowed
  const choices = row.sort === 'e' || row.item_sort === 'e' ? asList(row.labels) : inCheck
  return {
    name: String(row.name),
    kind,
    type: String(row.type),
    nullable: row.nullable !== false,
    ...(row.max_length === null || row.max_length === undefined ? {} : { maxLength: asNumber(row.max_length) }),
    ...(row.any_case === true ? { anyCase: true as const } : {}),
    ...(row.base === 'int8' || (kind === 'integer' && row.base === 'numeric') ? { big: true } : {}),
    ...digitsOf(kind, scale),
    ...(row.counted === true ? { counted: true } : {}),
    ...(comment ? { comment } : {}),
    ...(choices && choices.length > 0 ? { choices } : {}),
    ...(list ? { items: row.item_sort === 'e' ? 'text' : kindOfType(String(row.item)) } : {}),
  }
}

/** What a column may become before it is compared and still says the same. A text that becomes a number does not: "1.0" is 1 then. */
const SAME_AS_TEXT = 'text|character varying|bpchar'
const SAME_AS_NUMBER = `${SAME_AS_TEXT}|numeric|bigint|integer|smallint`

/**
 * The values of `CHECK (status = ANY (ARRAY['open'::text, 'paid'::text]))`, as PostgreSQL writes `status in ('open', 'paid')`. Null for every
 * other check, also for one that compares something made of the column: with `lower(status) in ('open')` the rows can hold "Open".
 */
export function choicesInCheck(text: string, column: string, kind: ColumnKind): string[] | null {
  // Texts first, so that a bracket or a word inside of one changes nothing
  const texts: string[] = []
  const name = [column, quoted(column)].map((one) => one.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')).join('|')
  const own = text
    .replace(/'((?:[^']|'')*)'/g, (_, value: string) => { texts.push(value.replaceAll("''", "'")); return `'${texts.length - 1}'` })
    .replace(new RegExp(`(?<![\\p{L}\\p{N}_$":])(?:${name})(?![\\p{L}\\p{N}_$"])`, 'gu'), '@')
    .replace(new RegExp(`@\\)?::(?:${kind === 'integer' ? SAME_AS_NUMBER : SAME_AS_TEXT})(?![\\w(])`, 'g'), '@')
  if (/@\)?::/.test(own)) return null
  const compared = own
    .replace(/::(?:character varying|timestamp without time zone|"[^"]+"|[a-z_][\w.]*)(?:\(\d+(?:,\s*\d+)?\))?(?:\[\])?/gi, '')
    .replace(/[()\s]/g, '')
  // That a value may be missing, or has to be there, is said by the column itself
  const bare = compared.replace(/^CHECK(?:@ISNULLOR|@ISNOTNULLAND)/i, 'CHECK').replace(/(?:OR@ISNULL|AND@ISNOTNULL)$/i, '')
  const value = "(?:'\\d+'|-?\\d+)"
  const list = new RegExp(`^CHECK@=ANYARRAY\\[(${value}(?:,${value})*)\\]$`, 'i').exec(bare)?.[1]
  const chain = new RegExp(`^CHECK(@=${value}(?:OR@=${value})*)$`, 'i').exec(bare)?.[1]
  const found = list?.split(',') ?? chain?.match(new RegExp(`=${value}`, 'g'))?.map((one) => one.slice(1))
  return found ? found.map((one) => (one.startsWith("'") ? texts[Number(one.slice(1, -1))]! : one)) : null
}
