/** Reads what a MySQL (from 8.0 on) or a MariaDB (from 10.6 on) says about itself. A schema is what it calls a database. The same answers as `postgres.ts`. */
import { asNumber, asText, SqlFailed, type SqlConnection, type WhyOf } from './connection.ts'
import { digitsOf, placeOf, tableKey, type AccountReport, type ColumnDescription, type ColumnKind, type DatabaseReader, type ForeignKey, type Found, type RowCount, type TableDescription, type TableListing, type TableName } from './describe.ts'
import { plainReader, tableIn, type Catalogue, type PlainSql } from './plain.ts'

const KINDS: Record<string, ColumnKind> = {
  char: 'text', varchar: 'text', tinytext: 'text', text: 'text', mediumtext: 'text', longtext: 'text', enum: 'text', set: 'text', inet4: 'text', inet6: 'text',
  tinyint: 'integer', smallint: 'integer', mediumint: 'integer', int: 'integer', bigint: 'integer', year: 'integer', bit: 'integer', decimal: 'decimal', float: 'decimal', double: 'decimal',
  date: 'date', datetime: 'moment', timestamp: 'moment', time: 'time', json: 'json', uuid: 'uuid',
  binary: 'binary', varbinary: 'binary', tinyblob: 'binary', blob: 'binary', mediumblob: 'binary', longblob: 'binary',
}
/** What `boolean` becomes there. */
const IS_FLAG = /^(?:tinyint\(1\)|bit\(1\))$/i

const NO_RIGHT = ['1142', '1143', '1044', '1370', '1227', '1045']
export const MYSQL_TIMEOUT = '3024'
const TOO_SLOW = [MYSQL_TIMEOUT, '1969', '1317', '1205', '3572']
/** What a row or a view can answer with: a value that does not fit, a view whose table is gone, a function that fails. */
const BY_A_ROW = ['1242', '1264', '1292', '1356', '1365', '1366', '1406', '1411', '1690', '3140', '3141', '3146', '1644', '1456', '1172', '1429', '1430', '1431', '1296', '12702', '12719']
const whyOf: WhyOf = ({ code }) => {
  if (NO_RIGHT.includes(code)) return 'no_right'
  if (TOO_SLOW.includes(code)) return 'too_slow'
  if (['1146', '1054', '1049'].includes(code)) return 'gone'
  return BY_A_ROW.includes(code) ? 'failed' : null
}
/** Without the words of the database, because those can quote a value. */
const brokenView = (error: SqlFailed): string | null => {
  const { code } = error
  const why = whyOf(error)
  if (why === null || why === 'no_right' || why === 'too_slow') return null
  const what = code === '1365' ? 'it divides by zero' : ['1356', '1146', '1054', '1049'].includes(code) ? 'something that it uses is not there' : /^(?:14[23]\d|1296|127\d\d)$/.test(code) ? 'the server behind it does not give it' : 'a value in it does not fit'
  return `The database cannot read it: ${what} (${code}).`
}

/**
 * Whether two texts in the signs of a keyboard are the same for this order of letters when only their capitals are not. The ones that are known to do so: for some languages two letters are one in their
 * alphabet, and "aA" is not "aa" in Danish. The general orders of cp866 and latin7 keep the capital of one letter apart.
 */
export const isAnyCaseInMysql = (order: string): boolean => /^(?!(?:cp866|latin7)_)[a-z\d]+_(?:(?:general|unicode|unicode_520|swedish|german1|german2)(?:_nopad)?|0900_a[is]|uca1400(?:_nopad)?_a[is])_ci$/i.test(order)

const quoted = (name: string): string => `\`${name.replaceAll('`', '``')}\``
const isLong = (type: string): boolean => /^(?:text|mediumtext|longtext|json)/i.test(type)

export const mysqlSql: PlainSql = {
  quoted,
  place: () => '?',
  // it has no way to take pages by chance, so of a large table come the newest rows: those with the last keys
  part: ({ columns, table, where, rows, large }) => `select ${columns} from ${tableIn({ quoted }, table)} f${where === null ? '' : ` where ${where}`}${large?.key ? ` order by ${large.key.map((column) => `f.${quoted(column)} desc`).join(', ')}` : ''} limit ${rows}`,
  limited: (text, rows) => `${text} limit ${rows}`,
  value: (name, { kind, type }) => (kind === 'json' ? `left(cast(${name} as char), 4000)` : isLong(type) ? `left(${name}, 4000)` : name),
  asText: (value) => `cast(${value} as char)`,
  exact: (value) => `convert(${value} using utf8mb4) collate utf8mb4_bin`,
  hasValue: (value, { kind }) => (kind === 'text' ? `trim(${value}) <> ''` : `${value} is not null`),
  equal: (target, _, value) => `${target} = ${value}`,
  telling: (text) => `(char_length(${text}) > 3 and ${text} regexp '[0-9]' and ${text} regexp '[[:alpha:]]' or ${text} regexp '.@.')`,
  length: (text) => `char_length(${text})`,
  dayOf: (value) => `date_format(${value}, '%Y-%m-%d')`,
  dayAfterTomorrow: (place) => `date_add(cast(${place} as date), interval 2 day)`,
  fromNothing: ' from dual',
  areDifferentOrders: (error) => error instanceof SqlFailed && ['1267', '1270', '1271', '3988'].includes(error.code),
  whyOf,
}

/** Databases of the server itself. */
const OWN = "('mysql', 'information_schema', 'performance_schema', 'sys')"
const TABLES = `from information_schema.tables t where t.table_type in ('BASE TABLE', 'SYSTEM VERSIONED', 'VIEW')`
/** The server says itself for which columns the account has a right, also one of its roles. */
const READABLE = "max(find_in_set('select', c.privileges) > 0)"

/** Rights with which nothing can be changed. */
const HARMLESS = new Set(['USAGE', 'SELECT', 'SHOW VIEW', 'SHOW DATABASES', 'SHOW CREATE ROUTINE', 'PROCESS', 'EXECUTE', 'REFERENCES', 'CREATE TEMPORARY TABLES', 'LOCK TABLES', 'REPLICATION CLIENT', 'BINLOG MONITOR', 'SLAVE MONITOR', 'REPLICA MONITOR'])
export interface Grant {
  /** `INSERT`, `ALL PRIVILEGES`. */
  right: string
  /** `shop.orders`, or null for the whole server. */
  on: string | null
}
/** What the lines of `show grants` let an account change. A role that is in use has its rights in lines of their own, or in those of the account. */
export function changingGrants(lines: readonly string[]): { changes: Grant[]; canExecute: boolean } {
  const all = lines.flatMap((line): Grant[] => {
    // without the names of columns: SELECT (`a`, `b`) ON …
    const [, rights, on] = /^GRANT (.+?) ON (.+?) TO /i.exec(line.replace(/\((?:`(?:[^`]|``)*`|[^`)])*\)/g, '')) ?? []
    if (rights === undefined || on === undefined || /^PROXY$/i.test(rights)) return []
    return rights.split(',').map((right) => ({ right: right.trim().toUpperCase(), on: on === '*.*' ? null : on.replaceAll('`', '') }))
  })
  return { changes: all.filter(({ right }) => !HARMLESS.has(right)), canExecute: all.some(({ right }) => right === 'EXECUTE') }
}

export function mysqlReader(connection: SqlConnection, name: string, engine: 'mysql' | 'mariadb'): DatabaseReader {
  const rowCount = (rows: unknown, isView: boolean): RowCount => (isView || rows === null || rows === undefined ? { count: null, how: 'unknown' } : { count: asNumber(rows), how: 'statistics' })
  /** Of a view the server writes only that it is one, or what is wrong with it. Then it tells no columns. */
  const isBroken = (row: Record<string, unknown>): boolean => String(row.kind) === 'VIEW' && String(row.comment).toUpperCase() !== 'VIEW'

  const catalogue: Catalogue = {
    brokenView,

    async account(): Promise<AccountReport> {
      const [row] = await connection.query('select current_user() as name', [])
      const lines = (await connection.query('show grants', [])).map((line) => String(Object.values(line)[0]))
      const { changes, canExecute } = changingGrants(lines)
      const everything = changes.find(({ right, on }) => on === null && (right.startsWith('ALL') || right === 'SUPER'))
      const tooMuch = everything
        ? ['The account is an administrator of the server: it may read, change and delete everything, also in other databases.']
        : [...Map.groupBy(changes, ({ on }) => on)].map(([on, rights]) => `The account has the ${rights.length === 1 ? 'right' : 'rights'} ${rights.map(({ right }) => right).join(', ')} on ${on === null ? 'the whole server' : on}.`)
      if (canExecute && !everything) tooMuch.push('The account may run routines (EXECUTE), which can change something.')
      return { name: String(row?.name ?? ''), tooMuch }
    },

    async list(): Promise<TableListing[]> {
      const rows = await connection.query(
        `select t.table_schema as \`schema\`, t.table_name as name, t.table_type as kind, t.table_rows as \`rows\`, t.table_comment as comment, x.columns as columns, x.readable as readable
        from information_schema.tables t left join (select c.table_schema, c.table_name, count(*) as columns, ${READABLE} as readable from information_schema.columns c where c.table_schema not in ${OWN} group by c.table_schema, c.table_name) x on x.table_schema = t.table_schema and x.table_name = t.table_name
        where t.table_type in ('BASE TABLE', 'SYSTEM VERSIONED', 'VIEW') and t.table_schema not in ${OWN}`,
        [],
      )
      return rows
        .filter((row) => row.columns !== null || isBroken(row))
        .map((row): TableListing => {
          const isView = String(row.kind) === 'VIEW'
          const comment = isView ? undefined : asText(row.comment)
          return { schema: String(row.schema), name: String(row.name), kind: isView ? 'view' : 'table', columns: asNumber(row.columns ?? 0), rows: rowCount(row.rows, isView), readable: isBroken(row) || asNumber(row.readable) === 1, ...(comment ? { comment } : {}) }
        })
        .sort((a, b) => (placeOf(a) < placeOf(b) ? -1 : 1))
    },

    async find(names) {
      const wanted = names.map((parts, at) => ({ at, name: parts.at(-1)!, schema: parts.at(-2) ?? null, isPossible: parts.length <= 2 })).filter(({ isPossible }) => isPossible)
      const found: (Found | null)[] = names.map(() => null)
      for (let from = 0; from < wanted.length; from += 200) {
        const some = wanted.slice(from, from + 200)
        const rows = await connection.query(
          `select w.at as at, t.table_schema as \`schema\`, t.table_name as name, t.table_schema in ${OWN} as own, (select ${READABLE} from information_schema.columns c where c.table_schema = t.table_schema and c.table_name = t.table_name) as readable
          from (${some.map(({ at }) => `select ${at} as at, ? as s, ? as n`).join(' union all ')}) w
          join information_schema.tables t on t.table_schema = convert(if(w.s = '', database(), w.s) using utf8mb3) and t.table_name = convert(w.n using utf8mb3)`,
          some.flatMap(({ schema, name: one }) => [schema ?? '', one]),
        )
        for (const row of rows) found[asNumber(row.at)] = asNumber(row.own) === 1 ? 'elsewhere' : { schema: String(row.schema), name: String(row.name), readable: asNumber(row.readable) === 1 }
      }
      return found
    },

    async describe(wanted) {
      const WANTED = `(${wanted.map(() => '(? , ?)').join(', ')})`
      const chosen = wanted.flatMap((one) => [one.schema, one.name])
      const heads = await connection.query(`select t.table_schema as \`schema\`, t.table_name as name, t.table_type as kind, t.table_rows as \`rows\`, t.table_comment as comment ${TABLES} and (t.table_schema, t.table_name) in ${WANTED}`, chosen)
      const columns = await connection.query(
        `select c.table_schema as \`schema\`, c.table_name as \`table\`, c.column_name as name, c.data_type as base, c.column_type as type, c.is_nullable as nullable, c.character_maximum_length as max_length, c.character_set_name as letters, c.collation_name as letter_order, c.numeric_scale as scale, c.extra as extra, c.column_default as filled, c.column_comment as comment, find_in_set('select', c.privileges) as readable
        from information_schema.columns c where (c.table_schema, c.table_name) in ${WANTED} order by c.table_schema, c.table_name, c.ordinal_position`,
        chosen,
      )
      const keys = await connection.query(
        `select s.table_schema as \`schema\`, s.table_name as \`table\`, s.index_name as name, s.column_name as \`column\` from information_schema.statistics s where s.non_unique = 0 and (s.table_schema, s.table_name) in ${WANTED} order by s.index_name <> 'PRIMARY', s.index_name, s.seq_in_index`,
        chosen,
      )
      const rules = engine === 'mysql' ? await rulesInCatalogue(WANTED, chosen) : await rulesInText(heads)
      const tables = heads.map((head): TableDescription => {
        const own = (row: Record<string, unknown>): boolean => row.schema === head.schema && row.table === head.name
        const one = { schema: String(head.schema), name: String(head.name) }
        const isView = String(head.kind) === 'VIEW'
        const { checks, links } = rules.get(tableKey(one)) ?? { checks: [], links: [] }
        const comment = isView ? undefined : asText(head.comment)
        const choices = new Map(checks.flatMap((check) => { const found = choicesInMysqlCheck(check); return found ? [[found.column.toLowerCase(), found.values] as const] : [] }))
        // MariaDB keeps JSON as a text with this check
        const json = new Set(checks.flatMap((check) => /^\(*json_valid\(`((?:[^`]|``)+)`\)\)*$/i.exec(check)?.[1]?.replaceAll('``', '`').toLowerCase() ?? []))
        // a key with a part that is made of columns has no name for it, and says nothing about them
        const keysOf = [...Map.groupBy(keys.filter(own), (row) => row.name).entries()].filter(([, rows]) => rows.every((row) => row.column !== null)).map(([key, rows]) => ({ primary: key === 'PRIMARY', columns: rows.map((row) => String(row.column)) }))
        const described = columns.filter(own)
        return {
          ...one,
          kind: isView ? 'view' : 'table',
          ...(comment ? { comment } : {}),
          rows: rowCount(head.rows, isView),
          readable: isBroken(head) || described.some((row) => asNumber(row.readable) > 0),
          columns: described.map((row) => columnFrom(row, choices.get(String(row.name).toLowerCase()), json.has(String(row.name).toLowerCase()))),
          primaryKey: keysOf.find((key) => key.primary)?.columns ?? null,
          uniqueKeys: keysOf.filter((key) => !key.primary).map((key) => key.columns),
          foreignKeys: links,
        }
      })
      // the server decides whether "Orders" is "orders", so the names that it gives are looked for in the same way
      const there = new Set(tables.map(tableKey))
      const isThere = (one: TableName) => there.has(tableKey(one)) || tables.some((table) => placeOf(table).toLowerCase() === placeOf(one).toLowerCase())
      return { tables, notRead: wanted.filter((one) => !isThere(one)).map((one) => ({ table: { schema: one.schema, name: one.name }, why: 'gone', message: `There is no table "${placeOf(one)}" any more, or the account may not see it.` })) }
    },
  }

  type Rules = Map<string, { checks: string[]; links: ForeignKey[] }>
  async function rulesInCatalogue(wanted: string, chosen: readonly string[]): Promise<Rules> {
    const links = await connection.query(
      `select k.table_schema as \`schema\`, k.table_name as \`table\`, k.constraint_name as name, k.column_name as \`column\`, k.referenced_table_schema as to_schema, k.referenced_table_name as to_table, k.referenced_column_name as to_column
      from information_schema.key_column_usage k where k.referenced_table_name is not null and (k.table_schema, k.table_name) in ${wanted} order by k.constraint_name, k.ordinal_position`,
      chosen,
    )
    const checks = await connection.query(
      `select t.table_schema as \`schema\`, t.table_name as \`table\`, k.check_clause as text from information_schema.table_constraints t join information_schema.check_constraints k on k.constraint_schema = t.constraint_schema and k.constraint_name = t.constraint_name
      where t.constraint_type = 'CHECK' and t.enforced = 'YES' and (t.table_schema, t.table_name) in ${wanted}`,
      chosen,
    )
    const rules: Rules = new Map()
    const of = (row: Record<string, unknown>) => {
      const key = tableKey({ schema: String(row.schema), name: String(row.table) })
      if (!rules.has(key)) rules.set(key, { checks: [], links: [] })
      return rules.get(key)!
    }
    for (const row of checks) of(row).checks.push(readTwice(String(row.text)))
    for (const row of links) {
      const own = of(row).links
      const before = own.find((link) => link.name === row.name)
      if (before) {
        before.columns.push(String(row.column))
        before.toColumns.push(String(row.to_column))
      } else own.push({ name: String(row.name), columns: [String(row.column)], to: { schema: String(row.to_schema), name: String(row.to_table) }, toColumns: [String(row.to_column)] })
    }
    return rules
  }

  /** MariaDB shows an account that can only read no links and no checks in its catalogue. The text that makes the table has them. */
  async function rulesInText(heads: readonly Record<string, unknown>[]): Promise<Rules> {
    const rules: Rules = new Map()
    for (const head of heads) {
      if (String(head.kind) === 'VIEW') continue
      const one = { schema: String(head.schema), name: String(head.name) }
      try {
        const [row] = await connection.query(`show create table ${tableIn({ quoted }, one)}`, [])
        rules.set(tableKey(one), rulesInCreateTable(String(Object.values(row ?? {})[1] ?? ''), one.schema))
      } catch (error) {
        // a right for some columns alone is not enough to see it
        if (!(error instanceof SqlFailed) || whyOf(error) === null) throw error
      }
    }
    return rules
  }

  return plainReader(connection, name, engine, mysqlSql, catalogue)
}

/** The columns of a table that the account may read, for the checks. */
export async function mysqlMayRead(connection: SqlConnection, table: TableName): Promise<Set<string>> {
  const rows = await connection.query("select c.column_name as name from information_schema.columns c where c.table_schema = ? and c.table_name = ? and find_in_set('select', c.privileges) > 0", [table.schema, table.name])
  return new Set(rows.map((row) => String(row.name)))
}

function columnFrom(row: Record<string, unknown>, choices: string[] | undefined, isJson: boolean): ColumnDescription {
  const base = String(row.base).toLowerCase()
  const type = String(row.type)
  const scale = row.scale === null || row.scale === undefined ? null : asNumber(row.scale)
  const kind: ColumnKind = isJson ? 'json' : IS_FLAG.test(type) ? 'boolean' : base === 'decimal' && scale === 0 ? 'integer' : (KINDS[base] ?? 'other')
  const comment = asText(row.comment)
  const allowed = base === 'enum' ? textsIn(type) : choices
  // 0 and 1 are what the column holds anyway
  const isSaid = kind !== 'boolean' && allowed !== undefined && allowed.length > 0
  return {
    name: String(row.name),
    kind,
    type,
    nullable: String(row.nullable).toUpperCase() !== 'NO',
    ...(kind === 'text' && base !== 'enum' && base !== 'set' && row.max_length !== null && row.max_length !== undefined ? { maxLength: asNumber(row.max_length) } : {}),
    ...(kind === 'text' && row.letters && String(row.letters) !== 'utf8mb4' ? { signs: { set: String(row.letters), order: String(row.letter_order) } } : {}),
    ...(kind === 'text' && row.letter_order && isAnyCaseInMysql(String(row.letter_order)) ? { anyCase: true as const } : {}),
    ...(base === 'bigint' || (kind === 'integer' && (base === 'decimal' || base === 'bit')) ? { big: true } : {}),
    ...(base === 'decimal' ? digitsOf(kind, scale) : {}),
    ...(/auto_increment/i.test(String(row.extra)) || /^\(?nextval\(/i.test(String(row.filled ?? '')) ? { counted: true } : {}),
    ...(comment ? { comment } : {}),
    ...(isSaid ? { choices: allowed } : {}),
  }
}

/** A text in a statement, as both servers write it: a quote in it has a backslash or another quote before it. */
const LITERAL = /'((?:[^'\\]|\\[\s\S]|'')*)'/g
const ESCAPED: Record<string, string> = { n: '\n', r: '\r', t: '\t', 0: '\0', Z: '\x1a' }
const plain = (inside: string): string => inside.replace(/\\([\s\S])|''/g, (_, sign: string | undefined) => (sign === undefined ? "'" : (ESCAPED[sign] ?? sign)))

/** The texts of `enum('new','it''s')`. */
const textsIn = (text: string): string[] => [...text.matchAll(LITERAL)].map(([, one]) => plain(one!))

/** The links and the checks in the text that makes a table. */
export function rulesInCreateTable(text: string, schema: string): { checks: string[]; links: ForeignKey[] } {
  const checks: string[] = []
  const links: ForeignKey[] = []
  const name = '`(?:[^`]|``)+`'
  const bare = (one: string) => one.slice(1, -1).replaceAll('``', '`')
  const listed = (names: string) => [...names.matchAll(new RegExp(name, 'g'))].map(([one]) => bare(one))
  for (const line of text.split('\n')) {
    const link = new RegExp(`^\\s*CONSTRAINT (${name}) FOREIGN KEY \\(([^)]*)\\) REFERENCES (?:(${name})\\.)?(${name}) \\(([^)]*)\\)`).exec(line)
    if (link) {
      links.push({ name: bare(link[1]!), columns: listed(link[2]!), to: { schema: link[3] ? bare(link[3]) : schema, name: bare(link[4]!) }, toColumns: listed(link[5]!) })
      continue
    }
    // behind a column, or on a line of its own. A comment behind the column can hold the word too, and stands before it
    const at = /(?:^|\s)CHECK \(/.exec(line.replace(LITERAL, (all) => '_'.repeat(all.length)))
    if (at) checks.push(line.slice(at.index + at[0].length - 1).replace(/,\s*$/, ''))
  }
  return { checks, links }
}

/** MySQL writes the letters of a check twice in UTF-8 into its catalogue: "ö" is "Ã¶" there. A version that does it right gives a text that is no such one. */
function readTwice(check: string): string {
  if (!/[\x80-\xff]/.test(check) || /[^\0-\xff]/.test(check)) return check
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(check, (sign) => sign.charCodeAt(0)))
  } catch {
    return check
  }
}

/** The values of `(status in (_utf8mb4\'open\',_utf8mb4\'paid\'))`. Null for every other check, also for one that compares something made of the column. */
export function choicesInMysqlCheck(text: string): { column: string; values: string[] } | null {
  const texts: string[] = []
  // MySQL writes the whole check as it would stand in a text, with a backslash before each quote. MariaDB does not
  const check = /^[^']*\\'/.test(text) ? text.replace(/\\([\s\S])/g, '$1') : text
  const bare = check
    // the alphabet of a text stands in front of it
    .replace(new RegExp(`(?:_[a-z0-9]+)?${LITERAL.source}`, 'gi'), (_, one: string) => { texts.push(plain(one)); return `'${texts.length - 1}'` })
    .replace(/`((?:[^`]|``)+)`|[()\s]/g, (all, column: string | undefined) => (column === undefined ? '' : all))
  const value = "(?:'\\d+'|-?\\d+)"
  const column = '(`(?:[^`]|``)+`)'
  const list = new RegExp(`^${column}in(${value}(?:,${value})*)$`, 'i').exec(bare)
  const chain = list ? null : new RegExp(`^${column}=(${value}(?:or\\1=${value})*)$`, 'i').exec(bare)
  const [, own, found] = list ?? chain ?? []
  if (own === undefined || found === undefined) return null
  const values = [...found.replaceAll(own, '').matchAll(new RegExp(value, 'g'))].map(([one]) => (one.startsWith("'") ? texts[Number(one.slice(1, -1))]! : one))
  return { column: own.slice(1, -1).replaceAll('``', '`'), values }
}
