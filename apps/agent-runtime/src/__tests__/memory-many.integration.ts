/** The page Memory of an area with 40,000 entries and 100,000 calls in 30 days (REM-3, #2167): the numbers, the filters, the activity and the lists answer within a second. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { createInstallation, quietSignInService, type TestInstallation, withFeatures } from './test-program.ts'

const CUSTOMERS = 8_000
const CALLS = 100_000
const AREA = '/api/v1/areas/finance'
const settings = (text: string): string => `${withFeatures('memory')(text).replace(/^( {4})timeZone: /gm, '$1memory: { kinds: { warranty: { words: [warranty], roles: [operator] } } }\n$1timeZone: ')}models:\n  connections:\n    own: { kind: openai-compatible, address: "http://127.0.0.1:1", key: none }\n  areas:\n    finance: { main: { connection: own, model: made-up, prices: { input: "1.00", output: "2.00" } } }\n`
let t: TestInstallation
let program: Program
let ann: TestCaller
/** Has no role for the kind `warranty`, so its entries are left out everywhere. */
let eve: TestCaller

beforeAll(async () => {
  t = await createInstallation(settings)
  program = await t.start({ fetch: quietSignInService, parts: () => [] })
  ann = await addPerson(program, 'Ann', { finance: ['operator'] })
  eve = await addPerson(program, 'Eve', { finance: ['auditor'] })
  // each customer has three entries with an agent, one of them corrected by a person, and two of programs. One of the five has no kind
  await t.owner`insert into agent_memories (area_id, id, package, agent, field, subject, last_number) select 'finance', 'memory-' || i, 'letters', 'writer-' || i % 7, 'customer', 'C-' || i, 5 from generate_series(1, ${CUSTOMERS}::int) i`
  await t.owner`insert into agent_memories (area_id, id, package, agent, field, subject, last_number) select 'finance', 'sent-' || i, '', '', '@customer', 'C-' || i, 5 from generate_series(1, ${CUSTOMERS}::int) i`
  await t.owner`
    insert into agent_memory_entries (area_id, memory_id, number, version, text, run_id, request_key, access_key, source, person, reason, kind, kind_by, written_at, until)
    select 'finance', case when n in (3, 4) then 'sent-' else 'memory-' end || i, n, 1, 'Order ' || i || ' number ' || n || ' goes to the warehouse in Bern, with the papers for the customs.',
      case when n <= 2 then 'run-' || i end, case when n <= 2 then 'remember-' || n end, case when n in (3, 4) then 'crm' end, case when n in (3, 4) then (array['CRM', 'Contracts'])[n - 2] end, case when n = 5 then 'p' end, case when n = 5 then 'r' end,
      (array['agreement', null, 'warranty', 'preference', 'date'])[n], case when n <> 2 then 'writer' end, now() - make_interval(mins => i * 5 + n), now() + interval '1 year'
    from generate_series(1, ${CUSTOMERS}::int) i, generate_series(1, 5) n`
  await t.owner`
    insert into agent_memory_calls (area_id, id, at, by, package, agent, did, why, count, entries)
    select 'finance', gen_random_uuid(), now() - make_interval(secs => n * 25), 'agent', 'letters', 'writer-' || n % 7, (array['read', 'read', 'read', 'kept', 'changed', 'refused', 'deleted'])[1 + n % 7], case when n % 7 = 5 then 'full' else '' end, 3,
      jsonb_build_array(jsonb_build_array('memory-' || (1 + n % ${CUSTOMERS}::int), 1, 1), jsonb_build_array('sent-' || (1 + n % ${CUSTOMERS}::int), 3, 1), jsonb_build_array('gone', 1, 1))
    from generate_series(1, ${CALLS}::int) n`
  await t.owner`insert into agent_memory_findings (area_id, id, what, memory_id, number, version, other_memory_id, other_number, other_version, state, look, found_at)
    select 'finance', gen_random_uuid(), 'same', 'memory-' || i, 1, 1, 'sent-' || i, 3, 1, 'open', 1, now() - make_interval(secs => i) from generate_series(1, 4000) i`
  await t.owner`analyze`
}, 180_000)
afterAll(() => t?.drop(), 60_000)

const TIMES = 20
async function ofMany(name: string, path: string, who = ann): Promise<any> {
  const took: number[] = []
  let last: any
  for (let n = 0; n < TIMES; n++) {
    const from = performance.now()
    const { status, body } = await call(program, who, 'GET', `${AREA}/${path}`)
    took.push(performance.now() - from)
    expect(status).toBe(200)
    last = body
  }
  took.sort((one, other) => one - other)
  console.log(`${name}: half in ${Math.round(took[TIMES / 2]!)} ms, 95 of 100 in ${Math.round(took[TIMES - 2]!)} ms, the longest ${Math.round(took.at(-1)!)} ms`)
  expect(took[TIMES - 2]).toBeLessThan(1_000)
  return last
}

test('the numbers of the kinds, for everything and with a filter', async () => {
  const each = (kinds: Array<{ kind: string; entries: number }>) => Object.fromEntries(kinds.filter(({ entries }) => entries > 0).map(({ kind, entries }) => [kind, entries]))
  const all = await ofMany('kinds', 'memory-kinds')
  expect([all.all, all.none, each(all.kinds)]).toEqual([40_000, 8_000, { agreement: 8_000, warranty: 8_000, preference: 8_000, date: 8_000 }])
  const without = await ofMany('kinds for somebody without a right', 'memory-kinds', eve)
  expect([without.all, each(without.kinds)]).toEqual([32_000, { agreement: 8_000, preference: 8_000, date: 8_000 }])
  const some = await ofMany('kinds of one agent', 'memory-kinds?from=agents&package=letters&agent=writer-3')
  expect([some.all, some.none]).toEqual([3 * 1_143, 1_143])
}, 60_000)

test('the entries: each filter, and pages far behind', async () => {
  const kinds = async (path: string, who = ann) => new Set((await ofMany(path, `memory-list?${path}`, who)).entries.map(({ kind }: { kind: string | null }) => kind))
  expect(await kinds('limit=50')).toEqual(new Set(['agreement', null, 'warranty', 'preference', 'date']))
  expect(await kinds('kind=warranty')).toEqual(new Set(['warranty']))
  expect(await kinds('kind=-')).toEqual(new Set([null]))
  expect(await kinds('from=programs&source=Contracts')).toEqual(new Set(['preference']))
  expect(await kinds('from=programs', eve)).toEqual(new Set(['preference']))
  // nothing of this kind is there: every entry of the area has to be ruled out
  expect((await ofMany('a kind without entries', 'memory-list?kind=problem')).entries).toEqual([])
  let next: string | null = null
  for (let page = 0; page < 20; page++) next = (await call(program, ann, 'GET', `${AREA}/memory-list?kind=date${next ? `&after=${encodeURIComponent(next)}` : ''}`)).body.next
  expect((await ofMany('page 21', `memory-list?kind=date&after=${encodeURIComponent(next!)}`)).entries).toHaveLength(50)
}, 60_000)

test('the activity of a day, a week and a month, and the last calls', async () => {
  const month = await ofMany('activity of a month', 'memory-activity?period=month')
  const sum = Object.values(month.all as Record<string, number>).reduce((one, other) => one + other, 0)
  expect(sum).toBeGreaterThan(CALLS * 0.95)
  await ofMany('activity of a week', 'memory-activity?period=week')
  await ofMany('activity of a day', 'memory-activity?period=day')
  expect((await ofMany('last calls', 'memory-calls')).calls).toHaveLength(50)
  expect((await ofMany('last calls that were refused', 'memory-calls?did=refused&package=letters&agent=writer-5', eve)).calls.every(({ did, agent }: { did: string; agent: string }) => did === 'refused' && agent === 'writer-5')).toBe(true)
  // nobody of the area has done this
  expect((await ofMany('last calls of nobody', 'memory-calls?by=person')).calls).toEqual([])
}, 60_000)

test('what is to be repaired, how it grows, what nobody uses, and the entries without a kind', async () => {
  expect((await ofMany('health', 'memory-health')).open.same).toBe(4_000)
  expect((await ofMany('findings', 'memory-findings?what=same')).findings).toHaveLength(50)
  expect((await ofMany('findings for somebody without a right', 'memory-findings?what=same', eve)).findings).toEqual([])
  await ofMany('growth', 'memory-growth')
  await ofMany('unused', 'memory-unused')
  expect(await ofMany('without a kind', 'memory-old-kinds')).toMatchObject({ entries: 8_000, why: null, job: null })
  expect((await ofMany('a memory of each customer', 'memory')).memories).toHaveLength(50)
}, 60_000)
