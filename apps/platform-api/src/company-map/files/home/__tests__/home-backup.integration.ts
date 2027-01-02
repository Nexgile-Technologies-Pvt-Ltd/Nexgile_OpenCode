/** The database comes back from a backup, and the repository that is the home of the company map does not go back with it (USE-9): what people approved since stands in its files, and comes back from there. */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { smallMap } from '../../__tests__/files-world.ts'
import { homeWorld, type HomeWorld } from './home-world.ts'

setDefaultTimeout(60_000)
let h: HomeWorld
beforeAll(async () => {
  h = await homeWorld('homebackup')
  await smallMap(h)
}, 180_000)
afterAll(async () => { await h?.end() }, 60_000)
beforeEach(() => h.inStep())

const CLIENT = 'ontology/words/client.yaml'
const THING = 'ontology/things/customer.yaml'

/** A copy of the whole map, and the way back to it. */
async function backup(): Promise<() => Promise<void>> {
  const sql = h.w.t.admin
  const tables = ((await sql`select c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' and c.relname like 'company\_map%' order by 1`) as Array<{ name: string }>).map(({ name }) => name)
  expect(tables).toContain('company_map_homes')
  for (const name of tables) await sql.unsafe(`drop table if exists public."kept_${name}"; create table public."kept_${name}" as table public."${name}"`)
  return async () => {
    await sql.begin(async (tx: typeof sql) => {
      await tx`set local session_replication_role = replica`
      for (const name of tables) await tx.unsafe(`delete from public."${name}"; insert into public."${name}" select * from public."kept_${name}"`)
    })
  }
}
const waits = async (key: string) => (await h.entry(key)).proposals ?? []

test('what was approved and merged since comes back as a proposal of the repository, and no pull request takes it out of the files', async () => {
  const back = await backup()
  await h.approved('word/client', { description: 'Said after the backup.' })
  await h.later()
  await h.merge(h.open()[0]!.number)
  await h.work()
  expect(h.said(CLIENT)).toBe('Said after the backup.')
  await back()
  expect((await h.entry('word/client')).content.description).not.toBe('Said after the backup.')
  await h.later(20)
  expect(h.open()).toEqual([])
  expect(h.said(CLIENT)).toBe('Said after the backup.')
  const [proposal] = await waits('word/client')
  expect(proposal).toMatchObject({ changes: [{ after: 'Said after the backup.' }] })
  const { revision } = await h.entry('word/client')
  await h.decide('word/client', { decision: 'take', proposal: proposal!.digest, revision }, h.admin)
  await h.approve('word/client', h.owner)
  await h.later()
  expect([h.open(), (await h.shown()).waits]).toEqual([[], 0])
})

test('what was approved and not merged yet stays in its pull request: another approval gets one of its own, and with the merge it is a proposal', async () => {
  const back = await backup()
  await h.approved('word/client', { description: 'Waits for its merge.' })
  await h.later()
  const [first] = h.open()
  await back()
  await h.later(20)
  expect([h.open(), h.said(CLIENT, first!.head), await waits('word/client')]).toEqual([[first!], 'Waits for its merge.', []])
  await h.approved('thing/customer', { description: 'Said after all was back.' })
  await h.later()
  const second = h.open().find(({ number }) => number !== first!.number)!
  expect([h.open().length, second.head === first!.head, h.said(CLIENT, second.head) === h.said(CLIENT), h.said(THING, second.head)]).toEqual([2, false, true, 'Said after all was back.'])
  for (const { number } of [first!, second]) await h.merge(number)
  await h.work()
  await h.later()
  expect(await waits('word/client')).toMatchObject([{ changes: [{ after: 'Waits for its merge.' }] }])
  expect([h.open(), (await h.shown()).problem, h.said(CLIENT), h.said(THING)]).toEqual([[], null, 'Waits for its merge.', 'Said after all was back.'])
})
