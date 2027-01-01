/** Reads what an Oracle database (from 19c on) says about itself. A schema is the account that owns the tables. The same answers as `postgres.ts`. */
import { asNumber, asText, SqlFailed, type SqlConnection, type WhyOf } from './connection.ts'
import { digitsOf, placeOf, tableKey, type AccountReport, type ColumnDescription, type ColumnKind, type DatabaseReader, type ForeignKey, type Found, type RowCount, type TableDescription, type TableListing, type TableName } from './describe.ts'
import { plainReader, type Catalogue, type PlainSql } from './plain.ts'

const NO_RIGHT = ['ORA-01031', 'ORA-41900', 'ORA-01720', 'ORA-28112', 'ORA-28113']
export const ORACLE_TIMEOUT = 'ORA-01013'
const TOO_SLOW = [ORACLE_TIMEOUT, 'ORA-00040', 'ORA-01555', 'ORA-01652', 'ORA-00054']
/** What a row or a view can answer with: a value that does not fit, a view with errors, a function that raises one, a database behind a link. */
const BY_A_ROW = /^ORA-(?:01476|01722|01723|018[2-9]\d|01426|01427|01428|01489|06502|06503|06508|065[37]\d|04063|04061|04068|04091|12899|2\d{4}|0293\d|02019|02063|02068|12154|12170|125\d\d|22835|22849|22922|00932|00997|30926|40\d{3}|12801|1910\d|31011|29913|29400)$/
/** A schema that is there, with names that are not. A right that is missing looks the same up to version 21c. */
const GONE = ['ORA-00942', 'ORA-00904', 'ORA-04043']
const whyOf: WhyOf = ({ code }) => (NO_RIGHT.includes(code) ? 'no_right' : TOO_SLOW.includes(code) ? 'too_slow' : GONE.includes(code) ? 'gone' : BY_A_ROW.test(code) ? 'failed' : null)
/** Without the words of the database, because those can quote a value. */
const brokenView = (error: SqlFailed): string | null => {
  const { code } = error
  const why = whyOf(error)
  // a column that no function can take, such as a LONG, breaks no view
  if (why === null || why === 'no_right' || why === 'too_slow' || ['ORA-00997', 'ORA-00932', 'ORA-22849'].includes(code)) return null
  const what = code === 'ORA-01476' ? 'it divides by zero' : why === 'gone' || /^ORA-040/.test(code) ? 'something that it uses is not there, or has errors itself' : /^ORA-(?:020|121|125)/.test(code) ? 'the database behind it does not give it' : 'a value in it does not fit'
  return `The database cannot read it: ${what} (${code}).`
}

const quoted = (name: string): string => `"${name.replaceAll('"', '""')}"`
const isChar = (type: string): boolean => /^N?CHAR\b/i.test(type)
const isClob = (type: string): boolean => /^N?CLOB/i.test(type)

/** So many views one behind the other are followed. */
const MOST_VIEWS_DEEP = 10

export const oracleSql: PlainSql = {
  quoted,
  place: (at) => `:${at}`,
  part: ({ columns, table, where, rows, large }) => `select ${columns} from ${quoted(table.schema)}.${quoted(table.name)}${large ? ` sample block (${large.percent}) seed (1)` : ''} f${where === null ? '' : ` where ${where}`} fetch first ${rows} rows only`,
  hides: true,
  limited: (text, rows) => `${text} fetch first ${rows} rows only`,
  value: (name, { kind, type }) => {
    if (isClob(type)) return `dbms_lob.substr(${name}, 1000, 1)`
    if (isChar(type)) return `rtrim(${name})`
    if (/^JSON/i.test(type)) return `dbms_lob.substr(json_serialize(${name} returning clob), 1000, 1)`
    if (/^BOOLEAN/i.test(type)) return `case when ${name} then 'true' when not ${name} then 'false' end`
    if (/^(?:U?ROWID|INTERVAL)/i.test(type)) return `to_char(${name})`
    // an XML, a place on a map, a LONG: no function takes them, but whether something stands there can be asked
    return kind === 'other' || kind === 'binary' ? `case when ${name} is null then null else 1 end` : name
  },
  asText: (value) => `to_char(${value})`,
  // the letters of every language are in an NVARCHAR2, whatever alphabet the database has
  exact: (value) => `to_nchar(${value}) collate binary`,
  // an empty text is nothing there anyway, and one of spaces only means the same
  hasValue: (value, { kind }) => (kind === 'text' ? `trim(${value}) is not null` : `${value} is not null`),
  equal: (target, { type, maxLength }, value) => {
    if (isClob(type) || /^(?:JSON|BOOLEAN)/i.test(type)) return `${oracleSql.value(target, { kind: 'text', type })} = ${value}`
    // the column stays as it is, so that its index is used: a CHAR is as long as its column says, whatever stands in it
    return isChar(type) && maxLength ? `(${target} = cast(${value} as ${/^N/i.test(type) ? `nchar(${maxLength})` : `char(${maxLength} char)`}) and length(${value}) <= ${maxLength})` : `${target} = ${value}`
  },
  telling: (text) => `(length(${text}) > 3 and regexp_like(${text}, '[0-9]') and regexp_like(${text}, '[[:alpha:]]') or regexp_like(${text}, '.@.'))`,
  length: (text) => `length(${text})`,
  dayOf: (value) => `to_char(${value}, 'YYYY-MM-DD')`,
  dayAfterTomorrow: (place) => `to_date(${place}, 'YYYY-MM-DD') + 2`,
  fromNothing: ' from dual',
  areDifferentOrders: (error) => error instanceof SqlFailed && ['ORA-43915', 'ORA-12704'].includes(error.code),
  whyOf,
}

/** Rights of the whole database with which nothing can be changed. */
const HARMLESS = new Set([
  'CREATE SESSION', 'RESTRICTED SESSION', 'SET CONTAINER', 'ALTER SESSION', 'UNLIMITED TABLESPACE', 'SELECT ANY TABLE', 'READ ANY TABLE', 'SELECT ANY DICTIONARY', 'SELECT ANY TRANSACTION', 'SELECT ANY CUBE', 'SELECT ANY MEASURE FOLDER', 'SELECT ANY CUBE BUILD PROCESS',
  'SELECT ANY MINING MODEL', 'SELECT ANY SEQUENCE', 'FLASHBACK ANY TABLE', 'EXEMPT ACCESS POLICY', 'EXEMPT REDACTION POLICY', 'READ ANY FILE GROUP', 'READ ANY ANALYTIC VIEW CACHE', 'QUERY REWRITE', 'GLOBAL QUERY REWRITE', 'ANALYZE ANY DICTIONARY', 'KEEP DATE TIME', 'KEEP SYSGUID', 'INHERIT ANY PRIVILEGES', 'LOGMINING',
])
const EXECUTES = /^(?:EXECUTE|USE|DEBUG|UNDER)\b/
/** Rights at one table or one other thing with which nothing in it can be changed. */
const ONLY_READS = ['SELECT', 'READ', 'REFERENCES', 'QUERY REWRITE', 'ON COMMIT REFRESH', 'FLASHBACK', 'FLASHBACK ARCHIVE', 'MERGE VIEW', 'INHERIT PRIVILEGES', 'INHERIT REMOTE PRIVILEGES', 'TRANSLATE SQL', 'USAGE']

/** What an account of Oracle can do beside reading. `onSchema`: the right is for all tables of one schema, as version 23ai has it. */
export interface OracleRights {
  isAdministrator: boolean
  everywhere: { right: string; onSchema?: string }[]
  onTables: { right: string; schema: string; name: string }[]
  /** Tables of its own. An owner may change them, whatever rights it has. */
  owns: number
  canExecute: boolean
}
export async function rightsOf(connection: SqlConnection): Promise<OracleRights> {
  const everywhere: OracleRights['everywhere'] = (await connection.query('select privilege as "right" from session_privs', [])).map((row) => ({ right: String(row.right) }))
  try {
    for (const row of await connection.query('select privilege as "right", schema as "schema" from session_schema_privs', [])) everywhere.push({ right: String(row.right), onSchema: String(row.schema) })
  } catch (error) {
    // new in version 23ai
    if (!(error instanceof SqlFailed) || !GONE.includes(error.code)) throw error
  }
  const roles = (await connection.query('select role as "role" from session_roles', [])).map((row) => String(row.role))
  const CHANGES = `privilege not in (${ONLY_READS.map((right) => `'${right}'`).join(', ')})`
  // a right for one column stands in a list of its own
  const own = await connection.query(
    `select privilege as "right", owner as "schema", table_name as "name" from user_tab_privs_recd where ${CHANGES} union select privilege, owner, table_name from user_col_privs_recd where ${CHANGES}
    union select privilege, owner, table_name from role_tab_privs where ${CHANGES} and role in (select role from session_roles) order by 2, 3, 1`,
    [],
  )
  // The rights that everybody has at the packages of Oracle itself say nothing about this account. The lists of all rights are slow, so only this is asked of them
  const ofEverybody = await connection.query(
    ['all_tab_privs', 'all_col_privs']
      .map((list) => `select /*+ no_adaptive_plan */ privilege as "right", table_schema as "schema", table_name as "name" from ${list} where grantee = 'PUBLIC' and ${CHANGES} and table_schema <> user and table_schema in (select username from all_users where oracle_maintained = 'N')`)
      .join(' union ') + ' order by 2, 3, 1',
    [],
  )
  const maintained = own.length === 0 ? new Set() : new Set((await connection.query("select username as \"name\" from all_users where oracle_maintained = 'Y'", [])).map((row) => row.name))
  const onTables = [...own.filter((row) => !maintained.has(row.schema)), ...ofEverybody]
  const [count] = await connection.query('select count(*) as "tables" from user_tables', [])
  const rights = onTables.map((row) => ({ right: String(row.right), schema: String(row.schema), name: String(row.name) }))
  return {
    isAdministrator: roles.includes('DBA') || roles.includes('PDB_DBA') || roles.includes('IMP_FULL_DATABASE') || roles.includes('DATAPUMP_IMP_FULL_DATABASE'),
    everywhere: everywhere.filter(({ right }) => !HARMLESS.has(right) && !EXECUTES.test(right)),
    onTables: rights.filter(({ right }) => !EXECUTES.test(right)),
    owns: asNumber(count?.tables),
    canExecute: rights.some(({ right }) => right === 'EXECUTE') || everywhere.some(({ right }) => right === 'EXECUTE ANY PROCEDURE'),
  }
}

export function oracleReader(connection: SqlConnection, name: string): DatabaseReader {
  const rowCount = (rows: unknown): RowCount => (rows === null || rows === undefined ? { count: null, how: 'unknown' } : { count: asNumber(rows), how: 'statistics' })
  /** Tables and views of every schema that is not of Oracle itself. Not the tables that Oracle makes beside those of a person. */
  const TABLES = `(select t.owner, t.table_name as name, 'table' as kind, t.num_rows from all_tables t where t.nested = 'NO' and t.secondary = 'N' and (t.iot_type is null or t.iot_type = 'IOT') and not regexp_like(t.table_name, '^(BIN|MLOG|RUPD|DR|MDRT_.*|VECTOR)\\$')
    union all select v.owner, v.view_name, 'view', null from all_views v) t join all_users u on u.username = t.owner and u.oracle_maintained = 'N'`
  let rights: Promise<{ everywhere: boolean; schemas: Set<string> }> | undefined
  /** Which rights to read reach further than one table. */
  const reads = () =>
    (rights ??= (async () => {
      const [row] = await connection.query(`select count(*) as "n" from session_privs where privilege in ('SELECT ANY TABLE', 'READ ANY TABLE')`, [])
      const schemas = new Set<string>()
      try {
        for (const one of await connection.query(`select schema as "schema" from session_schema_privs where privilege in ('SELECT ANY TABLE', 'READ ANY TABLE')`, [])) schemas.add(String(one.schema))
      } catch (error) {
        if (!(error instanceof SqlFailed) || !GONE.includes(error.code)) throw error
      }
      return { everywhere: asNumber(row?.n) > 0, schemas }
    })())
  /** Joined to a table: a row when the account may read it. */
  const RIGHT = `left join (select distinct p.table_schema, p.table_name from all_tab_privs p where p.privilege in ('SELECT', 'READ')) r on r.table_schema = t.owner and r.table_name = t.name`
  const READABLE = `case when t.owner = user or r.table_name is not null then 1 else 0 end as "readable"`
  const isReadable = async (row: Record<string, unknown>): Promise<boolean> => {
    if (asNumber(row.readable) === 1) return true
    const { everywhere, schemas } = await reads()
    return everywhere || schemas.has(String(row.schema))
  }
  const pairs = (count: number, from = 1) => `(${Array.from({ length: count }, (_, index) => `(:${from + 2 * index}, :${from + 2 * index + 1})`).join(', ')})`

  const catalogue: Catalogue = {
    brokenView,

    async account(): Promise<AccountReport> {
      const [row] = await connection.query('select user as "name" from dual', [])
      const { isAdministrator, everywhere, onTables, owns, canExecute } = await rightsOf(connection)
      if (isAdministrator) return { name: String(row?.name ?? ''), tooMuch: ['The account is an administrator of the database: it may read, change and delete everything.'] }
      const tooMuch = [
        ...[...Map.groupBy(everywhere, ({ onSchema }) => onSchema)].map(([onSchema, some]) => `The account has the ${some.length === 1 ? 'right' : 'rights'} ${some.map(({ right }) => right).join(', ')}${onSchema === undefined ? ' in the whole database' : ` in the schema ${onSchema}`}.`),
        ...[...Map.groupBy(onTables, ({ schema, name: table }) => `${schema}.${table}`)].map(([place, some]) => `The account has the ${some.length === 1 ? 'right' : 'rights'} ${some.map(({ right }) => right).join(', ')} on ${place}.`),
        ...(owns > 0 ? [`The account owns ${owns === 1 ? 'a table' : `${owns} tables`}, and may change and delete what it owns.`] : []),
        ...(canExecute ? ['The account may run procedures (EXECUTE), which can change something.'] : []),
      ]
      return { name: String(row?.name ?? ''), tooMuch }
    },

    async list(): Promise<TableListing[]> {
      const rows = await connection.query(
        `select t.owner as "schema", t.name as "name", t.kind as "kind", t.num_rows as "rows", x.n as "columns", c.comments as "comment", ${READABLE}
        from ${TABLES} ${RIGHT}
        left join (select owner, table_name, count(*) as n from all_tab_columns group by owner, table_name) x on x.owner = t.owner and x.table_name = t.name
        left join all_tab_comments c on c.owner = t.owner and c.table_name = t.name`,
        [],
      )
      const found: TableListing[] = []
      for (const row of rows) {
        const comment = asText(row.comment)
        found.push({ schema: String(row.schema), name: String(row.name), kind: row.kind === 'view' ? 'view' : 'table', columns: asNumber(row.columns), rows: rowCount(row.rows), readable: await isReadable(row), ...(comment ? { comment } : {}) })
      }
      return found.sort((a, b) => (placeOf(a) < placeOf(b) ? -1 : 1))
    },

    async find(names) {
      const [here] = await connection.query(`select sys_context('USERENV', 'CURRENT_SCHEMA') as "schema" from dual`, [])
      const found: (Found | null)[] = names.map(() => null)
      let wanted = names.flatMap((parts, at) => (parts.length > 2 ? [] : [{ at, schema: parts.at(-2) ?? null, name: parts.at(-1)! }]))
      // another name can lead to another name, and no way is longer than this
      for (let step = 0; step < 5 && wanted.length > 0; step++) {
        const further: typeof wanted = []
        for (let from = 0; from < wanted.length; from += 200) {
          const some = wanted.slice(from, from + 200)
          const chosen = some.flatMap((one) => [one.schema ?? String(here?.schema), one.name])
          const tables = await connection.query(
            `select t.owner as "schema", t.name as "name", u.oracle_maintained as "own", ${READABLE} from (select owner, table_name as name from all_tables where (owner, table_name) in ${pairs(some.length)} union all select owner, view_name from all_views where (owner, view_name) in ${pairs(some.length, chosen.length + 1)}) t join all_users u on u.username = t.owner ${RIGHT}`,
            [...chosen, ...chosen],
          )
          const others = await connection.query(`select owner as "schema", synonym_name as "name", table_owner as "to_schema", table_name as "to_name", db_link as "link" from all_synonyms where (owner, synonym_name) in ${pairs(2 * some.length)}`, [...chosen, ...some.flatMap((one) => ['PUBLIC', one.name])])
          for (const one of some) {
            const schema = one.schema ?? String(here?.schema)
            const table = tables.find((row) => row.schema === schema && row.name === one.name)
            const other = others.find((row) => row.schema === schema && row.name === one.name) ?? (one.schema === null ? others.find((row) => row.schema === 'PUBLIC' && row.name === one.name) : undefined)
            if (table) found[one.at] = table.own === 'Y' ? 'elsewhere' : { schema, name: one.name, readable: await isReadable(table) }
            else if (other) {
              // it is there, and what it leads to can be far away, or gone
              found[one.at] = 'elsewhere'
              if (other.link === null || other.link === undefined) further.push({ at: one.at, schema: String(other.to_schema), name: String(other.to_name) })
            }
          }
        }
        wanted = further
      }
      return found
    },

    async describe(wanted) {
      const tables: TableDescription[] = []
      for (let from = 0; from < wanted.length; from += 100) tables.push(...(await describeSome(wanted.slice(from, from + 100))))
      const there = new Set(tables.map(tableKey))
      return { tables, notRead: wanted.filter((one) => !there.has(tableKey(one))).map((one) => ({ table: { schema: one.schema, name: one.name }, why: 'gone', message: `There is no table "${placeOf(one)}" any more, or the account may not see it.` })) }
    },
  }

  /** Those with rules for their rows, also in a table behind a view. */
  async function hidingRows(wanted: readonly TableName[]): Promise<ReadonlySet<string>> {
    /** What each of these tables and views is asked for: a wanted one, or several. */
    let reads = new Map(wanted.map((one) => [tableKey(one), { one, top: new Set([tableKey(one)]) }]))
    const [hiding, seen] = [new Set<string>(), new Set<string>()]
    for (let depth = 0; depth < MOST_VIEWS_DEEP && reads.size > 0; depth += 1) {
      const all = [...reads.values()]
      const next: typeof reads = new Map()
      for (let at = 0; at < all.length; at += 100) {
        const some = all.slice(at, at + 100)
        const values = some.flatMap(({ one }) => [one.schema, one.name])
        for (const row of await connection.query(
          `select distinct p.object_owner as "schema", p.object_name as "name" from all_policies p where p.enable = 'YES' and p.sel = 'YES' and (p.object_owner, p.object_name) in ${pairs(some.length)} and not exists (select 1 from session_privs s where s.privilege = 'EXEMPT ACCESS POLICY')`,
          values,
        )) for (const top of reads.get(tableKey({ schema: String(row.schema), name: String(row.name) }))!.top) hiding.add(top)
        for (const row of await connection.query(
          `select d.owner as "schema", d.name as "name", d.referenced_owner as "behind_schema", d.referenced_name as "behind" from all_dependencies d where d.type = 'VIEW' and d.referenced_type in ('TABLE', 'VIEW') and (d.owner, d.name) in ${pairs(some.length)}`,
          values,
        )) {
          const one = { schema: String(row.behind_schema), name: String(row.behind) }
          const tops = reads.get(tableKey({ schema: String(row.schema), name: String(row.name) }))!.top
          const fresh = [...tops].filter((top) => !seen.has(JSON.stringify([top, tableKey(one)])))
          if (fresh.length === 0) continue
          for (const top of fresh) seen.add(JSON.stringify([top, tableKey(one)]))
          next.set(tableKey(one), { one, top: new Set([...(next.get(tableKey(one))?.top ?? []), ...fresh]) })
        }
      }
      reads = next
    }
    return hiding
  }

  async function describeSome(wanted: readonly TableName[]): Promise<TableDescription[]> {
    const chosen = wanted.flatMap((one) => [one.schema, one.name])
    const WANTED = pairs(wanted.length)
    const heads = await connection.query(`select t.owner as "schema", t.name as "name", t.kind as "kind", t.num_rows as "rows", c.comments as "comment", ${READABLE} from ${TABLES} ${RIGHT} left join all_tab_comments c on c.owner = t.owner and c.table_name = t.name where (t.owner, t.name) in ${WANTED}`, chosen)
    const columns = await connection.query(
      `select c.owner as "schema", c.table_name as "table", c.column_name as "name", c.data_type as "base", c.data_length as "bytes", c.char_length as "letters", c.data_precision as "precision", c.data_scale as "scale", c.nullable as "nullable", c.identity_column as "identity", m.comments as "comment"
      from all_tab_cols c left join all_col_comments m on m.owner = c.owner and m.table_name = c.table_name and m.column_name = c.column_name where c.hidden_column = 'NO' and (c.owner, c.table_name) in ${WANTED} order by c.owner, c.table_name, c.column_id`,
      chosen,
    )
    // the text of a default is a LONG, which can only be fetched and not asked for
    const filled = await connection.query(`select c.owner as "schema", c.table_name as "table", c.column_name as "name", c.data_default as "text" from all_tab_cols c where c.hidden_column = 'NO' and c.default_length between 1 and 1000 and (c.owner, c.table_name) in ${WANTED}`, chosen)
    const rules = await connection.query(
      `select c.owner as "schema", c.table_name as "table", c.constraint_name as "name", c.constraint_type as "type", case when c.validated = 'VALIDATED' then c.search_condition_vc end as "text", c.r_owner as "to_schema", c.r_constraint_name as "to_name"
      from all_constraints c where c.constraint_type in ('P', 'U', 'R', 'C') and c.status = 'ENABLED' and (c.owner, c.table_name) in ${WANTED} order by c.constraint_name`,
      chosen,
    )
    const keyNames = rules.flatMap((rule) => (rule.type === 'C' ? [] : [[String(rule.schema), String(rule.name)], ...(rule.type === 'R' ? [[String(rule.to_schema), String(rule.to_name)]] : [])]))
    const parts = new Map<string, { table: TableName; columns: string[] }>()
    for (let from = 0; from < keyNames.length; from += 400) {
      const some = keyNames.slice(from, from + 400)
      for (const row of await connection.query(`select k.owner as "schema", k.constraint_name as "name", k.table_name as "table", k.column_name as "column" from all_cons_columns k where (k.owner, k.constraint_name) in ${pairs(some.length)} order by k.owner, k.constraint_name, k.position`, some.flat())) {
        const key = JSON.stringify([row.schema, row.name])
        if (!parts.has(key)) parts.set(key, { table: { schema: String(row.schema), name: String(row.table) }, columns: [] })
        parts.get(key)!.columns.push(String(row.column))
      }
    }
    const indexes = await connection.query(
      `select i.table_owner as "schema", i.table_name as "table", i.owner as "owner", i.index_name as "name", k.column_name as "column" from all_indexes i join all_ind_columns k on k.index_owner = i.owner and k.index_name = i.index_name
      where i.uniqueness = 'UNIQUE' and i.status <> 'UNUSABLE' and (i.table_owner, i.table_name) in ${WANTED} order by i.owner, i.index_name, k.column_position`,
      chosen,
    )
    const hiding = await hidingRows(heads.map((head) => ({ schema: String(head.schema), name: String(head.name) })))
    const tables: TableDescription[] = []
    for (const head of heads) {
      const own = (row: Record<string, unknown>): boolean => row.schema === head.schema && row.table === head.name
      const comment = asText(head.comment)
      const texts = rules.filter((rule) => rule.type === 'C' && own(rule)).map((rule) => String(rule.text ?? ''))
      const choices = new Map(texts.flatMap((text) => { const found = choicesInOracleCheck(text); return found ? [[found.column, found.values] as const] : [] }))
      const json = new Set(texts.flatMap((text) => /^\s*\(*\s*("[^"]+"|[A-Za-z][\w$#]*)\s+is\s+json\b/i.exec(text)?.[1] ?? []).map(nameIn))
      const counted = new Set(filled.filter((row) => own(row) && /\bnextval\s*$/i.test(String(row.text ?? '').trim().replaceAll('"', ''))).map((row) => String(row.name)))
      const described = columns.filter(own).map((row) => columnFrom(row, choices.get(String(row.name)), json.has(String(row.name)), counted.has(String(row.name))))
      const names = new Set(described.map((column) => column.name))
      const keyOf = (rule: Record<string, unknown>) => parts.get(JSON.stringify([rule.schema, rule.name]))?.columns ?? []
      const primary = rules.find((rule) => rule.type === 'P' && own(rule))
      const primaryKey = primary ? keyOf(primary) : null
      const unique = [...rules.filter((rule) => rule.type === 'U' && own(rule)).map(keyOf), ...[...Map.groupBy(indexes.filter(own), (row) => JSON.stringify([row.owner, row.name])).values()].map((rows) => rows.map((row) => String(row.column)))]
      const seen = new Set([JSON.stringify(primaryKey)])
      tables.push({
        schema: String(head.schema),
        name: String(head.name),
        kind: head.kind === 'view' ? 'view' : 'table',
        ...(comment ? { comment } : {}),
        rows: rowCount(head.rows),
        readable: await isReadable(head),
        columns: described,
        primaryKey,
        // an index over something that is made of a column has a name of its own for it, and says nothing about the column
        uniqueKeys: unique.filter((key) => key.length > 0 && key.every((column) => names.has(column)) && !seen.has(JSON.stringify(key)) && seen.add(JSON.stringify(key))),
        foreignKeys: rules.filter((rule) => rule.type === 'R' && own(rule)).flatMap((rule): ForeignKey[] => {
          // a key of a table that the account may not see
          const to = parts.get(JSON.stringify([rule.to_schema, rule.to_name]))
          return to ? [{ name: String(rule.name), columns: keyOf(rule), to: to.table, toColumns: to.columns }] : []
        }),
        ...(hiding.has(tableKey({ schema: String(head.schema), name: String(head.name) })) ? { someRowsOnly: true as const } : {}),
      })
    }
    return tables
  }

  return plainReader(connection, name, 'oracle', oracleSql, catalogue)
}

/** A name as it stands in a text of SQL: without quotes, it is meant in capitals. */
const nameIn = (written: string): string => (written.startsWith('"') ? written.slice(1, -1) : written.toUpperCase())

/** What a column of Oracle holds. `DATE` has a time there, and most people write a day at midnight into it. */
export function oracleKind(base: string, scale: number | null): ColumnKind {
  const type = base.toUpperCase()
  if (/^(?:N?VARCHAR2?|N?CHAR|N?CLOB)$/.test(type)) return 'text'
  // a number without digits behind the point says so with a scale of 0. Without a scale it can have any
  if (type === 'NUMBER') return scale !== null && scale <= 0 ? 'integer' : 'decimal'
  if (['FLOAT', 'BINARY_FLOAT', 'BINARY_DOUBLE'].includes(type)) return 'decimal'
  if (type === 'DATE' || type.startsWith('TIMESTAMP')) return 'moment'
  if (['RAW', 'LONG RAW', 'BLOB', 'BFILE'].includes(type)) return 'binary'
  return type === 'BOOLEAN' ? 'boolean' : type === 'JSON' ? 'json' : 'other'
}

function columnFrom(row: Record<string, unknown>, choices: string[] | undefined, isJson: boolean, isCounted: boolean): ColumnDescription {
  const base = String(row.base)
  const [precision, scale, letters] = [row.precision, row.scale, row.letters].map((one) => (one === null || one === undefined ? null : asNumber(one))) as [number | null, number | null, number | null]
  // the usual way to write yes and no there
  const isFlag = base === 'NUMBER' && precision === 1 && scale === 0 && choices?.length === 2 && choices.includes('0') && choices.includes('1')
  const kind: ColumnKind = isJson ? 'json' : isFlag ? 'boolean' : oracleKind(base, scale)
  const hasLength = /^(?:N?VARCHAR2?|N?CHAR)$/i.test(base)
  const type = hasLength ? `${base}(${letters})` : base === 'RAW' ? `RAW(${asNumber(row.bytes)})` : base === 'NUMBER' ? (precision === null ? (scale === 0 ? 'NUMBER(*,0)' : 'NUMBER') : `NUMBER(${precision}${scale ? `,${scale}` : ''})`) : base
  const comment = asText(row.comment)
  return {
    name: String(row.name),
    kind,
    type,
    nullable: row.nullable !== 'N',
    ...(kind === 'text' && hasLength && letters !== null ? { maxLength: letters } : {}),
    ...(kind === 'integer' && (precision === null || precision - (scale ?? 0) > 9) ? { big: true } : {}),
    ...digitsOf(kind, scale),
    ...(row.identity === 'YES' || isCounted ? { counted: true } : {}),
    ...(comment ? { comment } : {}),
    ...(choices && choices.length > 0 && !isFlag ? { choices } : {}),
  }
}

/** The values of `status in ('open', 'paid')` and of `status = 'open' or status = 'paid'`, as the person wrote it. Null for every other check, also for one that compares something made of the column. */
export function choicesInOracleCheck(text: string): { column: string; values: string[] } | null {
  const texts: string[] = []
  // Texts first, so that a bracket or a word inside of one changes nothing
  const bare = text.replace(/n?'((?:[^']|'')*)'/gi, (_, one: string) => { texts.push(one.replaceAll("''", "'")); return `'${texts.length - 1}'` })
  const value = "(?:'\\d+'|-?\\d+)"
  const column = '("[^"]+"|[A-Za-z][\\w$#]*)'
  const list = new RegExp(`^[\\s(]*${column}\\s+in\\s*\\(\\s*(${value}(?:\\s*,\\s*${value})*)\\s*\\)[\\s)]*$`, 'i').exec(bare)
  const chain = list ? null : new RegExp(`^[\\s(]*${column}\\s*=\\s*(${value}[\\s)]*(?:or[\\s(]*${column}\\s*=\\s*${value}[\\s)]*)*)$`, 'i').exec(bare)
  const [, own, found] = list ?? chain ?? []
  if (own === undefined || found === undefined) return null
  // "status" and "STATUS" are two columns, and status and STATUS are one
  const others = chain ? found.match(new RegExp(`${column}(?=\\s*=)`, 'g')) ?? [] : []
  if (others.some((one) => nameIn(one) !== nameIn(own))) return null
  const rest = others.reduce((left, one) => left.replaceAll(one, ' '), found)
  return { column: nameIn(own), values: [...rest.matchAll(new RegExp(value, 'g'))].map(([one]) => (one.startsWith("'") ? texts[Number(one.slice(1, -1))]! : one)) }
}
