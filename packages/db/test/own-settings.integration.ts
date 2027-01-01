/** A server whose administrator has set it up in another way than ours: what our connections say about themselves wins over it. */
import { SQL } from 'bun'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDb } from '../src/connect.ts'
import { OWN_SETTINGS } from '../src/pool.ts'
import { emptyDatabase, migrateCli } from './helpers.ts'

const THEIRS = {
  TimeZone: 'America/Los_Angeles', DateStyle: 'German, DMY', IntervalStyle: 'sql_standard', bytea_output: 'escape', extra_float_digits: '0', standard_conforming_strings: 'off',
  default_transaction_isolation: 'serializable',
}

let t: Awaited<ReturnType<typeof emptyDatabase>>
beforeAll(async () => {
  t = await emptyDatabase()
  for (const [name, value] of Object.entries(THEIRS)) await t.admin.unsafe(`alter database "${t.name}" set ${name} = '${value}'`)
})
afterAll(() => t?.drop())

test('each setting that the administrator of a database can give it has our value on our connections', async () => {
  expect(Object.keys(THEIRS).sort()).toEqual(Object.keys(OWN_SETTINGS).sort())
  const other = new SQL(t.url, { max: 1 })
  const db = await createDb({ url: t.url, env: 'test', poolMax: 1 })
  try {
    const [without] = await other`select current_setting('TimeZone') as zone, current_setting('default_transaction_isolation') as isolation`
    expect({ ...without }).toEqual({ zone: THEIRS.TimeZone, isolation: THEIRS.default_transaction_isolation })
    await db.system('usage.meter', async (tx) => {
      for (const [name, value] of Object.entries(OWN_SETTINGS)) expect([name, (await tx.named('test.settings')`select current_setting(${name}) as value`)[0]!.value]).toEqual([name, String(value)])
      const [row] = await tx.named('test.settings')`
        select '2027-01-02T00:00:00Z'::timestamptz >= '2027-01-02'::date as "isOfDay", to_jsonb('2027-01-02T00:30:00Z'::timestamptz)::text as at, ('2027-01-02T00:30:00Z'::timestamptz)::date::text as day,
          (0.1::float8 + 0.2::float8)::text as sum, '\\x00ff'::bytea as bytes, current_setting('transaction_isolation') as isolation`
      expect({ ...row }).toEqual({ isOfDay: true, at: '"2027-01-02T00:30:00+00:00"', day: '2027-01-02', sum: '0.30000000000000004', bytes: Buffer.from([0, 255]), isolation: 'read committed' })
    })
  } finally {
    await Promise.all([other.close(), db.close()])
  }
})

test('a migration counts its days in our time zone too', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'nexgile-own-settings-'))
  try {
    writeFileSync(join(dir, '0001_days.sql'), `create table days_of (day text);\ninsert into days_of select ('2027-01-02T00:30:00Z'::timestamptz)::date::text;\n`)
    const { code, stderr } = await migrateCli(['up', '--dir', dir], t.url)
    expect([code, stderr]).toEqual([0, ''])
    expect([...(await t.admin`select day from days_of`)].map(({ day }) => day)).toEqual(['2027-01-02'])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
