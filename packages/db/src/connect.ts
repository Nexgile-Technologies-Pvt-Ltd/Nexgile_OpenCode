/**
 * createDb: three pools on Bun's `SQL`.
 *
 * - app (`DATABASE_URL`, role `nexgile_app`, no BYPASSRLS): `withOrg`, `withUser` and the package's own platform rows;
 * - system (`DATABASE_SYSTEM_URL`, role `nexgile_system`, every row through the `platform_roles` policy): `system(task)` only;
 * - ping (one connection on the app URL): the readiness check, so a busy pool does not fail readiness.
 *
 * Each transaction sets `statement_timeout` (DATABASE_STATEMENT_TIMEOUT_MS) and passes a gate that waits at most
 * DATABASE_ACQUIRE_TIMEOUT_MS for a free connection. When the database answers nothing for longer than the statement
 * timeout allows, the pool is replaced (pool.ts). A transaction also sets `jit` off: PostgreSQL compiles a statement whose
 * estimated cost is high, which takes 1 to 4 s for one with row policies such as `knowledge.search` and saves
 * nothing for the few rows that a request reads. And a transaction of Specs sets `plan_cache_mode` (kept-plans.ts). The first transaction
 * of a connection also tells the server when to take back what this process has locked, for the case that its machine is gone (let-go.ts).
 *
 * Development and test: when `DATABASE_URL` connects as a superuser (the local container's user), the app pool
 * connects as `nexgile_app` instead (password `nexgile-dev`, set by `migrate.ts up`), because a superuser bypasses
 * even forced row-level security and isolation bugs would stay hidden; `DATABASE_SYSTEM_URL` may be left unset.
 */
import { SQL } from 'bun'
import { NOTIFY_CHANNEL, SYSTEM_TASKS, type Db, type DbObserver, type FileReader, type ListenOptions, type ModelReader, type OrgTx, type PrivateAreas, type SystemTask, type SystemTxOptions, type Tx, type TxOptions } from './db.ts'
import { DbClosedError, DbUnavailableError, mapDbError } from './errors.ts'
import { INTERNAL, type DbWithInternals } from './internal.ts'
import { letGoPart, staySilent } from './let-go.ts'
import { createListener } from './listen.ts'
import { KeptPlans } from './kept-plans.ts'
import { inTransaction, openTransaction } from './open.ts'
import { asPatientAsAsked } from './outage.ts'
import { ownRolesSetting } from './own-roles.ts'
import { PoolGate } from './pool-gate.ts'
import { ANSWER_GRACE_MS, askWhetherThere, orSilent, OWN_SETTINGS, ReplaceablePool, type SilenceWatch } from './pool.ts'
import { currentlyLeftOut, currentModel, currentPrivateArea, currentReader, currentRepositoryReader, type RepositoryReader } from './reader.ts'
import { createFragmentTag, createSqlTag, QUERY_NAME, type QueryObserver, type QueryPlans, type QueryWatch } from './sql-tag.ts'
import { noteOnlyReads } from './upkeep.ts'
import { withCredentials } from './url.ts'

export type DbEnv = 'development' | 'test' | 'staging' | 'production'

export interface CreateDbOptions {
  /** DATABASE_URL. */
  url: string
  /** DATABASE_SYSTEM_URL; required in staging and production, defaults to `url` in development and test. */
  systemUrl?: string | null
  env: DbEnv
  /** DATABASE_POOL_MAX (default 20), for the app pool and the system pool each. */
  poolMax?: number
  /** DATABASE_STATEMENT_TIMEOUT_MS (default 15000). */
  statementTimeoutMs?: number
  /** DATABASE_ACQUIRE_TIMEOUT_MS (default 5000). */
  acquireTimeoutMs?: number
  /** How long the database may be silent on a question before its pool is replaced (default: the statement timeout and 5 s). */
  silenceMs?: number
  /** After how many seconds a connection that nobody needs ends (default 30). Shorter in a test. */
  idleSeconds?: number
  /** How long the server keeps the locks of a transaction in which nothing is asked (default: STILL_MS). Shorter in a test. */
  letGoMs?: number
  /** How often the listening connection is asked for a sign of life, and how long the answer may take (listen.ts). */
  listenCheck?: { everyMs: number; silenceMs: number }
  observer?: DbObserver
}

/** The readiness check gives up after 2 s itself; its connection is replaced soon after. */
const PING_SILENCE_MS = 3_000
/**
 * How long a transaction may be silent before the server ends it. Longer than what a request does in the middle of one, such as two readings
 * of a package in another process, 25 s each at the most. Work that asks another system says how long that takes (`TxOptions.silentMs`).
 */
const STILL_MS = 60_000

export const DEV_APP_ROLE = 'nexgile_app'
export const DEV_APP_PASSWORD = 'nexgile-dev'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function assertUuid(kind: string, value: string): void {
  if (typeof value !== 'string' || !UUID.test(value)) throw new TypeError(`db: ${kind} must be a UUID`)
}

/** `FileReader` as the setting `app.file_reader` has it, which the policy `source_readers` reads. */
function readerSetting(reader: FileReader): string {
  if (typeof reader === 'string') return reader === 'platform' ? reader : ''
  assertUuid('userId', reader.userId)
  return reader.userId
}

/** `PrivateAreas` as the setting `app.private_reader` has it, which the policy `private_area` reads. */
function areasSetting(areas: PrivateAreas): string {
  return readerSetting(areas)
}

/** `ModelReader` as the setting `app.model` has it. */
const MODEL_READER = /^[a-z0-9-]{1,60}$/
function modelSetting(model: ModelReader | null): string {
  if (model === null) return ''
  if (!MODEL_READER.test(model)) throw new TypeError('db: not a model reader')
  return model
}

/** The files left out for a model as the setting `app.left_out` has them: nothing is left out of what a person reads. */
function leftOutSetting(fileIds: readonly string[], model: ModelReader | null): string {
  if (model === null) return ''
  for (const id of fileIds) assertUuid('leftOut', id)
  return fileIds.join(',')
}

/** True when the URL's user is a PostgreSQL superuser. Throws DbUnavailableError when the server cannot be reached. */
export async function isSuperuserUrl(url: string): Promise<boolean> {
  const probe = new SQL(url, { max: 1, connectionTimeout: 5, idleTimeout: 1 })
  try {
    const [row] = await probe`select rolsuper from pg_roles where rolname = current_user`
    return row?.rolsuper === true
  } catch (err) {
    throw mapDbError(err, 'connect')
  } finally {
    await probe.close().catch(() => {})
  }
}

export async function createDb(options: CreateDbOptions): Promise<Db> {
  const poolMax = options.poolMax ?? 20
  const statementTimeoutMs = options.statementTimeoutMs ?? 15_000
  const acquireTimeoutMs = options.acquireTimeoutMs ?? 5_000
  const silenceMs = options.silenceMs ?? statementTimeoutMs + ANSWER_GRACE_MS
  const letGoMs = options.letGoMs ?? STILL_MS
  const relaxed = options.env === 'development' || options.env === 'test'
  if (!options.systemUrl && !relaxed) throw new Error('DATABASE_SYSTEM_URL is required in staging and production')
  const systemUrl = options.systemUrl || options.url

  let appUrl = options.url
  if (relaxed && (await isSuperuserUrl(options.url))) {
    appUrl = withCredentials(options.url, { user: DEV_APP_ROLE, password: DEV_APP_PASSWORD })
  }

  const poolOptions = {
    max: poolMax, idleTimeout: options.idleSeconds ?? 30, connectionTimeout: 5, maxLifetime: 1800,
    // for a question that is asked alone; a transaction sets its own
    connection: { ...OWN_SETTINGS, statement_timeout: statementTimeoutMs },
  }
  const observer = options.observer
  const appPool = new ReplaceablePool(appUrl, poolOptions, (why) => observer?.onPoolReplaced?.('app', why))
  const systemPool = new ReplaceablePool(systemUrl, poolOptions, (why) => observer?.onPoolReplaced?.('system', why))
  const pingPool = new ReplaceablePool(appUrl, { max: 1, idleTimeout: 60, connectionTimeout: 2 }, (why) => observer?.onPoolReplaced?.('ping', why))
  ReplaceablePool.together(appPool, systemPool, pingPool)
  const listener = createListener(appUrl, { ...options.listenCheck, onReplaced: () => observer?.onPoolReplaced?.('listen', 'silent') })
  const appGate = new PoolGate(poolMax, acquireTimeoutMs, (inUse, waiting) => observer?.onPool?.('app', inUse, waiting), undefined, true)
  const systemGate = new PoolGate(poolMax, acquireTimeoutMs, (inUse, waiting) => observer?.onPool?.('system', inUse, waiting), undefined, true)
  let closed = false

  const plans = new KeptPlans()
  /** Watches the statements that run with a kept plan: after one that took far too long the next ones of the transaction are planned anew. */
  const watchPlans = (raw: SQL, watch: QueryWatch): QueryObserver => ({
    onQuery(name, ms, failed) {
      observer?.onQuery?.(name, ms, failed)
      if (!plans.took(ms)) return
      observer?.onPlansAnew?.(name, ms)
      if (failed) return
      watch.asked()
      const isSet = () => watch.answered()
      // it goes out before what the transaction asks next; one that is over by then sets nothing
      raw`select set_config('plan_cache_mode', 'force_custom_plan', true)`.then(isSet, isSet)
    },
  })

  /** The server's number for the connection of a transaction: known with its first answer. */
  const connections = new WeakMap<SQL, number>()
  /** Whether the server of this transaction takes no changes (upkeep.ts). */
  const onlyReads = new WeakMap<SQL, Promise<boolean>>()
  /** Plans a statement for its values that answers late with its kept plan, and nothing else of the transaction. */
  const planOne = (raw: SQL, watch: QueryWatch): QueryPlans => {
    const set = (query: PromiseLike<unknown>) => {
      watch.asked()
      const isSet = () => watch.answered()
      // as a statement of the tag, so that they go out one after the other
      Promise.resolve(query).then(isSet, isSet)
    }
    // the connection answers one after the other: what waits for another one has begun when that one was answered
    let lastAnswer = 0
    return {
      asks(statement) {
        const isAnew = plans.isAnew(statement)
        if (isAnew) set(raw`select set_config('app.plans', current_setting('plan_cache_mode'), true), set_config('plan_cache_mode', 'force_custom_plan', true)`)
        const asked = performance.now()
        return {
          sent() {
            if (isAnew) set(raw`select set_config('plan_cache_mode', current_setting('app.plans'), true)`)
          },
          answered(statementName, failed) {
            const now = performance.now()
            const ms = now - Math.max(asked, lastAnswer)
            lastAnswer = now
            const keptMs = failed ? null : plans.answered(statement, { ms, wasAnew: isAnew, connection: connections.get(raw) })
            if (keptMs !== null) observer?.onPlanAnew?.(statementName, keptMs, ms)
          },
        }
      },
    }
  }

  const makeTx = (raw: SQL, name: string, watch: QueryWatch, isAlone = false): Tx => {
    const keeps = !isAlone && plans.keeps(name)
    const told = keeps ? watchPlans(raw, watch) : observer
    const one = keeps ? planOne(raw, watch) : undefined
    return noted(raw, {
      sql: createSqlTag(raw, name, told, watch, one),
      named: (n: string) => createSqlTag(raw, n, told, watch, one),
      fragment: createFragmentTag(raw),
    })
  }
  const noted = <T extends Tx>(raw: SQL, tx: T): T => {
    const only = onlyReads.get(raw)
    if (only) noteOnlyReads(tx, only)
    return tx
  }

  interface OrgTxAs {
    reader?: FileReader
    areasOf?: string
    model?: ModelReader | null
    leftOut?: readonly string[]
    privateAreas?: PrivateAreas
    /** KNW-3: what of the private areas a change of the reader or the model leaves: `never` none, `chat` a model's too, else only a person's. */
    privateRule?: 'never' | 'chat' | 'person'
  }

  const orgTx = (raw: SQL, name: string, watch: SilenceWatch, orgId: string, { reader, areasOf, model = null, leftOut = [], privateAreas = 'nobody', privateRule = 'never' }: OrgTxAs = {}): OrgTx => {
    let current = reader ?? 'nobody'
    let currentlyFor = model
    let areas = privateAreas
    const setAreas = async (next: PrivateAreas) => {
      if (areasSetting(next) !== areasSetting(areas)) await watch.ask(raw`select set_config('app.private_reader', ${areasSetting(next)}, true)`)
      areas = next
    }
    // `nobody` that was named stays: a service token's transaction opens no file for the person who made the token
    let held = reader === 'nobody'
    const readAs = async (next: FileReader) => {
      await watch.ask(raw`select set_config('app.file_reader', ${readerSetting(next)}, true)`)
      current = next
    }
    return noted(raw, {
      ...makeTx(raw, name, watch),
      orgId,
      ...(areasOf === undefined ? {} : { areasOf }),
      leftOut,
      get fileReader() {
        return current
      },
      async readFilesAs(named, fn) {
        const before = current
        const wasHeld = held
        const next = held && typeof named === 'object' ? 'nobody' : named
        const isSame = readerSetting(next) === readerSetting(before)
        const areasBefore = areas
        if (!isSame) await readAs(next)
        // KNW-3: a person's files come with their own private area, `nobody`'s with none; the platform's leave it as it is
        if (next === 'nobody') await setAreas('nobody')
        else if (typeof next === 'object') await setAreas(privateRule === 'never' || (privateRule === 'person' && currentlyFor !== null) ? 'nobody' : next)
        held ||= named === 'nobody'
        try {
          return await fn()
        } finally {
          held = wasHeld
          current = before
          // refused only in a transaction that failed: nothing is read in it any more, and a rolled back savepoint has the old setting
          if (!isSame) await readAs(before).catch(() => {})
          await setAreas(areasBefore).catch(() => {})
          areas = areasBefore
        }
      },
      get model() {
        return currentlyFor
      },
      async readForModel(next, fn) {
        const before = currentlyFor
        const areasBefore = areas
        if (next === before) return fn()
        const readFor = async (to: ModelReader | null) => {
          await watch.ask(raw`select set_config('app.model', ${modelSetting(to)}, true), set_config('app.left_out', ${leftOutSetting(leftOut, to)}, true)`)
          currentlyFor = to
        }
        await readFor(next)
        // KNW-3: a model gets no private area, but in a chat of its person
        if (next !== null && privateRule !== 'chat') await setAreas('nobody')
        try {
          return await fn()
        } finally {
          currentlyFor = before
          // as `readFilesAs`
          await readFor(before).catch(() => {})
          await setAreas(areasBefore).catch(() => {})
          areas = areasBefore
        }
      },
      get privateAreas() {
        return areas
      },
      async openPrivateAreas(fn) {
        const before = areas
        await setAreas('platform')
        try {
          return await fn()
        } finally {
          await setAreas(before).catch(() => {})
          areas = before
        }
      },
    } satisfies OrgTx)
  }

  interface RunAs {
    orgId?: string
    userId?: string
    reader?: FileReader
    /** SGN-7: whose parts of a project the transaction keeps to, where `userId` does not say it (`app.reader_id`). */
    partsOf?: string
    /** SRC-15: the model that gets what the transaction reads (`app.model`). */
    model?: ModelReader | null
    /** TRC-9: the files that it does not get (`app.left_out`). */
    leftOut?: readonly string[]
    /** KNW-3: whose private areas it sees (`app.private_reader`). */
    privateAreas?: PrivateAreas
    guest?: { orgId: string; userId: string }
    isServiceToken?: boolean
    /** CTL-5: whose repositories it sees (`app.repository_reader`); null: every one. */
    repositories?: RepositoryReader | null
    silentMs?: number
  }

  async function runOnce<T>(pool: ReplaceablePool, gate: PoolGate, name: string, { orgId = '', userId = '', reader = 'nobody', partsOf = '', model = null, leftOut = [], privateAreas = 'nobody', guest, isServiceToken, repositories, silentMs }: RunAs, fn: (raw: SQL, watch: SilenceWatch) => Promise<T>): Promise<T> {
    if (closed) throw new DbClosedError(name)
    if (!QUERY_NAME.test(name)) throw new TypeError(`db: transaction name must match ${QUERY_NAME}`)
    const release = await gate.acquire(name, orgId, openTransaction() !== null)
    let committing = false
    try {
      const box = await orSilent(pool, silenceMs, name, async (sql, watch) => {
        // BEGIN (and the connection it may need first) is a question too, and so is COMMIT or ROLLBACK
        watch.asked()
        // Boxed: Bun's begin() treats an array returned by the callback as queries to await and rebuilds it, which
        // would drop a result's `count`.
        return (await sql.begin(async (raw) => {
          watch.answered()
          try {
            // it goes out with the first question of `fn`, which PostgreSQL answers after it: one way there and back less. If it fails, so does what follows
            const isSet = watch.ask(raw`select pg_backend_pid() as connection, current_setting('transaction_read_only') = 'on' as "onlyReads", set_config('app.org_id', ${orgId}, true), set_config('app.user_id', ${userId}, true), set_config('app.file_reader', ${readerSetting(reader)}, true), set_config('app.reader_id', ${partsOf}, true), set_config('app.model', ${modelSetting(model)}, true), set_config('app.left_out', ${leftOutSetting(leftOut, model)}, true), set_config('app.private_reader', ${areasSetting(privateAreas)}, true), set_config('app.own_roles', ${ownRolesSetting([orgId, guest?.orgId])}, true), set_config('statement_timeout', ${String(statementTimeoutMs)}, true), set_config('jit', 'off', true), set_config('plan_cache_mode', ${plans.modeOf(name)}, true),
              case when current_setting('app.lets_go', true) is distinct from ${String(letGoMs)} then concat(${letGoPart(raw, letGoMs)}, set_config('app.lets_go', ${String(letGoMs)}, false)) end`)
            isSet.then((rows) => connections.set(raw, (rows as Array<{ connection: number }>)[0]!.connection), () => {})
            onlyReads.set(raw, isSet.then((rows) => (rows as Array<{ onlyReads: boolean }>)[0]!.onlyReads, () => false))
            let value: T
            try {
              if (guest) await watch.ask(raw`select set_config('app.guest_org_id', ${guest.orgId}, true), set_config('app.guest_user_id', ${guest.userId}, true)`)
              if (isServiceToken) await watch.ask(raw`select set_config('app.service_token', 'on', true)`)
              if (repositories) await watch.ask(raw`select set_config('app.repository_reader', ${repositories.userId}, true), set_config('app.repository_since', ${repositories.since.toISOString()}, true)`)
              if (silentMs) await watch.ask(staySilent(raw, silentMs))
              value = await inTransaction(name, () => fn(raw, watch))
            } finally {
              await isSet
            }
            committing = true
            return { value }
          } finally {
            watch.asked()
          }
        })) as { value: T }
      })
      return box.value
    } catch (err) {
      const mapped = mapDbError(err, name)
      if (committing && mapped instanceof DbUnavailableError && mapped.reason === 'connection') mapped.maybeDone = true
      throw mapped
    } finally {
      release()
    }
  }

  /** One question without a transaction around it (`SystemTxOptions.isOneQuestion`). */
  async function askOne<T>(pool: ReplaceablePool, gate: PoolGate, name: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
    if (closed) throw new DbClosedError(name)
    const release = await gate.acquire(name, '', openTransaction() !== null)
    let isAsked = false
    try {
      const box = await orSilent(pool, silenceMs, name, async (sql, watch) => {
        const once: QueryWatch = {
          asked() {
            if (isAsked) throw new TypeError(`db: ${name} asks one question, not two`)
            isAsked = true
            watch.asked()
          },
          answered: () => watch.answered(),
        }
        return { value: await fn(makeTx(sql, name, once, true)) }
      })
      return box.value
    } catch (err) {
      throw mapDbError(err, name)
    } finally {
      release()
    }
  }

  const run = <T>(pool: ReplaceablePool, gate: PoolGate, name: string, as: RunAs, fn: (raw: SQL, watch: SilenceWatch) => Promise<T>): Promise<T> => asPatientAsAsked(() => runOnce(pool, gate, name, as, fn))

  const db: DbWithInternals = {
    withOrg(orgId, fn, opts = {}) {
      assertUuid('orgId', orgId)
      if (opts.userId !== undefined) assertUuid('userId', opts.userId)
      const name = opts.name ?? 'tx'
      const files = opts.files ?? (opts.userId ? { userId: opts.userId } : undefined)
      const reader = currentReader()
      const model = currentModel()
      const leftOut = currentlyLeftOut()
      const person = opts.userId ?? reader?.userId
      const areas = person !== undefined && opts.isServiceToken !== true && (opts.areas ?? (reader?.areas === true && reader.userId === person))
      // KNW-3: the private area of whom the transaction reads for, and of nobody where a model or anybody else gets it
      const chat = currentPrivateArea()
      const privateRule = opts.isServiceToken === true || opts.privateAreas === 'nobody' || chat === false || (model !== null && chat !== true) ? 'never' : chat === true ? 'chat' : 'person'
      const areaOf = typeof files === 'object' ? files.userId : files === 'nobody' ? undefined : person
      const ofEveryone = opts.privateAreas === 'platform' || (privateRule !== 'never' && (files === 'platform' || (chat === 'platform' && person === undefined && files === undefined)))
      const privateAreas = ofEveryone ? 'platform' : privateRule === 'never' || areaOf === undefined ? 'nobody' : { userId: areaOf }
      return run(
        appPool,
        appGate,
        name,
        { orgId, userId: opts.userId, reader: files, partsOf: opts.userId === undefined ? reader?.userId : undefined, model, leftOut, privateAreas, isServiceToken: opts.isServiceToken, repositories: currentRepositoryReader(), silentMs: opts.silentMs },
        (raw, watch) => fn(orgTx(raw, name, watch, orgId, { reader: files, areasOf: areas ? person : undefined, model, leftOut, privateAreas, privateRule })),
      )
    },
    withGuest(orgId, userId, fn, opts: TxOptions = {}) {
      assertUuid('orgId', orgId)
      assertUuid('userId', userId)
      const name = opts.name ?? 'tx'
      return run(appPool, appGate, name, { guest: { orgId, userId }, silentMs: opts.silentMs }, (raw, watch) => fn(Object.assign(orgTx(raw, name, watch, orgId, { reader: 'nobody' }), { guestUserId: userId })))
    },
    withUser(userId, fn, opts: TxOptions = {}) {
      assertUuid('userId', userId)
      const name = opts.name ?? 'tx'
      return run(appPool, appGate, name, { userId, silentMs: opts.silentMs }, (raw, watch) => fn(makeTx(raw, name, watch)))
    },
    system(task: SystemTask, fn, opts: SystemTxOptions = {}) {
      if (!(SYSTEM_TASKS as readonly string[]).includes(task)) throw new TypeError(`db: unknown system task ${JSON.stringify(task)}`)
      observer?.onSystemAccess?.(task)
      const name = opts.name ?? `system.${task}`
      if (opts.isOneQuestion) return asPatientAsAsked(() => askOne(systemPool, systemGate, name, fn))
      return run(systemPool, systemGate, name, { reader: 'platform', privateAreas: 'platform', silentMs: opts.silentMs }, (raw, watch) => fn(makeTx(raw, name, watch)))
    },
    async notify(channel, payload) {
      if (!NOTIFY_CHANNEL.test(channel)) throw new TypeError(`db: notify channel must match ${NOTIFY_CHANNEL}`)
      await run(appPool, appGate, 'notify', {}, (raw, watch) => watch.ask(raw`select pg_notify(${channel}, ${payload})`))
    },
    async listen(channel, onPayload, opts: ListenOptions = {}) {
      if (!NOTIFY_CHANNEL.test(channel)) throw new TypeError(`db: listen channel must match ${NOTIFY_CHANNEL}`)
      try {
        return await listener.listen(channel, onPayload, opts.onListen)
      } catch (err) {
        throw mapDbError(err, 'listen')
      }
    },
    async ping() {
      try {
        await askWhetherThere(pingPool, PING_SILENCE_MS, 'ping')
      } catch (err) {
        throw mapDbError(err, 'ping')
      }
    },
    async close() {
      if (closed) return
      closed = true
      await Promise.allSettled([listener.close(), appPool.close(2), systemPool.close(2), pingPool.close(1)])
    },
    [INTERNAL]: {
      env: options.env,
      appTx: (name, fn) => run(appPool, appGate, name, {}, (raw, watch) => fn(makeTx(raw, name, watch))),
      appOne: (name, fn) => asPatientAsAsked(() => askOne(appPool, appGate, name, fn)),
    },
  }
  return db
}
