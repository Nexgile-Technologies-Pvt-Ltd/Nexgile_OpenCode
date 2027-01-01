/**
 * A made-up Databricks: the SQL Statement Execution API of a SQL warehouse, the sign-in of a service principal, the list of questions and
 * the catalogue. It follows, as read on 28 December 2026:
 *
 *   https://docs.databricks.com/api/workspace/statementexecution           the calls, the states, the parts of a large answer
 *   https://docs.databricks.com/aws/en/dev-tools/auth/oauth-m2m            the token of a service principal
 *   https://docs.databricks.com/api/workspace/queryhistory/list            what a question read
 *   https://docs.databricks.com/aws/en/sql/language-manual/sql-ref-information-schema   the catalogue
 *   https://docs.databricks.com/aws/en/sql/language-manual/sql-ref-syntax-qry-explain   the plan with the sizes of the tables
 *   https://docs.databricks.com/aws/en/error-messages/error-classes        the words and the SQLSTATE of a mistake
 *
 * A statement that failed is an answer with the status 200 and the state FAILED, as there. Names are found without a look at their capitals.
 */
import { randomBytes, randomUUID } from 'node:crypto'
import { fieldsOf, isOver, isText, pause, Refusal, startHttp, type AskedQuestion, type Call, type HttpFake, type Reply } from './core.ts'
import { NATIVE, openStore, ownOf, type Field, type RunAs, type Store, type Work } from './store.ts'
import { CannotRead, statementsOf } from './tokens.ts'
import { MissingValue, quotedName, textLiteral, translate, UnknownFunction, UnknownTable, UnknownType, type GivenValue, type VendorSql } from './translate.ts'

const ROWS_OF_A_PART = 250
const MOST_INLINE_BYTES = 25 * 1024 * 1024
const STATES = { waiting: 'PENDING', running: 'RUNNING', done: 'SUCCEEDED', failed: 'FAILED', canceled: 'CANCELED', timeout: 'FAILED' } as const

interface Principal {
  /** What `current_user()` gives: the id of the application. */
  id: string
  secret: string
  groups: Set<string>
  /** So many seconds its token holds. */
  seconds: number
  mayUse: boolean
}

interface Statement extends AskedQuestion {
  answer: { manifest: object; parts: Array<Array<Array<string | null>>> } | null
  error: { error_code: string; message: string; sqlState: string } | null
  work: Work | null
  isOver: Promise<void>
  end: () => void
}

export interface FakeDatabricks extends HttpFake {
  store: Store
  catalog: string
  warehouse: { id: string; state: 'RUNNING' | 'STARTING' | 'STOPPED'; startsInMs: number; /** Seconds, as the administrator set it for the warehouse. */ statementTimeout: number }
  /** `values`: by their names, or for `:p1`, `:p2` and so on. Several statements stand one after the other with ";" between them. */
  run(text: string, values?: Readonly<Record<string, string | number | null>> | ReadonlyArray<string | number | null>): Promise<Array<Record<string, unknown>>>
  questions(): AskedQuestion[]
  principal(id: string): Principal
  signOut(): void
  /** What a question about this table (`shop.orders`) reads, and what a plan says of it. */
  sizes: Map<string, { read: number; stated?: number }>
}

const typeOf: VendorSql['typeOf'] = (name, args, inside) => {
  switch (name) {
    case 'DECIMAL': case 'DEC': case 'NUMERIC': {
      const [precision, scale] = [Number(args[0] ?? 10), Number(args[1] ?? 0)]
      return precision > 38 || scale > precision ? null : { pg: `numeric(${precision}, ${scale})`, said: `decimal(${precision},${scale})` }
    }
    case 'TINYINT': case 'BYTE': return { pg: 'smallint', said: 'tinyint' }
    case 'SMALLINT': case 'SHORT': return { pg: 'smallint', said: 'smallint' }
    case 'INT': case 'INTEGER': return { pg: 'integer', said: 'int' }
    case 'BIGINT': case 'LONG': return { pg: 'bigint', said: 'bigint' }
    case 'FLOAT': case 'REAL': return { pg: 'real', said: 'float' }
    case 'DOUBLE': return { pg: 'double precision', said: 'double' }
    case 'STRING': return { pg: 'text', said: 'string' }
    case 'VARCHAR': return args[0] ? { pg: `varchar(${args[0]})`, said: `varchar(${args[0]})` } : null
    case 'CHAR': return { pg: `character(${args[0] ?? 1})`, said: `char(${args[0] ?? 1})` }
    case 'BOOLEAN': return { pg: 'boolean', said: 'boolean' }
    case 'DATE': return { pg: 'date', said: 'date' }
    case 'TIMESTAMP': case 'TIMESTAMP_LTZ': return { pg: 'timestamptz(6)', said: 'timestamp' }
    case 'TIMESTAMP_NTZ': return { pg: 'timestamp(6)', said: 'timestamp_ntz' }
    case 'BINARY': return { pg: 'bytea', said: 'binary' }
    case 'VARIANT': return { pg: 'jsonb', said: 'variant' }
    case 'ARRAY': case 'MAP': case 'STRUCT': return inside === '' ? null : { pg: 'jsonb', said: `${name}${inside}`.toLowerCase() }
    default: return null
  }
}
const PG_SAID: Record<number, string> = { 16: 'boolean', 17: 'binary', 20: 'bigint', 21: 'smallint', 23: 'int', 700: 'float', 701: 'double', 1082: 'date', 1114: 'timestamp_ntz', 1184: 'timestamp', 3802: 'variant' }

const SEES = "(current_setting('wh.isAdmin') = 'yes' or has_table_privilege(c.oid, 'select, insert, update, delete, truncate') or pg_has_role(c.relowner, 'usage'))"
const OF_TABLE = "split_part(n.nspname, '.', 1) as table_catalog, split_part(n.nspname, '.', 2) as table_schema, c.relname::text as table_name"
/** Without the front that keeps the roles of one fake apart from those of another. */
const NAME_OF = "case when r.rolname like 'fake\\_%' then substr(r.rolname, 15) else 'admin@acme.test' end"
const RIGHT = "case a.privilege_type when 'SELECT' then 'SELECT' when 'USAGE' then 'USE SCHEMA' when 'CREATE' then 'CREATE TABLE' else 'MODIFY' end"
const CATALOGUE = `
  create function wh.said_of(rel oid, num integer, typ oid, mod integer) returns text stable language sql as $$
    select coalesce((select s.type from wh.said s where s.rel = $1 and s.num = $2), case when typ = 1700 then case when mod < 4 then 'decimal(38,18)' else 'decimal(' || ((mod - 4) >> 16) || ',' || ((mod - 4) & 65535) || ')' end
      ${Object.entries(PG_SAID).map(([oid, said]) => `when typ = ${oid} then '${said}'`).join(' ')} else 'string' end) $$;
  create view wh_databricks.is_tables as select ${OF_TABLE}, case c.relkind when 'v' then 'VIEW' when 'm' then 'MATERIALIZED_VIEW' else 'MANAGED' end as table_type, ${NAME_OF} as table_owner, obj_description(c.oid, 'pg_class') as comment
    from pg_class c join pg_namespace n on n.oid = c.relnamespace join pg_roles r on r.oid = c.relowner where c.relkind in ('r', 'v', 'm') and n.nspname like '%.%' and ${SEES};
  create view wh_databricks.is_columns as select ${OF_TABLE}, coalesce(w.written, a.attname::text) as column_name, a.attnum - 1 as ordinal_position, case when a.attnotnull then 'NO' else 'YES' end as is_nullable, s.said as full_data_type, upper(split_part(split_part(s.said, '(', 1), '<', 1)) as data_type,
      case when s.said like 'decimal%' then substring(s.said from '\\d+')::integer end as numeric_precision, case when s.said like 'decimal%' then substring(s.said from ',(\\d+)')::integer end as numeric_scale, case when a.attidentity <> '' then 'YES' else 'NO' end as is_identity, col_description(c.oid, a.attnum) as comment
    from pg_class c join pg_namespace n on n.oid = c.relnamespace join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped left join wh.said w on w.rel = c.oid and w.num = a.attnum cross join lateral (select wh.said_of(c.oid, a.attnum, a.atttypid, a.atttypmod) as said) s
    where c.relkind in ('r', 'v', 'm') and n.nspname like '%.%' and ${SEES};
  -- only its owner reads how a view was made: https://docs.databricks.com/aws/en/sql/language-manual/information-schema/views
  create view wh_databricks.is_views as select ${OF_TABLE}, case when current_setting('wh.isAdmin') = 'yes' or pg_has_role(c.relowner, 'usage') then m.text end as view_definition
    from pg_class c join pg_namespace n on n.oid = c.relnamespace left join wh.made m on m.rel = c.oid where c.relkind = 'v' and n.nspname like '%.%' and ${SEES};
  -- they name the function of a mask or of a filter. Nothing is hidden here: what an answer says then is a question for a real one
  create table wh.hides (rel oid, column_name text, function text); grant select on wh.hides to public;
  create view wh_databricks.is_column_masks as select ${OF_TABLE}, h.column_name, h.function as mask_name, ''::text as mask_col_usage from wh.hides h join pg_class c on c.oid = h.rel join pg_namespace n on n.oid = c.relnamespace where h.column_name is not null and ${SEES};
  create view wh_databricks.is_row_filters as select ${OF_TABLE}, h.function as filter_name, ''::text as filter_col_usage from wh.hides h join pg_class c on c.oid = h.rel join pg_namespace n on n.oid = c.relnamespace where h.column_name is null and ${SEES};
  create view wh_databricks.is_schemata as select split_part(n.nspname, '.', 1) as catalog_name, split_part(n.nspname, '.', 2) as schema_name, ${NAME_OF} as schema_owner from pg_namespace n join pg_roles r on r.oid = n.nspowner where n.nspname like '%.%' and (current_setting('wh.isAdmin') = 'yes' or has_schema_privilege(n.oid, 'usage'));
  create view wh_databricks.is_table_constraints as select split_part(n.nspname, '.', 1) as constraint_catalog, split_part(n.nspname, '.', 2) as constraint_schema, k.conname::text as constraint_name, ${OF_TABLE}, case k.contype when 'p' then 'PRIMARY KEY' else 'FOREIGN KEY' end as constraint_type
    from pg_constraint k join pg_class c on c.oid = k.conrelid join pg_namespace n on n.oid = c.relnamespace where k.contype in ('p', 'f') and n.nspname like '%.%' and ${SEES};
  create view wh_databricks.is_key_column_usage as select split_part(n.nspname, '.', 1) as constraint_catalog, split_part(n.nspname, '.', 2) as constraint_schema, k.conname::text as constraint_name, ${OF_TABLE}, coalesce(w.written, a.attname::text) as column_name, o.n::integer as ordinal_position, case when k.contype = 'f' then o.n::integer end as position_in_unique_constraint
    from pg_constraint k join pg_class c on c.oid = k.conrelid join pg_namespace n on n.oid = c.relnamespace cross join lateral unnest(k.conkey) with ordinality o(num, n) join pg_attribute a on a.attrelid = c.oid and a.attnum = o.num left join wh.said w on w.rel = c.oid and w.num = a.attnum where k.contype in ('p', 'f') and n.nspname like '%.%' and ${SEES};
  create view wh_databricks.is_referential_constraints as select split_part(n.nspname, '.', 1) as constraint_catalog, split_part(n.nspname, '.', 2) as constraint_schema, k.conname::text as constraint_name, split_part(fn.nspname, '.', 1) as unique_constraint_catalog, split_part(fn.nspname, '.', 2) as unique_constraint_schema, u.conname::text as unique_constraint_name
    from pg_constraint k join pg_class c on c.oid = k.conrelid join pg_namespace n on n.oid = c.relnamespace join pg_class fc on fc.oid = k.confrelid join pg_namespace fn on fn.oid = fc.relnamespace join pg_constraint u on u.conrelid = k.confrelid and u.contype = 'p' where k.contype = 'f' and n.nspname like '%.%' and ${SEES};
  create view wh_databricks.is_table_privileges as select distinct 'admin@acme.test' as grantor, ${NAME_OF} as grantee, ${OF_TABLE}, ${RIGHT} as privilege_type, 'NONE' as inherited_from
    from pg_class c join pg_namespace n on n.oid = c.relnamespace, aclexplode(c.relacl) a join pg_roles r on r.oid = a.grantee where c.relkind in ('r', 'v') and n.nspname like '%.%' and r.oid <> c.relowner;
  create view wh_databricks.is_schema_privileges as select distinct 'admin@acme.test' as grantor, ${NAME_OF} as grantee, split_part(n.nspname, '.', 1) as catalog_name, split_part(n.nspname, '.', 2) as schema_name, ${RIGHT} as privilege_type, 'NONE' as inherited_from
    from pg_namespace n, aclexplode(n.nspacl) a join pg_roles r on r.oid = a.grantee where n.nspname like '%.%' and r.oid <> n.nspowner;
  create table wh.catalog_rights (grantee text, privilege_type text);
  create view wh_databricks.is_catalog_privileges as select 'admin@acme.test' as grantor, g.grantee, current_setting('wh.catalog') as catalog_name, g.privilege_type, 'NONE' as inherited_from from wh.catalog_rights g;
  create view wh_databricks.is_catalogs as select current_setting('wh.catalog') as catalog_name, 'admin@acme.test'::text as catalog_owner;
  grant select on all tables in schema wh_databricks to public;`
const VIEWS = new Set(['tables', 'columns', 'views', 'schemata', 'table_constraints', 'key_column_usage', 'referential_constraints', 'table_privileges', 'schema_privileges', 'catalog_privileges', 'catalogs', 'column_masks', 'row_filters'])

export async function startDatabricks({ url, catalog = 'world', port }: { url: string; catalog?: string; port?: number }): Promise<FakeDatabricks> {
  const store = await openStore({ url, vendor: 'databricks', more: CATALOGUE })
  const principals = new Map<string, Principal>()
  const tokens = new Map<string, { id: string; until: number }>()
  const statements = new Map<string, Statement>()
  const sizes: FakeDatabricks['sizes'] = new Map()
  const warehouse: FakeDatabricks['warehouse'] = { id: '4b9b953939869799', state: 'RUNNING', startsInMs: 0, statementTimeout: 172_800 }
  let started = Promise.resolve()

  const sqlFor = (inCatalog: string, schema: string): VendorSql => ({
    vendor: 'databricks', schema: 'wh_databricks', native: NATIVE.databricks, own: ownOf('databricks'), partFirst: new Set(), typeOf,
    nameOf: (name) => name.toLowerCase(),
    placeOf(parts) {
      const names = parts.map(({ name }) => name.toLowerCase())
      if (names.length > 3) return null
      if (names.at(-2) === 'information_schema') return VIEWS.has(names.at(-1)!) ? { schema: 'wh_databricks', name: `is_${names.at(-1)}` } : null
      return { schema: `${names.at(-3) ?? inCatalog}.${names.at(-2) ?? schema}`, name: names.at(-1)! }
    },
  })

  const refusal = (status: number, code: string, message: string) => new Refusal(status, { error_code: code, message, details: [{ '@type': 'type.googleapis.com/google.rpc.RequestInfo', request_id: randomUUID(), serving_data: '' }] })
  const bad = (message: string) => refusal(400, 'INVALID_PARAMETER_VALUE', message)

  function who(call: Call): Principal {
    const [, token] = /^Bearer (\S+)$/.exec(call.headers.authorization ?? '') ?? []
    const known = tokens.get(token ?? '')
    if (!known) throw refusal(401, 'UNAUTHENTICATED', 'Request does not have valid authentication credentials.')
    if (known.until < Date.now()) throw refusal(401, 'UNAUTHENTICATED', 'Access token is expired.')
    return principals.get(known.id)!
  }
  function token(call: Call): Reply {
    const form = new URLSearchParams(call.text)
    const [id = '', secret] = Buffer.from(/^Basic (\S+)$/.exec(call.headers.authorization ?? '')?.[1] ?? '', 'base64').toString('utf8').split(':')
    if (form.get('grant_type') !== 'client_credentials' || !['sql', 'all-apis'].includes(form.get('scope') ?? '')) throw new Refusal(400, { error: 'invalid_request', error_description: 'grant_type and scope are needed' })
    const known = principals.get(id)
    if (!known || known.secret !== secret) throw new Refusal(401, { error: 'invalid_client', error_description: 'Client authentication failed' })
    const made = `eyJ.${randomBytes(24).toString('base64url')}`
    tokens.set(made, { id, until: Date.now() + known.seconds * 1000 })
    return { status: 200, body: { access_token: made, scope: form.get('scope'), token_type: 'Bearer', expires_in: known.seconds } }
  }

  const contextOf = (user: Principal | null, inCatalog: string, schema: string): RunAs => ({ role: user === null ? null : user.id, context: { user: user?.id ?? 'admin@acme.test', isAdmin: user === null ? 'yes' : 'no', catalog: inCatalog, schema, groups: [...(user?.groups ?? [])].join(',') } })

  // --- values ---

  /** Everything is a text. A time has the zone of the session, which is UTC, and as many digits as it needs. */
  function written(value: string | null, said: string): string | null {
    if (value === null) return null
    switch (said.split(/[(<]/)[0]) {
      case 'boolean': return value === 't' ? 'true' : 'false'
      case 'timestamp': return `${value.replace(' ', 'T').replace(/([+-]\d\d(?::\d\d)?)$/, '').replace(/(:\d\d)$/, '$1.000')}Z`
      case 'timestamp_ntz': return value.replace(' ', 'T').replace(/(:\d\d)$/, '$1.000')
      case 'binary': return Buffer.from(value.replace(/^\\x/, ''), 'hex').toString('base64')
      case 'array': case 'map': case 'struct': case 'variant': return JSON.stringify(JSON.parse(value))
      default: return value
    }
  }
  const saidOf = (field: Field): string => field.said ?? (field.type === 1700 ? (field.modifier >= 4 ? `decimal(${(field.modifier - 4) >> 16},${(field.modifier - 4) & 0xffff})` : 'decimal(38,18)') : (PG_SAID[field.type] ?? 'string'))
  const columnOf = (name: string, said: string, position: number) => {
    const [base = ''] = said.split(/[(<]/)
    const digits = /^decimal\((\d+),(\d+)\)$/.exec(said)
    // a text with a length is a STRING here
    const typeName = { bigint: 'LONG', smallint: 'SHORT', tinyint: 'BYTE', varchar: 'STRING' }[base] ?? base.toUpperCase()
    return { name, type_text: base === 'varchar' ? 'STRING' : /[<]/.test(said) ? said.replace(/^\w+/, (all) => all.toUpperCase()) : said.toUpperCase(), type_name: typeName, position, ...(digits && { type_precision: Number(digits[1]), type_scale: Number(digits[2]) }) }
  }

  // --- statements ---

  type Mistake = NonNullable<Statement['error']>
  const mistake = (name: string, sqlState: string, text: string): Mistake => ({ error_code: 'BAD_REQUEST', message: `[${name}] ${text} SQLSTATE: ${sqlState}`, sqlState })
  function mistakeOf(error: unknown): Mistake {
    if (error instanceof CannotRead) return mistake('PARSE_SYNTAX_ERROR', '42601', `Syntax error at or near '${error.near}'.`)
    if (error instanceof UnknownFunction) return mistake('UNRESOLVED_ROUTINE', '42883', `Cannot resolve routine \`${error.message}\` on search path [\`system\`.\`builtin\`, \`system\`.\`session\`].`)
    if (error instanceof UnknownType) return mistake('UNSUPPORTED_DATATYPE', '0A000', `Unsupported data type "${error.message.toUpperCase()}".`)
    if (error instanceof UnknownTable) return mistake('TABLE_OR_VIEW_NOT_FOUND', '42P01', `The table or view \`${error.message}\` cannot be found. Verify the spelling and correctness of the schema and catalog.`)
    if (error instanceof MissingValue) return mistake('UNBOUND_SQL_PARAMETER', '42P02', `Found the unbound parameter: ${error.message}.`)
    const { code = '', message = '' } = error as { code?: string; message?: string }
    const name = /"([^"]*)"/.exec(message)?.[1] ?? /(?:column|function|relation|table|schema) (\S+)/.exec(message)?.[1] ?? '?'
    switch (code) {
      case '42P01': case '3F000': return mistake('TABLE_OR_VIEW_NOT_FOUND', '42P01', `The table or view \`${name}\` cannot be found. Verify the spelling and correctness of the schema and catalog.`)
      case '42501': return mistake('INSUFFICIENT_PERMISSIONS', '42501', `Insufficient privileges: User does not have permission on ${/(\w+ \S+)$/.exec(message)?.[1] ?? 'the table'}.`)
      case '42703': return mistake('UNRESOLVED_COLUMN.WITHOUT_SUGGESTION', '42703', `A column, variable, or function parameter with name \`${/^column (.+) does not exist/.exec(message)?.[1]?.replaceAll('"', '') ?? name}\` cannot be resolved.`)
      case '42702': return mistake('AMBIGUOUS_REFERENCE', '42704', `Reference \`${name}\` is ambiguous.`)
      case '42601': case '42P10': case '42P18': return mistake('PARSE_SYNTAX_ERROR', '42601', `Syntax error at or near '${name}'.`)
      case '42804': case '42883': return mistake('DATATYPE_MISMATCH.BINARY_OP_DIFF_TYPES', '42K09', 'Cannot resolve the expression due to data type mismatch.')
      case '42803': return mistake('MISSING_AGGREGATION', '42803', `The non-aggregating expression "${name}" is based on columns which are not participating in the GROUP BY clause.`)
      case '22P02': case '22007': case '22008': return mistake('CAST_INVALID_INPUT', '22018', `The value '${/: "(.*)"$/.exec(message)?.[1] ?? ''}' of the type "STRING" cannot be cast to the type because it is malformed.`)
      case '22003': return mistake('NUMERIC_VALUE_OUT_OF_RANGE', '22003', 'The value cannot be represented.')
      case '22012': return mistake('DIVIDE_BY_ZERO', '22012', 'Division by zero.')
      case '42P07': return mistake('TABLE_OR_VIEW_ALREADY_EXISTS', '42P07', `Cannot create table or view \`${name}\` because it already exists.`)
      default: return mistake('INTERNAL_ERROR', 'XX000', `${code} ${message}`)
    }
  }

  function over(statement: Statement, state: Statement['state'], error: Mistake | null = null): void {
    if (isOver(statement)) return
    statement.state = state
    statement.error = error
    statement.endedAt = Date.now()
    statement.end()
  }
  const answerOf = (statement: Statement): Reply => {
    const status = { state: STATES[statement.state], ...(statement.error && { error: { error_code: statement.error.error_code, message: statement.error.message }, sql_state: statement.error.sqlState }) }
    if (statement.answer === null) return { status: 200, body: { statement_id: statement.id, status } }
    return { status: 200, body: { statement_id: statement.id, status, manifest: statement.answer.manifest, result: partOf(statement, 0) } }
  }
  const partOf = (statement: Statement, at: number) => {
    const { parts } = statement.answer!
    const part = parts[at]!
    if (part.length === 0) return {}
    return { chunk_index: at, row_offset: at * ROWS_OF_A_PART, row_count: part.length, data_array: part, ...(at + 1 < parts.length && { next_chunk_index: at + 1, next_chunk_internal_link: `/api/2.0/sql/statements/${statement.id}/result/chunks/${at + 1}?row_offset=${(at + 1) * ROWS_OF_A_PART}` }) }
  }

  function start(): void {
    if (warehouse.state !== 'STOPPED') return
    warehouse.state = 'STARTING'
    started = pause(warehouse.startsInMs).then(() => { warehouse.state = 'RUNNING' })
  }

  async function submit(call: Call): Promise<Reply> {
    const user = who(call)
    const body = fieldsOf(call, ['statement', 'warehouse_id', 'catalog', 'schema', 'parameters', 'row_limit', 'byte_limit', 'disposition', 'format', 'wait_timeout', 'on_wait_timeout', 'query_tags'], bad)
    if (!isText(body.statement) || body.statement.trim() === '') throw bad('statement is missing.')
    if (body.warehouse_id !== warehouse.id) throw refusal(404, 'RESOURCE_DOES_NOT_EXIST', `SQL warehouse ${String(body.warehouse_id)} was not found.`)
    if (!user.mayUse) throw refusal(403, 'PERMISSION_DENIED', 'You do not have permission to use the SQL Warehouse.')
    const [, wait] = /^(0|[5-9]|[1-4]\d|50)s$/.exec(isText(body.wait_timeout) ? body.wait_timeout : '10s') ?? []
    if (wait === undefined) throw bad('wait_timeout has to be 0s, or between 5s and 50s.')
    if (!['CONTINUE', 'CANCEL', undefined].includes(body.on_wait_timeout as string)) throw bad('on_wait_timeout')
    if (!['INLINE', undefined].includes(body.disposition as string) || !['JSON_ARRAY', undefined].includes(body.format as string)) throw bad('disposition')
    const limit = body.row_limit === undefined ? undefined : Number(body.row_limit)
    if (limit !== undefined && !(Number.isInteger(limit) && limit > 0)) throw bad('row_limit has to be a whole number above 0.')
    const tags = (body.query_tags ?? []) as Array<{ key?: unknown; value?: unknown }>
    if (!Array.isArray(tags) || tags.length > 20 || tags.some(({ key, value }) => !isText(key) || !isText(value) || key.length > 128 || value.length > 128 || /[,:\-/=.]/.test(key))) throw bad('query_tags')
    const values = new Map<string, GivenValue>()
    for (const one of (body.parameters ?? []) as Array<{ name?: unknown; value?: unknown; type?: unknown }>) {
      if (!isText(one.name) || (one.value !== undefined && one.value !== null && !isText(one.value)) || /^(?:array|map|struct)/i.test(String(one.type))) throw bad('parameters')
      // a text beside a number is read as a number, and fails while the question runs when it is none
      values.set(one.name, { type: isText(one.type) && !/^string$/i.test(one.type) ? one.type : null, value: one.value ?? null })
    }
    const ended = Promise.withResolvers<void>()
    const statement: Statement = { id: randomUUID(), text: body.statement, label: Object.fromEntries(tags.map(({ key, value }) => [key, value])), user: user.id, state: 'waiting', beganAt: Date.now(), endedAt: null, readBytes: 0, answer: null, error: null, work: null, isOver: ended.promise, end: ended.resolve }
    statements.set(statement.id, statement)
    void work(statement, user, isText(body.catalog) ? body.catalog : catalog, isText(body.schema) ? body.schema : 'default', values, limit)
    if (wait === '0') await pause(0)
    else await Promise.race([statement.isOver, pause(Number(wait) * 1000)])
    if (!isOver(statement) && wait !== '0' && body.on_wait_timeout === 'CANCEL') {
      over(statement, 'canceled')
      statement.work?.cancel()
    }
    return answerOf(statement)
  }

  const mayUseCatalog = async ({ id, groups }: Principal): Promise<boolean> =>
    (await store.query("select 1 from wh.catalog_rights where grantee = any($1) and privilege_type in ('USE CATALOG', 'ALL PRIVILEGES')", [[id, ...groups]])).length > 0

  const mayAllInCatalog = async ({ id }: Principal): Promise<boolean> => (await store.query("select 1 from wh.catalog_rights where grantee = $1 and privilege_type = 'ALL PRIVILEGES'", [id])).length > 0

  async function work(statement: Statement, user: Principal, inCatalog: string, schema: string, values: Map<string, GivenValue>, limit: number | undefined): Promise<void> {
    const timer = setTimeout(() => {
      over(statement, 'timeout', mistake('QUERY_EXECUTION_TIMEOUT_EXCEEDED', '57KD0', `Query execution timed out after ${warehouse.statementTimeout} seconds.`))
      statement.work?.cancel()
    }, Math.min(warehouse.statementTimeout * 1000, 2 ** 31 - 1))
    try {
      start()
      if (warehouse.state === 'STARTING') await started
      if (isOver(statement)) return
      statement.state = 'running'
      // whoever has every right in the catalog makes places in it and gives rights over the same line
      if (/^\s*(?:create|drop|grant|insert)\b/i.test(statement.text) && (await mayAllInCatalog(user))) {
        await run(statement.text)
        statement.answer = { parts: [[]], manifest: { format: 'JSON_ARRAY', schema: { column_count: 0, columns: [] }, total_chunk_count: 1, chunks: [{ chunk_index: 0, row_offset: 0, row_count: 0 }], total_row_count: 0, truncated: false } }
        return over(statement, 'done')
      }
      const explained = /^\s*explain\s+cost\s+/i.exec(statement.text)
      const translated = translate(explained ? statement.text.slice(explained[0].length) : statement.text, sqlFor(inCatalog, schema), values)
      if (!explained) for (const { schema: inSchema, name } of translated.tables) statement.readBytes += sizes.get(`${inSchema.split('.').slice(1).join('.')}.${name}`)?.read ?? (inSchema === 'wh_databricks' ? 0 : ((await store.tableOf(inSchema, name))?.bytes ?? 0))
      if (translated.tables.some(({ schema: inSchema }) => inSchema !== 'wh_databricks') && !(await mayUseCatalog(user))) throw Object.assign(new Error(`permission denied for catalog ${inCatalog}`), { code: '42501' })
      if (isOver(statement)) return
      if (explained) {
        statement.work = store.begin({ ...translated, text: `explain ${translated.text}`, verb: 'explain' }, contextOf(user, inCatalog, schema))
        await statement.work.answer
        const plan = await planOf(translated.tables)
        statement.answer = { parts: [[[plan]]], manifest: { format: 'JSON_ARRAY', schema: { column_count: 1, columns: [columnOf('plan', 'string', 0)] }, total_chunk_count: 1, chunks: [{ chunk_index: 0, row_offset: 0, row_count: 1 }], total_row_count: 1, truncated: false } }
        return over(statement, 'done')
      }
      statement.work = store.begin(translated, { ...contextOf(user, inCatalog, schema), ...(limit !== undefined && { rows: limit }) })
      const { fields, rows, more } = await statement.work.answer
      if (isOver(statement)) return
      const said = fields.map(saidOf)
      const data = rows.map((row) => row.map((value, at) => written(value, said[at]!)))
      const bytes = data.reduce((sum, row) => sum + row.reduce((inRow, value) => inRow + (value?.length ?? 4), 0), 0)
      if (bytes > MOST_INLINE_BYTES) return over(statement, 'failed', { error_code: 'BAD_REQUEST', message: 'Inline byte limit exceeded. Statements executed with disposition=INLINE can have a result size of at most 26214400 bytes.', sqlState: '54000' })
      const parts: Array<Array<Array<string | null>>> = []
      for (let from = 0; from === 0 || from < data.length; from += ROWS_OF_A_PART) parts.push(data.slice(from, from + ROWS_OF_A_PART))
      const names = fields.map(({ name, written: kept, table }) => translated.written.get(name) ?? (table !== 0 ? kept : null) ?? name)
      statement.answer = { parts, manifest: {
        format: 'JSON_ARRAY', schema: { column_count: fields.length, columns: names.map((name, at) => columnOf(name, said[at]!, at)) }, total_chunk_count: parts.length, chunks: parts.map((part, at) => ({ chunk_index: at, row_offset: at * ROWS_OF_A_PART, row_count: part.length })), total_row_count: data.length, truncated: more,
      } }
      over(statement, 'done')
    } catch (error) {
      over(statement, 'failed', mistakeOf(error))
    } finally {
      clearTimeout(timer)
    }
  }

  /** As Spark writes it: a tree of the steps, with the tables at its ends. Its first line takes a third of the columns. */
  async function planOf(tables: ReadonlyArray<{ schema: string; name: string }>): Promise<string> {
    const of: Array<{ path: string; bytes: number }> = []
    for (const { schema, name } of tables) if (schema !== 'wh_databricks') of.push({ path: `${schema}.${name}`, bytes: sizes.get(`${schema.split('.').slice(1).join('.')}.${name}`)?.stated ?? (await store.tableOf(schema, name))?.bytes ?? 0 })
    const said = (bytes: number): string => {
      const at = Math.min(6, Math.max(0, Math.floor(Math.log2(Math.max(1, bytes)) / 10)))
      return `Statistics(sizeInBytes=${(bytes / 1024 ** at).toFixed(1)} ${['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB', 'EiB'][at]})`
    }
    const relation = ({ path, bytes }: { path: string; bytes: number }) => `Relation ${path}[id#1,${path.length}#2] parquet, ${said(bytes)}`
    const steps = of.length === 0 ? [`OneRowRelation, ${said(1)}`] : of.length === 1 ? [`Aggregate [id#1], [id#1, count(1) AS n#9L], ${said(of[0]!.bytes)}`, `+- ${relation(of[0]!)}`] : [`Join Inner, ${said(of.reduce((sum, { bytes }) => sum + bytes, 0))}`, ...of.map((one, at) => `${at === of.length - 1 ? '+-' : ':-'} ${relation(one)}`)]
    return `== Optimized Logical Plan ==\n${steps.join('\n')}\n\n== Physical Plan ==\nAdaptiveSparkPlan isFinalPlan=false\n`
  }

  const http = await startHttp({
    ...(port !== undefined && { port }),
    faultBody: (fault) => ({
      too_many: { status: 429, body: { error_code: 'RESOURCE_EXHAUSTED', message: 'Too many requests.', details: [{ '@type': 'type.googleapis.com/google.rpc.RetryInfo', retry_delay: '1s' }] } },
      unavailable: { status: 503, body: { error_code: 'TEMPORARILY_UNAVAILABLE', message: 'The service is taking too long to process your request. Please try again later or try a faster operation.' } },
      broken: { status: 500, body: { error_code: 'INTERNAL_ERROR', message: 'Internal error.' } },
      token_over: { status: 401, body: { error_code: 'UNAUTHENTICATED', message: 'Access token is expired.' } },
    })[fault],
    async answer(call) {
      if (call.method === 'POST' && call.path === '/oidc/v1/token') return token(call)
      if (call.method === 'POST' && call.path === '/api/2.0/sql/statements') return await submit(call)
      const user = who(call)
      if (call.method === 'GET' && call.path === `/api/2.0/sql/warehouses/${warehouse.id}`) {
        if (!user.mayUse) throw refusal(403, 'PERMISSION_DENIED', 'You do not have permission to view the SQL Warehouse.')
        return { status: 200, body: { id: warehouse.id, name: 'Asks', state: warehouse.state, auto_stop_mins: 10, enable_serverless_compute: true } }
      }
      if (call.method === 'GET' && call.path === '/api/2.0/sql/history/queries') {
        const wanted = call.query.getAll('filter_by.statement_ids')
        const from = Number(call.query.get('filter_by.query_start_time_range.start_time_ms') ?? 0)
        const res = [...statements.values()].filter((one) => one.user === user.id && one.beganAt >= from && (wanted.length === 0 || wanted.includes(one.id))).toReversed().slice(0, Number(call.query.get('max_results') ?? 100)).map((one) => ({
          query_id: one.id, status: { ...STATES, done: 'FINISHED' }[one.state], query_text: one.text, query_tags: Object.entries(one.label as Record<string, string>).map(([key, value]) => ({ key, value })), query_start_time_ms: one.beganAt, user_name: one.user, warehouse_id: warehouse.id, is_final: isOver(one), duration: (one.endedAt ?? Date.now()) - one.beganAt,
          ...(call.query.get('include_metrics') === 'true' && { metrics: { read_bytes: one.readBytes, rows_produced_count: one.answer?.parts.flat().length ?? 0, execution_time_ms: (one.endedAt ?? Date.now()) - one.beganAt, total_time_ms: (one.endedAt ?? Date.now()) - one.beganAt } }),
        }))
        return { status: 200, body: { res, has_next_page: false } }
      }
      const [, id = '', way = ''] = /^\/api\/2\.0\/sql\/statements\/([\w-]+)(\/cancel|\/result\/chunks\/\d+)?$/.exec(call.path) ?? []
      const statement = statements.get(id)
      if (!statement || statement.user !== user.id) throw refusal(404, 'RESOURCE_DOES_NOT_EXIST', `The statement ${id} was not found.`)
      if (way === '/cancel') {
        if (call.method !== 'POST') throw refusal(405, 'METHOD_NOT_ALLOWED', 'POST')
        over(statement, 'canceled')
        statement.work?.cancel()
        return { status: 200, body: {} }
      }
      if (call.method !== 'GET') throw refusal(405, 'METHOD_NOT_ALLOWED', 'GET')
      if (way === '') return answerOf(statement)
      const at = Number(way.split('/').at(-1))
      if (statement.answer === null || at >= statement.answer.parts.length) throw refusal(404, 'NOT_FOUND', `The chunk ${at} was not found.`)
      return { status: 200, body: partOf(statement, at) }
    },
  })

  const PATH = '((?:`(?:[^`]|``)+`|\\w+)(?:\\.(?:`(?:[^`]|``)+`|\\w+))*)'
  const placeOf = (path: string) => sqlFor(catalog, 'default').placeOf([...path.matchAll(/`((?:[^`]|``)+)`|(\w+)/g)].map(([, quoted, bare]) => ({ name: quoted?.replaceAll('``', '`') ?? bare!, isQuoted: true })))!
  const targetOf = (path: string) => (({ schema, name }) => `${quotedName(schema)}.${quotedName(name)}`)(placeOf(path))
  async function run(text: string, given: Readonly<Record<string, string | number | null>> | ReadonlyArray<string | number | null> = {}): Promise<Array<Record<string, unknown>>> {
    const values = Array.isArray(given) ? Object.fromEntries((given as Array<string | number | null>).map((value, at) => [`p${at + 1}`, value])) : (given as Record<string, string | number | null>)
    const all = statementsOf(text)
    if (all.length > 1) {
      let last: Array<Record<string, unknown>> = []
      for (const one of all) last = await run(one, given)
      return last
    }
    const line = text.trim().replace(/;$/, '')
    let found = new RegExp(`^(create schema|drop schema(?: if exists)?) ${PATH}( cascade)?$`, 'i').exec(line)
    if (found) return await store.query(`${found[1]} ${quotedName(`${catalog}.${placeOf(found[2]!).name}`)}${found[3] ?? ''}`)
    found = /^create service principal `([^`]+)` secret '([^']+)'(?: seconds (\d+))?$/i.exec(line)
    if (found) {
      principals.set(found[1]!, { id: found[1]!, secret: found[2]!, groups: new Set(), seconds: Number(found[3] ?? 3_600), mayUse: true })
      await store.makeRole(found[1]!)
      return []
    }
    found = /^alter service principal `([^`]+)` secret '([^']+)'$/i.exec(line)
    if (found) {
      principals.get(found[1]!)!.secret = found[2]!
      return []
    }
    found = /^create group `([^`]+)`$/i.exec(line)
    if (found) {
      await store.makeRole(found[1]!)
      return []
    }
    found = /^alter group `([^`]+)` add user `([^`]+)`$/i.exec(line)
    if (found) {
      principals.get(found[2]!)!.groups.add(found[1]!)
      return await store.query(`grant ${quotedName(store.roleOf(found[1]!))} to ${quotedName(store.roleOf(found[2]!))}`)
    }
    found = new RegExp(`^grant ([\\w, ]+) on (catalog|schema|table) ${PATH} to \`([^\`]+)\`$`, 'i').exec(line)
    if (found) {
      const [, rights, on, path, to] = found as unknown as [string, string, string, string, string]
      const role = quotedName(store.roleOf(to))
      if (on.toLowerCase() === 'catalog') {
        for (const right of rights.split(',')) await store.query('insert into wh.catalog_rights values ($1, $2)', [to, right.trim().toUpperCase()])
        if (/^all privileges$/i.test(rights)) {
          for (const { nspname } of await store.query("select nspname from pg_namespace where nspname like $1 || '.%'", [catalog])) await store.query(`grant all on schema ${quotedName(String(nspname))} to ${role}; grant all on all tables in schema ${quotedName(String(nspname))} to ${role}`)
        }
        return []
      }
      if (on.toLowerCase() === 'schema') {
        const schema = quotedName(`${catalog}.${placeOf(path).name}`)
        // it holds for the tables that are made later too
        if (/(?:^|,)\s*select\s*(?:$|,)/i.test(rights)) return await store.query(`grant usage on schema ${schema} to ${role}; grant select on all tables in schema ${schema} to ${role}; alter default privileges in schema ${schema} grant select on tables to ${role}`)
        return await store.query(/create table/i.test(rights) ? `grant create, usage on schema ${schema} to ${role}` : `grant usage on schema ${schema} to ${role}`)
      }
      return await store.query(`grant usage on schema ${quotedName(placeOf(path).schema)} to ${role}; grant ${rights.replace(/\bmodify\b/i, 'insert, update, delete')} on ${targetOf(path)} to ${role}`)
    }
    found = new RegExp(`^alter table ${PATH} set owner to \`([^\`]+)\`$`, 'i').exec(line)
    if (found) return await store.query(`alter table ${targetOf(found[1]!)} owner to ${quotedName(store.roleOf(found[2]!))}`)
    // https://docs.databricks.com/aws/en/data-governance/unity-catalog/filters-and-masks/manually-apply
    found = new RegExp(`^alter table ${PATH} (?:alter column (\`[^\`]+\`|\\w+) set mask|set row filter) ([\\w.]+)(?: on \\([\\w, \`]*\\))?$`, 'i').exec(line)
    if (found) return await store.query('insert into wh.hides values ($1::regclass, $2, $3)', [targetOf(found[1]!), found[2]?.replaceAll('`', '').toLowerCase() ?? null, found[3]!])
    found = new RegExp(`^comment on (table|column) ${PATH} is '((?:[^']|'')*)'$`, 'i').exec(line)
    if (found) {
      const parts = [...found[2]!.matchAll(/`(?:[^`]|``)+`|\w+/g)].map(([all]) => all)
      const column = found[1]!.toLowerCase() === 'column' ? parts.pop()!.replaceAll('`', '').toLowerCase() : null
      return await store.query(`comment on ${found[1]} ${targetOf(parts.join('.'))}${column === null ? '' : `.${quotedName(column)}`} is ${textLiteral(found[3]!)}`)
    }
    const places = new Map(Object.entries(values).map(([name, value]) => [name, { type: null, value: value === null ? null : String(value) }]))
    const translated = translate(line, sqlFor(catalog, 'default'), places)
    const { fields, rows } = await store.begin(translated, contextOf(null, catalog, 'default')).answer
    return rows.map((row) => Object.fromEntries(row.map((value, at) => [translated.written.get(fields[at]!.name) ?? fields[at]!.name, value])))
  }

  return {
    ...http,
    store,
    catalog,
    warehouse,
    run,
    questions: () => [...statements.values()].map(({ id, text, label, user, state, beganAt, endedAt, readBytes }) => ({ id, text, label, user, state, beganAt, endedAt, readBytes })),
    principal: (id) => principals.get(id)!,
    signOut: () => tokens.clear(),
    sizes,
    async close() {
      for (const statement of statements.values()) statement.work?.cancel()
      await http.close()
      await store.close()
    },
  }
}
