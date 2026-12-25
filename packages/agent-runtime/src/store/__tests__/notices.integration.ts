/** Who gets the next email, when thousands of things wait for several people at the same moment. */
import { SQL } from 'bun'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { takeNotices } from '../index.ts'
import { sqlOf } from '../internal.ts'
import { createTestStore, type TestStore } from '../testing/index.ts'

const EACH = 5_000
const MINUTE = 60_000
const NOW = new Date('2026-12-03T09:00:00Z')
const minutes = (n: number): Date => new Date(NOW.getTime() + n * MINUTE)

let t: TestStore
let owner: SQL
beforeAll(async () => {
  t = await createTestStore()
  owner = new SQL(t.ownerUrl, { max: 1 })
  // as in the first minute after they came, in which PostgreSQL does not know yet that there are so many
  await owner`alter table notices set (autovacuum_enabled = false)`
  await owner`insert into people (id, issuer, subject, email, name, created_at) select who, 'https://sign-in.acme.test', who, who || '@acme.test', who, now() from unnest(array['ada', 'ben', 'cem']) who`
  // Ada got her email five minutes ago, Ben an hour ago, and Cem none
  await owner`
    insert into notices (area_id, id, person_id, about, about_id, kind, created_at, ended_at, result)
    select 'finance', who || '-sent-' || n, who, 'approval', 'old-' || n, 'asked', ${minutes(-90)}, case who when 'ada' then ${minutes(-5)}::timestamptz else ${minutes(-60)}::timestamptz end, 'sent'
    from unnest(array['ada', 'ben']) who, generate_series(1, ${EACH}::int) n`
  await owner`
    insert into notices (area_id, id, person_id, about, about_id, kind, created_at, next_at)
    select 'finance', who || '-' || n, who, 'approval', 'new-' || n, 'asked', ${minutes(-4)}, ${minutes(-4)}::timestamptz + case who when 'ada' then 0 when 'ben' then 1 else 2 end * interval '1 minute'
    from unnest(array['ada', 'ben', 'cem']) who, generate_series(1, ${EACH}::int) n`
})
afterAll(async () => {
  await owner?.close()
  await t?.drop()
})

const readSoFar = async (): Promise<number> =>
  Number((await owner`select (select seq_tup_read from pg_stat_user_tables where relname = 'notices') + (select sum(idx_tup_read) from pg_stat_user_indexes where relname = 'notices') as n`)[0].n)

test('one email after the other: whoever waits longest and got none in the last ten minutes, and nobody twice', async () => {
  const before = await readSoFar()
  const taken: Array<string | undefined> = []
  for (let i = 0; i < 3; i++) {
    const next = await t.store.inArea('finance', async (tx) => {
      const found = await takeNotices(tx, NOW, minutes(-10), minutes(5))
      // this connection hands in its numbers with the end of the transaction, and not some time later
      await sqlOf(tx)`select pg_stat_force_next_flush()`
      return found
    })
    if (next) expect(next.notices).toHaveLength(EACH)
    taken.push(next?.person)
  }
  expect(taken).toEqual(['ben', 'cem', undefined])
  const rows = (await readSoFar()) - before
  console.log(`[notices] ${rows} rows read for three emails among ${3 * EACH} notices`)
  // compared one by one with those that were sent, they are 25 million for each email
  expect(rows).toBeLessThan(40 * EACH)
})

test('ten minutes after her last email it is her turn', async () => {
  const next = await t.store.inArea('finance', (tx) => takeNotices(tx, minutes(5), minutes(-5), minutes(6)))
  expect([next?.person, next?.notices.length]).toEqual(['ada', EACH])
})
