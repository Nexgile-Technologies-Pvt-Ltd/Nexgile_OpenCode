/**
 * A made-up Snowflake: the SQL API, the sign-in with a key pair and with a token of the company's own sign-in service, the commands SHOW,
 * DESCRIBE and EXPLAIN, and the catalogue. It follows, as read on 28 December 2026:
 *
 *   https://docs.snowflake.com/en/developer-guide/sql-api/reference            the calls, the codes, the ways to write a value
 *   https://docs.snowflake.com/en/developer-guide/sql-api/authenticating       the token that a key signs
 *   https://docs.snowflake.com/en/developer-guide/sql-api/handling-responses   the parts of a large answer
 *   https://docs.snowflake.com/en/sql-reference/sql/explain, …/show-warehouses, …/desc-table, …/show-grants, …/show-primary-keys
 *   https://docs.snowflake.com/en/sql-reference/functions/query_history
 *
 * What it refuses, the real one refuses: a token without the right key, more than an hour long or over; a parameter that the API does not know;
 * two statements in one; a role that the user has not; a table that the role may not see, with the words of one that is not there.
 */
import { createHash, createPublicKey, randomBytes, randomUUID, verify } from 'node:crypto'
import { fieldsOf, isOver, isText, pause, Refusal, startHttp, type AskedQuestion, type Call, type HttpFake, type Reply } from './core.ts'
import { NATIVE, openStore, ownOf, type Answer, type Field, type RunAs, type Store, type Work } from './store.ts'
import { CannotRead } from './tokens.ts'
import { MissingValue, quotedName, textLiteral, translate, UnknownFunction, UnknownTable, UnknownType, type GivenValue, type VendorSql } from './translate.ts'

/** Rows of one part of an answer. The real one makes parts by their size, so nobody may count on a number. */
const ROWS_OF_A_PART = 250
const LONGEST_SYNC_MS = 45_000

interface User {
  name: string
  /** The digests of the public keys: `SHA256:…`. */
  keys: Set<string>
  /** The one of them that stands at `rsa_public_key_2`: https://docs.snowflake.com/en/user-guide/key-pair-auth, "Configuring key-pair rotation". */
  second: string | null
  roles: Set<string>
  /** The one that holds when a call names none. */
  usual: string
  secondary: 'ALL' | ''
}

interface Warehouse {
  name: string
  state: 'STARTED' | 'SUSPENDED' | 'RESUMING'
  /** So long it takes until it works after a question woke it. */
  wakesInMs: number
  mostSeconds: number
  awake: Promise<void>
}

interface Statement extends AskedQuestion {
  requestId: string
  answer: Reply | null
  parts: Array<Array<Array<string | null>>>
  work: Work | null
  isOver: Promise<void>
  end: () => void
}

export interface FakeSnowflake extends HttpFake {
  store: Store
  /** The database that a session has when it names none. */
  database: string
  /** Any statement with every right, in the SQL of Snowflake, and `grant`, `create role` and `create user`. */
  run(text: string, values?: ReadonlyArray<string | number | null>): Promise<Array<Record<string, unknown>>>
  questions(): AskedQuestion[]
  warehouse(name: string): Warehouse
  user(name: string): User
  /** A token as the sign-in service of the company gives one. */
  tokenFor(user: string, role: string, secondsLeft?: number): string
  /** Ends every sign-in: the next call with an old token is refused. */
  signOut(): void
  /** What a question reads, and what the warehouse says before: for a table by its kept name, `schema.table`. */
  sizes: Map<string, { stated: number; read: number }>
}

/** `digest`: of a public key in the way of `desc user`: `SHA256:` and the digest of its DER in base64. */
export const digestOfKey = (pem: string): string => `SHA256:${createHash('sha256').update(createPublicKey(pem).export({ type: 'spki', format: 'der' })).digest('base64')}`


const typeOf: VendorSql['typeOf'] = (name, args) => {
  const digits = (most: number, least: number) => [Number(args[0] ?? most), Number(args[1] ?? least)]
  switch (name) {
    case 'NUMBER': case 'DECIMAL': case 'NUMERIC': {
      const [precision, scale] = digits(38, 0)
      if (precision! > 38 || scale! > 37 || scale! > precision!) return null
      return { pg: `numeric(${precision}, ${scale})`, said: `NUMBER(${precision},${scale})` }
    }
    case 'INT': case 'INTEGER': case 'BIGINT': case 'SMALLINT': case 'TINYINT': case 'BYTEINT': return { pg: 'numeric(38, 0)', said: 'NUMBER(38,0)' }
    case 'FLOAT': case 'FLOAT4': case 'FLOAT8': case 'DOUBLE': case 'DOUBLE PRECISION': case 'REAL': return { pg: 'double precision', said: 'FLOAT' }
    case 'VARCHAR': case 'STRING': case 'TEXT': return { pg: args[0] ? `varchar(${args[0]})` : 'text', said: `VARCHAR(${args[0] ?? 16_777_216})` }
    // it fills nothing up with spaces
    case 'CHAR': case 'CHARACTER': return { pg: `varchar(${args[0] ?? 1})`, said: `VARCHAR(${args[0] ?? 1})` }
    case 'BOOLEAN': return { pg: 'boolean', said: 'BOOLEAN' }
    case 'DATE': return { pg: 'date', said: 'DATE' }
    case 'TIME': return { pg: 'time(6)', said: `TIME(${args[0] ?? 9})` }
    case 'DATETIME': case 'TIMESTAMP': case 'TIMESTAMP_NTZ': case 'TIMESTAMPNTZ': return { pg: 'timestamp(6)', said: `TIMESTAMP_NTZ(${args[0] ?? 9})` }
    case 'TIMESTAMP_LTZ': case 'TIMESTAMPLTZ': return { pg: 'timestamptz(6)', said: `TIMESTAMP_LTZ(${args[0] ?? 9})` }
    case 'TIMESTAMP_TZ': case 'TIMESTAMPTZ': return { pg: 'timestamptz(6)', said: `TIMESTAMP_TZ(${args[0] ?? 9})` }
    case 'VARIANT': case 'OBJECT': case 'ARRAY': return { pg: 'jsonb', said: name }
    case 'BINARY': case 'VARBINARY': return { pg: 'bytea', said: `BINARY(${args[0] ?? 8_388_608})` }
    case 'GEOGRAPHY': return { pg: 'jsonb', said: 'GEOGRAPHY' }
    default: return null
  }
}

/** The type of a column of a view, or of an expression, in the words of Snowflake. */
const SAID = `
  create function wh.said_of(rel oid, num integer, typ oid, mod integer) returns text stable language sql as $$
    select coalesce((select s.type from wh.said s where s.rel = $1 and s.num = $2), case typ
      when 1700 then case when mod < 4 then 'NUMBER(38,0)' else 'NUMBER(' || ((mod - 4) >> 16) || ',' || ((mod - 4) & 65535) || ')' end
      when 20 then 'NUMBER(18,0)' when 23 then 'NUMBER(38,0)' when 701 then 'FLOAT' when 16 then 'BOOLEAN' when 1082 then 'DATE' when 1083 then 'TIME(6)' when 1114 then 'TIMESTAMP_NTZ(6)' when 1184 then 'TIMESTAMP_LTZ(6)'
      when 3802 then 'VARIANT' when 17 then 'BINARY(8388608)' when 1043 then 'VARCHAR(' || case when mod < 4 then 16777216 else mod - 4 end || ')' else 'VARCHAR(16777216)' end) $$;`

const SEES = "has_table_privilege(c.oid, 'select, insert, update, delete, truncate, references')"
const PLACE = "split_part(n.nspname, '.', 1) as database, substr(n.nspname, strpos(n.nspname, '.') + 1) as schema"
const CATALOGUE = `${SAID}
  create view wh_snowflake."IS_TABLES" as
    select split_part(n.nspname, '.', 1) as "TABLE_CATALOG", substr(n.nspname, strpos(n.nspname, '.') + 1) as "TABLE_SCHEMA", c.relname::text as "TABLE_NAME", case c.relkind when 'v' then 'VIEW' when 'm' then 'MATERIALIZED VIEW' else 'BASE TABLE' end as "TABLE_TYPE",
      case when c.relkind = 'r' then wh.rows_of(c.oid)::numeric(38, 0) end as "ROW_COUNT", case when c.relkind = 'r' then pg_table_size(c.oid)::numeric(38, 0) end as "BYTES", obj_description(c.oid, 'pg_class') as "COMMENT"
    from pg_class c join pg_namespace n on n.oid = c.relnamespace where c.relkind in ('r', 'v', 'm') and n.nspname like '%.%' and split_part(n.nspname, '.', 1) = current_setting('wh.database') and ${SEES};
  create view wh_snowflake."IS_COLUMNS" as
    select split_part(n.nspname, '.', 1) as "TABLE_CATALOG", substr(n.nspname, strpos(n.nspname, '.') + 1) as "TABLE_SCHEMA", c.relname::text as "TABLE_NAME", a.attname::text as "COLUMN_NAME", a.attnum::numeric(38, 0) as "ORDINAL_POSITION",
      case when a.attnotnull then 'NO' else 'YES' end as "IS_NULLABLE", case split_part(s.said, '(', 1) when 'VARCHAR' then 'TEXT' else split_part(s.said, '(', 1) end as "DATA_TYPE",
      case when s.said like 'VARCHAR%' then substring(s.said from '\\d+')::numeric(38, 0) end as "CHARACTER_MAXIMUM_LENGTH", case when s.said like 'NUMBER%' then substring(s.said from '\\d+')::numeric(38, 0) end as "NUMERIC_PRECISION",
      case when s.said like 'NUMBER%' then substring(s.said from ',(\\d+)')::numeric(38, 0) end as "NUMERIC_SCALE", case when a.attidentity <> '' then 'YES' else 'NO' end as "IS_IDENTITY", col_description(c.oid, a.attnum) as "COMMENT"
    from pg_class c join pg_namespace n on n.oid = c.relnamespace join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped cross join lateral (select wh.said_of(c.oid, a.attnum, a.atttypid, a.atttypmod) as said) s
    where c.relkind in ('r', 'v', 'm') and n.nspname like '%.%' and split_part(n.nspname, '.', 1) = current_setting('wh.database') and ${SEES};
  -- https://docs.snowflake.com/en/sql-reference/info-schema/views
  create view wh_snowflake."IS_VIEWS" as
    select split_part(n.nspname, '.', 1) as "TABLE_CATALOG", substr(n.nspname, strpos(n.nspname, '.') + 1) as "TABLE_SCHEMA", c.relname::text as "TABLE_NAME", m.text as "VIEW_DEFINITION", 'NO' as "IS_SECURE", obj_description(c.oid, 'pg_class') as "COMMENT"
    from pg_class c join pg_namespace n on n.oid = c.relnamespace left join wh.made m on m.rel = c.oid where c.relkind = 'v' and n.nspname like '%.%' and split_part(n.nspname, '.', 1) = current_setting('wh.database') and ${SEES};
  create view wh_snowflake."IS_SCHEMATA" as select split_part(n.nspname, '.', 1) as "CATALOG_NAME", substr(n.nspname, strpos(n.nspname, '.') + 1) as "SCHEMA_NAME" from pg_namespace n where split_part(n.nspname, '.', 1) = current_setting('wh.database') and n.nspname like '%.%';
  grant select on all tables in schema wh_snowflake to public;`
const VIEWS = new Set(['TABLES', 'COLUMNS', 'VIEWS', 'SCHEMATA'])

/** The rights that a role has by itself, as SHOW GRANTS lists them. */
const GRANTS = `
  select a.privilege_type as privilege, case c.relkind when 'v' then 'VIEW' else 'TABLE' end as "on", n.nspname || '.' || c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace, aclexplode(c.relacl) a join pg_roles r on r.oid = a.grantee where r.rolname = $1
  union all select case a.privilege_type when 'CREATE' then 'CREATE TABLE' else a.privilege_type end, 'SCHEMA', n.nspname from pg_namespace n, aclexplode(n.nspacl) a join pg_roles r on r.oid = a.grantee where r.rolname = $1
  union all select 'OWNERSHIP', case c.relkind when 'v' then 'VIEW' else 'TABLE' end, n.nspname || '.' || c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace join pg_roles r on r.oid = c.relowner where r.rolname = $1 and c.relkind in ('r', 'v')
  order by 2, 3, 1`

export async function startSnowflake({ url, database = 'WORLD', port }: { url: string; database?: string; port?: number }): Promise<FakeSnowflake> {
  const store = await openStore({ url, vendor: 'snowflake', more: CATALOGUE })
  const users = new Map<string, User>()
  const roles = new Map<string, Set<string>>([['PUBLIC', new Set()], ['ACCOUNTADMIN', new Set()]])
  const warehouses = new Map<string, Warehouse>()
  /** Roles that may use the database. A right for a table is given with this one here, as for the schema, so that a test says less. */
  const ofDatabase = new Set<string>()
  const warehouseRights: Array<{ role: string; warehouse: string; right: string }> = []
  const tokens = new Map<string, { user: string; role: string; until: number }>()
  const statements = new Map<string, Statement>()
  const byRequest = new Map<string, string>()
  const sizes: FakeSnowflake['sizes'] = new Map()
  let signedOutAt = 0

  const up = (name: string) => name.toUpperCase()
  const sqlFor = (schema: string | null): VendorSql => ({
    vendor: 'snowflake', schema: 'wh_snowflake', native: NATIVE.snowflake, own: ownOf('snowflake'), partFirst: new Set(['dateadd', 'datediff']), typeOf,
    nameOf: (name, isQuoted) => (isQuoted ? name : up(name)),
    placeOf(parts) {
      const names = parts.map(({ name, isQuoted }) => (isQuoted ? name : up(name)))
      if (names.at(-2) === 'INFORMATION_SCHEMA') return names.length <= 3 && VIEWS.has(names.at(-1)!) ? { schema: 'wh_snowflake', name: `IS_${names.at(-1)}` } : null
      const inSchema = names.at(-2) ?? schema
      return names.length > 3 || inSchema === null ? null : { schema: `${names.at(-3) ?? database}.${inSchema}`, name: names.at(-1)! }
    },
  })

  const refusal = (status: number, code: string, message: string, more: object = {}) => new Refusal(status, { code, message, ...more })
  const statementFailed = (code: string, sqlState: string, message: string) => refusal(422, code, message, { sqlState, statementHandle: randomUUID() })
  const compile = (code: string, message: string) => statementFailed(code, '42000', `SQL compilation error: ${message}`)

  function who(call: Call): { user: User; role: string | null } {
    const no = (message: string) => refusal(401, '390303', message)
    const [, token] = /^Bearer (\S+)$/.exec(call.headers.authorization ?? '') ?? []
    if (token === undefined) throw refusal(401, '390101', 'Authorization header not found in the request data.')
    if (!call.headers['user-agent']) throw refusal(400, '391901', 'The User-Agent header is missing.')
    const kind = call.headers['x-snowflake-authorization-token-type']
    const parts = token.split('.')
    if (kind === 'OAUTH' || (kind === undefined && parts.length !== 3)) {
      const known = tokens.get(token)
      if (!known) throw no('Invalid OAuth access token.')
      if (known.until < Date.now()) throw refusal(401, '390318', 'OAuth access token expired.')
      return { user: users.get(known.user)!, role: known.role }
    }
    if (kind !== undefined && kind !== 'KEYPAIR_JWT') throw no('Invalid token type.')
    const read = (part: string | undefined): Record<string, unknown> => {
      try {
        return JSON.parse(Buffer.from(part ?? '', 'base64url').toString('utf8')) as Record<string, unknown>
      } catch {
        throw no('JWT token is invalid.')
      }
    }
    const [head, body] = [read(parts[0]), read(parts[1])]
    if (head.alg !== 'RS256') throw no('JWT token is invalid.')
    const [, account, name, digest] = /^([^.]+)\.([^.]+)\.(SHA256:.+)$/.exec(String(body.iss)) ?? []
    // the account and the user in capitals, and the region is no part of the account
    if (account !== ACCOUNT || body.sub !== `${account}.${name}` || name === undefined || digest === undefined) throw no('JWT token is invalid.')
    const user = users.get(name)
    const key = user && user.keys.has(digest) ? publicKeys.get(digest) : undefined
    if (!user || !key || !verify('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), key, Buffer.from(parts[2]!, 'base64url'))) throw no('JWT token is invalid.')
    const [begin, until, now] = [Number(body.iat), Number(body.exp), Date.now() / 1000]
    if (!(until > now) || !(begin <= now + 60) || until - begin > 3_600 + 60) throw no('JWT token is invalid.')
    if (begin * 1000 < signedOutAt) throw no('JWT token is invalid.')
    return { user, role: null }
  }

  /** The role and those that are in it. */
  const within = (role: string): string[] => {
    const all = new Set([role, 'PUBLIC'])
    for (const one of all) for (const inside of roles.get(one) ?? []) all.add(inside)
    return [...all]
  }
  const isAdmin = (role: string): boolean => within(role).includes('ACCOUNTADMIN')
  const contextOf = (user: User, role: string, warehouse: string | null, schema: string | null, zone: string): RunAs => {
    const all = [...new Set([...user.roles].flatMap(within))]
    return { role: isAdmin(role) ? null : user.secondary === 'ALL' ? `ALL_OF_${user.name}` : role, zone, context: { role, user: user.name, warehouse: warehouse ?? '', database, schema: schema ?? '', roles: JSON.stringify(all), secondary: JSON.stringify({ roles: user.secondary === 'ALL' ? [...user.roles].filter((one) => one !== role).join(',') : '', value: user.secondary }) } }
  }

  // --- answers ---

  type Row = Array<string | null>
  const metadata = (names: readonly { name: string; type: string; scale?: number | null; precision?: number | null; length?: number | null; collation?: string | null; nullable?: boolean }[]) =>
    names.map((one) => ({ name: one.name, database: '', schema: '', table: '', type: one.type, scale: one.scale ?? null, precision: one.precision ?? null, length: one.length ?? null, byteLength: one.length ? one.length * 4 : null, nullable: one.nullable ?? true, collation: one.collation ?? null }))
  function finished(statement: Statement, columns: ReturnType<typeof metadata>, rows: Row[]): void {
    const parts: Row[][] = []
    for (let from = 0; from === 0 || from < rows.length; from += ROWS_OF_A_PART) parts.push(rows.slice(from, from + ROWS_OF_A_PART))
    statement.parts = parts
    statement.answer = { status: 200, body: {
      resultSetMetaData: { numRows: rows.length, format: 'jsonv2', partitionInfo: parts.map((part) => ({ rowCount: part.length, uncompressedSize: JSON.stringify(part).length })), rowType: columns },
      data: parts[0], code: '090001', statementStatusUrl: `/api/v2/statements/${statement.id}?requestId=${statement.requestId}`, requestId: statement.requestId, sqlState: '00000', statementHandle: statement.id, message: 'Statement executed successfully.', createdOn: statement.beganAt,
    } }
  }
  const texts = (names: readonly string[], rows: Row[]) => [metadata(names.map((name) => ({ name, type: 'text', length: 16_777_216 }))), rows] as const

  function typeOfField(field: Field, rows: Row[], at: number, digits: number | null = null): Parameters<typeof metadata>[0][number] {
    const said = field.said ?? { 16: 'BOOLEAN', 17: 'BINARY(8388608)', 20: 'NUMBER(18,0)', 21: 'NUMBER(38,0)', 23: 'NUMBER(38,0)', 700: 'FLOAT', 701: 'FLOAT', 1082: 'DATE', 1083: 'TIME(6)', 1114: 'TIMESTAMP_NTZ(6)', 1184: 'TIMESTAMP_LTZ(6)', 3802: 'VARIANT' }[field.type]
    if (field.type === 1700) {
      // a number always has as many digits behind the point as its type says
      const scale = field.modifier >= 4 ? (field.modifier - 4) & 0xffff : digits ?? Math.min(37, Math.max(0, ...rows.map((row) => (row[at]?.split('.')[1] ?? '').length)))
      return { name: field.name, type: 'fixed', precision: field.modifier >= 4 ? (field.modifier - 4) >> 16 : 38, scale }
    }
    const [, base = 'VARCHAR', first, collation] = /^(\w+)(?:\((\d+)[^)]*\))?(?: COLLATE '(.*)')?$/.exec(said ?? 'VARCHAR(16777216)') ?? []
    switch (base) {
      case 'NUMBER': return { name: field.name, type: 'fixed', precision: Number(first ?? 38), scale: 0 }
      case 'FLOAT': return { name: field.name, type: 'real' }
      case 'VARCHAR': return { name: field.name, type: 'text', length: Number(first ?? 16_777_216), collation }
      case 'BINARY': return { name: field.name, type: 'binary', length: Number(first) }
      case 'TIME': case 'TIMESTAMP_NTZ': case 'TIMESTAMP_LTZ': case 'TIMESTAMP_TZ': return { name: field.name, type: base.toLowerCase(), precision: 0, scale: Number(first ?? 9) }
      default: return { name: field.name, type: base.toLowerCase() }
    }
  }
  const DAY_MS = 86_400_000
  /** Every value is a text, and a time is a number of seconds. */
  function written(value: string | null, type: string, scale: number | null | undefined): string | null {
    if (value === null) return null
    const seconds = (day: string, time: string): string => {
      const [whole, fraction = ''] = time.split('.') as [string, string?]
      const [hours, minutes, rest] = whole.split(':').map(Number) as [number, number, number]
      const [year, month, date] = day.split('-').map(Number) as [number, number, number]
      const at = new Date(0)
      at.setUTCFullYear(year, month - 1, date)
      const nanos = BigInt(at.getTime() / 1000 + hours * 3600 + minutes * 60 + rest) * 1_000_000_000n + BigInt(fraction.padEnd(9, '0'))
      const size = nanos < 0n ? -nanos : nanos
      return `${nanos < 0n ? '-' : ''}${size / 1_000_000_000n}.${String(size % 1_000_000_000n).padStart(9, '0')}`
    }
    switch (type) {
      case 'fixed': {
        const [whole, fraction = ''] = value.split('.') as [string, string?]
        return scale ? `${whole}.${fraction.padEnd(scale, '0')}` : whole
      }
      case 'real': return value === 'Infinity' ? 'inf' : value === '-Infinity' ? '-inf' : value
      case 'boolean': return value === 't' ? 'true' : 'false'
      case 'date': {
        const [year, month, date] = value.split('-').map(Number) as [number, number, number]
        const at = new Date(0)
        at.setUTCFullYear(year, month - 1, date)
        return String(at.getTime() / DAY_MS)
      }
      case 'time': return seconds('1970-01-01', value)
      case 'timestamp_ntz': return seconds(...(value.split(' ') as [string, string]))
      case 'timestamp_ltz': case 'timestamp_tz': {
        const [, day, time, zone] = /^(\S+) ([\d:.]+)([+-]\d\d(?::\d\d)?)$/.exec(value) ?? []
        const [hours, minutes = 0] = zone!.split(':').map(Number) as [number, number?]
        const offset = hours * 60 + Math.sign(hours) * minutes
        const at = seconds(day!, time!)
        const inUtc = offset === 0 ? at : `${BigInt(at.split('.')[0]!) - BigInt(offset * 60)}.${at.split('.')[1]}`
        // two hours before London, so that nobody can leave the zone out
        return type === 'timestamp_tz' ? `${inUtc} 1560` : inUtc
      }
      case 'binary': return value.replace(/^\\x/, '').toUpperCase()
      default: return value
    }
  }

  // --- statements ---

  const begin = (id: string, text: string, user: string, label: unknown, requestId: string): Statement => {
    const over = Promise.withResolvers<void>()
    const statement: Statement = { id, text, label, user, state: 'running', beganAt: Date.now(), endedAt: null, readBytes: 0, requestId, answer: null, parts: [], work: null, isOver: over.promise, end: over.resolve }
    statements.set(id, statement)
    byRequest.set(requestId, id)
    return statement
  }
  function over(statement: Statement, state: Statement['state'], answer?: Reply): void {
    if (isOver(statement)) return
    statement.state = state
    statement.endedAt = Date.now()
    if (answer) statement.answer = answer
    statement.end()
  }
  const CANCELED = (id: string): Reply => ({ status: 422, body: { code: '000604', sqlState: '57014', message: 'SQL execution canceled', statementHandle: id } })

  /** What an error of the database means here. */
  function fromDatabase(error: unknown, id: string, text: string): Reply {
    const { code = '', message = '' } = error as { code?: string; message?: string }
    const name = /"([^"]*)"/.exec(message)?.[1] ?? /(?:column|function|relation) (\S+)/.exec(message)?.[1] ?? '?'
    const said = (own: string, sqlState: string, text: string): Reply => ({ status: 422, body: { code: own, sqlState, message: text, statementHandle: id } })
    switch (code) {
      case '42P01': case '42501': case '3F000': {
        // who sees a table hears that a right is missing, and who does not see it hears nothing about it
        const [, verb] = /^\s*(insert|update|delete|create|alter|drop)/i.exec(text) ?? []
        if (code === '42501' && verb) return said('003001', '42501', `SQL access control error:\nInsufficient privileges to operate on ${/create/i.test(verb) ? 'schema' : 'table'} '${/ (?:schema|table|relation) (\S+)$/.exec(message)?.[1] ?? name}'.`)
        return said('002003', '02000', `SQL compilation error:\nObject '${name}' does not exist or not authorized.`)
      }
      case '42703': return said('000904', '42000', `SQL compilation error: error line 1 at position 7\ninvalid identifier '${/^column (.+) does not exist/.exec(message)?.[1] ?? name}'`)
      case '42702': return said('001104', '42601', `SQL compilation error:\nambiguous column name '${name}'`)
      case '42601': case '42804': case '42803': case '42P10': case '42P18': return said('001003', '42000', `SQL compilation error:\nsyntax error line 1 at position 9 unexpected '${name}'.`)
      case '42883': return said('001044', '42000', `SQL compilation error: error line 1 at position 7\nInvalid argument types for function '${name}'`)
      // the real one names the value too
      case '22P02': return said('100038', '22018', `Numeric value '${/: "(.*)"$/.exec(message)?.[1] ?? ''}' is not recognized`)
      case '22007': case '22008': return said('100035', '22007', `Timestamp '${/: "(.*)"$/.exec(message)?.[1] ?? ''}' is not recognized`)
      case '22003': return said('100039', '22003', 'Numeric value out of range')
      case '22012': return said('100051', '22012', 'Division by zero')
      case '42P07': return said('002002', '42710', `SQL compilation error:\nObject '${name}' already exists.`)
      case '57014': return CANCELED(id)
      default: return said('300002', 'XX000', `Processing aborted by error ${code} ${message}`)
    }
  }
  function fromTranslation(error: unknown): Refusal {
    if (error instanceof Refusal) return error
    if (error instanceof CannotRead) return statementFailed('001003', '42000', `SQL compilation error:\nsyntax error line 1 at position ${error.at} unexpected '${error.near}'.`)
    if (error instanceof UnknownFunction) return statementFailed('002140', '42601', `SQL compilation error:\nUnknown function ${up(error.message)}`)
    if (error instanceof UnknownType) return statementFailed('002040', '42601', `SQL compilation error:\nUnsupported data type '${up(error.message)}'.`)
    if (error instanceof UnknownTable) return statementFailed('002003', '02000', `SQL compilation error:\nObject '${error.message}' does not exist or not authorized.`)
    if (error instanceof MissingValue) return compile('002049', `Bind variable ? not set.`)
    throw error
  }

  const bindingsOf = (given: unknown): Map<string, GivenValue> => {
    const known: Record<string, string | null> = { TEXT: null, FIXED: 'NUMBER', REAL: 'FLOAT', BOOLEAN: 'BOOLEAN' }
    const values = new Map<string, GivenValue>()
    for (const [name, one] of Object.entries((given ?? {}) as Record<string, { type?: unknown; value?: unknown }>)) {
      if (!/^[1-9]\d*$/.test(name) || !isText(one?.type) || !(one.type in known) || (one.value !== null && !isText(one.value))) throw refusal(400, '390142', 'Incoming request does not contain a valid payload.')
      values.set(name, { type: known[one.type]!, value: one.value })
    }
    return values
  }

  /** One statement in a line of words: nobody but a client of this API writes them in another way. */
  const likes = (pattern: string) => new RegExp(`^${pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replaceAll('%', '.*').replaceAll('_', '.')}$`, 'i')
  const namesOf = (path: string): string[] => [...path.matchAll(/"((?:[^"]|"")+)"|([A-Za-z_][\w$]*)/g)].map(([, quoted, bare]) => quoted?.replaceAll('""', '"') ?? up(bare!))
  /** The masking policies of columns, by schema, table and column. */
  const masks = new Map<string, string>()
  const PATH = '((?:"(?:[^"]|"")+"|[A-Za-z_][\\w$]*)(?:\\.(?:"(?:[^"]|"")+"|[A-Za-z_][\\w$]*))*)'

  async function command(text: string, role: string, as: RunAs, schema: string | null, tag: string): Promise<readonly [ReturnType<typeof metadata>, Row[]] | null> {
    const line = text.trim().replace(/;$/, '').replace(/\s+/g, ' ')
    const mayAll = isAdmin(role)
    let found = /^show warehouses(?: like '((?:[^']|'')*)')?$/i.exec(line)
    if (found) {
      const mine = new Set([...within(role), ...(as.role?.startsWith('ALL_OF_') ? (JSON.parse(as.context!.roles!) as string[]) : [])])
      const seen = [...warehouses.values()].filter(({ name }) => (mayAll || warehouseRights.some((one) => one.warehouse === name && mine.has(one.role))) && (found![1] === undefined || likes(found![1].replaceAll("''", "'").replaceAll('\\\\', '\\').replaceAll('\\_', '_')).test(name)))
      return texts(['name', 'state', 'type', 'size', 'auto_suspend', 'auto_resume'], seen.map(({ name, state }) => [name, state, 'STANDARD', 'X-Small', '60', 'true']))
    }
    found = new RegExp(`^show schemas in database ${PATH}$`, 'i').exec(line)
    if (found) {
      const of = namesOf(found[1]!)[0]!
      const seen = await store.query("select nspname::text as name from pg_namespace where split_part(nspname, '.', 1) = $1 and nspname like '%.%' and ($2::text is null or has_schema_privilege($2, oid, 'usage')) order by 1", [of, as.role === null ? null : store.roleOf(as.role)])
      return texts(['created_on', 'name', 'is_default', 'is_current', 'database_name', 'owner', 'comment', 'options', 'retention_time'], [...seen.map(({ name }) => String(name).split('.').slice(1).join('.')), 'INFORMATION_SCHEMA'].map((name) => ['2027-01-01T00:00:00Z', name, 'N', 'N', of, 'ACCOUNTADMIN', '', '', '1']))
    }
    found = new RegExp(`^show grants to role ${PATH}$`, 'i').exec(line)
    if (found) {
      const name = namesOf(found[1]!)[0]!
      if (!roles.has(name) || (!mayAll && !within(role).includes(name) && !(JSON.parse(as.context!.roles!) as string[]).includes(name))) throw statementFailed('002003', '02000', `SQL compilation error:\nRole '${name}' does not exist or not authorized.`)
      const rights = await store.query(GRANTS, [store.roleOf(name)])
      const all: Row[] = [
        ...(name === 'ACCOUNTADMIN' ? [['CREATE DATABASE', 'ACCOUNT', ACCOUNT], ['MANAGE GRANTS', 'ACCOUNT', ACCOUNT], ['OWNERSHIP', 'DATABASE', database]] : []),
        ...rights.map((right) => [String(right.privilege), String(right.on), String(right.name)]),
        ...warehouseRights.filter((one) => one.role === name).map(({ right, warehouse }) => [right, 'WAREHOUSE', warehouse]),
        ...[...(roles.get(name) ?? [])].map((inside) => ['USAGE', 'ROLE', inside]),
      ].map(([privilege, on, what]) => ['2027-01-01T00:00:00Z', privilege!, on!, what!, 'ROLE', name, 'false', 'ACCOUNTADMIN'])
      return texts(['created_on', 'privilege', 'granted_on', 'name', 'granted_to', 'grantee_name', 'grant_option', 'granted_by'], all)
    }
    found = new RegExp(`^desc(?:ribe)? table ${PATH}$`, 'i').exec(line)
    if (found) {
      const place = sqlFor(schema).placeOf(namesOf(found[1]!).map((name) => ({ name, isQuoted: true })))
      const { rows } = place ? await store.begin({ verb: 'select', text: `select a.attname::text, wh.said_of(c.oid, a.attnum, a.atttypid, a.atttypmod), 'COLUMN', case when a.attnotnull then 'N' else 'Y' end, null, case when exists (select 1 from pg_constraint k where k.conrelid = c.oid and k.contype = 'p' and a.attnum = any(k.conkey)) then 'Y' else 'N' end, 'N', null, null, col_description(c.oid, a.attnum), null, null
          from pg_class c join pg_namespace n on n.oid = c.relnamespace join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped where n.nspname = ${textLiteral(place.schema)} and c.relname = ${textLiteral(place.name)} and ${SEES} order by a.attnum` }, as).answer : { rows: [] }
      if (rows.length === 0) throw statementFailed('002003', '02000', `SQL compilation error:\nTable '${found[1]}' does not exist or not authorized.`)
      // it names the policy, and says nothing of what the policy does for this role
      return texts(['name', 'type', 'kind', 'null?', 'default', 'primary key', 'unique key', 'check', 'expression', 'comment', 'policy name', 'privacy domain'], rows.map((row) => row.with(10, masks.get(JSON.stringify([place!.schema, place!.name, row[0]])) ?? null)))
    }
    found = new RegExp(`^show (primary|unique|imported) keys in (?:(database|schema|table) )?${PATH}$`, 'i').exec(line)
    if (found) {
      const [, sort, where = 'table', path] = found as unknown as [string, string, string | undefined, string]
      const names = namesOf(path)
      const parts = where.toLowerCase() === 'database' ? [names[0]!] : where.toLowerCase() === 'schema' ? [names.at(-2) ?? database, names.at(-1)!] : [names.at(-3) ?? database, names.at(-2) ?? schema ?? '', names.at(-1)!]
      const type = { primary: 'p', unique: 'u', imported: 'f' }[sort.toLowerCase()]!
      const rows = await store.query(`select k.conname::text as constraint, ${PLACE}, c.relname::text as table, a.attname::text as column, o.n::text as at, fn.nspname::text as to_schema, fc.relname::text as to_table, fa.attname::text as to_column
        from pg_constraint k join pg_class c on c.oid = k.conrelid join pg_namespace n on n.oid = c.relnamespace cross join lateral unnest(k.conkey) with ordinality o(num, n) join pg_attribute a on a.attrelid = c.oid and a.attnum = o.num
          left join pg_class fc on fc.oid = k.confrelid left join pg_namespace fn on fn.oid = fc.relnamespace left join pg_attribute fa on fa.attrelid = fc.oid and fa.attnum = k.confkey[o.n]
        where k.contype = $1 and n.nspname like '%.%' order by 2, 3, 4, 1, o.n`, [type])
      const seen = rows.filter((row) => [row.database, row.schema, row.table].slice(0, parts.length).every((name, at) => name === parts[at]))
      const text = (value: unknown) => (value === null || value === undefined ? null : String(value))
      if (type !== 'f') return texts(['created_on', 'database_name', 'schema_name', 'table_name', 'column_name', 'key_sequence', 'comment', 'constraint_name'], seen.map((row) => ['2027-01-01T00:00:00Z', text(row.database), text(row.schema), text(row.table), text(row.column), text(row.at), null, text(row.constraint)]))
      return texts(
        ['created_on', 'pk_database_name', 'pk_schema_name', 'pk_table_name', 'pk_column_name', 'fk_database_name', 'fk_schema_name', 'fk_table_name', 'fk_column_name', 'key_sequence', 'update_rule', 'delete_rule', 'fk_name', 'pk_name', 'deferrability', 'rely', 'comment'],
        seen.map((row) => ['2027-01-01T00:00:00Z', String(row.to_schema).split('.')[0]!, String(row.to_schema).split('.').slice(1).join('.'), text(row.to_table), text(row.to_column), text(row.database), text(row.schema), text(row.table), text(row.column), text(row.at), 'NO ACTION', 'NO ACTION', text(row.constraint), null, 'NOT DEFERRABLE', 'false', null]),
      )
    }
    found = /^select ([\w, ]+) from table\(information_schema\.query_history_by_user\(result_limit => (\d+)\)\) where query_id = '([\w-]+)'$/i.exec(line)
    if (found) {
      const of = (one: Statement): Record<string, string | null> => ({
        QUERY_ID: one.id, QUERY_TAG: isText(one.label) ? one.label : tag, EXECUTION_STATUS: one.state === 'done' ? 'SUCCESS' : isOver(one) ? 'FAILED_WITH_ERROR' : 'RUNNING', BYTES_SCANNED: String(one.readBytes), TOTAL_ELAPSED_TIME: String((one.endedAt ?? Date.now()) - one.beganAt),
        EXECUTION_TIME: String((one.endedAt ?? Date.now()) - one.beganAt), ROWS_PRODUCED: String(one.parts.flat().length),
      })
      const seen = [...statements.values()].filter(({ user }) => user === as.context!.user).toReversed().slice(0, Number(found[2])).filter(({ id }) => id === found![3])
      const names = found[1]!.split(',').map((name) => up(name.trim()))
      if (names.some((name) => seen[0] && !(name in of(seen[0])))) throw compile('000904', `invalid identifier '${names.join(', ')}'`)
      return texts(names, seen.map((one) => names.map((name) => of(one)[name]!)))
    }
    return null
  }

  const publicKeys = new Map<string, string>()

  async function submit(call: Call): Promise<Reply> {
    const signed = who(call)
    const bad = (message: string) => refusal(400, '390142', message)
    if (!/application\/json/.test(call.headers.accept ?? '')) throw bad('The Accept header has to be application/json.')
    const requestId = call.query.get('requestId') ?? randomUUID()
    if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(requestId)) throw bad('requestId has to be a UUID.')
    // the same request once more gives the statement of the first one
    const before = byRequest.get(requestId)
    if (before && call.query.get('retry') === 'true') return await answerOf(statements.get(before)!, call.query.get('async') === 'true' ? 0 : LONGEST_SYNC_MS)
    const body = fieldsOf(call, ['statement', 'timeout', 'database', 'schema', 'warehouse', 'role', 'bindings', 'parameters'], bad)
    const { statement: text } = body
    if (!isText(text) || text.trim() === '') throw bad('The statement is missing.')
    const parameters = (body.parameters ?? {}) as Record<string, unknown>
    const known = ['binary_output_format', 'client_result_chunk_size', 'date_output_format', 'multi_statement_count', 'query_tag', 'rows_per_resultset', 'time_output_format', 'timestamp_ltz_output_format', 'timestamp_ntz_output_format', 'timestamp_output_format', 'timestamp_tz_output_format', 'timezone', 'use_cached_result']
    const other = Object.keys(parameters).find((name) => !known.includes(name.toLowerCase()))
    if (other !== undefined) throw refusal(400, '391911', `Unsupported session parameter: ${other}`)
    const tag = parameters.query_tag
    if (tag !== undefined && (!isText(tag) || tag.length > 2_000)) throw refusal(422, '000003', 'The value of QUERY_TAG is too long.')
    const timeout = body.timeout === undefined ? 172_800 : Number(body.timeout)
    if (!Number.isInteger(timeout) || timeout < 0 || timeout > 604_800) throw bad('timeout has to be a number of seconds.')
    // exactly as it is written there, with its capitals
    const role = isText(body.role) ? body.role : (signed.role ?? signed.user.usual)
    if (!signed.user.roles.has(role) && role !== 'PUBLIC') throw refusal(422, '390189', `Role '${role}' specified in the connect string is not granted to this user. Contact your local system administrator, or attempt to login with another role, e.g. PUBLIC.`)
    if (signed.role !== null && role !== signed.role) throw refusal(422, '390186', `The role '${role}' requested has been explicitly blocked for this OAuth token.`)
    const mayUse = isAdmin(role) || within(role).some((one) => ofDatabase.has(one)) || (signed.user.secondary === 'ALL' && [...signed.user.roles].flatMap(within).some((one) => ofDatabase.has(one)))
    if (isText(body.database) && (body.database !== database || !mayUse)) throw refusal(422, '002043', `SQL compilation error:\nObject does not exist, or operation cannot be performed.`, { sqlState: '02000' })
    const schema = isText(body.schema) ? body.schema : null
    const zone = isText(parameters.timezone) ? parameters.timezone : 'America/Los_Angeles'
    const wanted = isText(body.warehouse) ? body.warehouse : null
    const as = { ...contextOf(signed.user, role, wanted, schema, zone), rows: Number(parameters.rows_per_resultset ?? 0) || undefined }
    const bindings = bindingsOf(body.bindings)

    const id = randomUUID()
    const statement = begin(id, text, signed.user.name, tag ?? '', requestId)
    const isAsync = call.query.get('async') === 'true'
    try {
      // whoever administers the account makes places and gives rights over the same line
      const said = isAdmin(role) && /^\s*(?:create|drop|grant|insert)\b/i.test(text) ? (await run(text), texts(['status'], [['Statement executed successfully.']])) : await command(text, role, as, schema, isText(tag) ? tag : '')
      if (said) {
        finished(statement, said[0], said[1])
        over(statement, 'done')
        return isAsync ? running(statement) : statement.answer!
      }
      const explained = /^\s*explain\s+using\s+json\s+/i.exec(text)
      const translated = translate(explained ? text.slice(explained[0].length) : text, sqlFor(schema), bindings)
      for (const place of translated.tables) {
        if (place.schema !== 'wh_snowflake' && ['select', 'with', '('].includes(translated.verb) && !(await mayRead(place, as))) throw new UnknownTable([place.schema, place.name].join('.'))
      }
      const stated = await sizeOf(translated.tables, 'stated')
      if (explained) {
        await store.begin({ ...translated, text: `explain ${translated.text}`, verb: 'explain' }, as).answer
        const [columns, rows] = texts(['content'], [[JSON.stringify({ GlobalStats: { partitionsTotal: 4, partitionsAssigned: 4, bytesAssigned: stated }, Operations: [[{ id: 0, operation: 'Result', expressions: ['1'] }]] })]])
        finished(statement, columns, rows)
        over(statement, 'done')
        return isAsync ? running(statement) : statement.answer!
      }
      // what is wrong with the text is said before a warehouse is needed
      if (['select', 'with', '('].includes(translated.verb)) await store.begin({ ...translated, text: `explain ${translated.text}`, verb: 'explain' }, as).answer
      if (translated.tables.length === 0 && !/\b(?:generator|flatten|system\$wait)\b/i.test(text)) {
        // what the session is and what a number is, it knows without a warehouse
        await work(statement, translated, as, null, timeout, 0)
        return isAsync ? running(statement) : statement.answer!
      }
      const warehouse = wanted === null ? undefined : warehouses.get(wanted)
      const mine = [...within(role), ...(as.role?.startsWith('ALL_OF_') ? (JSON.parse(as.context!.roles!) as string[]) : [])]
      if (!warehouse || !(isAdmin(role) || warehouseRights.some((one) => one.warehouse === warehouse.name && mine.includes(one.role)))) throw statementFailed('000606', '57P03', 'No active warehouse selected in the current session. Select an active warehouse with the \'use warehouse\' command.')
      void work(statement, translated, as, warehouse, Math.min(timeout || 604_800, warehouse.mostSeconds), await sizeOf(translated.tables, 'read'))
    } catch (error) {
      const reply = 'code' in (error as object) ? fromDatabase(error, id, text) : (({ status, body: said }) => ({ status, body: said }))(fromTranslation(error))
      over(statement, 'failed', reply)
      return reply
    }
    return await answerOf(statement, isAsync ? 0 : LONGEST_SYNC_MS)
  }

  async function work(statement: Statement, translated: ReturnType<typeof translate>, as: RunAs, warehouse: Warehouse | null, timeout: number, bytes: number): Promise<void> {
    // the time of the statement holds from here on, also while it waits for the warehouse
    const timer = timeout === 0 ? undefined : setTimeout(() => {
      over(statement, 'timeout', { status: 408, body: { code: '000630', sqlState: '57014', message: `Statement reached its statement or warehouse timeout of ${timeout} second(s) and was canceled.`, statementHandle: statement.id } })
      statement.work?.cancel()
    }, timeout * 1000)
    try {
      if (warehouse?.state === 'SUSPENDED') wake(warehouse)
      if (warehouse?.state === 'RESUMING') {
        statement.state = 'waiting'
        await warehouse.awake
      }
      if (isOver(statement)) return
      statement.state = 'running'
      statement.readBytes = bytes
      statement.work = store.begin(translated, as)
      const answer: Answer = await statement.work.answer
      const types = await Promise.all(answer.fields.map(async (field, at) => typeOfField(field, answer.rows, at, field.type === 1700 && field.modifier < 4 ? await store.digitsOf(translated, field.name) : null)))
      if (isOver(statement)) return
      finished(statement, metadata(types), answer.rows.map((row) => row.map((value, at) => written(value, types[at]!.type, types[at]!.scale))))
      over(statement, 'done')
    } catch (error) {
      over(statement, 'failed', fromDatabase(error, statement.id, statement.text))
    } finally {
      clearTimeout(timer)
    }
  }
  function wake(warehouse: Warehouse): void {
    warehouse.state = 'RESUMING'
    warehouse.awake = pause(warehouse.wakesInMs).then(() => { warehouse.state = 'STARTED' })
  }
  const sizeOf = async (tables: readonly { schema: string; name: string }[], which: 'stated' | 'read'): Promise<number> => {
    let sum = 0
    for (const { schema, name } of tables) {
      const known = sizes.get(`${schema.split('.').slice(1).join('.')}.${name}`)
      sum += known ? known[which] : schema === 'wh_snowflake' ? 0 : ((await store.tableOf(schema, name))?.bytes ?? 0)
    }
    return sum
  }
  const mayRead = async ({ schema, name }: { schema: string; name: string }, as: RunAs): Promise<boolean> => {
    const [row] = await store.query('select has_table_privilege($1::name, c.oid, \'select\') as may from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = $2 and c.relname = $3', [as.role === null ? 'postgres' : store.roleOf(as.role), schema, name])
    return as.role === null ? row !== undefined : row?.may === true
  }

  const running = (statement: Statement): Reply => ({ status: 202, body: { code: '333334', message: 'Asynchronous execution in progress. Use provided query id to perform query monitoring and management.', statementHandle: statement.id, statementStatusUrl: `/api/v2/statements/${statement.id}?requestId=${statement.requestId}` } })
  async function answerOf(statement: Statement, waitMs: number): Promise<Reply> {
    if (!isOver(statement) && waitMs > 0) await Promise.race([statement.isOver, pause(waitMs)])
    return isOver(statement) ? statement.answer! : running(statement)
  }

  /** The sign-in service of the company, which Snowflake trusts. It gives a program a token for what it is, and not for a person. */
  function token(call: Call): Reply {
    const form = new URLSearchParams(call.text)
    const basic = Buffer.from(/^Basic (\S+)$/.exec(call.headers.authorization ?? '')?.[1] ?? '', 'base64').toString('utf8')
    const [client, secret] = basic === '' ? [form.get('client_id'), form.get('client_secret')] : basic.split(':').map(decodeURIComponent)
    if (form.get('grant_type') !== 'client_credentials') throw new Refusal(400, { error: 'unsupported_grant_type' })
    const known = clients.get(client ?? '')
    if (!known || known.secret !== secret) throw new Refusal(401, { error: 'invalid_client', error_description: 'The client is not known, or its secret is wrong.' })
    const [, role] = /^session:role:(\w+)$/.exec(form.get('scope') ?? '') ?? []
    if (role === undefined) throw new Refusal(400, { error: 'invalid_scope' })
    return { status: 200, body: { access_token: tokenFor(known.user, up(role), known.seconds), token_type: 'Bearer', expires_in: known.seconds } }
  }
  const clients = new Map<string, { secret: string; user: string; seconds: number }>()
  function tokenFor(user: string, role: string, seconds = 3_600): string {
    const made = `ver:1-hint:${randomBytes(24).toString('base64url')}`
    tokens.set(made, { user: up(user), role, until: Date.now() + seconds * 1000 })
    return made
  }

  const http = await startHttp({
    ...(port !== undefined && { port }),
    faultBody: (fault) => ({
      too_many: { status: 429, body: { code: '390505', message: 'Too many requests.' } },
      unavailable: { status: 503, body: 'Service Unavailable' },
      broken: { status: 500, body: { code: '390000', message: 'Internal error.' } },
      token_over: { status: 401, body: { code: '390318', message: 'OAuth access token expired.' } },
    })[fault],
    async answer(call) {
      if (call.method === 'POST' && call.path === '/_sign-in/oauth2/token') return token(call)
      if (call.method === 'POST' && call.path === '/api/v2/statements') return await submit(call)
      const [, id, isCancel] = /^\/api\/v2\/statements\/([\w-]+)(\/cancel)?$/.exec(call.path) ?? []
      if (id === undefined) throw refusal(404, '391902', 'Not found.')
      const { user } = who(call)
      const statement = statements.get(id)
      if (!statement || statement.user !== user.name) throw refusal(422, '000709', `Statement ${id} not found`, { sqlState: '02000', statementHandle: id })
      if (isCancel && call.method === 'POST') {
        over(statement, 'canceled', CANCELED(id))
        statement.work?.cancel()
        return { status: 200, body: { code: '000604', sqlState: '57014', message: 'SQL execution canceled', statementHandle: id, statementStatusUrl: `/api/v2/statements/${id}` } }
      }
      if (call.method !== 'GET') throw refusal(405, '391903', 'Method not allowed.')
      const part = call.query.get('partition')
      if (!isOver(statement)) return running(statement)
      if (statement.state !== 'done') return statement.answer!
      if (part === null || part === '0') return statement.answer!
      const rows = statement.parts[Number(part)]
      if (rows === undefined) throw refusal(422, '391915', `The partition number ${part} is out of range.`)
      return { status: 200, body: { data: rows } }
    },
  })

  const ACCOUNT = 'ACME-EU1'
  /** Everything with every right. `grant`, `create role` and `create user` are for the roles of the fake. */
  async function run(text: string, values: ReadonlyArray<string | number | null> = []): Promise<Array<Record<string, unknown>>> {
    let rows: Array<Record<string, unknown>> = []
    for (const line of text.match(/(?:'(?:[^']|'')*'|"(?:[^"]|"")*"|[^;'"])+/g) ?? []) if (line.trim() !== '') rows = await oneOf(line.trim(), values)
    return rows
  }
  /** `a = 1 b = 'x' c = ('ALL')` behind "create user" and "create warehouse". */
  function optionsOf(text: string, known: readonly string[]): Record<string, string> {
    const found = Object.fromEntries([...text.matchAll(/(\w+) = (\([^)]*\)|'[^']*'|\w+)/g)].map(([, name, value]) => [name!.toLowerCase(), value!.replace(/^'(.*)'$/, '$1')]))
    if (text.replace(/(\w+) = (\([^)]*\)|'[^']*'|\w+)/g, '').trim() !== '' || Object.keys(found).some((name) => !known.includes(name))) throw compile('001003', `syntax error in "${text.trim()}"`)
    return found
  }
  async function oneOf(line: string, values: ReadonlyArray<string | number | null>): Promise<Array<Record<string, unknown>>> {
    let found = new RegExp(`^create schema ${PATH}$`, 'i').exec(line)
    if (found) return await store.query(`create schema ${quotedName(`${database}.${namesOf(found[1]!).at(-1)}`)}`)
    found = new RegExp(`^drop schema (?:if exists )?${PATH} cascade$`, 'i').exec(line)
    if (found) return await store.query(`drop schema if exists ${quotedName(`${database}.${namesOf(found[1]!).at(-1)}`)} cascade`)
    // https://docs.snowflake.com/en/sql-reference/sql/alter-table-column. Nothing is masked here: what an answer says then is a question for a real one
    found = new RegExp(`^alter table ${PATH} modify column ("(?:[^"]|"")+"|\\w+) set masking policy ([\\w.]+)$`, 'i').exec(line)
    if (found) {
      const place = sqlFor(null).placeOf(namesOf(found[1]!).map((name) => ({ name, isQuoted: true })))!
      masks.set(JSON.stringify([place.schema, place.name, namesOf(found[2]!)[0]]), up(found[3]!))
      return []
    }
    found = /^create role "?(\w+)"?$/i.exec(line)
    if (found) {
      roles.set(up(found[1]!), new Set())
      await store.makeRole(up(found[1]!))
      return []
    }
    found = /^create warehouse (\w+)(.*)$/i.exec(line)
    if (found) {
      const { initially_suspended: isAsleep, statement_timeout_in_seconds: seconds = '172800' } = optionsOf(found[2]!, ['warehouse_size', 'auto_suspend', 'auto_resume', 'initially_suspended', 'statement_timeout_in_seconds'])
      warehouses.set(up(found[1]!), { name: up(found[1]!), state: isAsleep === 'true' ? 'SUSPENDED' : 'STARTED', wakesInMs: 0, mostSeconds: Number(seconds), awake: Promise.resolve() })
      return []
    }
    found = /^create user (\w+)(.*)$/i.exec(line)
    if (found) {
      const name = up(found[1]!)
      // what a user has when nobody writes it
      const { rsa_public_key: key, default_role: usual = 'PUBLIC', default_secondary_roles: secondary = "('ALL')" } = optionsOf(found[2]!, ['type', 'rsa_public_key', 'default_role', 'default_secondary_roles'])
      const isAll = /'ALL'/i.test(secondary)
      users.set(name, { name, keys: new Set(), second: null, roles: new Set(), usual: up(usual), secondary: isAll ? 'ALL' : '' })
      if (isAll) await store.makeRole(`ALL_OF_${name}`)
      if (key !== undefined) setKey(name, key)
      return []
    }
    found = /^alter user (\w+) set (.*)$/i.exec(line)
    if (found) {
      const user = users.get(up(found[1]!))!
      const { rsa_public_key: key, rsa_public_key_2: other, default_secondary_roles: secondary } = optionsOf(found[2]!, ['rsa_public_key', 'rsa_public_key_2', 'default_secondary_roles'])
      if (key !== undefined) {
        for (const digest of user.keys) if (digest !== user.second) user.keys.delete(digest)
        setKey(user.name, key)
      }
      if (other !== undefined) {
        if (user.second !== null) user.keys.delete(user.second)
        user.second = setKey(user.name, other)
      }
      if (secondary !== undefined) {
        user.secondary = /'ALL'/i.test(secondary) ? 'ALL' : ''
        await store.makeRole(`ALL_OF_${user.name}`)
        for (const role of user.roles) await store.query(`grant ${quotedName(store.roleOf(role))} to ${quotedName(store.roleOf(`ALL_OF_${user.name}`))}`)
      }
      return []
    }
    found = /^create client (\w+) secret '([^']+)' user (\w+)(?: seconds (\d+))?$/i.exec(line)
    if (found) {
      clients.set(found[1]!, { secret: found[2]!, user: up(found[3]!), seconds: Number(found[4] ?? 3_600) })
      return []
    }
    found = /^grant role (\w+) to (user|role) (\w+)$/i.exec(line)
    if (found) {
      const [role, to] = [up(found[1]!), up(found[3]!)]
      if (found[2]!.toLowerCase() === 'user') {
        const user = users.get(to)!
        user.roles.add(role)
        if (user.secondary === 'ALL') await store.query(`grant ${quotedName(store.roleOf(role))} to ${quotedName(store.roleOf(`ALL_OF_${to}`))}`)
      } else {
        roles.get(to)!.add(role)
        await store.query(`grant ${quotedName(store.roleOf(role))} to ${quotedName(store.roleOf(to))}`)
      }
      return []
    }
    found = /^grant (\w+) on warehouse (\w+) to role (\w+)$/i.exec(line)
    if (found) {
      warehouseRights.push({ right: up(found[1]!), warehouse: up(found[2]!), role: up(found[3]!) })
      return []
    }
    found = new RegExp(`^grant usage on database ${PATH} to role (\\w+)$`, 'i').exec(line)
    if (found) {
      if (namesOf(found[1]!)[0] !== database) throw statementFailed('002043', '02000', 'SQL compilation error:\nObject does not exist, or operation cannot be performed.')
      ofDatabase.add(up(found[2]!))
      return []
    }
    found = new RegExp(`^grant select on (all|future) (tables|views) in schema ${PATH} to role "?(\\w+)"?$`, 'i').exec(line)
    if (found) {
      const [schema, role] = [quotedName(`${database}.${namesOf(found[3]!).at(-1)}`), quotedName(store.roleOf(up(found[4]!)))]
      return await store.query(found[1]!.toLowerCase() === 'all' ? `grant select on all tables in schema ${schema} to ${role}` : `alter default privileges in schema ${schema} grant select on tables to ${role}`)
    }
    found = new RegExp(`^grant ([\\w, ]+) on (?:(table|view|schema) )?${PATH} to role "?(\\w+)"?$`, 'i').exec(line)
    if (found) {
      const [, rights, on = 'table', path, to] = found as unknown as [string, string, string | undefined, string, string]
      const role = quotedName(store.roleOf(up(to)))
      if (on.toLowerCase() !== 'schema') ofDatabase.add(up(to))
      if (on.toLowerCase() === 'schema') {
        const schema = quotedName(`${database}.${namesOf(path).at(-1)}`)
        return await store.query(/^create table$/i.test(rights) ? `grant create, usage on schema ${schema} to ${role}` : `grant usage on schema ${schema} to ${role}`)
      }
      const place = sqlFor(null).placeOf(namesOf(path).map((name) => ({ name, isQuoted: true })))!
      const target = `${quotedName(place.schema)}.${quotedName(place.name)}`
      if (/^ownership$/i.test(rights)) return await store.query(`alter table ${target} owner to ${role}`)
      return await store.query(`grant usage on schema ${quotedName(place.schema)} to ${role}; grant ${rights} on ${target} to ${role}`)
    }
    found = new RegExp(`^comment on (table|column) ${PATH} is '((?:[^']|'')*)'$`, 'i').exec(line)
    if (found) {
      const names = namesOf(found[2]!)
      const column = found[1]!.toLowerCase() === 'column' ? names.pop()! : null
      const place = sqlFor(null).placeOf(names.map((name) => ({ name, isQuoted: true })))!
      return await store.query(`comment on ${found[1]} ${quotedName(place.schema)}.${quotedName(place.name)}${column === null ? '' : `.${quotedName(column)}`} is '${found[3]}'`)
    }
    const given = new Map(values.map((value, at) => [String(at + 1), { type: null, value: value === null ? null : String(value) }]))
    const translated = translate(line, sqlFor(null), given)
    const { fields, rows } = await store.begin(translated, { role: null, context: { role: 'ACCOUNTADMIN', user: 'ADMIN', database, warehouse: '', roles: '[]', secondary: '{}' } }).answer
    return rows.map((row) => Object.fromEntries(row.map((value, at) => [fields[at]!.name, value])))
  }
  function setKey(user: string, body: string): string {
    const pem = `-----BEGIN PUBLIC KEY-----\n${body.match(/.{1,64}/g)!.join('\n')}\n-----END PUBLIC KEY-----\n`
    const digest = digestOfKey(pem)
    publicKeys.set(digest, pem)
    users.get(user)!.keys.add(digest)
    return digest
  }
  await store.makeRole('PUBLIC')
  await store.makeRole('ACCOUNTADMIN')

  return {
    ...http,
    store,
    database,
    run,
    questions: () => [...statements.values()].map(({ id, text, label, user, state, beganAt, endedAt, readBytes }) => ({ id, text, label, user, state, beganAt, endedAt, readBytes })),
    warehouse: (name) => warehouses.get(up(name))!,
    user: (name) => users.get(up(name))!,
    tokenFor,
    signOut() {
      // a token says when it was made in whole seconds
      signedOutAt = Math.floor(Date.now() / 1000) * 1000
      tokens.clear()
    },
    sizes,
    async close() {
      for (const statement of statements.values()) statement.work?.cancel()
      await http.close()
      await store.close()
    },
  }
}
