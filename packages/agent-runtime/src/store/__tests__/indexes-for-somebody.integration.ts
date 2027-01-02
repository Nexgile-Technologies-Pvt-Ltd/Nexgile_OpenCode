/**
 * END-5 (#2215): an index that the login of the program can never use serves nobody, and nothing says so (packages/db/src/indexes-for-nobody.ts has the rule). Each of these indexes says
 * here who it is for, and the questions that find their rows by one are asked where many rows are.
 */
import { SQL } from 'bun'
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { indexesForNobody } from '@nexgile/db/src/indexes-for-nobody.ts'
import { addressesOfLeft, addressesOfPages, type AreaTx, listMemoriesAbout, listRoleTimes, listThings, noSuchAddressSince, startsThatMayBegin } from '../index.ts'
import { all, sqlOf } from '../internal.ts'
import { createTestStore, type TestStore } from '../testing/index.ts'

setDefaultTimeout(120_000)

const SOURCE = '00000000-0000-4000-8000-000000000001'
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

/** `by`: a function that asks as the owner of the tables, by name; or nobody by this column, and then what makes it small enough; or the order of a list. */
type For = { by: string } | { small: string } | { order: string }

const FOR: Record<string, For> = {
  agent_memories_subject_idx: { by: 'memories_with_subjects' },
  agent_memory_search_words_idx: { by: 'memory_with_words' },
  knowledge_source_nodes_title_idx: { by: 'pages_with_titles' },
  search_parts_words_idx: { by: 'parts_with_words' },

  action_attempts_forgotten_idx: { small: 'the actions of cases that were forgotten, once at the start of the program' },
  area_events_connection_idx: { small: 'what the record says about connections: the work of people' },
  area_events_role_idx: { small: 'what the record says about roles' },
  area_events_secret_idx: { small: 'what the record says about secrets' },
  area_events_setting_idx: { small: 'what the record says about settings' },
  memory_objections_subject_idx: { small: 'who has said that no agent may remember anything about them' },

  knowledge_things_order_idx: { order: 'the things of a knowledge base by name' },
  starts_place_idx: { order: 'the line of one start, by the places in it' },
}

describe('an index that the login of the program cannot use as it was meant', () => {
  test('says who it is for', async () => {
    const found = await indexesForNobody(owner)
    // One is missing in FOR: no question of the program finds anything by it. packages/db/src/indexes-for-nobody.ts says what to do.
    expect(found.map(({ index }) => index).sort()).toEqual(Object.keys(FOR).sort())
  })

  test('the function that it is for is there, asks as the owner and reads that table', async () => {
    const tables = new Map((await indexesForNobody(owner)).map(({ index, table }) => [index, table]))
    for (const [index, one] of Object.entries(FOR)) {
      if (!('by' in one)) continue
      const functions = (await owner`select prosrc as text from pg_proc where proname = ${one.by} and prosecdef and pronamespace = 'public'::regnamespace`) as Array<{ text: string }>
      expect({ index, reads: functions.some(({ text }) => text.includes(tables.get(index)!)) }).toEqual({ index, reads: true })
    }
  })
})

describe('where many rows are', () => {
  beforeAll(async () => {
    await owner.begin(async (sql) => {
      await sql`set local session_replication_role = replica` // the rows stand alone, without what they belong to
      await sql`insert into knowledge_source_nodes (area_id, source_id, node_id, kind, name, url, listing)
        select area, ${SOURCE}::uuid, 'n' || i, 'page', 'How to do ' || i, 'https://docs.example.test/' || area || '/' || i, ${SOURCE}::uuid from generate_series(1, 4000) i, (values ('finance'), ('sales')) a (area)`
      await sql`insert into agent_memories (area_id, id, package, agent, field, subject, changed_at)
        select area, area || '-m' || i, 'desk', 'writer', 'email', 'Person' || i || '@customer.test', now() from generate_series(1, 4000) i, (values ('finance'), ('sales')) a (area)`
      await sql`insert into knowledge_things (area_id, base_id, id, kind, name, key, loose, root_id, made_at) overriding system value
        select 'finance', 'handbook', i, 'part', 'Part ' || i, 'part ' || lpad(i::text, 5, '0'), 'part ' || i, case when i % 10 = 0 then i - 1 else i end, now() from generate_series(1, 4000) i`
      await sql`insert into search_documents (area_id, id, shelf_id, name, title, digest, parts, words) values ('finance', ${SOURCE}::uuid, ${SOURCE}::uuid, 'd', 'The parts', 'd', 1, 10)`
      await sql`insert into knowledge_facts (area_id, base_id, document_id, from_id, link, to_id, words, part, place, state, decided_by, decided_at, made_at)
        select 'finance', 'handbook', ${SOURCE}::uuid, i, 'built_into', i + 1, 'One is built into the other.', 1, 'p', 'approved', 'dana', now(), now() from generate_series(1, 3999) i`
      // 4,000 letters are out, and two came back: one to an address that there is not, and one whose mailbox was full
      await sql`insert into letters_out (area_id, attempt_id, case_id, run_id, package, workflow, connection, place, sent_at, prints, state, why, came_at, back_prints)
        select area, 'a' || i, 'c', 'r' || i, 'desk', 'answer', 'mail', 'p', now(), array['to' || i], case when i in (7, 8) then 'back' else 'out' end, case i when 7 then 'no_address' when 8 then 'full' end,
          case when i in (7, 8) then timestamptz '2026-01-07' end, case when i in (7, 8) then array['to' || i] else '{}' end from generate_series(1, 4000) i, (values ('finance')) a (area)`
      // 4,000 runs wait at one start, and every other one has a place of its own in the line, before all others
      await sql`insert into triggers (area_id, id, package, workflow, kind, created_at) values ('finance', 'desk.answer.mail', 'desk', 'answer', 'event', now())`
      await sql`insert into starts (area_id, run_id, trigger_id, asked_at, place_at) select 'finance', 'r' || lpad(i::text, 4, '0'), 'desk.answer.mail', timestamptz '2026-01-02' + i * interval '1 minute', case when i % 2 = 0 then timestamptz '2026-01-01' + i * interval '1 minute' end
        from generate_series(1, 4000) i`
      // 400 people got a role, lost it, got it again and left. The record of every tenth loss is from before it said since when they had the role
      await sql`insert into people (id, issuer, subject, name, email, created_at) select 'person' || i, 'https://login.example.test', 's' || i, 'Person ' || i, 'person' || i || '@example.test', now() from generate_series(1, 400) i`
      await sql`insert into area_events (area_id, number, at, type, v, actor_kind, actor_id, details, previous_digest, digest)
        select 'finance', n, timestamptz '2026-01-01' + n * interval '1 minute', case when step % 2 = 0 then 'role.given' else 'role.taken' end, 1, 'person', 'dana',
          jsonb_build_object('person', 'person' || i, 'role', 'builder', 'source', 'hand') || case when step % 2 = 0 then '{}' when i % 10 = 0 then '{}' else '{"since":"2026-01-01T00:00:00Z","givenBy":"dana"}'::jsonb end
            || case when step = 3 then '{"hasLeft":true}'::jsonb else '{}' end,
          case when n = 1 then null else repeat('a', 64) end, repeat('b', 64)
        from generate_series(0, 3) step, generate_series(1, 400) i, lateral (select step * 400 + i as n) x`
    })
    await owner`analyze`
  })

  /** What the program finds, and how often it read the index for it. */
  const ask = <T>(index: string, work: (tx: AreaTx) => Promise<T>, area = 'finance') =>
    t.store.inArea(area, async (tx) => {
      await sqlOf(tx)`select set_config('role', 'nexgile_agents', true)` // the tests have the login of the owner
      // a connection also counts what it has not told the others yet, of the transactions before
      const count = async () => all(await sqlOf(tx)<{ times: number }>`select pg_stat_get_xact_numscans(${index}::text::regclass)::int as times`)[0]!.times
      const before = await count()
      const found = await work(tx)
      return { found, times: (await count()) - before }
    })

  test('the addresses of linked pages are found by their titles, in the own area alone', async () => {
    const titles = ['HOW to do 7', 'How to do 77', 'How to do nothing']
    expect(await ask('knowledge_source_nodes_title_idx', (tx) => addressesOfPages(tx, SOURCE, titles))).toEqual({
      found: new Map([['HOW to do 7', 'https://docs.example.test/finance/7'], ['How to do 77', 'https://docs.example.test/finance/77']]), times: 3,
    })
    expect((await ask('knowledge_source_nodes_title_idx', (tx) => addressesOfPages(tx, SOURCE, titles), 'sales')).found.get('How to do 77')).toBe('https://docs.example.test/sales/77')
  })

  test('the memories about somebody are found by whom they are about', async () => {
    const about = (subject: string, anyCase: boolean) => ask('agent_memories_subject_idx', async (tx) => (await listMemoriesAbout(tx, [{ field: 'email', subject, anyCase }])).map(({ id }) => id))
    expect(await about('person77@customer.test', true)).toEqual({ found: ['finance-m77'], times: 1 })
    expect(await about('Person77@customer.test', false)).toEqual({ found: ['finance-m77'], times: 1 })
    expect((await about('person77@customer.test', false)).found).toEqual([])
  })

  test('whether a letter to an address came back before is known from those few, and not from all letters', async () => {
    const since = (print: string, area?: string) => ask('letters_out_no_address_idx', (tx) => noSuchAddressSince(tx, [print]), area)
    expect(await since('to7')).toEqual({ found: new Date('2026-01-07'), times: 1 })
    for (const print of ['to8', 'to9']) expect(await since(print)).toEqual({ found: null, times: 1 })
    expect((await since('to7', 'sales')).found).toBeNull()
  })

  test('the next ones in the line of a start are read from its beginning', async () => {
    expect(await ask('starts_place_idx', (tx) => startsThatMayBegin(tx, 'desk.answer.mail', { atOnce: 2, perHour: null, most: 2, now: new Date('2026-02-01'), closed: [] }))).toEqual({ found: { over: [], next: ['r0002', 'r0004'] }, times: 1 })
  })

  test('a page of the list of things reads no more than itself', async () => {
    const page = (after: { key: string; id: string } | null) =>
      ask('knowledge_things_order_idx', async (tx) => (await listThings(tx, { base: 'handbook', edition: 1, reader: null }, { find: null, kind: null, after, limit: 3 })).map(({ name, also }) => [name, also] as const))
    expect(await page(null)).toEqual({ found: [['Part 1', []], ['Part 2', []], ['Part 3', []]], times: 1 })
    // the tenth is another name of the ninth
    expect(await page({ key: 'part 00008', id: '8' })).toEqual({ found: [['Part 9', ['Part 10']], ['Part 11', []], ['Part 12', []]], times: 1 })
  })

  test('the record is read a few times for a question about everybody, and not once for each person', async () => {
    const read = <T>(work: (tx: AreaTx) => Promise<T>) =>
      t.store.inArea('finance', async (tx) => {
        const count = async () => all(await sqlOf(tx)<{ rows: number }>`select (pg_stat_get_xact_tuples_returned('area_events'::regclass) + pg_stat_get_xact_tuples_fetched('area_events'::regclass))::int as rows`)[0]!.rows
        const before = await count()
        const found = await work(tx)
        return { found, share: ((await count()) - before) / 1600 }
      })
    const times = await read((tx) => listRoleTimes(tx, { limit: 1000 }))
    expect(times.found.length).toBe(800)
    expect(times.share).toBeLessThan(6)
    // from before: since when they had it says the last time that it was given before
    const old = times.found.filter(({ personId }) => personId === 'person10')
    expect(old.map(({ since, until, end }) => [since?.toISOString(), until?.toISOString(), end])).toEqual([
      ['2026-01-01T13:30:00.000Z', '2026-01-01T20:10:00.000Z', 'left'],
      ['2026-01-01T00:10:00.000Z', '2026-01-01T06:50:00.000Z', 'taken'],
    ])
    expect((await read((tx) => listRoleTimes(tx, { personId: 'person10' }))).found).toEqual(old)

    const left = await read((tx) => addressesOfLeft(tx, Array.from({ length: 300 }, (_, i) => `person${i + 1}@example.test`)))
    expect(left.found.size).toBe(300)
    expect(left.share).toBeLessThan(3)
  })
})
