/**
 * The limits of the Runtime on how many of something there can be (#2215), exactly at their edge: when one place is left and three press at the same moment, one
 * of them gets it, and the others read how many there can be. With one fewer there is room again. Those of the settings that a page saves are in
 * area-settings.integration.ts. What fills the place are copies of what a good request has made.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { MOST_COMPARED } from '@nexgile/agent-runtime/knowledge-bases'
import { MOST_WEBHOOKS } from '@nexgile/agent-runtime/programs'
import { MOST_TAGS, MOST_VIEWS } from '@nexgile/agent-runtime/store'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { PARTS_IN_FILE, ROUTE_FIXTURES } from './route-fixtures.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'

setDefaultTimeout(120_000)
type Json = Record<string, any>
interface Limit {
  most: number
  /** The route that makes one. Its good request is that of `ROUTE_FIXTURES`. */
  press: string
  /** The number as the sentence has it, where that is no figure. */
  said?: string
  table: string
  /** Which rows count, beside those of the area. `:3` is the third part of the path behind the area, and `:me` the person. */
  where?: string
  /** What is another one in each copy, as an object of SQL: `k` is its number. */
  other: string
  /** What belongs to each copy. */
  then?: string
  body?: (body: Json, n: number) => unknown
}
const ID = "'id', gen_random_uuid()"
const SECRETS = `insert into webhook_secrets select (jsonb_populate_record(null::webhook_secrets, to_jsonb(one) || jsonb_build_object('webhook_id', w.id))).* from webhooks w, (select * from webhook_secrets limit 1) one
  where not exists (select from webhook_secrets s where s.webhook_id = w.id)`
const LIMITS: Record<string, Limit> = {
  'addresses that the area tells what happens': { most: MOST_WEBHOOKS, press: 'webhooks.add', table: 'webhooks', where: 'removed_at is null', other: `${ID}, 'address', 'https://copy-' || k || '.test/agents'`, then: SECRETS },
  'hosts to which each run may send': { most: MOST_WEBHOOKS, press: 'webhooks.allow_host', table: 'webhooks', where: 'removed_at is null', other: `${ID}, 'address', 'copy-' || k || '.test'`, then: SECRETS },
  'questions of a knowledge base': {
    most: 1_000, press: 'knowledge_bases.add_question', table: 'knowledge_questions', where: 'base_id = :2', other: `${ID}, 'question', 'copy ' || k, 'same_as', 'copy ' || k`, body: (body, n) => ({ ...body, question: `Another one, ${n}?` }),
  },
  'sources of a knowledge base': {
    most: 20, press: 'knowledge_bases.add_source', table: 'knowledge_sources', where: 'base_id = :2', other: ID, body: (body, n) => ({ ...body, website: { ...body.website, start: [`${body.website.start[0].replace(/\/$/, '')}/${n}`] } }),
  },
  'views of a person': { most: MOST_VIEWS, press: 'run_views.add', table: 'run_views', where: 'person_id = :me', other: `${ID}, 'name', 'copy ' || k` },
  'tags of a run': { most: MOST_TAGS, press: 'runs.tag', table: 'run_tags', where: 'run_id = :2', other: "'tag', 'copy ' || k", body: (_, n) => ({ add: [`another ${n}`] }) },
  'secrets of an address at the same time': {
    most: 10, said: 'Ten', press: 'event_addresses.make_secret', table: 'event_secrets', where: 'trigger_id = :2', other: "'number', 1000 + k, 'good_until', now() + interval '1 day'", body: () => ({ endsOld: false }),
  },
  // the last one: no other test makes a base any more
  'knowledge bases of an area': { most: 500, press: 'knowledge_bases.make', table: 'knowledge_bases', other: "'id', 'copy-' || k, 'shelf_id', gen_random_uuid()" },
}

let t: TestInstallation
let program: Program
let mia: TestCaller
beforeAll(async () => {
  t = await createInstallation((text) => withFeatures(...PARTS_IN_FILE)(text).replace(/^( {2}finance:\n)/m, '$1    connectionHosts: [127.0.0.1]\n'))
  program = await t.start({ connectionsIn: 'database' })
  mia = await addPerson(program, 'Mia', { finance: ['approver', 'builder', 'operator', 'auditor', 'administrator'] })
})
afterAll(async () => {
  await program?.stop()
  await t?.drop()
})

test('other settings that are compared with those of a base: as many as there can be, also when ten are asked for at the same moment', async () => {
  const { path } = (await ROUTE_FIXTURES['knowledge_bases.compare_settings']!.request(program, ['administrator'], mia)) as { path: string }
  const ten = await Promise.all(Array.from({ length: 10 }, (_, at) => call(program, mia, 'PUT', path, { by: 'words', limit: 10 + at })))
  const refused = ten.filter(({ status }) => status !== 200)
  expect(refused.length).toBeGreaterThan(0)
  for (const { body } of refused) expect(body.error.message).toContain(`At most ${MOST_COMPARED} other settings`)
  const [{ compared }] = (await t.owner`select compared from knowledge_bases where id = ${path.split('/')[6]!}`) as [{ compared: unknown }]
  expect(typeof compared === 'string' ? JSON.parse(compared) : compared).toHaveLength(MOST_COMPARED)
})

let n = 0
test.each(Object.entries(LIMITS))('%s: the last one goes to one of three, and the others read how many there can be', async (_, { most, said = String(most), press, table, where = 'true', other, then, body = (same) => same }) => {
  const good = ROUTE_FIXTURES[press]!
  const first = (await good.request(program, ['administrator'], mia)) as { path: string; body?: Json }
  const parts = first.path.split('?')[0]!.split('/').slice(4)
  const here = `area_id = 'finance' and ${where.replace(/:(\w+)/g, (_all, name: string) => `'${name === 'me' ? mia.id : parts[Number(name)]}'`)}`
  const count = async (): Promise<number> => ((await t.owner.unsafe(`select count(*)::int as n from ${table} where ${here}`)) as [{ n: number }])[0].n
  // the good request makes another one each time, and only its path stays that of the first
  const one = async () => call(program, mia, 'POST', first.path, body(((await good.request(program, ['administrator'], mia)) as { body: Json }).body, ++n))

  const made = await one()
  expect([Math.floor(made.status / 100), made.body?.error]).toEqual([2, undefined])
  const have = await count()
  await t.owner.begin(async (tx) => {
    await tx.unsafe('set local session_replication_role = replica')
    await tx.unsafe(`insert into ${table} overriding system value select (jsonb_populate_record(null::${table}, to_jsonb(one) || jsonb_build_object(${other}))).* from (select * from ${table} where ${here} limit 1) one, generate_series(1, ${most - 1 - have}) k`)
    if (then) await tx.unsafe(then)
  })
  expect(await count()).toBe(most - 1)

  const bodies = await Promise.all([0, 1, 2].map(async () => body(((await good.request(program, ['administrator'], mia)) as { body: Json }).body, ++n)))
  const three = await Promise.all(bodies.map((each) => call(program, mia, 'POST', first.path, each)))
  expect([three.map(({ status }) => Math.floor(status / 100)).toSorted(), await count()]).toEqual([[2, 4, 4], most])
  for (const { body: answer } of three.filter(({ status }) => status >= 400)) expect(answer.error.message.replaceAll(',', '')).toMatch(new RegExp(`\\b${said}\\b`))

  await t.owner.begin(async (tx) => {
    await tx.unsafe('set local session_replication_role = replica')
    await tx.unsafe(`delete from ${table} where ctid = (select ctid from ${table} where ${here} order by ctid desc limit 1)`)
  })
  expect(Math.floor((await one()).status / 100)).toBe(2)
  expect((await one()).status).toBeGreaterThanOrEqual(400)
  // the addresses and the hosts share their places
  if (table === 'webhooks') await t.owner.unsafe('update webhooks set removed_at = now() where removed_at is null')
})
