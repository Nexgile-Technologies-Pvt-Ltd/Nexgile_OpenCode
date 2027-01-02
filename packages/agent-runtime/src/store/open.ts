/**
 * The Runtime's database: `migrateStore` makes and changes its tables, `openStore` opens it for the program.
 *
 * Two logins (docs/agents/database.md): the owner of the database, who migrates, and the program's, which is the role
 * `nexgile_agents` or a member of it. Every transaction works as that role, so the program can neither change the schema nor
 * change the record, whatever its login may do beside it.
 *
 * Every transaction is in one area (`inArea`) or in all of them (`asAdministrator`, for the functions of `admin.ts` alone).
 */
import { SQL } from 'bun'
import { AsyncLocalStorage } from 'node:async_hooks'
import { resolve } from 'node:path'
import { lacksSharedMemory, sqlState } from '@nexgile/db/src/errors.ts'
import { ensureDatabase, pad, planMigrations, readMigrationFiles, runMigrations, type AppliedMigration, type MigrationEvent } from '@nexgile/db/src/migrate.ts'
import { letGoPart } from '@nexgile/db/src/let-go.ts'
import { ANSWER_GRACE_MS, askWhetherThere, orSilent, ReplaceablePool, type SilenceWatch } from '@nexgile/db/src/pool.ts'
import { PoolGate } from '@nexgile/db/src/pool-gate.ts'
import { vectorAdvice } from '@nexgile/db/src/vector.ts'
import { createFragmentTag, createSqlTag, type FragmentTag, isTemplateStrings, type QueryObserver, type SqlTag } from '@nexgile/db/src/sql-tag.ts'
import { forWhom } from '../clock/for-whom.ts'
import type { Json } from '../contracts/json.ts'
import { encryptionProblem, openingError, StoreError, storeError } from './errors.ts'
import type { SetConnections } from './connections.ts'
import { lettersProblem } from './letters.ts'
import { bindSql, sqlOf, unbindSql, type AdminTx, type AreaTx } from './internal.ts'
import type { ObjectStore } from './objects.ts'
import { assertOwnConnections } from './own-connections.ts'
import { keepValue, loadValue, type Kept, type Owner } from './values.ts'
import { type IndexesMade, makeSearchIndexes } from './vector-indexes.ts'
import { hiddenNow, stillHidden } from './viewer.ts'

export const STORE_MIGRATIONS_DIR = resolve(import.meta.dir, '../../migrations')
export const PROGRAM_ROLE = 'nexgile_agents'
/** How long work waits for a free connection before it fails with `busy`. */
export const ACQUIRE_TIMEOUT_MS = 5000
/** The health check gives up before. */
const PING_SILENCE_MS = 3000

const WRITES =
  /\b(?:insert|update|delete|merge|truncate|share|lock|call|do|nextval|setval|set_config|pg_notify|pg_cancel_backend|pg_(?:try_)?advisory\w*|delete_run_records|raise_class|forget_case|forget_runs|empty_run_values|count_old_run|count_run_use|hold_budget_days|begin_budget_runs|count_budget_days|count_budget_times|hold_usage|begin_usage|count_old_usage|count_usage|move_usage|forget_usage_person|set_usage_rules|count_sums|let_results_leave|note_all_use_days|count_payer|forget_run_payer)\b/i
const isRead = new WeakMap<TemplateStringsArray, boolean>()

/**
 * Whether a statement only reads: it changes no row, locks none and tells nobody anything. A word that could mean more counts as more, also as
 * a part of a text, because then a transaction only waits for its end. A test looks for functions of the server that are missing here.
 */
export function onlyReads(statement: TemplateStringsArray): boolean {
  let answer = isRead.get(statement)
  if (answer === undefined) {
    const text = statement.join(' ? ')
    isRead.set(statement, (answer = /^\s*(?:select|with)\b/i.test(text) && !WRITES.test(text)))
  }
  return answer
}

const AREA_ID = /^[a-z][a-z0-9-]{0,62}$/

/** `area` itself, when it can be the id of an area. */
export function assertAreaId(area: string): string {
  if (typeof area !== 'string' || !AREA_ID.test(area)) throw new TypeError('the id of an area has lower-case letters, digits and hyphens, begins with a letter and has at most 63 characters')
  return area
}

export interface MigrateStoreOptions {
  /** The owner's address of the database. A secret. */
  url: string
  /** The version of this program, which a program that is older will name. */
  version: string
  /** Make the database when it is missing (a developer's machine and tests). */
  createDatabase?: boolean
  /** The program's address of the database: its login gets the role of the program, when it is not a member yet. A secret. */
  programUrl?: string
  migrationsDir?: string
  report?(event: MigrationEvent): void
}

/** Lets the program's login work as the program's role. The owner may do that, because it made the role. */
async function giveProgramRole(ownerUrl: string, programUrl: string): Promise<void> {
  const name = decodeURIComponent(URL.parse(programUrl)?.username ?? '')
  const sql = new SQL(ownerUrl, { max: 1, connectionTimeout: 10 })
  try {
    const [login] = (await sql`select rolsuper or pg_has_role(rolname, ${PROGRAM_ROLE}, 'set') as may from pg_roles where rolname = ${name}`) as Array<{ may: boolean }>
    if (!login) throw new StoreError('wrong_login', `There is no login ${JSON.stringify(name)} on the server of the database. Make it: create role … login password '…'.`)
    if (!login.may) {
      // GRANT takes no parameter: the name goes in as a setting of the transaction, and format() quotes it
      await sql.begin(async (tx) => {
        await tx`select set_config('agent_runtime.program_login', ${name}, true)`
        await tx`do $$ begin execute format('grant nexgile_agents to %I', current_setting('agent_runtime.program_login')); end $$`
      })
    }
  } catch (err) {
    // 42501: the role was made by somebody else, who has to give it
    if (sqlState(err) === '42501') throw new StoreError('wrong_login', `The login ${JSON.stringify(name)} is no member of ${PROGRAM_ROLE}, and the owner of the database may not change that. As an administrator of the server: grant ${PROGRAM_ROLE} to <login>.`, { cause: err })
    throw storeError(err, 'grant')
  } finally {
    await sql.close().catch(() => {})
  }
}

/**
 * The policies that are for the owner of the tables alone name its login, and that is another one where a dump came into the database of another login. `pg_restore` leaves them out there
 * (docs/agents/restore.md), and without them the owner finds nothing by words, by titles or by whom a memory is about. Every one that a migration makes `to current_user` stands here, each under a name of its table.
 */
export const OWNERS_POLICIES: readonly (readonly [table: string, policy: string])[] = [['search_parts', 'found_by_words'], ['agent_memory_search', 'found_by_words'], ['knowledge_source_nodes', 'found_by_words'], ['agent_memories', 'found_by_words']]
async function keepOwnersPolicies(sql: SQL): Promise<void> {
  for (const [table, policy] of OWNERS_POLICIES) {
    const [found] = (await sql`
      select pg_get_userbyid(c.relowner) as owner, exists (select 1 from pg_policy p where p.polrelid = c.oid and p.polname = ${policy} and p.polroles = array[c.relowner]) as "isThere"
      from pg_class c where c.oid = to_regclass(${`public.${table}`})`) as Array<{ owner: string; isThere: boolean }>
    if (!found || found.isThere) continue
    await sql.begin(async (tx) => {
      await tx`drop policy if exists ${tx(policy)} on ${tx(table)}`
      await tx`create policy ${tx(policy)} on ${tx(table)} for select to ${tx(found.owner)} using (true)`
    })
  }
}

/**
 * How often a migration begins again when the work of the programs that still run was in its way. They work while the tables change, so a deadlock or a lock
 * that does not come is to be expected on a busy database, and a start that ends for it would only be tried again by whoever started it.
 */
const MIGRATION_TRIES = 20

const NEEDS_LINE = /^--\s*needs:\s*(\d+)\s*$/im
/** The newest migration that a program must know to work with the tables after this one: its line `-- needs: 0030`. 0: every program can. */
export const needsOf = (sql: string): number => Number(NEEDS_LINE.exec(sql)?.[1] ?? 0)

/** Applies the migrations that are missing. Two programs may do it at the same moment: one waits. Returns what it applied. */
export async function migrateStore(options: MigrateStoreOptions): Promise<string[]> {
  const dir = options.migrationsDir ?? STORE_MIGRATIONS_DIR
  if (options.createDatabase) {
    await ensureDatabase(options.url).catch((err: unknown) => {
      throw openingError(err, 'create database')
    })
  }
  // before the lock that keeps two programs from doing this at once
  await assertOwnConnections(options.url)
  const letters = await lettersProblem(options.url)
  // a company works with the other ones already, and most of it goes well there
  if (letters?.isEmpty) throw new StoreError('wrong_letters', letters.message)
  if (letters) options.report?.({ level: 'warn', event: 'database_letters', msg: letters.message })
  const problems: string[] = []
  const report = (event: MigrationEvent): void => {
    // that is said below, about the tables of the Runtime
    if (event.event === 'vector_missing') return
    if (event.level === 'error') problems.push(event.msg.replace(/^error: /, ''))
    options.report?.(event)
  }
  // `production`: no database, no extension and no password of platform-api's development set-up is made.
  // One plan for all values: 0287 asks the `numbers_of` of 0286 about every action from before, and a plan for the value of each fails at a key that begins with a bracket (0305).
  const settings = { plan_cache_mode: 'force_generic_plan' }
  const result = await runMigrations({ url: options.url, dir, env: 'production', report, tries: MIGRATION_TRIES, settings })
  if (result.code !== 0) {
    const text = problems.join('; ') || 'unknown error'
    const encryption = encryptionProblem(text)
    if (encryption) throw encryption
    if (text.includes('SQLSTATE 42501')) throw new StoreError('wrong_login', 'The login may not make tables in this database. Make it the owner, as an administrator of the server: alter database <database> owner to <login>.')
    const code = text.includes('cannot connect') ? 'unreachable' : /SQLSTATE (?:28|3D000)/.test(text) ? 'wrong_login' : 'refused'
    throw new StoreError(code, `The tables of the database could not be brought up to date: ${text}`)
  }
  const sql = new SQL(options.url, { max: 1, connectionTimeout: 10 })
  try {
    // of all, and not only of those that ran now: a program that stopped at this place before has left rows out
    const known = readMigrationFiles(dir).map(({ id, sql: text }) => ({ migration: id, needs: needsOf(text) }))
    await sql`
      insert into program_versions (migration, version, needs)
      select migration, ${options.version}, needs from jsonb_to_recordset(${JSON.stringify(known)}::text::jsonb) as known (migration int, needs int)
      on conflict (migration) do nothing`
    await keepOwnersPolicies(sql)
  } catch (err) {
    throw storeError(err, 'program_versions')
  } finally {
    await sql.close().catch(() => {})
  }
  if (options.programUrl) await giveProgramRole(options.url, options.programUrl)
  // a program with migrations of its own, as in a test, can have no tables for the search
  const event = dir === STORE_MIGRATIONS_DIR ? eventOf(await makeSearchIndexes(options.url)) : null
  if (event) options.report?.(event)
  return result.applied
}

/** What came of the indexes that find the nearest vectors, for the output of the migration. Null: nothing new. */
function eventOf({ support, made, left, problem }: IndexesMade): MigrationEvent | null {
  const without = { off: 'the Runtime searches by meaning without pgvector, which is quick enough for up to 50,000 parts in one package or knowledge base', guide: 'docs/agents/search.md' }
  const advice = vectorAdvice(support, without)
  // no warning: most of those who run it have no agent that searches by meaning, and whoever has one reads it in the Console
  if (advice !== null) return { level: 'info', event: 'vector_missing', msg: advice }
  if (problem !== null) return { level: 'warn', event: 'vector_index_failed', msg: `warning: the indexes for the search by meaning could not be made (${problem}). Large knowledge bases are searched more slowly until the next run of the migrations makes them` }
  const said = made.length > 0 ? `made ${made.join(', ')}` : null
  if (left.length === 0) return said === null ? null : { level: 'info', event: 'vector_index_created', msg: said }
  const later = `the indexes ${left.join(', ')} for the search by meaning are still to be built. That takes long over many vectors, so it is done while the programs work: "migrate --indexes" does it, and until then large knowledge bases are searched slowly (docs/agents/search.md)`
  return { level: 'info', event: 'vector_index_left', msg: said === null ? later : `${said}. And ${later}` }
}

/** What is in a database before anything is changed there: other tables than those of a Runtime, and the areas of the one that used it, of any version. */
export interface UsedBy {
  others: boolean
  /** `isAtWork`: runs in it are not over. */
  areas: Array<{ id: string; settings: Json; isAtWork: boolean }>
}

/** For whoever must not touch a database that somebody works with. It asks and changes nothing. */
export async function usedBy(ownerUrl: string): Promise<UsedBy> {
  const sql = new SQL(ownerUrl, { max: 1, connectionTimeout: 5 })
  try {
    return await sql.begin('read only', async (tx) => {
      const [there] = (await tx`
        select to_regclass('public.areas') is not null and to_regclass('public.program_versions') is not null as ours,
          exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace where c.relkind in ('r', 'p') and n.nspname !~ '^pg_' and n.nspname <> 'information_schema') as any`) as Array<{ ours: boolean; any: boolean }>
      if (!there!.ours) return { others: there!.any, areas: [] }
      await tx`select set_config('agent_runtime.area_id', '*', true)`
      const rows = (await tx`
        select id, settings::text as settings, exists (select 1 from public.runs r where r.area_id = a.id and r.ended_at is null) as at_work
        from public.areas a order by id`) as Array<{ id: string; settings: string; at_work: boolean }>
      return { others: false, areas: rows.map(({ id, settings, at_work }) => ({ id, settings: JSON.parse(settings) as Json, isAtWork: at_work })) }
    })
  } catch (err) {
    throw openingError(err, 'used by')
  } finally {
    await sql.close().catch(() => {})
  }
}

/** The tables of a newer version, which this program does not know all of. */
export interface NewerTables {
  /** The newest version that changed them. */
  version: string
  /** The numbers of the migrations that this program does not know. */
  migrations: number[]
}

export interface OpenStoreOptions {
  /** The program's address of the database. A secret. */
  url: string
  objects: ObjectStore
  /** Connections at once (default 10). */
  connections?: number
  acquireTimeoutMs?: number
  /** A statement that runs longer is canceled (default 15 s). */
  statementTimeoutMs?: number
  /** After this time without an answer a connection counts as dead (default: 5 s more than a statement may run). */
  silenceMs?: number
  /** After this time the server ends a transaction whose program says nothing any more (default 30 s). */
  letGoMs?: number
  /** Accept a login that owns the tables or is a superuser: a developer's machine and tests. */
  allowOwner?: boolean
  migrationsDir?: string
  /** Hears that a newer version was here before, and that this program works with its tables all the same. */
  onNewer?(newer: NewerTables): void
  observer?: QueryObserver & {
    onPool?(inUse: number, waiting: number): void
  }
  /** The connections of the areas as the settings of the program say them. Then nobody leads one to another place by writing into the database. */
  setConnections?: SetConnections
  /** Hears of work that asks for a second connection while it holds one. It goes on after that, except in a test. */
  onInside?(calls: { outer: string; inner: string }): void
}

export interface InAreaOptions {
  /** Each statement of this work may take so long, in milliseconds. Only for something that a person waits for beside their page, and never for many at once: it keeps a connection all that time. */
  patienceMs?: number
}

export interface Store {
  readonly objects: ObjectStore
  /** Runs `work` in one transaction that sees this area alone. When `work` fails, nothing of it stays. */
  inArea<T>(area: string, work: (tx: AreaTx) => Promise<T>, name?: string, options?: InAreaOptions): Promise<T>
  /** Runs `work` in one transaction over all areas. Only for what has no area yet: sign-in, keys, schedules, the list of areas. */
  asAdministrator<T>(work: (tx: AdminTx) => Promise<T>, name?: string): Promise<T>
  /** Keeps a value of a run before the transaction that names it (`values.ts`). */
  keep(area: string, owner: Owner, value: Json): Promise<Kept>
  /** The value again. Fails with `value_lost` when its bytes are gone or were changed. */
  load(area: string, kept: Kept): Promise<Json>
  /** One question to the database on a connection of its own, for the health check. */
  ping(): Promise<void>
  /** The time of the database's machine, on the same connection. */
  time(): Promise<Date>
  close(): Promise<void>
}

let newestOwn: number | undefined
/** Whether a newer version has changed the tables: then a row can hold a word that this one does not know. For the rare case in which somebody meets one, so it asks each time. */
export async function areTablesNewer(store: Pick<Store, 'asAdministrator'>): Promise<boolean> {
  newestOwn ??= readMigrationFiles(STORE_MIGRATIONS_DIR).at(-1)?.id ?? 0
  const rows = await store.asAdministrator(async (tx) => sqlOf(tx)`select max(id) as newest from schema_migrations`, 'tables.newer')
  return Number((rows[0] as { newest: number }).newest) > newestOwn
}

/** Whether this program and the tables fit, on a connection of its own. */
async function checkTables(url: string, options: OpenStoreOptions): Promise<void> {
  const files = readMigrationFiles(options.migrationsDir ?? STORE_MIGRATIONS_DIR)
  const sql = new SQL(url, { max: 1, connectionTimeout: 5, idleTimeout: 1 })
  try {
    const [login] = (await sql`
      select session_user::text as name, r.rolsuper as is_super,
        exists (select 1 from pg_tables where schemaname = 'public' and tableowner = session_user) as is_owner,
        exists (select 1 from pg_roles where rolname = ${PROGRAM_ROLE}) as has_role,
        to_regclass('public.schema_migrations') is not null as has_tables
      from pg_roles r where r.rolname = session_user`) as Array<{ name: string; is_super: boolean; is_owner: boolean; has_role: boolean; has_tables: boolean }>
    if (!login!.has_role || !login!.has_tables) throw new StoreError('older_database', 'The database has no tables of the Runtime yet. Run the migrations with the login of its owner first.')
    if (!options.allowOwner && (login!.is_super || login!.is_owner)) {
      throw new StoreError('wrong_login', `The login ${JSON.stringify(login!.name)} ${login!.is_super ? 'is a superuser' : 'owns the tables'}, so nothing would keep the program from changing the record. Give the program a login of its own: a member of ${PROGRAM_ROLE}.`)
    }
    const state = await sql.begin(async (tx) => {
      await tx`select set_config('role', ${PROGRAM_ROLE}, true)`
      const [role] = (await tx`select rolsuper or rolbypassrls as sees_all from pg_roles where rolname = current_user`) as Array<{ sees_all: boolean }>
      const applied = (await tx`select id, name, sha256 from schema_migrations order by id`) as AppliedMigration[]
      const known = await tx`select exists (select 1 from pg_attribute where attrelid = to_regclass('public.program_versions') and attname = 'needs') as there`
      const versions = known[0]?.there ? ((await tx`select migration, version, needs from program_versions order by migration`) as Array<{ migration: number; version: string; needs: number }>) : []
      return { seesAll: role?.sees_all === true, applied, versions }
    })
    if (state.seesAll) throw new StoreError('wrong_login', `The role ${PROGRAM_ROLE} is a superuser or passes by row-level security. Take that from it: the areas would not be kept apart.`)
    // nothing of this repository's list of edited migrations belongs to these tables
    const plan = planMigrations(files, state.applied, {})
    const own = files.at(-1)?.id ?? 0
    // one of which nothing is known counts as one that needs more
    const unfit = plan.unknown.findLast(({ id }) => (state.versions.find(({ migration }) => migration === id)?.needs ?? id) > own)
    if (unfit) {
      const version = state.versions.findLast(({ migration }) => migration <= unfit.id)?.version
      throw new StoreError(
        'newer_database',
        `This database was changed by a newer version of the Runtime: it has migration ${pad(unfit.id)}_${unfit.name}, and this program knows them up to ${own === 0 ? 'none' : pad(own)}. Start ${version ? `version ${version}` : 'the newer version'} or later, or go back to a copy of the database from before the update.`,
      )
    }
    if (plan.changed.length > 0) throw new StoreError('older_database', `This database holds another form of the migration ${plan.changed.map((f) => f.file).join(', ')} than this program.`)
    if (plan.pending.length > 0) throw new StoreError('older_database', `The database lacks ${plan.pending.map((f) => f.file).join(', ')}. Run the migrations with the login of its owner first.`)
    if (plan.unknown.length > 0) options.onNewer?.({ version: state.versions.at(-1)!.version, migrations: plan.unknown.map(({ id }) => id) })
  } catch (err) {
    // 42501 insufficient_privilege: the login is no member of the role
    if (sqlState(err) === '42501') throw new StoreError('wrong_login', `The login of the program may not work as ${PROGRAM_ROLE}. Make it a member: grant ${PROGRAM_ROLE} to <login>.`, { cause: err })
    throw openingError(err, 'open')
  } finally {
    await sql.close().catch(() => {})
  }
}

export async function openStore(options: OpenStoreOptions): Promise<Store> {
  await assertOwnConnections(options.url)
  await checkTables(options.url, options)
  const connections = options.connections ?? 10
  const { statementTimeoutMs = 15_000, silenceMs = statementTimeoutMs + ANSWER_GRACE_MS } = options
  const pool = new ReplaceablePool(options.url, { max: connections, idleTimeout: 60, connectionTimeout: 5, maxLifetime: 1800 })
  const pingPool = new ReplaceablePool(options.url, { max: 1, idleTimeout: 60, connectionTimeout: 2 })
  ReplaceablePool.together(pool, pingPool)
  const gate = new PoolGate(connections, options.acquireTimeoutMs ?? ACQUIRE_TIMEOUT_MS, (inUse, waiting) => options.observer?.onPool?.(inUse, waiting))
  const { objects } = options
  const storeId = crypto.randomUUID()
  /** The transaction in which work asks for something here. */
  const holding = new AsyncLocalStorage<{ name: string; isOpen: boolean }>()
  let closed = false
  /**
   * PostgreSQL shares a large question among several of its processes, and they need shared memory of their own (`/dev/shm`). A container of Docker
   * has 64 MB of it. Once that was too little, each question is answered by one process: slower, and with nothing that can be missing.
   */
  let hasHelpers = true

  /** Asks for the health check, on a connection of its own. */
  async function beside<T>(name: string, ask: () => Promise<T>): Promise<T> {
    if (closed) throw new StoreError('closed', 'The store is closed.')
    try {
      return await ask()
    } catch (err) {
      throw storeError(err, name)
    }
  }

  /**
   * The first question of a transaction. Nobody waits for its answer before the next one is sent, so all of it has to happen at the server.
   *
   * Once for each connection it sets the rights of the program, and what the server, the database or the login may have set in another way, such
   * as the old form for bytes, which Bun does not read. Where a server confirms before it writes to its disk, a crash would take the claim of an
   * action that has left. When this transaction fails, all of it is undone together with the word that it was done.
   */
  const makeReady = (raw: SQL, area: string, readyAs = hasHelpers ? storeId : `${storeId} alone`): PromiseLike<unknown> => raw`
    select set_config('agent_runtime.area_id', ${area}, true), case when current_setting('agent_runtime.made_ready', true) is distinct from ${readyAs} then concat(
      set_config('role', ${PROGRAM_ROLE}, false), set_config('statement_timeout', ${String(statementTimeoutMs)}, false), set_config('jit', 'off', false),
      set_config('bytea_output', 'hex', false), set_config('TimeZone', 'UTC', false), set_config('DateStyle', 'ISO, YMD', false), set_config('IntervalStyle', 'postgres', false), set_config('extra_float_digits', '1', false),
      set_config('standard_conforming_strings', 'on', false), set_config('synchronous_commit', case current_setting('synchronous_commit') when 'off' then 'on' else current_setting('synchronous_commit') end, false),
      case when ${!hasHelpers} then set_config('max_parallel_workers_per_gather', '0', false) end,
      ${letGoPart(raw, options.letGoMs)}, set_config('agent_runtime.made_ready', ${readyAs}, false)) end`

  /**
   * One transaction on a connection of its own. `done` gets the answer: before the end of the transaction when it only read, because then its
   * end can change nothing any more.
   */
  async function transact<T>(raw: SQL, area: string, watch: SilenceWatch, work: (sql: SqlTag, part: FragmentTag) => Promise<T>, name: string, done: (value: T) => void): Promise<void> {
    let hasWritten = false
    const hidden = hiddenNow()
    // only for this transaction: the next one on the connection has none
    const begun = Promise.all([watch.ask(raw`begin isolation level read committed`), watch.ask(makeReady(raw, area)), ...(hidden === '' ? [] : [watch.ask(raw`select set_config('agent_runtime.hidden', ${hidden}, true)`)])])
    // it is looked at below
    begun.catch(() => {})
    try {
      const tag = createSqlTag(raw, name, options.observer, watch) as (...args: unknown[]) => unknown
      const sql = (first: unknown, ...rest: unknown[]): unknown => {
        if (isTemplateStrings(first) && !onlyReads(first)) hasWritten = true
        return tag(first, ...rest)
      }
      const fragment = createFragmentTag(raw)
      const part: FragmentTag = (strings, ...values) => {
        if (WRITES.test(strings.join(' ? '))) hasWritten = true
        return fragment(strings, ...values)
      }
      const value = await work(sql as SqlTag, part)
      await begun
      if (!hasWritten) done(value)
      const left = hidden !== '' && hasWritten ? watch.ask(raw`select current_setting('agent_runtime.hidden', true) as hidden`) : null
      left?.catch(() => {})
      const end = (await watch.ask(raw`commit`)) as { command?: string }
      // a statement had failed, and `work` went on as if it had not. PostgreSQL takes all of it back and calls that no error
      if (hasWritten && end.command !== 'COMMIT') throw new StoreError('refused', `A statement had failed, so nothing was written (${name}).`)
      if (left) stillHidden(((await left) as Array<{ hidden: string }>)[0]!.hidden)
      done(value)
    } catch (err) {
      // the first thing that went wrong is the reason. After it PostgreSQL refuses every other statement of the transaction
      const first = await begun.then(() => err, (reason: unknown) => reason)
      await watch.ask(raw`rollback`).catch(() => {})
      throw first
    }
  }

  async function run<Tx extends AreaTx | AdminTx, T>(tx: Tx, name: string, work: (tx: Tx) => Promise<T>, { patienceMs }: InAreaOptions = {}): Promise<T> {
    if (closed) throw new StoreError('closed', 'The store is closed.')
    // whoever waits for a second connection while holding one can wait for others who do the same, until all of them give up. A test says it at once
    const outer = holding.getStore()
    if (outer?.isOpen) {
      options.onInside?.({ outer: outer.name, inner: name })
      if (process.env.NODE_ENV === 'test') throw new Error(`"${name}" asks for a connection to the database while "${outer.name}" holds one. Do it before or after that, or in the same transaction.`)
    }
    const mine = { name, isOpen: true }
    let release: (() => void) | undefined
    const answer = Promise.withResolvers<T>()
    const whole = (async () => {
      // what a run asks for has its turns beside all else in the area, and beside the other runs
      release = await gate.acquire(name, forWhom() || tx.area)
      await orSilent(pool, patienceMs === undefined ? silenceMs : patienceMs + ANSWER_GRACE_MS, name, async (connections, watch) => {
        // a new connection is a question too
        const raw = await watch.ask(connections.reserve())
        const inTransaction = async (sql: SqlTag, part: FragmentTag): Promise<T> => {
          bindSql(tx, { sql, part, setBy: options.setConnections ?? null })
          try {
            if (patienceMs !== undefined) await sql`select set_config('statement_timeout', ${String(patienceMs)}, true)`
            return await holding.run(mine, () => work(tx))
          } finally {
            mine.isOpen = false
            unbindSql(tx)
          }
        }
        try {
          await transact(raw, tx.area, watch, inTransaction, name, answer.resolve)
        } catch (err) {
          if (lacksSharedMemory(err)) {
            hasHelpers = false
            // the server keeps the plan of a question for each connection, helpers and all: only new ones have none
            pool.replace(connections)
          }
          throw err
        } finally {
          raw.release()
        }
      })
    })()
    // when the answer is there already, this only means that the connection has ended
    whole.catch((err: unknown) => answer.reject(storeError(err, name))).finally(() => release?.())
    return answer.promise
  }

  return {
    objects,
    async inArea<T>(area: string, work: (tx: AreaTx) => Promise<T>, name = 'area', options?: InAreaOptions) {
      return run<AreaTx, T>({ area: assertAreaId(area) }, name, work, options)
    },
    async asAdministrator<T>(work: (tx: AdminTx) => Promise<T>, name = 'admin') {
      return run<AdminTx, T>({ area: '*' }, name, work)
    },
    async keep(area, owner, value) {
      return keepValue(objects, assertAreaId(area), owner, value)
    },
    async load(area, kept) {
      return loadValue(objects, assertAreaId(area), kept)
    },
    async ping() {
      await beside('ping', () => askWhetherThere(pingPool, PING_SILENCE_MS, 'ping'))
    },
    async time() {
      const question = (sql: SQL) => sql`select (extract(epoch from clock_timestamp()) * 1000)::float8 as at`
      const [row] = await beside('time', () => orSilent(pingPool, PING_SILENCE_MS, 'time', async (sql, watch) => (await watch.ask(question(sql))) as [{ at: number }]))
      return new Date(row.at)
    },
    async close() {
      if (closed) return
      closed = true
      await Promise.allSettled([pool.close(5), pingPool.close(1)])
    },
  }
}
