/**
 * A made-up BigQuery: jobs with their dry run, the parts of an answer, tables and data sets, and the token of a service account. It follows,
 * as read on 28 December 2026:
 *
 *   https://docs.cloud.google.com/bigquery/docs/reference/rest/v2/jobs/insert, …/jobs/getQueryResults, …/jobs/cancel, …/tables/get, …/datasets/list
 *   https://docs.cloud.google.com/bigquery/docs/parameterized-queries, …/docs/dry-run-queries, …/docs/error-messages
 *   https://docs.cloud.google.com/bigquery/docs/information-schema-intro
 *   https://developers.google.com/identity/protocols/oauth2/service-account     the token of a key
 *   https://docs.cloud.google.com/compute/docs/metadata/overview                the token of the machine
 *
 * As there, names of tables look at capitals and names of columns do not, a query is written in the old SQL unless it says otherwise, and a
 * value beside the text is never null.
 */
import { createPublicKey, generateKeyPairSync, randomBytes, randomUUID, verify } from 'node:crypto'
import { fieldsOf, isOver, isText, Refusal, startHttp, type AskedQuestion, type Call, type HttpFake, type Reply } from './core.ts'
import { NATIVE, openStore, ownOf, type Field, type RunAs, type Store, type Work } from './store.ts'
import { CannotRead, statementsOf } from './tokens.ts'
import { MissingValue, quotedName, textLiteral, translate, UnknownFunction, UnknownTable, UnknownType, type GivenValue, type Translated, type VendorSql } from './translate.ts'

const MOST_ROWS_OF_A_PART = 250
const LEAST_BILLED = 10 * 1024 * 1024

interface FieldSchema {
  name: string
  type: string
  mode: 'NULLABLE' | 'REQUIRED' | 'REPEATED'
  precision?: string
  scale?: string
  maxLength?: string
  collation?: string
  description?: string
  fields?: FieldSchema[]
}

interface Job extends AskedQuestion {
  config: Record<string, unknown>
  schema: FieldSchema[]
  rows: unknown[]
  statement: string
  tables: Translated['tables']
  error: { reason: string; message: string; code: number } | null
  billed: number
  /** Tables with rules for rows, and columns with a mask, that this question has read. */
  hides?: { rows: boolean; values: boolean }
  work: Work | null
  isOver: Promise<void>
  end: () => void
}

export interface FakeBigQuery extends HttpFake {
  store: Store
  project: string
  location: string
  /** `values`: by their names, or for `@p1`, `@p2` and so on. Several statements stand one after the other with ";" between them. */
  run(text: string, values?: Readonly<Record<string, string | number | null>> | ReadonlyArray<string | number | null>): Promise<Array<Record<string, unknown>>>
  questions(): AskedQuestion[]
  /** The key file of a service account, as the console of Google gives one. `isOnly`: the ones from before are gone. */
  keyOf(account: string, isOnly?: boolean): { type: 'service_account'; project_id: string; private_key_id: string; private_key: string; client_email: string; client_id: string; token_uri: string }
  /** The account of the machine, or null when it has none. */
  machine: string | null
  signOut(): void
  sizes: Map<string, { stated: number; read: number }>
  /** A question waits so long before it begins, as with all slots taken. */
  waitsMs: number
}

const typeOf: VendorSql['typeOf'] = (name, args, inside) => {
  switch (name) {
    case 'INT64': case 'INT': case 'INTEGER': case 'BIGINT': case 'SMALLINT': case 'TINYINT': case 'BYTEINT': return { pg: 'bigint', said: 'INT64' }
    case 'NUMERIC': case 'DECIMAL': return { pg: args.length > 0 ? `numeric(${args[0]}, ${args[1] ?? 0})` : 'numeric(38, 9)', said: args.length > 0 ? `NUMERIC(${args.join(', ')})` : 'NUMERIC' }
    case 'BIGNUMERIC': case 'BIGDECIMAL': return { pg: args.length > 0 ? `numeric(${args[0]}, ${args[1] ?? 0})` : 'numeric(76, 38)', said: args.length > 0 ? `BIGNUMERIC(${args.join(', ')})` : 'BIGNUMERIC' }
    case 'FLOAT64': return { pg: 'double precision', said: 'FLOAT64' }
    case 'BOOL': case 'BOOLEAN': return { pg: 'boolean', said: 'BOOL' }
    case 'STRING': return { pg: args[0] ? `varchar(${args[0]})` : 'text', said: args[0] ? `STRING(${args[0]})` : 'STRING' }
    case 'BYTES': return { pg: 'bytea', said: 'BYTES' }
    case 'DATE': return { pg: 'date', said: 'DATE' }
    case 'DATETIME': return { pg: 'timestamp(6)', said: 'DATETIME' }
    case 'TIME': return { pg: 'time(6)', said: 'TIME' }
    case 'TIMESTAMP': return { pg: 'timestamptz(6)', said: 'TIMESTAMP' }
    case 'JSON': return { pg: 'jsonb', said: 'JSON' }
    case 'GEOGRAPHY': return { pg: 'jsonb', said: 'GEOGRAPHY' }
    case 'ARRAY': case 'STRUCT': return inside === '' ? null : { pg: 'jsonb', said: `${name}${inside}` }
    default: return null
  }
}
const PG_SAID: Record<number, string> = { 16: 'BOOL', 17: 'BYTES', 20: 'INT64', 21: 'INT64', 23: 'INT64', 700: 'FLOAT64', 701: 'FLOAT64', 1082: 'DATE', 1083: 'TIME', 1114: 'DATETIME', 1184: 'TIMESTAMP', 3802: 'JSON' }
/** The names in the answer of a table are those of the old SQL. */
const OLD_NAMES: Record<string, string> = { INT64: 'INTEGER', FLOAT64: 'FLOAT', BOOL: 'BOOLEAN', STRUCT: 'RECORD' }

const CATALOGUE = `
  create function wh.said_of(rel oid, num integer, typ oid) returns text stable language sql as $$ select coalesce((select s.type from wh.said s where s.rel = $1 and s.num = $2), case typ when 1700 then 'NUMERIC' ${Object.entries(PG_SAID).map(([oid, said]) => `when ${oid} then '${said}'`).join(' ')} else 'STRING' end) $$;`
/** Each data set has its own views, and they tell of no other one. */
const viewsOf = (dataset: string): string => {
  const place = quotedName(`${dataset}.INFORMATION_SCHEMA`)
  return `create schema ${place}; grant usage on schema ${place} to public;
    create view ${place}."TABLES" as select current_setting('wh.project') as table_catalog, n.nspname::text as table_schema, c.relname::text as table_name, case c.relkind when 'v' then 'VIEW' when 'm' then 'MATERIALIZED VIEW' else 'BASE TABLE' end as table_type
      from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = ${textLiteral(dataset)} and c.relkind in ('r', 'v', 'm');
    create view ${place}."COLUMNS" as select current_setting('wh.project') as table_catalog, n.nspname::text as table_schema, c.relname::text as table_name, coalesce(w.written, a.attname::text) as column_name, a.attnum::bigint as ordinal_position, case when a.attnotnull then 'NO' else 'YES' end as is_nullable, wh.said_of(c.oid, a.attnum, a.atttypid) as data_type, 'NULL'::text as collation_name
      from pg_class c join pg_namespace n on n.oid = c.relnamespace join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped left join wh.said w on w.rel = c.oid and w.num = a.attnum where n.nspname = ${textLiteral(dataset)} and c.relkind in ('r', 'v', 'm');
    create view ${place}."COLUMN_FIELD_PATHS" as select current_setting('wh.project') as table_catalog, n.nspname::text as table_schema, c.relname::text as table_name, coalesce(w.written, a.attname::text) as column_name, coalesce(w.written, a.attname::text) as field_path, wh.said_of(c.oid, a.attnum, a.atttypid) as data_type, col_description(c.oid, a.attnum) as description
      from pg_class c join pg_namespace n on n.oid = c.relnamespace join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped left join wh.said w on w.rel = c.oid and w.num = a.attnum where n.nspname = ${textLiteral(dataset)} and c.relkind in ('r', 'v', 'm');
    grant select on all tables in schema ${place} to public;`
}
const VIEWS = new Set(['TABLES', 'COLUMNS', 'COLUMN_FIELD_PATHS'])
const RIGHTS: Record<string, string> = { 'bigquery.tables.getData': 'select', 'bigquery.tables.updateData': 'insert' }

export async function startBigQuery({ url, project = 'acme-world', location = 'EU', port }: { url: string; project?: string; location?: string; port?: number }): Promise<FakeBigQuery> {
  const store = await openStore({ url, vendor: 'bigquery', more: CATALOGUE })
  const accounts = new Map<string, { email: string; keys: Map<string, { publicKey: string; privateKey: string }>; roles: Set<string> }>()
  const tokens = new Map<string, { email: string; until: number }>()
  const jobs = new Map<string, Job>()
  const sizes: FakeBigQuery['sizes'] = new Map()
  /** Who has a role on a whole data set. A role on one table lets nobody look at what else is there. */
  const looks = new Set<string>()
  const mayLook = (email: string, dataset: string) => looks.has(`${email} ${dataset}`)
  const state = { machine: null as string | null, waitsMs: 0 }

  const REASONS: Record<number, string> = { 400: 'INVALID_ARGUMENT', 401: 'UNAUTHENTICATED', 403: 'PERMISSION_DENIED', 404: 'NOT_FOUND', 409: 'ALREADY_EXISTS', 429: 'RESOURCE_EXHAUSTED', 499: 'CANCELLED', 500: 'INTERNAL', 503: 'UNAVAILABLE' }
  const bodyOf = (code: number, reason: string, message: string) => ({ error: { code, message, errors: [{ message, domain: 'global', reason }], status: REASONS[code] ?? 'UNKNOWN' } })
  const refusal = (code: number, reason: string, message: string) => new Refusal(code, bodyOf(code, reason, message))
  const invalid = (message: string) => refusal(400, 'invalid', message)

  const sqlFor = (dataset: string | null): VendorSql => ({
    vendor: 'bigquery', schema: 'wh_bigquery', native: NATIVE.bigquery, own: ownOf('bigquery'), partFirst: new Set(), typeOf,
    nameOf: (name) => name.toLowerCase(),
    placeOf(parts) {
      const names = parts.map(({ name }) => name)
      const [last, before] = [names.at(-1)!, names.at(-2)]
      if (before?.toUpperCase() === 'INFORMATION_SCHEMA') {
        // the names of the views look at capitals
        return names.length >= 3 && (names.length === 3 || names[0] === project) && VIEWS.has(last) ? { schema: `${names.at(-3)}.INFORMATION_SCHEMA`, name: last } : null
      }
      if (names.length === 3 && names[0] !== project) return null
      const inDataset = before ?? dataset
      return names.length > 3 || inDataset === null ? null : { schema: inDataset, name: last }
    },
  })

  // --- who ---

  function who(call: Call): string {
    const [, token] = /^Bearer (\S+)$/.exec(call.headers.authorization ?? '') ?? []
    const known = tokens.get(token ?? '')
    if (!known || known.until < Date.now()) throw refusal(401, 'authError', 'Request had invalid authentication credentials. Expected OAuth 2 access token, login cookie or other valid authentication credential.')
    return known.email
  }
  const give = (email: string, seconds = 3_599) => {
    const made = `ya29.${randomBytes(24).toString('base64url')}`
    tokens.set(made, { email, until: Date.now() + seconds * 1000 })
    return { access_token: made, expires_in: seconds, token_type: 'Bearer' }
  }
  function token(call: Call): Reply {
    const form = new URLSearchParams(call.text)
    const no = (description: string) => new Refusal(400, { error: 'invalid_grant', error_description: description })
    if (form.get('grant_type') !== 'urn:ietf:params:oauth:grant-type:jwt-bearer') throw new Refusal(400, { error: 'unsupported_grant_type', error_description: 'Invalid grant_type' })
    const parts = (form.get('assertion') ?? '').split('.')
    let [head, body]: Array<Record<string, unknown>> = [{}, {}]
    try {
      [head, body] = [0, 1].map((at) => JSON.parse(Buffer.from(parts[at] ?? '', 'base64url').toString('utf8')) as Record<string, unknown>) as [Record<string, unknown>, Record<string, unknown>]
    } catch {
      throw no('Invalid JWT')
    }
    const key = accounts.get(String(body!.iss))?.keys
    const pair = key && [...key.entries()].find(([id]) => head!.kid === undefined || id === head!.kid)?.[1]
    if (head!.alg !== 'RS256' || !pair || !verify('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), createPublicKey(pair.publicKey), Buffer.from(parts[2] ?? '', 'base64url'))) throw no('Invalid JWT Signature.')
    // the address at which it was asked, which is another one behind a door with a certificate
    if (body!.aud !== `${http.url}/_sign-in/token` && body!.aud !== `https://${call.headers.host}/_sign-in/token`) throw no('Invalid JWT: the audience is another one.')
    const [begin, until, now] = [Number(body!.iat), Number(body!.exp), Date.now() / 1000]
    if (!(until > now) || begin > now + 60 || until - begin > 3_600) throw no('Invalid JWT: Token must be a short-lived token (60 minutes) and in a reasonable timeframe.')
    if (!/^https:\/\/www\.googleapis\.com\/auth\/(?:bigquery|cloud-platform)$/.test(String(body!.scope))) throw new Refusal(400, { error: 'invalid_scope', error_description: 'Invalid OAuth scope' })
    return { status: 200, body: give(String(body!.iss)) }
  }

  const contextOf = (email: string | null): RunAs => ({ role: email, context: { user: email ?? 'admin@acme.test', role: email ?? '', project } })
  const hasRole = (email: string, role: string) => accounts.get(email)!.roles.has(role)

  // --- values and types ---

  function fieldOf(name: string, said: string, mode: FieldSchema['mode'] = 'NULLABLE'): FieldSchema {
    const list = /^ARRAY<([\s\S]*)>$/.exec(said)
    if (list) return fieldOf(name, list[1]!, 'REPEATED')
    const struct = /^STRUCT<([\s\S]*)>$/.exec(said)
    if (struct) {
      const parts: string[] = []
      let [depth, from] = [0, 0]
      for (const [at, sign] of [...struct[1]!].entries()) {
        if (sign === '<') depth++
        if (sign === '>') depth--
        if (sign === ',' && depth === 0) (parts.push(struct[1]!.slice(from, at)), (from = at + 1))
      }
      parts.push(struct[1]!.slice(from))
      return { name, type: 'RECORD', mode, fields: parts.map((part) => { const [, inner, type] = /^\s*(\w+)\s+([\s\S]+)$/.exec(part)!; return fieldOf(inner!, type!) }) }
    }
    const [, word = '', first, second, collation] = /^(\w+)(?:\((\d+)(?:, ?(\d+))?\))?(?: COLLATE '(.*)')?$/.exec(said)!
    const base = word.toUpperCase()
    const isNumber = base.endsWith('NUMERIC')
    return { name, type: OLD_NAMES[base] ?? base, mode, ...(first && (isNumber ? { precision: first, ...(second && { scale: second }) } : { maxLength: first })), ...(collation && { collation }) }
  }
  /** What an answer says of a column: the length and the digits belong to the column of the table alone. */
  const inAnswer = ({ precision: _p, scale: _s, maxLength: _l, fields, ...field }: FieldSchema): FieldSchema => ({ ...field, ...(fields && { fields: fields.map(inAnswer) }) })
  function written(value: string | null, field: FieldSchema, usec: boolean): unknown {
    if (value === null) return field.mode === 'REPEATED' ? [] : null
    if (field.mode === 'REPEATED') return (JSON.parse(value) as unknown[]).map((item) => ({ v: fromJson(item, { ...field, mode: 'NULLABLE' }, usec) }))
    switch (field.type) {
      case 'BOOLEAN': return value === 't' ? 'true' : 'false'
      case 'NUMERIC': case 'BIGNUMERIC': return value.includes('.') ? value.replace(/\.?0+$/, '') : value
      case 'BYTES': return Buffer.from(value.replace(/^\\x/, ''), 'hex').toString('base64')
      case 'DATETIME': return value.replace(' ', 'T')
      case 'TIMESTAMP': {
        const [, whole, fraction = ''] = /^([^.+]+?)(?:\.(\d+))?\+00$/.exec(value)!
        const micros = BigInt(Date.parse(`${whole!.replace(' ', 'T')}Z`)) * 1000n + BigInt(fraction.padEnd(6, '0'))
        return usec ? String(micros) : (Number(micros) / 1e6).toExponential().replace('e+', 'E')
      }
      case 'RECORD': return fromJson(JSON.parse(value), field, usec)
      default: return value
    }
  }
  function fromJson(value: unknown, field: FieldSchema, usec: boolean): unknown {
    if (field.mode === 'REPEATED') return ((value ?? []) as unknown[]).map((item) => ({ v: fromJson(item, { ...field, mode: 'NULLABLE' }, usec) }))
    if (value === null || value === undefined) return null
    // as PostgreSQL writes it when it stands alone
    if (field.type === 'BOOLEAN') return String(value)
    if (field.type === 'TIMESTAMP') return written(String(value).replace('T', ' ').replace(/\+00:00$/, '+00'), field, usec)
    if (field.type === 'RECORD') return { f: field.fields!.map((inner) => ({ v: fromJson((value as Record<string, unknown>)[inner.name], inner, usec) })) }
    return isText(value) ? value : JSON.stringify(value)
  }
  const saidOf = (field: Field): string => field.said ?? (field.type === 1700 ? 'NUMERIC' : (PG_SAID[field.type] ?? 'STRING'))

  // --- jobs ---

  type Mistake = NonNullable<Job['error']>
  function mistakeOf(error: unknown): Mistake {
    const query = (message: string): Mistake => ({ reason: 'invalidQuery', message, code: 400 })
    if (error instanceof CannotRead) return query(`Syntax error: Unexpected "${error.near}" at [1:${error.at + 1}]`)
    if (error instanceof UnknownFunction) return query(`Function not found: ${error.message} at [1:8]`)
    if (error instanceof UnknownType) return query(`Type not found: ${error.message} at [1:8]`)
    if (error instanceof UnknownTable) return { reason: 'notFound', message: `Not found: Table ${project}:${error.message} was not found in location ${location}`, code: 404 }
    if (error instanceof MissingValue) return query(`Query parameter '${error.message}' not found at [1:8]`)
    const { code = '', message = '' } = error as { code?: string; message?: string }
    const name = /"([^"]*)"/.exec(message)?.[1] ?? /(?:column|function|relation|table|schema) (\S+)/.exec(message)?.[1] ?? '?'
    switch (code) {
      case '42P01': return { reason: 'notFound', message: `Not found: Table ${project}:${name} was not found in location ${location}`, code: 404 }
      case '3F000': return { reason: 'notFound', message: `Not found: Dataset ${project}:${name} was not found in location ${location}`, code: 404 }
      case '42501': return { reason: 'accessDenied', message: `Access Denied: Table ${project}:${name}: User does not have permission to query table ${project}:${name}, or perhaps it does not exist.`, code: 403 }
      case '42703': return query(`Unrecognized name: ${/^column (.+) does not exist/.exec(message)?.[1]?.replaceAll('"', '') ?? name} at [1:8]`)
      case '42702': return query(`Column name ${name} is ambiguous at [1:8]`)
      case '42601': case '42P10': case '42P18': return query(`Syntax error: Unexpected "${name}" at [1:10]`)
      case '42804': case '42883': return query('No matching signature for operator = for argument types: INT64, STRING at [1:8]')
      case '42803': return query(`SELECT list expression references column ${name} which is neither grouped nor aggregated at [1:8]`)
      case '22P02': return query(`Bad int64 value: ${/: "(.*)"$/.exec(message)?.[1] ?? ''}`)
      case '22007': case '22008': return query(`Invalid timestamp: '${/: "(.*)"$/.exec(message)?.[1] ?? ''}'`)
      case '22003': return query('numeric overflow')
      case '22012': return query('division by zero: 1 / 0')
      case '42P07': return { reason: 'duplicate', message: `Already Exists: Table ${project}:${name}`, code: 409 }
      default: return { reason: 'internalError', message: `${code} ${message}`, code: 500 }
    }
  }
  const failed = ({ reason, message, code }: Mistake) => refusal(code, reason, message)
  function over(job: Job, state: Job['state'], error: Mistake | null = null): void {
    if (isOver(job)) return
    Object.assign(job, { state, error, endedAt: Date.now() })
    job.end()
  }
  const jobOf = (job: Job): object => ({
    kind: 'bigquery#job', id: `${project}:${location}.${job.id}`, jobReference: { projectId: project, jobId: job.id, location }, user_email: job.user, configuration: job.config,
    status: { state: isOver(job) ? 'DONE' : job.state === 'waiting' ? 'PENDING' : 'RUNNING', ...(job.error && { errorResult: { reason: job.error.reason, message: job.error.message }, errors: [{ reason: job.error.reason, message: job.error.message }] }) },
    statistics: { creationTime: String(job.beganAt), startTime: String(job.beganAt), ...(job.endedAt && { endTime: String(job.endedAt) }), totalBytesProcessed: String(job.readBytes), ...(job.hides?.rows && { rowLevelSecurityStatistics: { rowLevelSecurityApplied: true } }), ...(job.hides?.values && { dataMaskingStatistics: { dataMaskingApplied: true } }), query: { statementType: job.statement, totalBytesProcessed: String(job.readBytes), totalBytesBilled: String(job.billed), cacheHit: false, schema: { fields: job.schema }, referencedTables: job.tables.filter(({ schema }) => schema !== 'wh_bigquery').map(({ schema, name }) => ({ projectId: project, datasetId: schema, tableId: name })) } },
  })

  const TYPES: Record<string, string> = { select: 'SELECT', with: 'SELECT', '(': 'SELECT', insert: 'INSERT', update: 'UPDATE', delete: 'DELETE', create: 'CREATE_TABLE', drop: 'DROP_TABLE', alter: 'ALTER_TABLE' }
  function valuesOf(query: Record<string, unknown>): Map<string, GivenValue> {
    const values = new Map<string, GivenValue>()
    if (query.queryParameters === undefined) return values
    if (query.parameterMode !== 'NAMED') throw invalid('parameterMode has to be NAMED.')
    for (const one of query.queryParameters as Array<{ name?: unknown; parameterType?: { type?: unknown; arrayType?: { type?: unknown } }; parameterValue?: { value?: unknown; arrayValues?: Array<{ value?: unknown }> } }>) {
      const type = one.parameterType?.type
      if (!isText(one.name) || !isText(type)) throw invalid('Query parameter without a name or a type.')
      if (type === 'ARRAY') {
        const inside = one.parameterType?.arrayType?.type
        const items = one.parameterValue?.arrayValues ?? []
        if (!isText(inside) || items.some(({ value }) => !isText(value))) throw invalid(`Invalid value for the query parameter ${one.name}.`)
        values.set(one.name, { type: inside, value: items.map(({ value }) => value as string) })
      } else {
        if (!isText(one.parameterValue?.value)) throw invalid(`Query parameter '${one.name}' has no value.`)
        values.set(one.name, { type, value: one.parameterValue.value })
      }
    }
    return values
  }
  const sizeOf = async (tables: Translated['tables'], which: 'stated' | 'read'): Promise<number> => {
    let sum = 0
    for (const { schema, name } of tables) sum += sizes.get(`${schema}.${name}`)?.[which] ?? (schema.endsWith('.INFORMATION_SCHEMA') ? 0 : ((await store.tableOf(schema, name))?.bytes ?? 0))
    return sum
  }

  /** The masks of columns, by data set, table and column. Nothing is masked here: what stands in an answer then is a question for a real one. */
  const masks = new Map<string, string>()
  async function hiddenIn({ tables, text }: Translated): Promise<NonNullable<Job['hides']>> {
    const ruled = await store.query('select schemaname::text as schema, tablename::text as name from pg_policies')
    const has = (schema: unknown, name: unknown) => tables.some((table) => table.schema === schema && table.name === name)
    return { rows: ruled.some(({ schema, name }) => has(schema, name)), values: [...masks.keys()].some((key) => { const [schema, name, column] = key.split('.'); return has(schema, name) && text.includes(`"${column}"`) }) }
  }

  async function insert(call: Call): Promise<Reply> {
    const email = who(call)
    const body = fieldsOf(call, ['jobReference', 'configuration'], invalid)
    const config = (body.configuration ?? {}) as Record<string, unknown>
    const query = config.query as Record<string, unknown> | undefined
    if (!query || !isText(query.query)) throw refusal(400, 'required', 'Required parameter is missing: query')
    const strange = [...Object.keys(config).filter((name) => !['query', 'dryRun', 'jobTimeoutMs', 'labels', 'jobType'].includes(name)), ...Object.keys(query).filter((name) => !['query', 'useLegacySql', 'parameterMode', 'queryParameters', 'maximumBytesBilled', 'defaultDataset', 'useQueryCache', 'priority', 'createSession'].includes(name))]
    if (strange.length > 0) throw invalid(`Invalid JSON payload received. Unknown name "${strange[0]}": Cannot find field.`)
    if (query.useLegacySql !== false) throw refusal(400, 'invalidQuery', 'Encountered "`" at the query. This is the old SQL: set useLegacySql to false.')
    const labels = (config.labels ?? {}) as Record<string, unknown>
    for (const [key, value] of Object.entries(labels)) if (!/^[a-z][a-z0-9_-]{0,62}$/.test(key) || !isText(value) || !/^[a-z0-9_-]{0,63}$/.test(value)) throw invalid(`Label value "${String(value)}" of "${key}" has invalid characters.`)
    if (!hasRole(email, 'bigquery.jobUser')) throw refusal(403, 'accessDenied', `Access Denied: Project ${project}: User does not have bigquery.jobs.create permission in project ${project}.`)
    const reference = (body.jobReference ?? {}) as { projectId?: unknown; jobId?: unknown; location?: unknown }
    const id = isText(reference.jobId) ? reference.jobId : `job_${randomUUID()}`
    if (!/^[A-Za-z0-9_-]{1,1024}$/.test(id)) throw invalid('Invalid job ID.')
    // a data set of another place is not found, and nobody hears why
    const isHere = reference.location === undefined || reference.location === location
    const values = valuesOf(query)
    const dataset = (query.defaultDataset as { datasetId?: string } | undefined)?.datasetId ?? null

    // whoever administers the project makes data sets and gives roles with a job too
    if (hasRole(email, 'bigquery.admin') && /^\s*(?:create|drop|grant|insert)\b/i.test(query.query)) {
      if (jobs.has(id)) throw refusal(409, 'duplicate', `Already Exists: Job ${project}:${location}.${id}`)
      const { promise, resolve } = Promise.withResolvers<void>()
      const job: Job = { id, text: query.query, label: labels, user: email, state: 'running', beganAt: Date.now(), endedAt: null, readBytes: 0, config, schema: [], rows: [], statement: 'SCRIPT', tables: [], error: null, billed: 0, work: null, isOver: promise, end: resolve }
      jobs.set(id, job)
      void run(query.query).then(() => over(job, 'done'), (error: unknown) => over(job, 'failed', mistakeOf(error)))
      return { status: 200, body: jobOf(job) }
    }
    let translated: Translated
    let [schema, stated]: [FieldSchema[], number] = [[], 0]
    try {
      translated = translate(query.query, sqlFor(isHere ? dataset : null), values)
      if (!isHere && translated.tables.length > 0) throw new UnknownTable(translated.tables.map(({ schema: inSchema, name }) => `${inSchema}.${name}`)[0])
      for (const { schema: place, name } of translated.tables) {
        const inside = /^(.*)\.INFORMATION_SCHEMA$/.exec(place)?.[1]
        if (inside !== undefined && !mayLook(email, inside)) throw refusal(403, 'accessDenied', `Access Denied: Table ${project}:${place}.${name}: User does not have permission to query table ${project}:${place}.${name}, or perhaps it does not exist.`)
      }
      const isRead = TYPES[translated.verb] === 'SELECT'
      if (isRead) {
        const { fields } = await store.begin({ ...translated, text: `select * from (${translated.text}) as "described" limit 0` }, contextOf(email)).answer.catch(async (error: { code?: string }) => {
          // two columns of one name, which only an answer cannot have
          if (error.code !== '42702') throw error
          return await store.begin(translated, contextOf(email)).answer
        })
        const names = fields.map(({ name, written: kept }) => translated.written.get(name) ?? kept ?? name)
        const twice = names.find((name, at) => names.findIndex((other) => other.toLowerCase() === name.toLowerCase()) !== at)
        if (twice !== undefined) throw Object.assign(new CannotRead(`Duplicate column names in the result are not supported`, twice, 0))
        schema = fields.map((field, at) => inAnswer(fieldOf(names[at]!, saidOf(field))))
      }
      stated = await sizeOf(translated.tables, 'stated')
    } catch (error) {
      throw error instanceof Refusal ? error : failed(mistakeOf(error))
    }
    const ended = Promise.withResolvers<void>()
    const job: Job = {
      id, text: query.query, label: labels, user: email, state: 'waiting', beganAt: Date.now(), endedAt: null, readBytes: stated, config, schema, rows: [], statement: TYPES[translated.verb] ?? 'SCRIPT', tables: translated.tables, error: null, billed: 0, work: null, isOver: ended.promise, end: ended.resolve,
    }
    // it is made on paper only, and nobody finds it again
    if (config.dryRun === true) return { status: 200, body: { ...jobOf({ ...job, state: 'done' }), jobReference: { projectId: project, location } } }
    if (jobs.has(id)) throw refusal(409, 'duplicate', `Already Exists: Job ${project}:${location}.${id}`)
    job.hides = await hiddenIn(translated)
    jobs.set(id, job)
    void work(job, translated, contextOf(email), query.maximumBytesBilled === undefined ? Infinity : Number(query.maximumBytesBilled), config.jobTimeoutMs === undefined ? null : Number(config.jobTimeoutMs), await sizeOf(translated.tables, 'read'))
    return { status: 200, body: jobOf(job) }
  }

  async function work(job: Job, translated: Translated, as: RunAs, most: number, timeoutMs: number | null, bytes: number): Promise<void> {
    const billed = bytes === 0 ? 0 : Math.max(LEAST_BILLED, bytes)
    job.readBytes = 0
    if (billed > most) return over(job, 'failed', { reason: 'bytesBilledLimitExceeded', message: `Query exceeded limit for bytes billed: ${most}. ${billed} or higher required.`, code: 400 })
    const timer = timeoutMs === null ? undefined : setTimeout(() => {
      over(job, 'timeout', { reason: 'timeout', message: `Job timed out after ${Math.round(timeoutMs / 1000)}s`, code: 400 })
      job.work?.cancel()
    }, timeoutMs)
    try {
      if (state.waitsMs > 0) await new Promise((resolve) => { setTimeout(resolve, state.waitsMs) })
      if (isOver(job)) return
      job.state = 'running'
      Object.assign(job, { readBytes: bytes, billed })
      job.work = store.begin(translated, as)
      const { rows } = await job.work.answer
      if (isOver(job)) return
      job.rows = rows
      over(job, 'done')
    } catch (error) {
      over(job, 'failed', mistakeOf(error))
    } finally {
      clearTimeout(timer)
    }
  }

  async function results(call: Call, id: string): Promise<Reply> {
    const job = jobFor(call, id)
    const waitMs = Math.min(Number(call.query.get('timeoutMs') ?? 10_000), 200_000)
    if (!isOver(job) && waitMs > 0) await Promise.race([job.isOver, new Promise((resolve) => { setTimeout(resolve, waitMs) })])
    const reference = { projectId: project, jobId: id, location }
    if (!isOver(job)) return { status: 200, body: { kind: 'bigquery#getQueryResultsResponse', jobReference: reference, jobComplete: false } }
    if (job.error) throw failed(job.error)
    const token = call.query.get('pageToken')
    const from = token === null ? 0 : Number(/^at-(\d+)$/.exec(token)?.[1] ?? Number.NaN)
    if (Number.isNaN(from)) throw invalid('Invalid page token.')
    const most = Math.min(Number(call.query.get('maxResults') ?? MOST_ROWS_OF_A_PART), MOST_ROWS_OF_A_PART)
    const usec = call.query.get('formatOptions.useInt64Timestamp') === 'true'
    const rows = (job.rows as Array<Array<string | null>>).slice(from, from + most)
    return { status: 200, body: {
      kind: 'bigquery#getQueryResultsResponse', jobReference: reference, jobComplete: true, schema: { fields: job.schema }, totalRows: String(job.rows.length), totalBytesProcessed: String(job.readBytes), cacheHit: false,
      ...(rows.length > 0 && { rows: rows.map((row) => ({ f: row.map((value, at) => ({ v: written(value, job.schema[at]!, usec) })) })) }), ...(from + most < job.rows.length && { pageToken: `at-${from + most}` }),
    } }
  }
  function jobFor(call: Call, id: string): Job {
    const email = who(call)
    const job = jobs.get(id)
    // the place has to be said for every place that is not the US or the EU
    const isPlaced = call.query.get('location') === location || (call.query.get('location') === null && ['US', 'EU'].includes(location))
    if (!job || job.user !== email || !isPlaced) throw refusal(404, 'notFound', `Not found: Job ${project}:${id}`)
    return job
  }

  // --- tables ---

  async function may(email: string, dataset: string, table: string, right = 'select, insert, update, delete'): Promise<boolean | null> {
    const [row] = await store.query("select has_table_privilege($1::name, c.oid, $4) as may from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = $2 and c.relname = $3 and c.relkind in ('r', 'v', 'm')", [store.roleOf(email), dataset, table, right])
    return row === undefined ? null : row.may === true
  }
  async function tableOf(call: Call, dataset: string, table: string): Promise<Reply> {
    const email = who(call)
    const isAllowed = await may(email, dataset, table)
    if (isAllowed === null) throw refusal(404, 'notFound', `Not found: Table ${project}:${dataset}.${table}`)
    if (!isAllowed && !mayLook(email, dataset)) throw refusal(403, 'accessDenied', `Access Denied: Table ${project}:${dataset}.${table}: Permission bigquery.tables.get denied on table ${project}:${dataset}.${table} (or it may not exist).`)
    const columns = await store.query(`select coalesce(w.written, a.attname::text) as name, a.attnum::integer as num, wh.said_of(c.oid, a.attnum, a.atttypid) as said, a.attnotnull as needed, col_description(c.oid, a.attnum) as note, c.relkind::text as kind, pg_table_size(c.oid)::text as bytes, obj_description(c.oid, 'pg_class') as about
      from pg_class c join pg_namespace n on n.oid = c.relnamespace join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped left join wh.said w on w.rel = c.oid and w.num = a.attnum where n.nspname = $1 and c.relname = $2 order by a.attnum`, [dataset, table])
    const keys = await store.query(`select k.conname::text as name, k.contype::text as type, a.attname::text as column, fn.nspname::text as to_dataset, fc.relname::text as to_table, fa.attname::text as to_column from pg_constraint k join pg_class c on c.oid = k.conrelid join pg_namespace n on n.oid = c.relnamespace cross join lateral unnest(k.conkey) with ordinality o(num, n) join pg_attribute a on a.attrelid = c.oid and a.attnum = o.num
      left join pg_class fc on fc.oid = k.confrelid left join pg_namespace fn on fn.oid = fc.relnamespace left join pg_attribute fa on fa.attrelid = fc.oid and fa.attnum = k.confkey[o.n] where n.nspname = $1 and c.relname = $2 and k.contype in ('p', 'f') order by k.conname, o.n`, [dataset, table])
    const kind = { v: 'VIEW', m: 'MATERIALIZED_VIEW' }[String(columns[0]?.kind)] ?? 'TABLE'
    const [made] = kind === 'VIEW' ? await store.query("select m.text from wh.made m join pg_class c on c.oid = m.rel join pg_namespace n on n.oid = c.relnamespace where n.nspname = $1 and c.relname = $2", [dataset, table]) : []
    const [count] = kind === 'TABLE' ? await store.query(`select count(*)::text as n from ${quotedName(dataset)}.${quotedName(table)}`) : [{ n: undefined }]
    const primary = keys.filter(({ type }) => type === 'p')
    const others = Map.groupBy(keys.filter(({ type }) => type === 'f'), ({ name }) => name)
    return { status: 200, body: {
      kind: 'bigquery#table', id: `${project}:${dataset}.${table}`, tableReference: { projectId: project, datasetId: dataset, tableId: table }, type: kind, location, numBytes: String(columns[0]?.bytes ?? 0), ...(count!.n !== undefined && { numRows: count!.n }), ...(columns[0]?.about ? { description: columns[0].about } : {}),
      schema: { fields: columns.map(({ name, said, needed, note }) => ({ ...fieldOf(String(name), String(said), needed ? 'REQUIRED' : 'NULLABLE'), ...(note ? { description: note } : {}), ...(masks.has(`${dataset}.${table}.${String(name)}`) && { dataPolicies: [{ name: masks.get(`${dataset}.${table}.${String(name)}`) }] }) })) },
      // https://docs.cloud.google.com/bigquery/docs/reference/rest/v2/tables#ViewDefinition
      ...(made && { view: { query: String(made.text).replace(/^\s*create\s+view\s+\S+\s+as\s+/i, ''), useLegacySql: false } }),
      ...(keys.length > 0 && { tableConstraints: {
        ...(primary.length > 0 && { primaryKey: { columns: primary.map(({ column }) => column) } }),
        ...(others.size > 0 && { foreignKeys: [...others.entries()].map(([name, parts]) => ({ name, referencedTable: { projectId: project, datasetId: parts[0]!.to_dataset, tableId: parts[0]!.to_table }, columnReferences: parts.map(({ column, to_column }) => ({ referencingColumn: column, referencedColumn: to_column })) })) }),
      } }),
    } }
  }

  /** Only those that the account may look at, a page of them at a time. */
  async function tablesOf(call: Call, dataset: string): Promise<Reply> {
    const email = who(call)
    const [is] = await store.query('select 1 as n from pg_namespace where nspname = $1', [dataset])
    if (!is) throw refusal(404, 'notFound', `Not found: Dataset ${project}:${dataset}`)
    if (!mayLook(email, dataset)) throw refusal(403, 'accessDenied', `Access Denied: Dataset ${project}:${dataset}: Permission bigquery.tables.list denied on dataset ${project}:${dataset} (or it may not exist).`)
    const from = Number(/^from-(\d+)$/.exec(call.query.get('pageToken') ?? 'from-0')?.[1] ?? Number.NaN)
    if (Number.isNaN(from)) throw invalid('Invalid page token.')
    const most = Math.min(Number(call.query.get('maxResults') ?? 50), 1_000)
    const rows = await store.query("select c.relname::text as name, c.relkind::text as kind from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = $1 and c.relkind in ('r', 'v', 'm') order by 1", [dataset])
    const tables = rows.slice(from, from + most).map(({ name, kind }) => ({ kind: 'bigquery#table', id: `${project}:${dataset}.${String(name)}`, tableReference: { projectId: project, datasetId: dataset, tableId: name }, type: { v: 'VIEW', m: 'MATERIALIZED_VIEW' }[String(kind)] ?? 'TABLE' }))
    return { status: 200, body: { kind: 'bigquery#tableList', ...(tables.length > 0 && { tables }), totalItems: rows.length, ...(from + most < rows.length && { nextPageToken: `from-${from + most}` }) } }
  }

  const http = await startHttp({
    ...(port !== undefined && { port }),
    faultBody: (fault) => ({
      too_many: { status: 403, body: bodyOf(403, 'rateLimitExceeded', 'Exceeded rate limits: too many api requests per user per method for this user_method.') },
      unavailable: { status: 503, body: bodyOf(503, 'backendError', 'Error encountered during execution. Retrying may solve the problem.') },
      broken: { status: 500, body: bodyOf(500, 'internalError', 'An internal error occurred and the request could not be completed.') },
      token_over: { status: 401, body: bodyOf(401, 'authError', 'Request had invalid authentication credentials.') },
    })[fault],
    async answer(call) {
      if (call.method === 'POST' && call.path === '/_sign-in/token') return token(call)
      if (call.path.startsWith('/computeMetadata/v1/')) {
        if (call.headers['metadata-flavor'] !== 'Google') throw new Refusal(403, 'Missing Metadata-Flavor:Google header.')
        if (state.machine === null) throw new Refusal(404, 'Not Found')
        const headers = { 'metadata-flavor': 'Google' }
        if (call.path === '/computeMetadata/v1/instance/service-accounts/default/token') return { status: 200, body: give(state.machine), headers }
        if (call.path === '/computeMetadata/v1/instance/service-accounts/default/email') return { status: 200, body: state.machine, headers: { ...headers, 'content-type': 'application/text' } }
        throw new Refusal(404, 'Not Found')
      }
      const [, inProject, rest = ''] = /^\/bigquery\/v2\/projects\/([^/]+)(\/.*)$/.exec(call.path) ?? []
      if (inProject === undefined) throw refusal(404, 'notFound', 'Not Found')
      const email = who(call)
      if (decodeURIComponent(inProject) !== project) throw refusal(403, 'accessDenied', `Access Denied: Project ${inProject}: User does not have bigquery.jobs.create permission in project ${inProject}.`)
      if (rest === '/jobs' && call.method === 'POST') return await insert(call)
      let found = /^\/jobs\/([\w-]+)(\/cancel)?$/.exec(rest)
      if (found && call.method === (found[2] ? 'POST' : 'GET')) {
        const job = jobFor(call, found[1]!)
        if (!found[2]) return { status: 200, body: jobOf(job) }
        over(job, 'canceled', { reason: 'stopped', message: 'Job execution was cancelled: User requested cancellation', code: 499 })
        job.work?.cancel()
        return { status: 200, body: { kind: 'bigquery#jobCancelResponse', job: jobOf(job) } }
      }
      found = /^\/queries\/([\w-]+)$/.exec(rest)
      if (found && call.method === 'GET') return await results(call, found[1]!)
      if (rest === '/datasets' && call.method === 'GET') {
        const names = await store.query("select nspname::text as name from pg_namespace where nspname !~ '^(pg_|wh|information_schema|public)|[.]INFORMATION_SCHEMA$' order by 1")
        return { status: 200, body: { kind: 'bigquery#datasetList', datasets: names.filter(({ name }) => mayLook(email, String(name))).map(({ name }) => ({ kind: 'bigquery#dataset', id: `${project}:${String(name)}`, datasetReference: { datasetId: name, projectId: project }, location })) } }
      }
      found = /^\/datasets\/([^/]+)\/tables$/.exec(rest)
      if (found && call.method === 'GET') return await tablesOf(call, decodeURIComponent(found[1]!))
      found = /^\/datasets\/([^/]+)\/tables\/([^/:]+)(:testIamPermissions)?$/.exec(rest)
      if (found) {
        const [dataset, table] = [decodeURIComponent(found[1]!), decodeURIComponent(found[2]!)]
        if (!found[3] && call.method === 'GET') return await tableOf(call, dataset, table)
        if (found[3] && call.method === 'POST') {
          const wanted = fieldsOf(call, ['permissions'], invalid).permissions as string[]
          const has: string[] = []
          for (const one of wanted) {
            if (RIGHTS[one] && (await may(email, dataset, table, RIGHTS[one]))) has.push(one)
          }
          return { status: 200, body: has.length > 0 ? { permissions: has } : {} }
        }
      }
      throw refusal(404, 'notFound', 'Not Found')
    },
  })

  const PATH = '((?:`[^`]+`|[\\w-]+)(?:\\.(?:`[^`]+`|[\\w-]+))*)'
  const placeOf = (path: string) => sqlFor(null).placeOf([...path.matchAll(/`([^`]+)`|([\w-]+)/g)].flatMap(([, quoted, bare]) => (quoted?.split('.') ?? [bare!]).map((name) => ({ name, isQuoted: true }))))!
  const targetOf = (path: string) => (({ schema, name }) => `${quotedName(schema)}.${quotedName(name)}`)(placeOf(path))
  async function run(text: string, named: Readonly<Record<string, string | number | null>> | ReadonlyArray<string | number | null> = {}): Promise<Array<Record<string, unknown>>> {
    const values = Array.isArray(named) ? Object.fromEntries((named as Array<string | number | null>).map((value, at) => [`p${at + 1}`, value])) : (named as Record<string, string | number | null>)
    const all = statementsOf(text)
    if (all.length > 1) {
      let last: Array<Record<string, unknown>> = []
      for (const one of all) last = await run(one, named)
      return last
    }
    const line = text.trim().replace(/;$/, '')
    let found = /^(create schema|drop schema(?: if exists)?) `?([\w-]+)`?( cascade)?$/i.exec(line)
    if (found?.[1]?.toLowerCase() === 'create schema') return await store.query(`create schema ${quotedName(found[2]!)}; ${viewsOf(found[2]!)}`)
    if (found) return await store.query(`${found[1]!} ${quotedName(`${found[2]!}.INFORMATION_SCHEMA`)} cascade; ${found[1]!} ${quotedName(found[2]!)}${found[3] ?? ''}`)
    found = /^create service account `([^`]+)`$/i.exec(line)
    if (found) {
      accounts.set(found[1]!, { email: found[1]!, keys: new Map(), roles: new Set(['bigquery.jobUser']) })
      await store.makeRole(found[1]!)
      return []
    }
    // what an administrator types into the shell of the cloud
    found = /^gcloud iam service-accounts create ([a-z][a-z0-9-]{4,28}[a-z0-9]) --project (\S+)$/.exec(line)
    if (found?.[2] === project) {
      const email = `${found[1]!}@${project}.iam.gserviceaccount.com`
      accounts.set(email, { email, keys: new Map(), roles: new Set() })
      await store.makeRole(email)
      return []
    }
    found = /^gcloud projects add-iam-policy-binding (\S+) --member "serviceAccount:([^"]+)" --role roles\/(bigquery\.\w+)$/.exec(line)
    if (found?.[1] === project && accounts.has(found[2]!)) {
      accounts.get(found[2]!)!.roles.add(found[3]!)
      return []
    }
    // the roles that Google has for a table: https://docs.cloud.google.com/bigquery/docs/access-control
    found = new RegExp(`^grant \`roles/bigquery\\.(metadataViewer|dataViewer|dataEditor|dataOwner)\` on (schema|table) ${PATH} to "serviceAccount:([^"]+)"$`, 'i').exec(line)
    if (found) {
      const [, role, on, path, to] = found as unknown as [string, string, string, string, string]
      const name = quotedName(store.roleOf(to))
      const rights = role === 'dataViewer' ? 'select' : 'select, insert, update, delete'
      if (on.toLowerCase() === 'schema') {
        const schema = quotedName(path.replaceAll('`', ''))
        looks.add(`${to} ${path.replaceAll('`', '')}`)
        if (role === 'metadataViewer') return []
        return await store.query(`grant usage${role === 'dataViewer' ? '' : ', create'} on schema ${schema} to ${name}; grant ${rights} on all tables in schema ${schema} to ${name}; alter default privileges in schema ${schema} grant ${rights} on tables to ${name}`)
      }
      return await store.query(`grant usage on schema ${quotedName(placeOf(path).schema)} to ${name}; grant ${rights} on ${targetOf(path)} to ${name}`)
    }
    found = new RegExp(`^revoke \`roles/bigquery\\.(?:metadataViewer|dataViewer)\` on (schema|table) ${PATH} from "serviceAccount:([^"]+)"$`, 'i').exec(line)
    if (found) {
      const [, on, path, from] = found as unknown as [string, string, string, string]
      if (on.toLowerCase() === 'table') return await store.query(`revoke select on ${targetOf(path)} from ${quotedName(store.roleOf(from))}`)
      looks.delete(`${from} ${path.replaceAll('`', '')}`)
      return []
    }
    found = new RegExp(`^alter table ${PATH} alter column (\\w+|\`[^\`]+\`) set options \\(description = '([^']*)'\\)$`, 'i').exec(line)
    if (found) return await store.query(`comment on column ${targetOf(found[1]!)}.${quotedName(found[2]!.replaceAll('`', '').toLowerCase())} is ${textLiteral(found[3]!)}`)
    // https://docs.cloud.google.com/bigquery/docs/managing-row-level-security and …/docs/column-data-masking#data-policies-on-column
    found = new RegExp(`^create row access policy (\\w+) on ${PATH} grant to \\("allAuthenticatedUsers"\\) filter using \\((.+)\\)$`, 'i').exec(line)
    if (found) return await store.query(`alter table ${targetOf(found[2]!)} enable row level security; create policy ${quotedName(found[1]!)} on ${targetOf(found[2]!)} using (${found[3]!})`)
    found = new RegExp(`^alter table ${PATH} alter column (\\w+) set options \\(data_policies = \\["\\{'name':'([^']+)'\\}"\\]\\)$`, 'i').exec(line)
    if (found) {
      const { schema, name } = placeOf(found[1]!)
      masks.set(`${schema}.${name}.${found[2]!.toLowerCase()}`, found[3]!)
      return []
    }
    const given = new Map(Object.entries(values).map(([name, value]) => [name, { type: null, value: value === null ? null : String(value) }]))
    const translated = translate(line, sqlFor(null), given)
    const { fields, rows } = await store.begin(translated, contextOf(null)).answer
    return rows.map((row) => Object.fromEntries(row.map((value, at) => [translated.written.get(fields[at]!.name) ?? fields[at]!.name, value])))
  }

  return {
    ...http,
    store,
    project,
    location,
    run,
    questions: () => [...jobs.values()].map(({ id, text, label, user, state: at, beganAt, endedAt, readBytes }) => ({ id, text, label, user, state: at, beganAt, endedAt, readBytes })),
    keyOf(email, isOnly = false) {
      if (isOnly) accounts.get(email)!.keys.clear()
      const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } })
      const id = randomBytes(20).toString('hex')
      accounts.get(email)!.keys.set(id, { publicKey, privateKey })
      return { type: 'service_account', project_id: project, private_key_id: id, private_key: privateKey, client_email: email, client_id: '100000000000000000001', token_uri: `${http.url}/_sign-in/token` }
    },
    get machine() { return state.machine },
    set machine(email) { state.machine = email },
    get waitsMs() { return state.waitsMs },
    set waitsMs(ms) { state.waitsMs = ms },
    signOut: () => tokens.clear(),
    sizes,
    async close() {
      for (const job of jobs.values()) job.work?.cancel()
      await http.close()
      await store.close()
    },
  }
}
