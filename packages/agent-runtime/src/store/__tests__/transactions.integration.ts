/**
 * How a transaction begins and ends. The database of a customer can be a millisecond or two away, and a case has a hundred transactions: so
 * nobody waits for the beginning of one, and nobody waits for its end when it only read. What that must not change is tested here.
 */
import { Glob, SQL } from 'bun'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { startTcpProxy, type TcpProxy } from '@nexgile/db/src/testing.ts'
import { withCredentials } from '@nexgile/db/src/url.ts'
import { appendRunEvent, getConnection, getRun, holdRun, listOpenStops, migrateStore, openStore, PROGRAM_ROLE, putConnection, putPerson, StoreError, type AreaTx, type Store } from '../index.ts'
import { sqlOf } from '../internal.ts'
import { onlyReads } from '../open.ts'
import { addTestRun, createTestStore, type TestStore } from '../testing/index.ts'

const AT = new Date('2027-01-28T01:30:00.123Z')
let t: TestStore
let owner: SQL
let proxy: TcpProxy
let far: Store
let runId: string
beforeAll(async () => {
  t = await createTestStore()
  owner = new SQL(t.ownerUrl, { max: 2 })
  await t.store.asAdministrator((tx) => putPerson(tx, { id: 'ada', issuer: 'https://id.example.com', subject: 'ada', email: null, name: 'Ada', at: AT }))
  runId = await addTestRun(t.store, 'finance')
  const { hostname, port } = new URL(t.ownerUrl)
  proxy = startTcpProxy({ host: hostname, port: Number(port || 5432) })
  far = await openStore({ url: through(t.ownerUrl), objects: t.store.objects, allowOwner: true, connections: 1 })
})
afterAll(async () => {
  await far?.close()
  proxy?.stop()
  await owner?.close()
  await t?.drop()
})

const through = (url: string): string => Object.assign(new URL(url), { hostname: '127.0.0.1', port: String(proxy.port) }).href
const inFinance = <T>(work: (tx: AreaTx) => Promise<T>, store = far): Promise<T> => store.inArea('finance', work)
const put = (tx: AreaTx, name: string) => putConnection(tx, { name, kind: 'http', settings: {}, by: 'ada', at: AT })
const isThere = async (name: string) => (await inFinance((tx) => getConnection(tx, name), t.store)) !== null
const problemOf = (work: Promise<unknown>): Promise<unknown> => work.then(() => null, (err: unknown) => (err instanceof StoreError ? err.code : err))
/** The trips of `work`, when the server knows its statements already. */
async function tripsOf(work: () => Promise<unknown>): Promise<number> {
  for (let i = 0; i < 3; i++) await work()
  await Bun.sleep(50)
  const before = proxy.trips
  await work()
  await Bun.sleep(50)
  return proxy.trips - before
}

test('nobody waits for the beginning, and who only reads does not wait for the end', async () => {
  // the end of it is on its way after the answer
  expect(await tripsOf(() => inFinance((tx) => getRun(tx, runId)))).toBe(2)
  expect(await tripsOf(() => inFinance((tx) => Promise.all([getRun(tx, runId), getConnection(tx, 'a'), listOpenStops(tx)])))).toBe(2)
  expect(await tripsOf(() => inFinance((tx) => put(tx, 'trips')))).toBe(2)
  let n = 0
  const event = () => ({ at: AT, type: 'run.started', v: 1, actor: { kind: 'system' } as const, releaseDigest: 'a'.repeat(64), digest: 'b'.repeat(64) })
  expect(await tripsOf(() => inFinance((tx) => appendRunEvent(tx, runId, `trip-${n++}`, event)))).toBe(3)
})

test('the first statement on a new connection has the rights of the program, the area and the settings', async () => {
  for (let i = 0; i < 5; i++) {
    const fresh = await openStore({ url: through(t.ownerUrl), objects: t.store.objects, allowOwner: true, connections: 1, statementTimeoutMs: 12_345 })
    try {
      const [first] = await inFinance((tx) => sqlOf(tx)`
        select current_user::text as role, current_setting('agent_runtime.area_id') as area, current_setting('statement_timeout') as timeout, current_setting('idle_in_transaction_session_timeout') as lets_go`, fresh)
      expect({ ...first }).toEqual({ role: PROGRAM_ROLE, area: 'finance', timeout: '12345ms', lets_go: '30s' })
    } finally {
      await fresh.close()
    }
  }
})

test('a beginning that fails is the reason that the caller hears, and not that the next statement was refused after it', async () => {
  const login = `t_begins_${crypto.randomUUID().slice(0, 8)}`
  await owner.unsafe(`create role ${login} login password 'program-password'`)
  try {
    const url = withCredentials(t.ownerUrl, { user: login, password: 'program-password' })
    await migrateStore({ url: t.ownerUrl, version: '1.0.0', programUrl: url })
    const program = await openStore({ url, objects: t.store.objects, connections: 1 })
    try {
      await owner.unsafe(`revoke ${PROGRAM_ROLE} from ${login}`)
      const err = (await inFinance((tx) => getRun(tx, runId), program).catch((e: unknown) => e)) as Error
      expect(String((err.cause as Error | undefined)?.message ?? err.message)).toContain('permission denied to set role')
      await owner.unsafe(`grant ${PROGRAM_ROLE} to ${login}`)
      expect((await inFinance((tx) => getRun(tx, runId), program))?.id).toBe(runId)
    } finally {
      await program.close()
    }
  } finally {
    await owner.unsafe(`drop owned by ${login}; drop role ${login}`)
  }
})

test('after a failure nothing of the transaction stays, and its connection is clean for the next one', async () => {
  const broken = (tx: AreaTx) => sqlOf(tx)`select 1 / ${0}::int`
  const work: Array<(tx: AreaTx) => Promise<unknown>> = [
    broken,
    async (tx) => { await put(tx, 'left'); await broken(tx) },
    // side by side: the one that failed is the reason, and those behind it were refused
    (tx) => Promise.all([put(tx, 'left'), broken(tx), put(tx, 'left-too')]),
    async (tx) => { await put(tx, 'left'); throw new Error('division by zero, says the caller') },
    // the caller does not wait for what they asked
    async (tx) => { void put(tx, 'left').catch(() => {}); throw new Error('division by zero, says the caller') },
  ]
  const session = async () => ((await inFinance((tx) => sqlOf(tx)`select pg_backend_pid() as pid`)) as Array<{ pid: number }>)[0]!.pid
  const before = await session()
  for (const one of work) {
    const err = (await inFinance(one).catch((e: unknown) => e)) as Error
    expect(String((err.cause as Error | undefined)?.message ?? err.message)).toContain('division by zero')
    // the only connection of this store
    expect((await inFinance((tx) => getRun(tx, runId)))?.id).toBe(runId)
    expect(await far.inArea('sales', (tx) => getRun(tx, runId))).toBeNull()
  }
  expect([await isThere('left'), await isThere('left-too')]).toEqual([false, false])
  // Bun closes a connection that comes back in the middle of a transaction. A new one costs far more trips than an end
  expect(await session()).toBe(before)
})

test('who goes on after a statement that failed hears that nothing was written', async () => {
  const goesOn = inFinance(async (tx) => {
    await put(tx, 'goes-on')
    await sqlOf(tx)`select 1 / ${0}::int`.catch(() => {})
    return 'all is well'
  })
  expect(await problemOf(goesOn)).toBe('refused')
  expect(await isThere('goes-on')).toBe(false)
  await inFinance((tx) => put(tx, 'afterwards'))
  expect(await isThere('afterwards')).toBe(true)
})

test('who wrote, or held a row, has the answer after the end: what was written is there, and the row is free', async () => {
  for (let i = 0; i < 100; i++) {
    await inFinance((tx) => put(tx, `written-${i}`))
    expect(((await owner`select from connections where name = ${`written-${i}`}`) as unknown[]).length).toBe(1)
    await inFinance((tx) => holdRun(tx, runId))
    await owner`select from runs where id = ${runId} for update nowait`
  }
})

test('the connection dies at the end: who read has the answer, who wrote hears that nobody knows, and the next one waits for a connection that works', async () => {
  const { hostname, port } = new URL(t.ownerUrl)
  const dying = startTcpProxy({ host: hostname, port: Number(port || 5432) })
  const url = Object.assign(new URL(t.ownerUrl), { hostname: '127.0.0.1', port: String(dying.port) }).href
  const one = await openStore({ url, objects: t.store.objects, allowOwner: true, connections: 1, statementTimeoutMs: 400, silenceMs: 600 })
  try {
    for (const lost of ['all', 'answers'] as const) {
      const began = performance.now()
      const read = await inFinance(async (tx) => {
        const row = await getRun(tx, runId)
        dying.silence(lost)
        return row!.id
      }, one)
      expect(read).toBe(runId)
      expect(performance.now() - began).toBeLessThan(400)
      // its connection is still taken: this one gets the next, when the first is given up
      expect((await inFinance((tx) => getRun(tx, runId), one))?.id).toBe(runId)
      expect(performance.now() - began).toBeGreaterThan(500)

      const wrote = inFinance(async (tx) => {
        await put(tx, `dying-${lost}`)
        dying.silence(lost)
      }, one)
      expect(await problemOf(wrote)).toBe('unreachable')
      // the end arrived there, or it did not
      expect(await isThere(`dying-${lost}`)).toBe(lost === 'answers')
    }
  } finally {
    await one.close()
    dying.stop()
  }
}, 20_000)

test('a hundred transactions at the same moment on few connections', async () => {
  const few = await openStore({ url: through(t.ownerUrl), objects: t.store.objects, allowOwner: true, connections: 3 })
  try {
    const answers = await Promise.all(Array.from({ length: 100 }, (_, i) => inFinance(async (tx) => (i % 3 === 0 ? (await put(tx, `many-${i}`), runId) : i % 3 === 1 ? (await getRun(tx, runId))!.id : Promise.reject(new Error('no'))), few).catch((e: Error) => e.message)))
    expect(answers).toEqual(Array.from({ length: 100 }, (_, i) => (i % 3 === 2 ? 'no' : runId)))
  } finally {
    await few.close()
  }
})

test('what changes a row, locks one or tells somebody something counts as writing, also as a part of a statement and through a function', async () => {
  const reads = (statement: TemplateStringsArray, ..._values: unknown[]) => onlyReads(statement)
  expect(reads`select updated_at, deleted_by from runs where id = ${1}`).toBe(true)
  expect(reads`with a as (select 1) select * from a`).toBe(true)
  expect(reads`select id from runs for no key update`).toBe(false)
  expect(reads`select id from runs for share of runs`).toBe(false)
  expect(reads`with a as (delete from runs returning id) select * from a`).toBe(false)
  expect(reads`insert into runs values (1)`).toBe(false)
  expect(reads`select forget_case(${'a'})`).toBe(false)
  expect(reads`select pg_try_advisory_xact_lock(1)`).toBe(false)

  // Each function that the store calls in any statement, and that the server does not know as one that only reads
  const folder = join(import.meta.dir, '..')
  // what stands behind a dot is a function of ours, such as `Math.random()`
  const words = new Set([...new Glob('*.ts').scanSync(folder)].flatMap((file) => [...readFileSync(join(folder, file), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/ .*/g, '').matchAll(/(?<![.\w])([a-z_]\w*)\s*\(/g)].map(([, name]) => name!)))
  const functions = (await owner`
    select distinct p.proname::text as name from pg_proc p where p.provolatile = 'v' and p.prokind in ('f', 'p') and p.prorettype <> 'trigger'::regtype and p.proname = any(string_to_array(${[...words].join(',')}, ','))`) as Array<{ name: string }>
  const strings = (text: string) => Object.assign([text], { raw: [text] }) as unknown as TemplateStringsArray
  const missing = functions.map(({ name }) => name).filter((name) => onlyReads(strings(`select ${name}()`)))
  // the time, chance, how many rows PostgreSQL expects (`explain`), the size of a table and a sample of its rows ("tablesample system") change nothing
  expect(missing.sort()).toEqual(['clock_timestamp', 'gen_random_uuid', 'guess_parts_with_words', 'pg_table_size', 'system'])
})
