/** The database belongs to the customer, whose administrator has set its server in their own way: the store reads and writes the same on it. */
import { SQL } from 'bun'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import * as store from '../index.ts'
import { sqlOf } from '../internal.ts'
import { createTestStore, type TestStore } from '../testing/index.ts'

const SETTINGS: Record<string, string> = {
  // the form of bytes before PostgreSQL 9.0, which old programs still ask for. Bun does not read it
  bytea_output: 'escape',
  datestyle: 'German, DMY',
  intervalstyle: 'sql_standard',
  timezone: 'Asia/Kathmandu',
  extra_float_digits: '0',
  // the form of texts before PostgreSQL 9.1, in which a backslash in a query means something. PostgreSQL 19 has it no more
  standard_conforming_strings: 'off',
  default_transaction_isolation: 'repeatable read',
  // for speed: the server confirms first, and writes to its disk a moment later
  synchronous_commit: 'off',
}

let t: TestStore
let customers: store.Store
beforeAll(async () => {
  t = await createTestStore()
  const owner = new SQL(t.ownerUrl, { max: 1 })
  try {
    const [server] = (await owner`select current_setting('server_version_num')::int / 10000 as major`) as Array<{ major: number }>
    if (server!.major >= 19) delete SETTINGS.standard_conforming_strings
    for (const [name, value] of Object.entries(SETTINGS)) await owner.unsafe(`do $$ begin execute format('alter database %I set ${name} = %L', current_database(), '${value}'); end $$`)
  } finally {
    await owner.close()
  }
  // they hold for connections that are made from here on
  customers = await store.openStore({ url: t.ownerUrl, objects: t.store.objects, allowOwner: true })
  await customers.asAdministrator((tx) => store.putPerson(tx, { id: 'ada', issuer: 'https://id.example.com', subject: 'ada', email: 'ada@example.com', name: 'Ada', at: AT }))
  await customers.inArea('finance', (tx) => store.putConnection(tx, { name: 'mail', kind: 'http', settings: {}, by: 'ada', at: AT }))
})
afterAll(async () => {
  await customers?.close()
  await t?.drop()
})

const AT = new Date('2027-03-28T01:30:00.123Z')
/** Every byte there is: the old form writes some as they are and others with a backslash. */
const BYTES = Uint8Array.from({ length: 256 }, (_, i) => i)
const access = (keyId: string, at = AT) => ({ connection: 'mail', personId: 'ada', sealed: { ciphertext: BYTES, keyId }, at })

test('the settings are there, and a program without the store sees them', async () => {
  const other = new SQL(t.ownerUrl, { max: 1 })
  try {
    const [row] = (await other`select (select json_object_agg(lower(name), setting) from pg_settings where lower(name) = any(string_to_array(${Object.keys(SETTINGS).join(',')}, ',')))::text as settings`) as Array<{ settings: string }>
    // Bun asks for its own form of dates by itself
    expect(JSON.parse(row!.settings)).toEqual({ ...SETTINGS, datestyle: expect.stringMatching(/^ISO/) })
  } finally {
    await other.close()
  }
})

test('bytes and times come back as they were written', async () => {
  await customers.inArea('finance', (tx) => store.putPersonAccess(tx, access('key-1')))
  const read = { connection: 'mail', personId: 'ada', state: 'ready', sealed: { ciphertext: BYTES, keyId: 'key-1' }, connectedAt: AT, changedAt: AT }
  expect(await customers.inArea('finance', (tx) => store.getPersonAccess(tx, 'mail', 'ada'))).toEqual(read as store.PersonAccessRow)
  // and as a store on a server without such settings reads them
  expect(await t.store.inArea('finance', (tx) => store.getPersonAccess(tx, 'mail', 'ada'))).toEqual(read as store.PersonAccessRow)
})

test('a server in a container with too little shared memory for the helpers of a large question is asked without helpers from then on', async () => {
  const fresh = await store.openStore({ url: t.ownerUrl, objects: t.store.objects, allowOwner: true, connections: 2 })
  const helpers = () => fresh.inArea('finance', async (tx) => ((await sqlOf(tx)`select current_setting('max_parallel_workers_per_gather') as most`) as Array<{ most: string }>)[0]!.most)
  try {
    expect(await helpers()).toBe('2')
    const large = fresh.inArea('finance', (tx) => sqlOf(tx)`select pg_temp.never_there()`.then(null, () => {
      throw Object.assign(new Error('could not resize shared memory segment "/PostgreSQL.1465700236" to 2097152 bytes: No space left on device'), { errno: '53100', code: 'ERR_POSTGRES_SERVER_ERROR' })
    }))
    // not "its disk is full": whoever made room there would wait for ever
    expect(await large.then(null, (err: store.StoreError) => [err.code, err.message])).toEqual(['busy', 'The database server has too little shared memory, /dev/shm, for the helpers of a question (area). Nothing was written.'])
    expect(await Promise.all([helpers(), helpers(), helpers()])).toEqual(['0', '0', '0'])
  } finally {
    await fresh.close()
  }
})

test('so do they when the first work on a new connection failed', async () => {
  const fresh = await store.openStore({ url: t.ownerUrl, objects: t.store.objects, allowOwner: true, connections: 1 })
  try {
    const failed = fresh.inArea('finance', async (tx) => {
      await store.putPersonAccess(tx, access('key-of-the-failed-one'))
      throw new Error('stopped')
    })
    expect(await failed.then(() => null, (err: Error) => err.message)).toBe('stopped')
    // the rights of the program too: its owner may do everything
    for (const keyId of ['key-1', 'key-2']) {
      await fresh.inArea('finance', (tx) => store.putPersonAccess(tx, access(keyId)))
      expect(await fresh.inArea('finance', (tx) => store.getPersonAccess(tx, 'mail', 'ada'))).toMatchObject({ sealed: { ciphertext: BYTES, keyId }, connectedAt: AT })
      expect(await fresh.inArea('sales', (tx) => store.getPersonAccess(tx, 'mail', 'ada'))).toBeNull()
    }
  } finally {
    await fresh.close()
  }
})

test('a query with a backslash means the same: whoever changes a key finds what is encrypted with each, also the keys of the cases', async () => {
  await customers.inArea('finance', (tx) => store.putPersonAccess(tx, access('key-1')))
  const owner = new SQL(t.ownerUrl, { max: 1 })
  await owner`insert into cases (area_id, id, package, workflow, run_id, key, data_key, created_at, key_until) select 'finance', 'case-1', 'refunds', 'refund', 'run-1', 'case-1', convert_to('key-1', 'UTF8') || decode('00ff', 'hex'), now(), now()`
  await owner.close()
  expect(await customers.inArea('finance', (tx) => store.countKeyUses(tx))).toEqual([{ keyId: 'key-1', use: 'account', count: 1 }, { keyId: 'key-1', use: 'case', count: 1 }])
  expect(await customers.inArea('finance', (tx) => store.findCaseWithKey(tx, 'key-1'))).toMatchObject({ caseId: 'case-1' })
  expect(await customers.inArea('finance', (tx) => store.takeCaseKeys(tx, { keys: ['key-1'], limit: 10, after: '' }))).toMatchObject([{ caseId: 'case-1' }])
})

test('a program starts: bytes of a query without a value of its own, which the server sends as a text', async () => {
  const salts = await customers.asAdministrator((tx) => store.putReceivers(tx, ['record', 'traces'], AT))
  expect([...salts.keys()].sort()).toEqual(['record', 'traces'])
  for (const { salt } of salts.values()) expect(salt).toHaveLength(32)
  // the next start reads the same
  expect(await customers.asAdministrator((tx) => store.putReceivers(tx, ['record', 'traces'], AT))).toEqual(salts)
})

test('what is confirmed is on the disk, so that a crash of the server forgets no action that has left', async () => {
  const owner = new SQL(t.ownerUrl, { max: 1 })
  const inside = async (setting: string): Promise<string> => {
    await owner.unsafe(`do $$ begin execute format('alter database %I set synchronous_commit = ${setting}', current_database()); end $$`)
    const fresh = await store.openStore({ url: t.ownerUrl, objects: t.store.objects, allowOwner: true })
    try {
      await fresh.inArea('finance', (tx) => store.putPersonAccess(tx, access('key-1')))
      return ((await owner`select waits from seen_by_commit`) as Array<{ waits: string }>)[0]!.waits
    } finally {
      await fresh.close()
    }
  }
  try {
    await owner.unsafe(`
      create table seen_by_commit (waits text not null);
      insert into seen_by_commit values ('nobody wrote');
      create function note_commit() returns trigger language plpgsql security definer as $$ begin update seen_by_commit set waits = current_setting('synchronous_commit'); return null; end $$;
      create trigger note_commit after insert or update on person_access for each statement execute function note_commit()`)
    // a customer who waits for a second machine as well goes on doing so
    expect([await inside('off'), await inside('on'), await inside('remote_apply'), await inside('local')]).toEqual(['on', 'on', 'remote_apply', 'local'])
  } finally {
    await owner.unsafe(`drop trigger note_commit on person_access; drop function note_commit; drop table seen_by_commit; do $$ begin execute format('alter database %I set synchronous_commit = off', current_database()); end $$`)
    await owner.close()
  }
})

test('whoever waited for a row reads what the one before wrote, and does not fail', async () => {
  await customers.inArea('finance', (tx) => store.putPersonAccess(tx, access('key-1')))
  const isHeld = Promise.withResolvers<void>()
  const mayEnd = Promise.withResolvers<void>()
  const first = customers.inArea('finance', async (tx) => {
    await store.getPersonAccess(tx, 'mail', 'ada', { hold: true })
    isHeld.resolve()
    await mayEnd.promise
    await store.changePersonAccess(tx, 'mail', 'ada', { sealed: { ciphertext: BYTES, keyId: 'key-2' } }, AT)
  })
  await isHeld.promise
  const second = customers.inArea('finance', (tx) => store.getPersonAccess(tx, 'mail', 'ada', { hold: true }))
  const looks = new SQL(t.ownerUrl, { max: 1 })
  try {
    // until it waits for the first one
    while (((await looks`select 1 from pg_locks where not granted and pid in (select pid from pg_stat_activity where datname = current_database())`) as unknown[]).length === 0) await Bun.sleep(5)
  } finally {
    mayEnd.resolve()
    await looks.close()
  }
  await first
  expect((await second)?.sealed?.keyId).toBe('key-2')
})

test('while the database changes over, the machine that takes no changes any more counts as away, and reads go on', async () => {
  const turn = async (to: 'on' | 'off') => {
    const owner = new SQL(t.ownerUrl, { max: 1 })
    try {
      await owner.begin(async (tx) => {
        await tx`set transaction read write`
        await tx.unsafe(`do $$ begin execute format('alter database %I set default_transaction_read_only = ${to}', current_database()); end $$`)
      })
      // it holds for new connections. Those that lead to the machine of before stay there, and nobody ends them
      if (to === 'on') await owner`select pg_terminate_backend(pid) from pg_stat_activity where datname = current_database() and pid <> pg_backend_pid()`
    } finally {
      await owner.close()
    }
  }
  /** The first questions after `turn` still hear that their connection was cut. */
  const afterTheCut = async <T>(ask: () => Promise<T>): Promise<T> => {
    for (;;) {
      try {
        return await ask()
      } catch (err) {
        if (!(err instanceof store.StoreError) || !err.message.includes('does not answer')) throw err
        await Bun.sleep(5)
      }
    }
  }
  const write = () => customers.inArea('finance', (tx) => store.putPersonAccess(tx, access('key-3')))
  const keyOf = async () => (await customers.inArea('finance', (tx) => store.getPersonAccess(tx, 'mail', 'ada')))?.sealed?.keyId
  const before = await keyOf()
  await turn('on')
  try {
    const refused = await afterTheCut(write).then(() => 'written', (err: unknown) => err)
    expect(refused).toMatchObject({ code: 'unreachable', message: 'The database takes no changes now (area).' })
    expect(store.isAway(refused)).toBe(true)
    expect(await afterTheCut(keyOf)).toBe(before)
  } finally {
    await turn('off')
  }
  // it leaves the machine of before by itself
  for (const began = performance.now(); ; await Bun.sleep(100)) {
    const problem = await write().then(() => null, (err: unknown) => err)
    if (problem === null) break
    expect(problem).toMatchObject({ code: 'unreachable' })
    expect(performance.now() - began).toBeLessThan(8_000)
  }
  expect(await keyOf()).toBe('key-3')
})
