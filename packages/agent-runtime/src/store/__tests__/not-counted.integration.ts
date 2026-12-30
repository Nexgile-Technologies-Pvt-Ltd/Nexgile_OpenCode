/**
 * PostgreSQL chooses how it reads a table by what it knows of it (#1979). After a move to a newer version, or while a table grows, it knows
 * nothing or something old, and reads all rows for one. What people wait for has to go on then too.
 */
import { SQL } from 'bun'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { type AreaTx, countTables, deleteOldNotices, isAnswering, letTurnsIn } from '../index.ts'
import { addHistory, readsInside } from '../testing/history.ts'
import { addTestRelease, createTestStore, type TestStore } from '../testing/index.ts'

const RUNS = 20_000

let t: TestStore
let owner: SQL
beforeAll(async () => {
  t = await createTestStore()
  owner = new SQL(t.ownerUrl, { max: 1 })
})
afterAll(async () => {
  await owner?.close()
  await t?.drop()
})

describe('the tables that nobody has counted', () => {
  const [me, other] = ['me', 'other'].map((name) => `nexgile_test_${name}_${crypto.randomUUID().slice(0, 8)}`) as [string, string]
  let login: string
  beforeAll(async () => {
    login = Object.assign(new URL(t.ownerUrl), { username: me, password: 'made-up-password' }).href
    for (const role of [me, other]) {
      await owner.unsafe(`create role ${role} login password 'made-up-password'; create schema ${role} authorization ${role}`)
      await owner.unsafe(`create table ${role}.large with (autovacuum_enabled = false) as select i, 'some words of a row' as words from generate_series(1, 20000) i; create table ${role}."Odd ""name" with (autovacuum_enabled = false) as select i, 'some words of a row' as words from generate_series(1, 20000) i; create table ${role}.small with (autovacuum_enabled = false) as select 1 as i`)
      await owner.unsafe(`alter table ${role}.large owner to ${role}; alter table ${role}.small owner to ${role}; alter table ${role}."Odd ""name" owner to ${role}`)
    }
  })
  afterAll(async () => {
    await owner.unsafe(`drop owned by ${me}, ${other}; drop role ${me}, ${other}`)
  })
  const rowsOf = async (role: string, table: string) => ((await owner`select reltuples::int as rows from pg_class where oid = to_regclass(${`${role}.${table}`})`) as [{ rows: number }])[0].rows

  test('are counted once, when they are large and belong to the login', async () => {
    expect(await rowsOf(me, 'large')).toBe(-1)
    expect(await countTables(login)).toEqual({ tables: 2, problem: null })
    expect(await Promise.all([rowsOf(me, '"Odd ""name"'), rowsOf(me, 'large'), rowsOf(me, 'small'), rowsOf(other, 'large')])).toEqual([20_000, 20_000, -1, -1])
    expect(await countTables(login)).toEqual({ tables: 0, problem: null })
  })

  test('stay as they are when the login is refused or the server is gone: that is said, and nothing fails', async () => {
    expect(await countTables(Object.assign(new URL(login), { username: `${me}_gone` }).href)).toEqual({ tables: 0, problem: expect.stringMatching(/login/) })
    expect(await countTables(Object.assign(new URL(login), { port: '1' }).href)).toEqual({ tables: 0, problem: expect.stringMatching(/does not answer|unreachable|refused/i) })
  })
})

describe('an area that got its first chats since PostgreSQL looked at the tables', () => {
  // the runs old-1 to old-20000, of which the last 200 are open and wait for the answer of a person
  beforeAll(async () => {
    const tables = (await owner`select relname as name from pg_class where relkind = 'r' and relnamespace = 'public'::regnamespace`) as { name: string }[]
    for (const { name } of tables) await owner.unsafe(`alter table public.${name} set (autovacuum_enabled = false)`)
    await addHistory(owner, { area: 'finance', release: await addTestRelease(t.store, 'finance'), runs: RUNS, waiting: 200 })
    // PostgreSQL knows of one chat with three messages in another area, and then come 5,000
    const addChats = (area: string, from: number, to: number) => owner.begin(async (sql) => {
      await sql`set local session_replication_role = replica`
      await sql`create temporary table old on commit drop as select id, case_id, release_id, ended_at, substr(id, 5)::int as i from runs where area_id = 'finance' and substr(id, 5)::int between ${from}::int and ${to}::int`
      await sql`insert into conversations (area_id, id, person_id, package, agent, case_id, first_run_id, release_id, release_since, title_by, state, begin_key, created_at, last_at, keep_ms, until)
        select ${area}, 'talk-' || i / 4, 'mia', 'refunds', 'refund-agent', case_id, id, release_id, now(), 'program', 'open', id, now(), now(), 1000, now() + interval '9 days' from old where i % 4 = 0 or i = 1`
      await sql`insert into conversation_turns (area_id, conversation_id, number, run_id, key, body, said, said_at, answered, answered_at)
        select ${area}, 'talk-' || i / 4, i % 4 + 1, id, id, 'body', 'said', now(), case when ended_at is not null then 'answered'::bytea end, ended_at from old`
    })
    await addChats('sales', 1, 3)
    await owner`analyze`
    await addChats('finance', 4, RUNS)
    await owner.begin(async (sql) => {
      await sql`set local session_replication_role = replica`
      // the program of one works, and nobody was asked
      await sql`update questions set state = 'answered', next_at = null, ended_at = now() where area_id = 'finance' and run_id = 'old-19996'`
      await sql`update starts set trigger_id = null, begun_at = null, given_at = null where area_id = 'finance' and run_id in ('old-19993', 'old-19997', 'old-19998')`
    })
  }, 120_000)
  /** PostgreSQL thinks that the area is empty, so it may read all messages once for each of the three that wait. But not each one with each other one: that is 400 million rows. */
  const answerOf = async <T>(work: (tx: AreaTx) => Promise<T>): Promise<T> => {
    const { answer, reads } = await readsInside(5 * RUNS, t.store, 'finance', work, { undo: true })
    expect(reads).toEqual({})
    return answer
  }

  test('says at once whether a chat is being answered', async () => {
    expect(await answerOf((tx) => isAnswering(tx, 'talk-4999'))).toBe(true)
    // it waits for a person
    expect(await answerOf((tx) => isAnswering(tx, 'talk-4998'))).toBe(false)
    expect(await answerOf((tx) => isAnswering(tx, 'talk-7'))).toBe(false)
  })

  test('lets the messages begin whose earlier ones are answered or wait for a person', async () => {
    expect(await answerOf((tx) => letTurnsIn(tx, { most: 10, now: new Date() }))).toEqual({ letIn: ['old-19993'], waiting: 2 })
  })

  test('cleans up the notices when PostgreSQL knows nothing, as after a move to a newer version, without holding each against all that is open', async () => {
    await owner`delete from pg_statistic where starelid in ('notices'::regclass, 'approvals'::regclass, 'questions'::regclass)`
    await owner`update pg_class set reltuples = -1, relpages = 0, relallvisible = 0 where oid in (select 'notices'::regclass::oid union all select indexrelid from pg_index where indrelid in ('approvals'::regclass, 'questions'::regclass))`
    await owner`update pg_class set reltuples = -1, relpages = 0, relallvisible = 0 where oid in ('approvals'::regclass, 'questions'::regclass)`
    // two for each run, but for the questions that are open
    expect(await answerOf((tx) => deleteOldNotices(tx, new Date()))).toBe(2 * RUNS - 199)
  })
})
