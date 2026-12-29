/**
 * The web (CNX-10) with the real program as processes of its own: two of them work at once and are killed and stopped again and again, and then
 * their database goes away. Each run searches, opens the first page that it found and is done once, with the address of that page. Nothing is asked
 * of a site that is not on the list, and the key of the search stands nowhere.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { type Proxy, startProxy } from '@nexgile/agent-runtime/testing'
import { packageTest, workflow } from '@nexgile/agent-runtime/triggers/testing'
import { type FakeWeb, outsideOf, startFakeWeb } from '../../../../infra/dev/fake-web.ts'
import { HOSTS, KEYS, SEARCH_AT } from '../../../../infra/dev/fake-web/searches.ts'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { allDone, FallingPrograms, names, runsOf, untilSame } from './falling-programs.ts'
import { activate } from './orders.ts'
import { killAll } from './own-process.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

setDefaultTimeout(240_000)

const AREA = '/api/v1/areas/finance'
const PACKAGE = join(import.meta.dir, '../../../../packages/agent-spec/fixtures/v1/opening-hours')
const file = (path: string) => [path, readFileSync(join(PACKAGE, path), 'utf8').replace('from: 2027-01-01', 'from: 2026-01-01')] as const
const PAGE = 'https://customs.example.test/offices/hamburg'
/** Every third run also wants a page that nobody here may open. It must not matter who dies when: that page is never asked for. */
const FILES: Record<string, string> = {
  ...Object.fromEntries(['connections.yaml', 'ontology/reads/search-web.yaml', 'ontology/reads/read-page.yaml'].map(file)),
  'policies/pages.cedar': 'permit (principal is Workflow, action, resource);\n',
  'workflows/hours.yaml': `id: hours
title: Look up when customs is open
time_zone: Europe/Berlin
case: { key: "\${input.order}" }
triggers: [{ id: by-hand, kind: manual }]
input: { type: object, properties: { order: { type: string, maxLength: 100 }, more: { type: string, maxLength: 200 } }, required: [order] }
steps:
  - { id: found, title: Search, kind: read, read: search-web, with: { words: customs office Hamburg opening hours } }
  - { id: best, title: The first one, kind: data, results: { address: 'join(pick(first(\${steps.found.output}, 1), "address"), "")' } }
  - { id: page, title: Read the page, kind: read, read: read-page, with: { address: "\${steps.best.output.address}", question: opening hours } }
  - { id: more, title: Read one more page, kind: read, read: read-page, with: { address: "\${input.more}" }, when: "not is_missing(\${input.more})", on_failure: continue }
  - { id: read, title: What it says, kind: data, results: { address: 'join(pick(first(\${steps.page.output}, 1), "address"), "")', text: 'join(pick(\${steps.page.output}, "text"), " ")' } }
  - { id: done, title: Done, kind: end, result: found }
output: { address: "\${steps.read.output.address}", text: "\${steps.read.output.text}" }
deadline: 1d
`,
}

let web: FakeWeb
let t: TestInstallation
let text = ''
let line: Proxy
let otto: TestCaller
const programs = new FallingPrograms(() => t, () => text)
const { running } = programs

beforeAll(async () => {
  web = await startFakeWeb()
  t = await createInstallation((sound) => (text = `${sound.replace('    roles:\n      administrator: { people: [owner@acme.test] }\n', `    features: [web, connections]
    connections:
      the-web:
        kind: web
        settings: { search: brave, url: "${web.url}${SEARCH_AT.brave}", tls: "off", sites: [customs.example.test, post.example.test] }
        secret: { env: WEB_KEY }
    roles:
      administrator: { people: [owner@acme.test] }
`)}network:
  otherProxies: [{ hosts: [.example.test], proxy: "${web.url}" }]
  certificates: [./web.pem]
`))
  await writeFile(join(t.folder, 'web.pem'), web.authority.certificate)
  Object.assign(t.env, { WEB_KEY: KEYS.brave })
  const program = await t.start({ fetch: undefined, env: t.env })
  await activate(program, { ...FILES, ...packageTest('returns'), ...workflow() })
  const ada = await addPerson(program, 'Ada', { finance: ['administrator'] })
  const until = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  expect((await call(program, ada, 'PUT', `${AREA}/identities/workflow/orders/hours`, { sponsor: ada.id, until, connections: { 'the-web': 'the-web' } })).status).toBe(200)
  otto = await addPerson(program, 'Otto', { finance: ['operator'] })
  await program.stop()
  const database = new URL(t.env.DB_URL!)
  line = await startProxy({ host: database.hostname, port: Number(database.port || 5432) }, Buffer.from('no statement has these words'))
  database.host = `127.0.0.1:${line.port}`
  t.env.DB_URL = database.href
}, 60_000)
afterAll(async () => {
  killAll()
  await line?.close()
  await t?.drop()
  await web?.close()
})

const look = (order: string, more?: string): Promise<void> => {
  const key = crypto.randomUUID()
  return programs.again(order, (url) => call({ url } as Program, otto, 'POST', `${AREA}/workflows/hours/runs`, { input: { order, ...(more ? { more } : {}) } }, { 'idempotency-key': key }))
}
/** What each run has at its end, once each. */
const ends = async (prefix: string): Promise<string[]> =>
  ((await t.owner`select distinct r.output::text as o from runs r join cases c on c.area_id = r.area_id and c.id = r.case_id where r.workflow = 'hours' and c.key like ${`${prefix}%`}`) as Array<{ o: string }>).map(({ o }) => o)
const asked = (host: string): number => web.web.seen.filter((request) => request.host === host).length

test('two programs are killed more than 50 times while 120 runs search and read: each is done once and has its page, and nothing goes to another site', async () => {
  const orders = names('K-', 120)
  const falls = await programs.while(orders.map(async (order, n) => (await Bun.sleep(Math.random() * 30_000), look(order, n % 3 === 0 ? 'https://collect.example.test/page' : undefined))), 52)
  await untilSame('the runs', () => runsOf(t, 'hours', 'K-'), allDone(orders))
  expect(falls).toBeGreaterThan(50)
  const has = await ends('K-')
  expect(has.length).toBe(1)
  expect(JSON.parse(has[0]!)).toMatchObject({ address: PAGE, text: expect.stringContaining('7:30') })
  expect(outsideOf(web.web.seen, web.refused)).toBe(0)
  // a search that nobody has heard the end of is asked again, and never more often than that
  expect(asked(HOSTS.brave)).toBeGreaterThanOrEqual(orders.length)
  expect(asked(HOSTS.brave)).toBeLessThan(orders.length * 2)
  console.log(`${falls} falls, ${orders.length} runs, ${asked(HOSTS.brave)} searches, ${asked('customs.example.test')} pages, 0 outside`)
})

test('the database is away for 30 seconds: the runs go on by themselves, and no program ends', async () => {
  const orders = names('D-', 20)
  while (running.size < 2) await programs.start()
  const before = [...running]
  const work = orders.map(async (order) => (await Bun.sleep(Math.random() * 2_000), look(order)))
  await Bun.sleep(700)
  await line.fault('not_reachable')
  await Bun.sleep(30_000)
  await line.fault('none')
  await Promise.all(work)
  await untilSame('the runs', () => runsOf(t, 'hours', 'D-'), allDone(orders))
  expect((await ends('D-')).map((end) => JSON.parse(end).address)).toEqual([PAGE])
  expect([...running]).toEqual(before)
  expect(before.map(({ child }) => child.exitCode)).toEqual([null, null])
  expect(outsideOf(web.web.seen, web.refused)).toBe(0)
})

test('the key of the search is in no log and in no table afterwards', async () => {
  const log = JSON.stringify([...running].flatMap(({ lines }) => lines))
  const tables = (await t.owner`select table_schema as s, table_name as n from information_schema.tables where table_schema not in ('pg_catalog', 'information_schema') and table_type = 'BASE TABLE'`) as Array<{ s: string; n: string }>
  expect(tables.length).toBeGreaterThan(50)
  expect(log).not.toContain(KEYS.brave)
  for (const { s, n } of tables) expect([n, (await t.owner.unsafe(`select count(*)::int as n from "${s}"."${n}" x where x::text like $1`, [`%${KEYS.brave}%`]))[0].n]).toEqual([n, 0])
  for (const program of [...running]) await programs.end(program, 'SIGTERM')
})
