/**
 * SGN-9 on PostgreSQL: every column of the migrated schema that names a person has a kind of `handover/kinds/` that
 * lists it, or a line in `person-columns.ts` that says why nobody has to look after it.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { HANDOVER_KINDS } from '@nexgile/platform-client'
import { platformTestDb, type PlatformTestDb } from '../../../test/helpers/platform-db.ts'
import { ALL_KINDS } from '../kinds/index.ts'
import { ACCESS, ENDED_BY, NOBODY_LOOKS_AFTER } from './person-columns.ts'

setDefaultTimeout(60_000)

let t: PlatformTestDb

beforeAll(async () => {
  t = await platformTestDb()
}, 120_000)
afterAll(async () => {
  await t?.drop()
})

/** Every column with a foreign key to a person. */
async function personColumns(): Promise<string[]> {
  const rows = (await t.admin`
    select distinct c.conrelid::regclass::text || '.' || a.attname as name
    from pg_constraint c join pg_class r on r.oid = c.conrelid join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[array_length(c.conkey, 1)]
    where c.contype = 'f' and c.confrelid in ('users'::regclass, 'memberships'::regclass) and not r.relispartition
    order by 1`) as Array<{ name: string }>
  return rows.map((r) => r.name)
}

describe('the columns that name a person', () => {
  test('each has a kind that lists it, or a reason why nobody has to look after it', async () => {
    const covered = new Set(ALL_KINDS.flatMap((k) => k.covers))
    const explained = new Set(Object.values(NOBODY_LOOKS_AFTER).flat())
    const missing = (await personColumns()).filter((c) => !covered.has(c) && !explained.has(c))
    // add a kind in handover/kinds/ for what somebody has to look after, else a line in person-columns.ts
    expect(missing).toEqual([])
    expect([...covered].filter((c) => explained.has(c))).toEqual([])
  })

  test('no kind and no line names a column that is gone', async () => {
    const rows = (await t.admin`select table_name || '.' || column_name as name from information_schema.columns where table_schema = 'public'`) as Array<{ name: string }>
    const columns = new Set(rows.map((r) => r.name))
    expect([...ALL_KINDS.flatMap((k) => k.covers), ...Object.values(NOBODY_LOOKS_AFTER).flat()].filter((c) => !columns.has(c))).toEqual([])
    const lines = Object.values(NOBODY_LOOKS_AFTER).flat()
    expect(lines.filter((c, i) => lines.indexOf(c) !== i)).toEqual([])
  })

  test('what somebody may see or do ends with their membership: in the database, or by the code that is named', async () => {
    const cascades = (await t.admin`
      select c.conrelid::regclass::text || '.' || a.attname as name
      from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[array_length(c.conkey, 1)]
      where c.contype = 'f' and c.confrelid = 'memberships'::regclass and c.confdeltype = 'c'`) as Array<{ name: string }>
    const byDatabase = new Set(cascades.map((r) => r.name))
    expect(NOBODY_LOOKS_AFTER[ACCESS]!.filter((c) => !byDatabase.has(c)).sort()).toEqual(Object.keys(ENDED_BY).sort())
  })

  test('there is one kind for each name, in their order', () => {
    expect(ALL_KINDS.map((k) => k.kind)).toEqual([...HANDOVER_KINDS])
  })
})
