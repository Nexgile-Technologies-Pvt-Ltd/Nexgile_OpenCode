/**
 * After years, an area has many runs that are over and few that are not (#1570). What people and the clockwork look for among them costs the
 * same as in the first week: the newest that fit, those that changed since the last signed list, whoever hears next by email.
 */
import { SQL } from 'bun'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { type AreaTx, getAreaFiles, listApprovalsAlike, listInbox, listRunRecordEnds, listRuns, type RunFilter, type RunSearch, rightsToLookAt, searchRuns, takeNotices, takeOldRuns } from '../index.ts'
import { sqlOf } from '../internal.ts'
import { addHistory, readsInside } from '../testing/history.ts'
import { addTestRelease, createTestStore, type TestStore } from '../testing/index.ts'

const RUNS = 40_000
const WAITING = 300
const OPEN_APPROVALS = 1_500
/** Rows of one table, or entries of one index. Some read all that are open. */
const MOST = 2 * OPEN_APPROVALS
/** After five times, PostgreSQL can take one plan for all values from then on. */
const TIMES = 8

let t: TestStore
let owner: SQL
beforeAll(async () => {
  // one connection, so that it is the same one each time
  t = await createTestStore({ connections: 1 })
  owner = new SQL(t.ownerUrl, { max: 1 })
  await addHistory(owner, { area: 'finance', release: await addTestRelease(t.store, 'finance'), runs: RUNS, waiting: WAITING })
  await owner.begin(async (sql) => {
    await sql`set local session_replication_role = replica`
    // three failed long ago, some are about something of their own, and three have an event that is on no list yet
    await sql`update runs set state = 'failed' where id in ('old-7', 'old-8', 'old-9')`
    await sql`update runs set subject = 'Invoice ' || id, search_subject = 'invoice ' || id where id like 'old-%5'`
    await sql`update runs set listed_count = 3, to_list = true where id in ('old-5', 'old-600', 'old-39000')`
    // people were asked by the same rule, and have not said anything
    await sql`update approvals set state = 'open', rule = 'large', due_at = ends_at, next_at = ends_at, used_by = null, ended_at = null where id = any(array(select 'approval-old-' || i from generate_series(${RUNS - OPEN_APPROVALS + 1}::int, ${RUNS}::int) i))`
    await sql`update questions set due_at = ends_at where state = 'open'`
    await sql`insert into notices (area_id, id, person_id, about, about_id, kind, created_at, next_at)
      select 'finance', 'waits-' || person || '-' || i, person, 'approval', 'approval-' || i, 'asked', now(), now() from generate_series(1, 20) i cross join (values ('mia'), ('noah')) as people (person)`
  })
  await owner`vacuum analyze`
}, 60_000)
afterAll(async () => {
  await owner?.close()
  await t?.drop()
})

const inArea = <T>(work: (tx: AreaTx) => Promise<T>): Promise<T> => t.store.inArea('finance', work)
/** The answer, after the same question was asked often enough and read few rows each time. */
async function readsFew<T>(work: (tx: AreaTx) => Promise<T>): Promise<T> {
  for (let time = 1; ; time++) {
    const { answer, reads } = await readsInside(MOST, t.store, 'finance', work)
    expect({ time, reads }).toEqual({ time, reads: {} })
    if (time === TIMES) return answer
  }
}

describe('a page of runs', () => {
  test.each<[string, RunFilter, number]>([
    ['the newest', {}, 50],
    ['those that wait', { states: ['waiting'] }, 50],
    ['in a state that none is in', { states: ['paused'] }, 0],
    ['of a workflow, in a state that none is in', { states: ['queued', 'paused'], package: 'refunds', workflow: 'refund' }, 0],
    ['that failed, three long ago', { states: ['failed'] }, 3],
    ['of a workflow, that failed', { states: ['failed'], package: 'refunds', workflow: 'refund' }, 3],
    ['that did not end well, of a package', { states: ['failed', 'canceled', 'overdue'], package: 'refunds' }, 3],
    ['of a workflow that none is of', { package: 'refunds', workflow: 'other' }, 0],
    ['that are over', { states: ['done', 'failed'] }, 50],
    ['in any state but over', { states: ['queued', 'running', 'waiting', 'paused'] }, 50],
  ])('%s', async (_, filter, count) => {
    const runs = await readsFew((tx) => listRuns(tx, filter))
    expect(runs).toHaveLength(count)
    expect(runs.map(({ createdAt }) => createdAt.getTime())).toEqual(runs.map(({ createdAt }) => createdAt.getTime()).toSorted((a, b) => b - a))
  })

  test('of long ago', async () => {
    const [last] = await inArea((tx) => listRuns(tx, { ids: ['old-100'] }))
    const runs = await readsFew((tx) => listRuns(tx, { states: ['done'], before: last!, limit: 60 }))
    expect(runs.map(({ id }) => id)).toEqual(Array.from({ length: 60 }, (__, i) => `old-${99 - i}`))
  })
})

test('those that failed since yesterday, however long ago they began', async () => {
  const yesterday = new Date(Date.now() - 86_400_000)
  const failed = (more: RunFilter = {}) => readsFew((tx) => listRuns(tx, { states: ['failed', 'overdue'], endedAfter: yesterday, limit: 200, ...more }))
  expect(await failed()).toEqual([])
  // one that began first of all has failed just now, and 500 newer ones a week ago
  await owner`update runs set state = 'failed', ended_at = now() - interval '7 days' where id = any(array(select 'old-' || i from generate_series(39001, 39500) i))`
  await owner`update runs set state = 'overdue', ended_at = now() where id = 'old-10'`
  await owner`analyze runs`
  expect((await failed()).map(({ id }) => id)).toEqual(['old-10'])
  expect(await failed({ workflow: 'refund', package: 'refunds' })).toHaveLength(1)
  expect(await readsFew((tx) => searchRuns(tx, { text: 'old-1', states: ['failed', 'overdue'], endedAfter: yesterday }))).toEqual(['old-10'])
  // nobody has to look at one whose record is deleted already
  await owner`update runs set record_deleted_by = 1 where id = 'old-10'`
  expect(await failed()).toEqual([])
  await owner`update runs set state = 'done', record_deleted_by = null where state in ('failed', 'overdue') and id not in ('old-7', 'old-8', 'old-9')`
})

test('an inbox with 1,500 entries, and one case in it', async () => {
  expect(await readsFew((tx) => listInbox(tx, { personId: 'mia', who: ['finance-lead'], limit: 100 }))).toHaveLength(100)
  const inbox = (search: string) => readsFew((tx) => listInbox(tx, { personId: 'mia', who: ['finance-lead'], search, limit: 100 }))
  expect((await inbox(`LD-${RUNS}`)).map(({ kind, id }) => `${kind} ${id}`).toSorted()).toEqual([`approval approval-old-${RUNS}`, `question question-old-${RUNS}`])
  // also the letters in the middle of what it is about
  expect(await inbox(`Voice OLD-${RUNS - 5}`)).toHaveLength(2)
  expect(await inbox('old')).toHaveLength(100)
  expect(await inbox('nothing')).toEqual([])
  expect(await inbox('%')).toEqual([])
})

describe('a search', () => {
  test.each<[string, RunSearch, string[] | number]>([
    ['for what all begin with', { text: 'OLD' }, 50],
    ['for what a quarter begins with', { text: 'old-3' }, 50],
    ['for one', { text: 'old-31234' }, ['old-31234']],
    ['for nothing that is there', { text: 'new' }, 0],
    ['for what many are about', { text: 'invoice' }, 50],
    ['for what one is about', { text: 'Invoice old-31235' }, ['old-31235']],
    ['for what all begin with, that failed', { text: 'old', states: ['failed'] }, ['old-9', 'old-8', 'old-7']],
    ['for what all begin with, in a state that none is in', { text: 'old', states: ['paused'] }, 0],
    ['for what many are about, of a workflow that none is of', { text: 'invoice', package: 'refunds', workflow: 'other' }, 0],
  ])('%s', async (_, search, found) => {
    const ids = await readsFew((tx) => searchRuns(tx, search))
    if (typeof found === 'number') expect(ids).toHaveLength(found)
    else expect(ids).toEqual(found)
    expect(new Set(ids).size).toBe(ids.length)
  })

  test('page after page gives each run once, also one that is found in two ways', async () => {
    // the keys of these cases begin like what other runs are about
    await owner`update runs set subject = 'old-3999 of ' || id, search_subject = 'old-3999 of ' || id where id in ('old-39991', 'old-1', 'old-2')`
    const pages: string[][] = []
    for (let before: RunSearch['before']; ; ) {
      const ids = await inArea((tx) => searchRuns(tx, { text: 'old-3999', limit: 5, before }))
      if (ids.length === 0) break
      pages.push(ids)
      const [last] = await inArea((tx) => listRuns(tx, { ids: [ids.at(-1)!] }))
      before = last!
    }
    expect(pages).toEqual([['old-39999', 'old-39998', 'old-39997', 'old-39996', 'old-39995'], ['old-39994', 'old-39993', 'old-39992', 'old-39991', 'old-39990'], ['old-3999', 'old-2', 'old-1']])
  })
})

test('the hourly signing looks only at the runs that changed, page after page', async () => {
  const changed = await readsFew((tx) => listRunRecordEnds(tx, { onlyUnlisted: true, limit: 2000 }))
  expect(changed.map(({ runId, number, listed, highest }) => ({ runId, number, listed, highest }))).toEqual(['old-39000', 'old-5', 'old-600'].map((runId) => ({ runId, number: 4, listed: 3, highest: 4 })))
  expect((await inArea((tx) => listRunRecordEnds(tx, { onlyUnlisted: true, limit: 2 }))).map(({ runId }) => runId)).toEqual(['old-39000', 'old-5'])
  expect((await inArea((tx) => listRunRecordEnds(tx, { onlyUnlisted: true, limit: 2, after: 'old-5' }))).map(({ runId }) => runId)).toEqual(['old-600'])
})

test('the end of one record, and a page of all of them', async () => {
  expect(await readsFew((tx) => listRunRecordEnds(tx, { runId: 'old-31234' }))).toMatchObject([{ runId: 'old-31234', number: 4 }])
  expect(await readsFew((tx) => listRunRecordEnds(tx, { runId: 'old-31234', after: 'old-31234' }))).toEqual([])
  expect(await readsFew((tx) => listRunRecordEnds(tx, { after: 'old-31234', limit: 100 }))).toHaveLength(100)
})

test('who hears next by email is found among those that wait, without who has just heard', async () => {
  const now = new Date()
  const take = (from: Date) => (tx: AreaTx) => takeNotices(tx, from, new Date(from.getTime() - 300_000), new Date(from.getTime() + 60_000))
  expect(await inArea(take(now))).toMatchObject({ person: 'mia', notices: { length: 20 } })
  await owner`update notices set ended_at = ${now}, result = 'sent', next_at = null where person_id = 'mia' and about_id = 'approval-1'`
  // the rest is due again, and waits until five minutes are over
  await owner`update notices set next_at = ${now} where person_id = 'mia' and next_at is not null`
  expect(await inArea(take(now))).toMatchObject({ person: 'noah', notices: { length: 20 } })
  expect(await readsFew(take(now))).toBeNull()
  expect((await inArea(take(new Date(now.getTime() + 301_000))))?.person).toBe('mia')
})

test('the approvals like this one are found without all runs of the workflow', async () => {
  const like = `approval-old-${RUNS}`
  const alike = await readsFew((tx) => listApprovalsAlike(tx, like))
  expect(alike).toHaveLength(200)
  // the one that somebody looks at, then the first that is over by its time, and here all end at the same moment
  expect(alike.slice(0, 2).map(({ id }) => id)).toEqual([like, `approval-old-${RUNS - OPEN_APPROVALS + 1}`])
  // another workflow, the same rule
  await owner`update runs set workflow = 'letters' where id = ${`old-${RUNS - OPEN_APPROVALS + 1}`}`
  expect((await inArea((tx) => listApprovalsAlike(tx, like)))[1]!.id).toBe(`approval-old-${RUNS - OPEN_APPROVALS + 2}`)
})

test('the logo that came with every case: the list of files counts the first hundred other cases with it', async () => {
  const digest = '7'.repeat(64)
  await owner.begin(async (sql) => {
    await sql`set local session_replication_role = replica`
    await sql`insert into files (area_id, id, name, type, size, state, digest, given_as, given_by, run_id, case_id, added_at)
      select 'finance', 'file-' || lpad(i::text, 36, '0'), 'logo.png', 'image/png', 70, 'ready', case when i > 2 then ${digest} else ${'8'.repeat(64)} end, 'person', 'lea', 'old-' || i, 'old-' || i, now() from generate_series(1, ${RUNS}::int) i`
  })
  await owner`vacuum analyze files`
  const files = await readsFew((tx) => getAreaFiles(tx, [1, 2, 3, 4, 5, 6, 7, 8, 9, RUNS].map((i) => `file-${String(i).padStart(36, '0')}`)))
  expect(files.map(({ sameElsewhere }) => sameElsewhere)).toEqual([1, 1, 100, 100, 100, 100, 100, 100, 100, 100])
})

test('whose rights another system knows: each document is looked up in its own source, and not among all pages of the area', async () => {
  const [source, shelf, name] = [crypto.randomUUID(), crypto.randomUUID(), (i: number) => `sharepoint:${i}`]
  await owner.begin(async (sql) => {
    await sql`insert into search_shelves (area_id, id, kind, owner, made_at) values ('finance', ${shelf}, 'base', 'rules', now())`
    await sql`insert into knowledge_bases (area_id, id, title, owner, shelf_id, made_as, made_by, made_at, changed_at) values ('finance', 'rules', 'Rules', 'role:operator', ${shelf}, 'person', 'lea', now(), now())`
    await sql`insert into knowledge_sources (area_id, id, base_id, kind, title, settings, time_zone, made_as, made_by, made_at, changed_at) values ('finance', ${source}, 'rules', 'sharepoint', 'Files', '{"rights": "there"}', 'UTC', 'person', 'lea', now(), now())`
    // asked a moment ago, for all but the first
    await sql`insert into knowledge_source_pages (area_id, source_id, address, depth, reading, turn, there, readers_at) select 'finance', ${source}, 'sharepoint:' || i, 0, 1, 1, jsonb_build_object('id', i::text), case when i > 1 then now() end from generate_series(1, ${RUNS}::int) i`
    // the last one is gone there
    await sql`insert into search_documents (area_id, id, shelf_id, name, title, digest, about, readers, parts, words)
      select 'finance', gen_random_uuid(), ${shelf}, 'sharepoint:' || i, 'File ' || i, 'd' || i, jsonb_build_object('source', ${source}::text), array['there:1'], 1, 10 from generate_series(1, ${RUNS + 1}::int) i`
  })
  await owner`vacuum analyze knowledge_source_pages, search_documents`
  const names = [1, ...Array.from({ length: 48 }, (_, i) => 800 * (i + 1)), RUNS + 1].map(name)
  for (let time = 1; time <= TIMES; time++) {
    const { found, blocks } = await inArea(async (tx) => {
      const read = async () => (await sqlOf(tx)<{ n: number }>`select sum(pg_stat_get_xact_blocks_fetched(oid))::float8 as n from pg_class where relname like 'knowledge_source_pages%'`)[0]!.n
      const before = await read()
      return { found: await rightsToLookAt(tx, 'rules', names, new Date(Date.now() - 600_000)), blocks: (await read()) - before }
    })
    expect(found).toEqual([{ address: name(1), source, id: '1', attachedTo: null }, { address: name(RUNS + 1), source, id: null, attachedTo: null }])
    // a few of the index and one of the table, twice for each name
    expect(blocks).toBeLessThan(names.length * 12)
  }
})

test('the cleaning reads which cases have to stay once, and not again for each of their old runs', async () => {
  await owner.begin(async (sql) => {
    await sql`set local session_replication_role = replica`
    await sql`update runs set case_id = 'held-' || (substr(id, 5)::int % 10) where id like 'old-%'`
    await sql`insert into legal_holds (area_id, id, kind, target, reason, person, at) select 'finance', 'hold-' || i, 'case', 'held-' || i, 'A court asks', 'lea', now() from generate_series(0, 9) i`
  })
  await owner`vacuum analyze runs`
  const { answer, reads } = await readsInside(MOST, t.store, 'finance', (tx) => takeOldRuns(tx, new Date(Date.now() + 86_400_000)))
  expect(answer).toEqual([])
  // all of them are old, and that is all that is read of them
  expect(Object.keys(reads).filter((name) => !name.startsWith('runs'))).toEqual([])
})
